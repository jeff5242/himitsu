import { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { formatTaipeiDateTime } from '../../lib/invitation';

export interface Registration {
  id: string;
  name: string;
  org_name: string | null;
  title: string | null;
  mobile: string;
  attending: boolean;
  companions: number;
  diet: string | null;
  note: string | null;
  needs_shuttle?: boolean;
  line_user_id?: string | null;
  line_display_name?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
}

interface RegistrationReviewProps {
  registrations: Registration[];
  canWrite: boolean;
  onChanged: () => Promise<void>;
}

const ERRORS: Record<string, string> = { forbidden: '沒有活動編輯權限', already_decided: '這筆報名已經處理過了' };

/** 公開報名待確認：確認後加入名單（同姓名＋單位已在名單就合併） */
export default function RegistrationReview({ registrations, canWrite, onChanged }: RegistrationReviewProps) {
  const [notice, setNotice] = useState<string | null>(null);
  const pending = registrations.filter((r) => r.status === 'pending');
  const decided = registrations.length - pending.length;

  const [isBusy, setIsBusy] = useState(false);

  const callDecide = async (id: string, action: 'approve_registration' | 'reject_registration') => {
    const { data, error } = await supabase.rpc(action, { p_id: id });
    const result = data as { ok: boolean; error?: string; merged?: boolean } | null;
    return error || !result?.ok ? { ok: false, error: result?.error } : { ok: true, merged: !!result.merged };
  };

  const decide = async (id: string, action: 'approve_registration' | 'reject_registration') => {
    const result = await callDecide(id, action);
    if (!result.ok) setNotice(ERRORS[result.error ?? ''] ?? '處理失敗，請重新整理再試');
    else setNotice(action === 'approve_registration' ? (result.merged ? '已確認，併入名單上的同一人' : '已確認，加入名單') : '已婉拒');
    await onChanged();
  };

  // 取代 Google 表單：報名的人一次全部確認進名單，不用再匯入一次
  const approveAll = async () => {
    setIsBusy(true);
    let done = 0;
    for (const r of pending) {
      const result = await callDecide(r.id, 'approve_registration');
      if (result.ok) done += 1;
    }
    setIsBusy(false);
    setNotice(`已確認 ${done} 筆${done < pending.length ? `，${pending.length - done} 筆失敗，請逐筆處理` : ''}`);
    await onChanged();
  };

  return (
    <section className="space-y-2 rounded-lg bg-white p-4 shadow-sm">
      <h3 className="font-bold">公開報名待確認（{pending.length}）{decided > 0 && <span className="ml-2 text-sm font-normal text-stone-500">已處理 {decided} 筆</span>}</h3>
      {notice && <p className="text-sm text-green-700">{notice}</p>}
      {canWrite && pending.length > 1 && (
        <button type="button" disabled={isBusy} onClick={() => void approveAll()}
          className="rounded border border-amber-600 px-3 py-1 text-sm font-bold text-amber-700 hover:bg-amber-50 disabled:opacity-50">
          {isBusy ? '處理中…' : `全部確認加入名單（${pending.length} 筆）`}
        </button>
      )}
      {pending.length === 0 && <p className="text-sm text-stone-400">目前沒有待確認的報名。</p>}
      <ul className="divide-y divide-stone-100">
        {pending.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
            <span className="font-bold">{r.name}</span>
            {[r.org_name, r.title].filter(Boolean).length > 0 && <span className="text-stone-500">{[r.org_name, r.title].filter(Boolean).join('・')}</span>}
            <span className="text-stone-500">{r.mobile}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs ${r.attending ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>
              {r.attending ? `出席${r.companions > 0 ? `・攜伴 ${r.companions}` : ''}${r.diet ? `・${r.diet}` : ''}${r.needs_shuttle ? '・接駁' : ''}` : '不克出席'}
            </span>
            {r.note && <span className="text-xs text-stone-500">「{r.note}」</span>}
            {r.line_user_id && <span className="rounded-full bg-green-50 px-2 py-0.5 text-xs text-green-700">LINE：{r.line_display_name ?? '已登入'}</span>}
            <span className="text-xs text-stone-400">{formatTaipeiDateTime(r.created_at)}</span>
            {canWrite && (
              <span className="ml-auto flex gap-1.5">
                <button type="button" onClick={() => void decide(r.id, 'approve_registration')}
                  className="rounded bg-amber-600 px-3 py-1 text-xs font-bold text-white">確認加入名單</button>
                <button type="button" onClick={() => void decide(r.id, 'reject_registration')}
                  className="rounded border border-stone-300 px-3 py-1 text-xs">婉拒</button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
