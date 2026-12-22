import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { supabase } from '../../lib/supabase';
import { decodeCsvBytes, parseGuestCsv, planGuestImport } from '../../lib/guestCsv';
import type { ExistingGuest, GuestImportPlan, GuestRowError, TableOccupancy } from '../../lib/guestCsv';
import type { Attendee, Organization, OrgEvent } from '../../lib/types';
import { seatsOf } from '../../lib/seats';

interface GuestImportCardProps {
  org: Organization;
  event: OrgEvent;
  attendees: Attendee[];
  onDone: () => Promise<void>;
}

interface Preview {
  fileName: string;
  errors: GuestRowError[];
  plan: GuestImportPlan;
}

const FALLBACK_TABLE_CAPACITY = 10;
const TEMPLATE_CSV = '\uFEFF序號,姓名,任職單位,職稱,聯絡手機,葷素,攜伴人數,身分,唱名,接駁,桌號,備註,名單狀態\n'
  + ',王小明,米屋智農,董事長,0912345678,素,1,貴賓,是,,1,,出席名單\n,陳大華,二林鎮,,,葷,0,農民,,是,5,高鐵站接,出席名單\n'
  + ',林阿土,芳苑鄉,,,葷,2,農民,,,,,除名\n';

const RPC_ERRORS: Record<string, string> = {
  forbidden: '沒有名單編輯權限（需負責人／秘書長／秘書）',
  event_not_found: '找不到這場活動',
  empty: '檔案裡沒有可匯入的資料',
  too_many: '一次最多 1000 筆，請分批匯入',
};

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([TEMPLATE_CSV], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = '來賓匯入範本.csv';
  link.click();
  URL.revokeObjectURL(url);
}

async function loadTableOccupancy(org: Organization, event: OrgEvent, attendees: Attendee[]):
  Promise<{ tables: TableOccupancy[]; defaultCapacity: number }> {
  const [{ data: tableRows, error }, { data: capacitySetting }] = await Promise.all([
    supabase.from('event_tables').select('table_no, capacity').eq('event_id', event.id),
    supabase.rpc('get_setting', { p_org: org.id, p_key: 'assembly.table_capacity' }),
  ]);
  if (error) throw new Error(`讀取桌次失敗：${error.message}`);
  const seated = new Map<number, number>();
  for (const a of attendees) {
    if (!a.removed_at && a.table_no !== null) seated.set(a.table_no, (seated.get(a.table_no) ?? 0) + seatsOf(a));
  }
  const tables = (tableRows ?? []).map((t: { table_no: number; capacity: number }) => ({
    tableNo: t.table_no, capacity: t.capacity, seated: seated.get(t.table_no) ?? 0,
  }));
  const defaultCapacity = Number(capacitySetting) > 0 ? Number(capacitySetting) : FALLBACK_TABLE_CAPACITY;
  return { tables, defaultCapacity };
}

function toExistingGuest(a: Attendee): ExistingGuest {
  return {
    name: a.guest_name ?? '', org: a.guest_org, seqNo: a.seq_no, isRemoved: !!a.removed_at, isMember: a.category === 'member',
    isDeclined: a.rsvp_status === 'declined',
    current: {
      name: a.guest_name ?? '', org: a.guest_org, tag: a.guest_tag, tableNo: a.table_no, title: a.guest_title ?? null,
      mobile: a.guest_mobile ?? null, diet: a.diet ?? null, companions: a.companions ?? 0, rollCall: !!a.roll_call,
      needsShuttle: !!a.needs_shuttle, note: a.note ?? null,
    },
  };
}

/** 來賓 CSV 匯入：選檔 → 預覽（錯誤／略過／新桌／爆桌）→ 確認後整批原子寫入 */
export default function GuestImportCard({ org, event, attendees, onDone }: GuestImportCardProps) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const handleFile = async (changeEvent: ChangeEvent<HTMLInputElement>) => {
    const file = changeEvent.target.files?.[0];
    changeEvent.target.value = '';
    if (!file) return;
    setMessage(null);
    setIsBusy(true);
    try {
      const text = decodeCsvBytes(new Uint8Array(await file.arrayBuffer()));
      const { rows, errors } = parseGuestCsv(text);
      const existing = attendees.map(toExistingGuest);
      const { tables, defaultCapacity } = await loadTableOccupancy(org, event, attendees);
      setPreview({ fileName: file.name, errors, plan: planGuestImport(rows, existing, tables, defaultCapacity) });
    } catch (error: unknown) {
      setMessage(error instanceof Error ? error.message : '讀取檔案失敗');
    } finally {
      setIsBusy(false);
    }
  };

  const handleImport = async () => {
    if (!preview) return;
    setIsBusy(true);
    try {
      const rows = [...preview.plan.toUpdate.map((u) => u.row), ...preview.plan.toInsert]
        .sort((x, y) => x.line - y.line)
        .map((r) => ({
          line: r.line, seq_no: r.seqNo, name: r.name, org: r.org, tag: r.tag, table_no: r.tableNo,
          title: r.title, mobile: r.mobile, diet: r.diet, companions: r.companions, roll_call: r.rollCall,
          needs_shuttle: r.needsShuttle, note: r.note, list_status: r.listStatus,
        }));
      const { data, error } = await supabase.rpc('import_guests', { p_event: event.id, p_rows: rows });
      const result = data as { ok: boolean; error?: string; detail?: string;
        inserted?: number; updated?: number; skipped?: number; skipped_members?: number; tables_created?: number } | null;
      if (error || !result?.ok) {
        setMessage(`匯入失敗，名單沒有任何變動：${result?.detail ?? RPC_ERRORS[result?.error ?? ''] ?? error?.message ?? '未知錯誤'}`);
        return;
      }
      setMessage(`已新增 ${result.inserted ?? 0} 人、覆寫 ${result.updated ?? 0} 人${result.skipped ? `、略過已在名單 ${result.skipped} 人` : ''}${
        result.skipped_members ? `、會員列略過 ${result.skipped_members} 筆` : ''}${result.tables_created ? `、新建 ${result.tables_created} 桌` : ''}`);
      setPreview(null);
      await onDone();
    } finally {
      setIsBusy(false);
    }
  };

  const plan = preview?.plan;
  const writeCount = plan ? plan.toInsert.length + plan.toUpdate.length : 0;
  const isBlocked = !plan || preview.errors.length > 0 || plan.seqErrors.length > 0 || plan.overflows.length > 0 || writeCount === 0;
  const allErrors = preview && plan ? [...preview.errors, ...plan.seqErrors].sort((x, y) => x.line - y.line) : [];
  const outCount = plan ? plan.toInsert.filter((r) => r.listStatus === 'out').length : 0;

  return (
    <section className="bg-white rounded-xl shadow p-4 space-y-2 text-sm sm:col-span-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-bold">CSV 匯入來賓</h3>
        <span className="text-xs text-stone-500">欄位：序號、姓名（必填）、任職單位、職稱、聯絡手機、葷素、攜伴人數、身分、唱名（是／留白）、接駁（是／留白）、桌號、備註、名單狀態（出席名單／除名／不出席）</span>
        <button type="button" onClick={downloadTemplate} className="ml-auto text-xs text-amber-700 underline">
          下載範本
        </button>
      </div>
      <p className="text-xs text-stone-500">
        Excel 用「另存新檔」存成 CSV（逗號分隔）或文字檔（Tab 字元分隔）都可以。<b>序號留空＝新增</b>（同姓名＋同單位已在名單會略過）；<b>有填序號＝完全覆寫名單上那一列</b>，空白欄位會清空，報到與邀請回覆不受影響。建議先按「匯出名單」，在 Excel 改完再匯回。桌號不存在會自動建桌；每位佔「本人＋攜伴」個座位。<b>名單狀態</b>填「除名」或「不出席」的人會放進「不出席」頁籤、不佔座位；填「出席名單」會把除名的人恢復；留白＝新增的人在出席名單、覆寫的人維持原狀。
      </p>
      <input type="file" accept=".csv,text/csv" disabled={isBusy} onChange={(e) => void handleFile(e)}
        aria-label="選擇 CSV 檔" className="block text-sm" />

      {preview && plan && (
        <div className="space-y-2 rounded border border-stone-200 p-3">
          <p className="font-bold">{preview.fileName}</p>
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            <li className="text-green-700">新增 {plan.toInsert.length} 人{outCount > 0 ? `（其中 ${outCount} 人直接放進不出席）` : ''}</li>
            {plan.toUpdate.length > 0 && <li className="text-sky-700 font-bold">覆寫 {plan.toUpdate.length} 人</li>}
            {plan.unchanged.length > 0 && <li className="text-stone-500">內容相同、不變 {plan.unchanged.length} 人</li>}
            {plan.memberRows.length > 0 && <li className="text-stone-500">會員列不能覆寫、略過 {plan.memberRows.length} 筆</li>}
            {plan.skipped.length > 0 && <li className="text-stone-500">已在名單、略過 {plan.skipped.length} 人</li>}
            {plan.newTables.length > 0 && <li className="text-amber-700">新建桌：{plan.newTables.join('、')}</li>}
            {allErrors.length > 0 && <li className="text-red-600 font-bold">錯誤 {allErrors.length} 列</li>}
          </ul>
          {allErrors.length > 0 && (
            <ul className="max-h-40 overflow-y-auto rounded bg-red-50 border border-red-200 px-3 py-2 text-red-700">
              {allErrors.map((e) => <li key={`${e.line}-${e.message}`}>第 {e.line} 列：{e.message}</li>)}
            </ul>
          )}
          {plan.overflows.length > 0 && (
            <ul className="rounded bg-red-50 border border-red-200 px-3 py-2 text-red-700">
              {plan.overflows.map((o) => (
                <li key={o.tableNo}>桌 {o.tableNo} 會用 {o.total} 個座位（含攜伴），超過容量 {o.capacity}——請改桌號，或先到「桌次」調大容量</li>
              ))}
            </ul>
          )}
          {plan.toUpdate.length > 0 && (
            <ul className="max-h-56 overflow-auto rounded border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
              {plan.toUpdate.map((u) => (
                <li key={u.row.line}>第 {u.row.line} 列 #{u.row.seqNo} {u.row.name}：{u.changes.join('、')}</li>
              ))}
            </ul>
          )}
          {plan.toInsert.length > 0 && (
            <div className="max-h-56 overflow-auto">
              <table className="w-full text-xs">
                <thead className="text-left text-stone-500">
                  <tr><th className="py-1 pr-2">列</th><th className="pr-2">姓名</th><th className="pr-2">單位</th><th className="pr-2">職稱</th><th className="pr-2">身分</th><th className="pr-2">葷素</th><th className="pr-2">攜伴</th><th className="pr-2">唱名</th><th className="pr-2">桌號</th><th>名單</th></tr>
                </thead>
                <tbody>
                  {plan.toInsert.map((r) => (
                    <tr key={r.line} className="border-t border-stone-100">
                      <td className="py-1 pr-2 font-mono text-stone-400">{r.line}</td>
                      <td className="pr-2">{r.name}</td>
                      <td className="pr-2 text-stone-500">{r.org ?? ''}</td>
                      <td className="pr-2">{r.title ?? ''}</td>
                      <td className="pr-2">{r.tag ?? ''}</td>
                      <td className="pr-2">{r.diet ?? ''}</td>
                      <td className="pr-2 tabular-nums">{r.companions > 0 ? `+${r.companions}` : ''}</td>
                      <td className="pr-2">{r.rollCall ? '★' : ''}</td>
                      <td className="pr-2">{r.tableNo ?? ''}</td>
                      <td className={r.listStatus === 'out' ? 'text-red-600' : ''}>{r.listStatus === 'out' ? '不出席' : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={() => void handleImport()} disabled={isBlocked || isBusy}
              className="rounded bg-amber-600 px-4 py-2 font-bold text-white hover:bg-amber-700 disabled:opacity-40">
              {isBusy ? '匯入中…' : `確認匯入（新增 ${plan.toInsert.length}、覆寫 ${plan.toUpdate.length}）`}
            </button>
            <button type="button" onClick={() => setPreview(null)}
              className="rounded border border-stone-300 px-4 py-2 hover:bg-stone-100">取消</button>
          </div>
          {allErrors.length > 0 && <p className="text-xs text-red-600">修正 Excel 後重新選檔；有錯誤時不能匯入。</p>}
        </div>
      )}
      {message && <p className="text-stone-700">{message}</p>}
    </section>
  );
}
