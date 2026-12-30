import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { attendeeName, titleAndOrg } from '../../lib/attendee';
import { seatsOf, seatsUsed, vegetarianSeats } from '../../lib/seats';
import TableFloorView from './TableFloorView';
import SeatPicker from './SeatPicker';
import UnassignedTagFilter from './UnassignedTagFilter';
import { filterByTag, tagCounts } from '../../lib/seatPicker';
import TagChip from './TagChip';
import SeqNo from './SeqNo';
import { useTablesPerRow } from '../../hooks/useTablesPerRow';
import { tableGridStyle } from '../../lib/tableLayout';
import type { Attendee, Organization, OrgEvent } from '../../lib/types';

type TableView = 'cards' | 'floor' | 'list';

const VIEW_LABELS: Record<TableView, string> = { cards: '圓桌卡', floor: '平面圖', list: '清單' };

function loadViewPreference(orgId: string): TableView {
  try {
    const saved = localStorage.getItem(`himitsu:tableview:${orgId}`);
    if (saved === 'cards' || saved === 'floor' || saved === 'list') return saved;
  } catch { /* 私密視窗等環境忽略 */ }
  return 'cards';
}

export interface EventTable {
  id: string;
  table_no: number;
  capacity: number;
  label: string | null;
}

interface TablesTabProps {
  org: Organization;
  event: OrgEvent;
  attendees: Attendee[];
  canWrite: boolean;
  onChanged: () => Promise<void>;
}

/** 桌次分頁（AC-10）：建桌（容量吃設定）、指派/移出、爆桌由 DB 擋 */
export default function TablesTab({ org, event, attendees, canWrite, onChanged }: TablesTabProps) {
  const [tables, setTables] = useState<EventTable[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [view, setView] = useState<TableView>(() => loadViewPreference(org.id));
  const perRow = useTablesPerRow(org.id);

  const changeView = (next: TableView) => {
    setView(next);
    try { localStorage.setItem(`himitsu:tableview:${org.id}`, next); } catch { /* 忽略 */ }
  };

  const reloadTables = useCallback(async () => {
    const { data } = await supabase
      .from('event_tables').select('id, table_no, capacity, label')
      .eq('event_id', event.id).order('table_no');
    setTables((data as EventTable[]) ?? []);
  }, [event.id]);

  useEffect(() => {
    void reloadTables();
  }, [reloadTables]);

  const active = useMemo(() => attendees.filter((a) => !a.removed_at), [attendees]);
  const unassigned = useMemo(() => active.filter((a) => a.table_no === null), [active]);
  const [tagFilter, setTagFilter] = useState<string | undefined>(undefined);
  // 選中的身分全排完桌時仍保留篩選，讓使用者看到「都排好了」；名單裡已沒有這個身分才自動取消
  const activeTag = tagFilter !== undefined && tagCounts(active).some((c) => c.key === tagFilter) ? tagFilter : undefined;
  const candidates = useMemo(() => filterByTag(unassigned, activeTag), [unassigned, activeTag]);
  const seatsAt = (tableNo: number): number => seatsUsed(byTable.get(tableNo) ?? []);
  // 回覆不克出席：保留桌次，只在名字後標示，座位由工作人員決定要不要釋出
  const nameWithCompanions = (a: Attendee): string =>
    `${(a.companions ?? 0) > 0 ? `${attendeeName(a)}＋${a.companions}` : attendeeName(a)}${a.rsvp_status === 'declined' ? '（不克出席）' : ''}`;

  const byTable = useMemo(() => {
    const map = new Map<number, Attendee[]>();
    for (const attendee of active) {
      if (attendee.table_no === null) continue;
      map.set(attendee.table_no, [...(map.get(attendee.table_no) ?? []), attendee]);
    }
    return map;
  }, [active]);

  const assign = async (attendeeId: string, tableNo: number | null) => {
    const { data, error } = await supabase
      .from('event_attendees').update({ table_no: tableNo }).eq('id', attendeeId).select();
    if (error) setNotice(error.message);
    else if (!data?.length) setNotice('指派被拒（權限不足）');
    else setNotice(null);
    await onChanged();
  };

  const swapTables = async (a: number, b: number) => {
    const { data, error } = await supabase.rpc('swap_tables', {
      p_event: event.id, p_a: a, p_b: b,
    });
    const result = data as { ok: boolean; error?: string; detail?: string } | null;
    if (error || !result?.ok) {
      setNotice(result?.detail ?? `互換失敗：${error?.message ?? result?.error ?? ''}`);
    } else {
      setNotice(null);
    }
    await onChanged();
  };

  const saveLabel = async (table: EventTable, label: string) => {
    const { error } = await supabase
      .from('event_tables').update({ label: label.trim() || null }).eq('id', table.id);
    setNotice(error ? `桌名儲存失敗：${error.message}` : null);
    await reloadTables();
  };

  const removeTable = async (table: EventTable) => {
    if ((byTable.get(table.table_no)?.length ?? 0) > 0) {
      setNotice(`桌 ${table.table_no} 還有人入座，先移出再刪桌`);
      return;
    }
    const { error } = await supabase.from('event_tables').delete().eq('id', table.id);
    setNotice(error ? error.message : null);
    await reloadTables();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-stone-500">
          {tables.length} 桌／未排桌 {unassigned.length} 人（{seatsUsed(unassigned)} 位）
          {vegetarianSeats(active) > 0 && `／素食共 ${vegetarianSeats(active)} 份`}
        </span>
        <span className="flex rounded border border-stone-300 overflow-hidden">
          {(Object.keys(VIEW_LABELS) as TableView[]).map((key) => (
            <button key={key} onClick={() => changeView(key)}
              className={`px-3 py-1.5 ${view === key ? 'bg-amber-600 text-white font-bold' : 'bg-white hover:bg-stone-50'}`}>
              {VIEW_LABELS[key]}
            </button>
          ))}
        </span>
        <Link to={`/o/${org.slug}/events/${event.id}/screen`} target="_blank"
          className="ml-auto rounded border border-stone-300 px-3 py-1.5 hover:bg-stone-100">
          🖥 開啟現場投影頁
        </Link>
      </div>

      <UnassignedTagFilter unassigned={unassigned} selected={activeTag} onSelect={setTagFilter} />

      {canWrite && (
        <AddTableForm org={org} event={event} nextNo={(tables.at(-1)?.table_no ?? 0) + 1} onDone={reloadTables} />
      )}

      {notice && (
        <p className="rounded bg-red-50 border border-red-200 text-red-700 text-sm px-3 py-2">{notice}</p>
      )}

      {view === 'floor' && (
        <div className="bg-white rounded-xl shadow p-6">
          <TableFloorView tables={tables} byTable={byTable} perRow={perRow} onSelect={() => changeView('cards')} />
          <p className="text-xs text-stone-400 mt-4">
            ● 綠＝已報到、灰＝已入座未報到、空心＝空位；攜伴各佔一個點。點桌子切回圓桌卡操作。滑鼠停在點上可看姓名、職稱與單位。
          </p>
        </div>
      )}

      {view === 'list' && (
        <section className="bg-white rounded-xl shadow divide-y divide-stone-100 text-sm">
          {tables.map((table) => {
            const seated = byTable.get(table.table_no) ?? [];
            return (
              <div key={table.id} className="p-3 flex flex-wrap items-baseline gap-3">
                <span className="font-black w-14">桌 {table.table_no}</span>
                {table.label && (
                  <span className="text-xs rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-amber-700">
                    {table.label}
                  </span>
                )}
                <span className={`text-xs font-bold tabular-nums ${
                  seatsUsed(seated) >= table.capacity ? 'text-red-600' : 'text-green-700'}`}>
                  {seatsUsed(seated)}／{table.capacity}
                </span>
                {vegetarianSeats(seated) > 0 && <span className="text-xs text-green-700">素 {vegetarianSeats(seated)}</span>}
                {seated.length === 0 ? (
                  <span className="text-stone-600 flex-1 min-w-64">（空桌）</span>
                ) : (
                  <ul className="text-stone-600 basis-full sm:basis-auto flex-1 min-w-64 space-y-0.5" aria-label={`桌 ${table.table_no} 的來賓`}>
                    {seated.map((attendee) => (
                      <li key={attendee.id}>
                        <SeqNo attendee={attendee} />
                        <span className="text-stone-800">{nameWithCompanions(attendee)}</span>
                        <TagChip attendee={attendee} />
                        {titleAndOrg(attendee) && `（${titleAndOrg(attendee)}）`}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </section>
      )}

      {view === 'cards' && <div className="overflow-x-auto"><div className="grid gap-3" style={tableGridStyle(perRow, perRow > 0 ? 150 : 240)}>
        {tables.map((table) => {
          const seated = byTable.get(table.table_no) ?? [];
          const used = seatsUsed(seated);
          const isFull = used >= table.capacity;
          const veg = vegetarianSeats(seated);
          return (
            <section key={table.id}
              className={`bg-white rounded-xl shadow p-4 space-y-2 border-t-4 ${
                isFull ? 'border-red-400' : 'border-green-500'}`}>
              <div className="flex items-center gap-2">
                <span className="font-black">桌 {table.table_no}</span>
                <TableLabel table={table} canWrite={canWrite} onSave={saveLabel} />
                {veg > 0 && <span className="text-xs rounded-full bg-green-50 border border-green-200 px-2 py-0.5 text-green-700">素 {veg}</span>}
                <span className={`ml-auto text-sm font-bold tabular-nums ${isFull ? 'text-red-600' : 'text-green-700'}`}>
                  {used}／{table.capacity}
                </span>
              </div>
              <ul className="text-sm space-y-1">
                {seated.map((attendee) => (
                  <li key={attendee.id} className="flex items-start gap-2">
                    <span className="min-w-0">
                      <SeqNo attendee={attendee} />
                      <span>{nameWithCompanions(attendee)}</span>
                      <TagChip attendee={attendee} />
                      {titleAndOrg(attendee) && (
                        <span className="block text-xs text-stone-500 leading-snug">{titleAndOrg(attendee)}</span>
                      )}
                    </span>
                    {canWrite && (
                      <select
                        value={String(table.table_no)}
                        onChange={(e) => {
                          const value = e.target.value;
                          void assign(attendee.id, value === 'out' ? null : Number(value));
                        }}
                        className="ml-auto rounded border border-stone-200 px-1 py-0.5 text-xs text-stone-500 bg-white"
                      >
                        {tables.map((t) => (
                          <option key={t.table_no} value={t.table_no}
                            disabled={t.table_no !== table.table_no &&
                              seatsAt(t.table_no) + seatsOf(attendee) > t.capacity}>
                            桌 {t.table_no}{t.label ? `·${t.label}` : ''}
                          </option>
                        ))}
                        <option value="out">— 移出 —</option>
                      </select>
                    )}
                  </li>
                ))}
              </ul>
              {canWrite && seated.length > 0 && tables.length > 1 && (
                <select value=""
                  onChange={(e) => { if (e.target.value) void swapTables(table.table_no, Number(e.target.value)); }}
                  className="w-full rounded border border-stone-200 px-2 py-1 text-xs text-stone-400 bg-stone-50">
                  <option value="">⇄ 與另一桌整組互換…</option>
                  {tables.filter((t) => t.table_no !== table.table_no).map((t) => (
                    <option key={t.table_no} value={t.table_no}>
                      桌 {t.table_no}{t.label ? `（${t.label}）` : ''}
                    </option>
                  ))}
                </select>
              )}
              {canWrite && !isFull && candidates.length > 0 && (
                <SeatPicker tableNo={table.table_no} candidates={candidates} freeSeats={table.capacity - used}
                  onPick={(attendeeId) => void assign(attendeeId, table.table_no)} />
              )}
              {canWrite && seated.length === 0 && (
                <button onClick={() => void removeTable(table)}
                  className="text-xs text-stone-400 hover:text-red-600">刪除此桌</button>
              )}
            </section>
          );
        })}
      </div></div>}
      {perRow > 0 && view !== 'list' && (
        <p className="text-xs text-stone-400">依設定每排 {perRow} 桌；畫面太窄時可以左右捲動。到「設定 → 大會 → 桌次每排桌數」可以修改。</p>
      )}
      {tables.length === 0 && (
        <p className="text-sm text-stone-400">還沒有桌次——先建桌，容量預設吃設定中心的「每桌人數」。</p>
      )}
    </div>
  );
}

function TableLabel({
  table, canWrite, onSave,
}: { table: EventTable; canWrite: boolean; onSave: (table: EventTable, label: string) => Promise<void> }) {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(table.label ?? '');

  if (!canWrite) {
    return table.label ? (
      <span className="text-xs rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-amber-700">
        {table.label}
      </span>
    ) : null;
  }

  if (isEditing) {
    return (
      <form
        onSubmit={(e) => { e.preventDefault(); void onSave(table, draft).then(() => setIsEditing(false)); }}
        className="flex items-center gap-1"
      >
        <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)}
          placeholder="桌名／團體名稱"
          className="w-32 rounded border border-stone-300 px-2 py-0.5 text-xs" />
        <button type="submit" className="text-xs text-amber-700 font-bold">存</button>
        <button type="button" onClick={() => { setDraft(table.label ?? ''); setIsEditing(false); }}
          className="text-xs text-stone-400">×</button>
      </form>
    );
  }

  return (
    <button onClick={() => setIsEditing(true)}
      className={`text-xs rounded-full border px-2 py-0.5 ${
        table.label
          ? 'bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100'
          : 'border-dashed border-stone-300 text-stone-400 hover:text-stone-600'}`}>
      {table.label ?? '＋桌名'}
    </button>
  );
}

function AddTableForm({
  org, event, nextNo, onDone,
}: { org: Organization; event: OrgEvent; nextNo: number; onDone: () => Promise<void> }) {
  const [count, setCount] = useState(1);
  const [label, setLabel] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const handleSubmit = async (formEvent: FormEvent) => {
    formEvent.preventDefault();
    setMessage(null);
    // capacity 不填 → DB trigger 套設定中心的 assembly.table_capacity
    const rows = Array.from({ length: count }, (_, i) => ({
      org_id: org.id, event_id: event.id, table_no: nextNo + i,
      label: i === 0 && label.trim() ? label.trim() : null,
    }));
    const { error } = await supabase.from('event_tables').insert(rows);
    if (error) { setMessage(error.message); return; }
    setLabel('');
    setCount(1);
    await onDone();
  };

  return (
    <form onSubmit={handleSubmit} className="bg-white rounded-xl shadow p-4 flex flex-wrap items-end gap-2 text-sm">
      <label className="block">
        <span className="text-stone-600">加開桌數</span>
        <input type="number" min={1} max={20} value={count}
          onChange={(e) => setCount(Number(e.target.value))}
          className="mt-1 w-24 rounded border border-stone-300 px-3 py-2" />
      </label>
      <label className="block flex-1 min-w-36">
        <span className="text-stone-600">標籤（給第一桌，選填）</span>
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="例：貴賓桌"
          className="mt-1 w-full rounded border border-stone-300 px-3 py-2" />
      </label>
      <button type="submit" className="rounded bg-amber-600 px-4 py-2 font-bold text-white hover:bg-amber-700">
        建桌（容量吃設定）
      </button>
      {message && <p className="w-full text-red-600">{message}</p>}
    </form>
  );
}
