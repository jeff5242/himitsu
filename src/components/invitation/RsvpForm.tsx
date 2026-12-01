import { useState } from 'react';
import type { FormEvent } from 'react';
import { DIET_OPTIONS, MAX_COMPANIONS } from '../../lib/invitation';
import type { InvitationView } from '../../lib/invitation';

export interface RsvpDraft {
  name: string;
  org: string;
  title: string;
  mobile: string;
  isAttending: boolean | null;
  companions: number;
  diet: string;
  note: string;
  needsShuttle: boolean;
}

interface RsvpFormProps {
  kind: InvitationView['kind'];
  guest: InvitationView['guest'];
  accent: string;
  isSubmitting: boolean;
  /** 公開報名用 LINE 登入時，預先帶入 LINE 名稱 */
  initialName?: string;
  onSubmit: (draft: RsvpDraft) => void;
}

const inputClass = 'w-full rounded-xl border border-stone-300 px-3 py-2.5 text-base';

function initialDraft(guest: InvitationView['guest'], initialName = ''): RsvpDraft {
  return {
    name: initialName, org: '', title: guest?.title ?? '', mobile: '',
    isAttending: guest?.rsvp_status ? guest.rsvp_status === 'attending' : null,
    companions: guest?.companions ?? 0, diet: guest?.diet ?? '', note: guest?.rsvp_note ?? '',
    needsShuttle: !!guest?.needs_shuttle,
  };
}

/** 回覆表單：專屬連結（已知姓名）與公開報名（要填姓名、手機）共用 */
export default function RsvpForm({ kind, guest, accent, isSubmitting, initialName, onSubmit }: RsvpFormProps) {
  const [draft, setDraft] = useState<RsvpDraft>(() => initialDraft(guest, initialName));
  const [error, setError] = useState<string | null>(null);
  const isPublic = kind === 'public';
  const set = <K extends keyof RsvpDraft>(key: K, value: RsvpDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (draft.isAttending === null) { setError('請選擇是否出席。'); return; }
    if (isPublic && (!draft.name.trim() || !draft.mobile.trim())) { setError('請填寫姓名與手機。'); return; }
    setError(null);
    onSubmit(draft);
  };

  const choice = (value: boolean, label: string) => (
    <button type="button" onClick={() => set('isAttending', value)} aria-pressed={draft.isAttending === value}
      className="flex-1 rounded-2xl border-2 px-4 py-3 text-lg font-bold"
      style={draft.isAttending === value ? { background: accent, borderColor: accent, color: '#fff' } : { borderColor: '#d6d3d1' }}>
      {label}
    </button>
  );

  return (
    <form onSubmit={submit} className="space-y-4 rounded-3xl bg-white px-6 py-6 shadow-lg ring-1 ring-stone-200 sm:px-10">
      <h2 className="text-xl font-black text-stone-900">{isPublic ? '報名參加' : `${guest?.name ?? ''} 您好，請回覆是否出席`}</h2>
      {!isPublic && guest?.org && <p className="-mt-2 text-stone-500">{guest.org}</p>}

      {isPublic && (
        <div className="grid gap-3 sm:grid-cols-2">
          <input required value={draft.name} onChange={(e) => set('name', e.target.value)} placeholder="姓名（必填）" maxLength={50} className={inputClass} />
          <input required value={draft.mobile} onChange={(e) => set('mobile', e.target.value)} placeholder="手機（必填）" inputMode="tel" maxLength={20} className={inputClass} />
          <input value={draft.org} onChange={(e) => set('org', e.target.value)} placeholder="任職單位" maxLength={100} className={inputClass} />
          <input value={draft.title} onChange={(e) => set('title', e.target.value)} placeholder="職稱" maxLength={50} className={inputClass} />
        </div>
      )}

      <div className="flex gap-3">{choice(true, '✓ 出席')}{choice(false, '不克出席')}</div>

      {draft.isAttending && (
        <div className="space-y-3">
          <label className="flex items-center justify-between gap-3">
            <span className="font-bold text-stone-800">攜伴人數（不含本人）</span>
            <span className="flex items-center gap-2">
              <button type="button" aria-label="減少攜伴" onClick={() => set('companions', Math.max(0, draft.companions - 1))}
                className="h-10 w-10 rounded-full border border-stone-300 text-xl">−</button>
              <span className="w-8 text-center text-xl font-bold tabular-nums" aria-label="攜伴人數">{draft.companions}</span>
              <button type="button" aria-label="增加攜伴" onClick={() => set('companions', Math.min(MAX_COMPANIONS, draft.companions + 1))}
                className="h-10 w-10 rounded-full border border-stone-300 text-xl">＋</button>
            </span>
          </label>
          <fieldset className="flex flex-wrap items-center gap-2">
            <legend className="mb-1 font-bold text-stone-800">餐點</legend>
            {DIET_OPTIONS.map((option) => (
              <label key={option} className="flex items-center gap-1.5 rounded-full border border-stone-300 px-3 py-1.5">
                <input type="radio" name="diet" checked={draft.diet === option} onChange={() => set('diet', option)} />{option}
              </label>
            ))}
          </fieldset>
          <label className="flex items-center gap-2 font-bold text-stone-800">
            <input type="checkbox" checked={draft.needsShuttle} onChange={(e) => set('needsShuttle', e.target.checked)} className="h-5 w-5" />
            🚌 需要接駁
          </label>
        </div>
      )}

      {!isPublic && (
        <div className="grid gap-3 sm:grid-cols-2">
          <input value={draft.title} onChange={(e) => set('title', e.target.value)} placeholder="職稱" maxLength={50} className={inputClass} />
          <input value={draft.mobile} onChange={(e) => set('mobile', e.target.value)} inputMode="tel" maxLength={20} className={inputClass}
            placeholder={guest?.mobile_masked ? `聯絡手機（目前 ${guest.mobile_masked}，不改請留空）` : '聯絡手機'} />
        </div>
      )}
      <textarea value={draft.note} onChange={(e) => set('note', e.target.value)} placeholder="備註（選填）" maxLength={500} rows={2} className={inputClass} />

      {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-red-700">{error}</p>}
      <button type="submit" disabled={isSubmitting} className="w-full rounded-2xl py-3.5 text-lg font-black text-white disabled:opacity-50"
        style={{ background: accent }}>
        {isSubmitting ? '送出中…' : isPublic ? '送出報名' : '送出回覆'}
      </button>
    </form>
  );
}
