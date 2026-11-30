import { useState } from 'react';
import type { FormEvent } from 'react';
import InvitationCardView from './InvitationCardView';
import { fromTaipeiInput, isHttpsUrl, toTaipeiInput } from '../../lib/invitation';
import type { InvitationCard } from '../../lib/invitation';
import type { Organization, OrgEvent } from '../../lib/types';

export type CardDraft = Omit<InvitationCard, 'event_id' | 'org_id' | 'public_token'>;

interface InvitationCardEditorProps {
  org: Organization;
  event: OrgEvent;
  card: InvitationCard | null;
  canWrite: boolean;
  accent: string;
  onSave: (draft: CardDraft) => Promise<string | null>;
}

const inputClass = 'w-full rounded border border-stone-300 px-3 py-2 text-sm';
const EMPTY: CardDraft = {
  is_enabled: false, is_public_open: false, headline: null, greeting: null, hero_image_url: null,
  map_url: null, agenda: null, contact: null, deadline: null, show_table: false, line_oa_url: null,
};

function toDraft(card: InvitationCard | null): CardDraft {
  if (!card) return EMPTY;
  const { event_id: _e, org_id: _o, public_token: _t, ...rest } = card;
  return rest;
}

const blankToNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());

/** 邀請卡編輯（左）＋即時預覽（右） */
export default function InvitationCardEditor({ org, event, card, canWrite, accent, onSave }: InvitationCardEditorProps) {
  const [draft, setDraft] = useState<CardDraft>(() => toDraft(card));
  const [message, setMessage] = useState<{ isError: boolean; text: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const set = <K extends keyof CardDraft>(key: K, value: CardDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const text = (key: 'headline' | 'greeting' | 'hero_image_url' | 'map_url' | 'agenda' | 'contact' | 'line_oa_url') => ({
    value: draft[key] ?? '',
    onChange: (e: { target: { value: string } }) => set(key, e.target.value === '' ? null : e.target.value),
    disabled: !canWrite,
  });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    for (const [key, label] of [['hero_image_url', '主視覺圖片網址'], ['map_url', '地圖連結'], ['line_oa_url', 'LINE 官方帳號連結']] as const) {
      const value = draft[key];
      if (value && !isHttpsUrl(value)) { setMessage({ isError: true, text: `${label}必須是 https:// 開頭的網址` }); return; }
    }
    setIsSaving(true);
    const error = await onSave({
      ...draft,
      headline: blankToNull(draft.headline ?? ''), greeting: blankToNull(draft.greeting ?? ''),
      hero_image_url: blankToNull(draft.hero_image_url ?? ''), map_url: blankToNull(draft.map_url ?? ''),
      agenda: blankToNull(draft.agenda ?? ''), contact: blankToNull(draft.contact ?? ''),
      line_oa_url: blankToNull(draft.line_oa_url ?? ''),
    });
    setIsSaving(false);
    setMessage(error ? { isError: true, text: error } : { isError: false, text: '已儲存邀請卡' });
  };

  return (
    <section className="grid gap-4 lg:grid-cols-2">
      <form onSubmit={(e) => void save(e)} className="space-y-3 rounded-lg bg-white p-4 shadow-sm">
        <h3 className="font-bold">邀請卡內容</h3>
        <p className="text-xs text-stone-500">活動名稱、日期時間、地點沿用活動資料。</p>
        <label className="flex items-center gap-2 text-sm font-bold">
          <input type="checkbox" checked={draft.is_enabled} disabled={!canWrite} onChange={(e) => set('is_enabled', e.target.checked)} />
          開放邀請連結（關閉時，所有邀請連結都打不開）
        </label>
        <input {...text('headline')} placeholder="卡片標題（空白時用活動名稱）" maxLength={60} className={inputClass} />
        <textarea {...text('greeting')} placeholder="邀請文字，例：誠摯邀請您蒞臨……" maxLength={1000} rows={4} className={inputClass} />
        <input {...text('hero_image_url')} placeholder="主視覺圖片網址（https://…，選填）" className={inputClass} />
        <input {...text('map_url')} placeholder="地圖連結（https://…；空白時用地點自動搜尋）" className={inputClass} />
        <textarea {...text('agenda')} placeholder={'活動流程，一行一項，例：\n11:00 貴賓報到\n11:30 午宴開始'} maxLength={2000} rows={4} className={inputClass} />
        <input {...text('contact')} placeholder="聯絡窗口，例：煜軒 0912-345-678" maxLength={200} className={inputClass} />
        <input {...text('line_oa_url')} placeholder="LINE 官方帳號加好友連結（https://lin.ee/…，選填）" className={inputClass} />
        <label className="block text-sm">回覆截止（台灣時間，空白＝不截止）
          <input type="datetime-local" value={toTaipeiInput(draft.deadline)} disabled={!canWrite}
            onChange={(e) => set('deadline', fromTaipeiInput(e.target.value))} className={inputClass} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={draft.show_table} disabled={!canWrite} onChange={(e) => set('show_table', e.target.checked)} />
          讓貴賓在邀請卡上看到自己的桌號（桌次排定後再打開）
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={draft.is_public_open} disabled={!canWrite} onChange={(e) => set('is_public_open', e.target.checked)} />
          開放公開報名連結（任何拿到連結的人都能報名，報名後進「待確認」）
        </label>
        {message && <p className={`text-sm ${message.isError ? 'text-red-600' : 'text-green-700'}`}>{message.text}</p>}
        {canWrite && (
          <button type="submit" disabled={isSaving} className="rounded bg-amber-600 px-4 py-2 font-bold text-white disabled:opacity-50">
            {isSaving ? '儲存中…' : '儲存邀請卡'}
          </button>
        )}
      </form>
      <div className="space-y-2">
        <p className="text-sm text-stone-500">預覽（貴賓看到的樣子）</p>
        <div className="rounded-lg bg-amber-50 p-3">
          <InvitationCardView accent={accent}
            view={{ org: { name: org.name, logo_url: org.logo_url, theme: org.theme },
              event: { name: event.name, starts_at: event.starts_at, venue: event.venue }, card: draft }} />
        </div>
      </div>
    </section>
  );
}
