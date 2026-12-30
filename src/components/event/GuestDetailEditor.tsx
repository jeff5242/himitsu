import { useState } from 'react';
import type { FormEvent } from 'react';
import { supabase } from '../../lib/supabase';
import { canEditGuestTag, editableNameOrg } from '../../lib/attendee';
import type { Attendee } from '../../lib/types';

// rename_attendee 的錯誤碼 → 給秘書看的話
const RENAME_ERRORS: Record<string, string> = {
  forbidden: '沒有修改名單的權限',
  forbidden_persons: '沒有修改會員資料的權限，姓名、單位沒有改',
  name_required: '姓名不可空白',
  name_too_long: '姓名太長（最多 100 字）',
  org_too_long: '單位太長（最多 100 字）',
  not_found: '找不到這筆名單，請重新整理',
};

interface GuestDetailEditorProps {
  attendee: Attendee;
  /** 身分欄的下拉建議（名單上已有的身分） */
  tagOptions?: string[];
  /** 成功傳 null；失敗傳錯誤訊息 */
  onDone: (error: string | null) => Promise<void>;
}

/** 名單列的詳細欄位編輯：姓名、單位（連到會員的列，會員資料一起改：rename_attendee）、身分（只有來賓列）、職稱、聯絡手機、葷素、攜伴人數、接駁、備註（增加攜伴若超過桌子容量，DB 會擋） */
export default function GuestDetailEditor({ attendee, tagOptions = [], onDone }: GuestDetailEditorProps) {
  const isLinkedToMember = attendee.identities !== null || !!attendee.person_id;
  const [initial] = useState(() => editableNameOrg(attendee));
  const [name, setName] = useState(initial.name);
  const [org, setOrg] = useState(initial.org);
  const isTagEditable = canEditGuestTag(attendee);
  const [tag, setTag] = useState(attendee.guest_tag ?? '');
  const [title, setTitle] = useState(attendee.guest_title ?? '');
  const [mobile, setMobile] = useState(attendee.guest_mobile ?? '');
  const [diet, setDiet] = useState(attendee.diet ?? '');
  const [companions, setCompanions] = useState(attendee.companions ?? 0);
  const [needsShuttle, setNeedsShuttle] = useState(!!attendee.needs_shuttle);
  const [note, setNote] = useState(attendee.note ?? '');

  const handleSubmit = async (formEvent: FormEvent) => {
    formEvent.preventDefault();
    if (!name.trim()) { await onDone('姓名不可空白'); return; }
    // 姓名、單位有改才呼叫：名單列與會員資料在同一個交易裡更新
    if (name.trim() !== initial.name || org.trim() !== initial.org) {
      const { data: renamed, error: renameError } = await supabase.rpc('rename_attendee', {
        p_attendee: attendee.id, p_name: name, p_org: org,
      });
      const result = renamed as { ok: boolean; error?: string } | null;
      if (renameError || !result?.ok) {
        await onDone(RENAME_ERRORS[result?.error ?? ''] ?? `姓名、單位儲存失敗：${renameError?.message ?? result?.error ?? '未知錯誤'}`);
        return;
      }
    }
    const { data, error } = await supabase.from('event_attendees').update({
      // 身分清空＝null，畫面顯示「來賓」
      ...(isTagEditable ? { guest_tag: tag.trim() || null } : {}),
      guest_title: title.trim() || null, guest_mobile: mobile.trim() || null,
      diet: diet.trim() || null, companions, needs_shuttle: needsShuttle, note: note.trim() || null,
    }).eq('id', attendee.id).select();
    if (error) { await onDone(`儲存失敗：${error.message}`); return; }
    if (!data?.length) { await onDone('儲存被拒（權限不足）'); return; }
    await onDone(null);
  };

  return (
    <form onSubmit={handleSubmit} className="w-full flex flex-wrap items-center gap-2 rounded bg-stone-50 p-2 text-sm">
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="姓名" aria-label="姓名" required maxLength={100}
        className="w-28 rounded border border-stone-300 px-2 py-1" />
      <input value={org} onChange={(e) => setOrg(e.target.value)} placeholder="單位" aria-label="單位" maxLength={100}
        className="w-40 rounded border border-stone-300 px-2 py-1" />
      {isTagEditable && (
        <>
          <input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="身分（例：農政機構）" aria-label="身分" maxLength={20}
            list="guest-tag-options" className="w-44 rounded border border-stone-300 px-2 py-1" />
          <datalist id="guest-tag-options">
            {tagOptions.map((option) => <option key={option} value={option} />)}
          </datalist>
        </>
      )}
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="職稱" aria-label="職稱"
        className="w-28 rounded border border-stone-300 px-2 py-1" />
      <input value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder="聯絡手機" aria-label="聯絡手機"
        className="w-32 rounded border border-stone-300 px-2 py-1" />
      <input value={diet} onChange={(e) => setDiet(e.target.value)} placeholder="葷素" aria-label="葷素" maxLength={10}
        list="diet-options" className="w-24 rounded border border-stone-300 px-2 py-1" />
      <datalist id="diet-options">
        <option value="葷" /><option value="素" /><option value="蛋奶素" />
      </datalist>
      <label className="inline-flex items-center gap-1">攜伴
        <input type="number" min={0} max={20} value={companions} aria-label="攜伴人數"
          onChange={(e) => setCompanions(Math.max(0, Math.min(20, Number(e.target.value) || 0)))}
          className="w-16 rounded border border-stone-300 px-2 py-1" />人
      </label>
      <label className="inline-flex items-center gap-1">
        <input type="checkbox" checked={needsShuttle} onChange={(e) => setNeedsShuttle(e.target.checked)} />需接駁
      </label>
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="備註" aria-label="備註" maxLength={500}
        className="min-w-48 flex-1 rounded border border-stone-300 px-2 py-1" />
      {isLinkedToMember && (
        <p className="w-full text-xs text-stone-500">會員：改姓名、單位時，「會員」頁和其他活動名單上的這個人也會一起改。</p>
      )}
      <button type="submit" className="rounded bg-amber-600 px-3 py-1 font-bold text-white">儲存</button>
      <button type="button" onClick={() => void onDone(null)} className="text-stone-500">取消</button>
    </form>
  );
}
