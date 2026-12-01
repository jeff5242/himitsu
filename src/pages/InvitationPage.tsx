import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import InvitationCardView from '../components/invitation/InvitationCardView';
import RsvpForm from '../components/invitation/RsvpForm';
import LineStatus from '../components/invitation/LineStatus';
import { useLineLogin } from '../hooks/useLineLogin';
import { LIFF_ENDPOINT_PATH, tokenFromLiffState } from '../lib/liff';
import type { RsvpDraft } from '../components/invitation/RsvpForm';
import { invitationErrorMessage } from '../lib/invitation';
import type { InvitationResult, InvitationView } from '../lib/invitation';

const DEFAULT_ACCENT = '#b45309';
type Done = { isAttending: boolean; companions: number } | null;

function accentOf(view: InvitationView | null): string {
  const color = view?.org.theme?.primary_color;
  return typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color) ? color : DEFAULT_ACCENT;
}

/**
 * 貴賓邀請卡與回覆頁（免登入）：/i/<專屬 token 或公開報名 token>
 * LINE Login 版：/line/<token>（LIFF endpoint；第一次打開是 /line?liff.state=/<token>）
 */
export default function InvitationPage() {
  const params = useParams();
  const location = useLocation();
  const isLineMode = location.pathname.startsWith(LIFF_ENDPOINT_PATH);
  const token = params.token ?? (isLineMode ? tokenFromLiffState(location.search) ?? undefined : undefined);
  const [view, setView] = useState<InvitationView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [done, setDone] = useState<Done>(null);
  const [isEditing, setIsEditing] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('get_invitation', { p_token: token });
    const result = data as InvitationResult | null;
    if (error || !result) { setLoadError(invitationErrorMessage('not_found')); return; }
    if (!result.ok) { setLoadError(invitationErrorMessage(result.error)); return; }
    setView(result);
  }, [token]);

  useEffect(() => { void load(); }, [load]);
  const line = useLineLogin(view, token, isLineMode);
  const lineProfile = line.status === 'ready' ? line : null;

  const submit = async (draft: RsvpDraft) => {
    if (!view || draft.isAttending === null) return;
    setIsSubmitting(true);
    setSubmitError(null);
    const common = { p_token: token, p_attending: draft.isAttending, p_companions: draft.companions,
      p_diet: draft.diet || null, p_mobile: draft.mobile || null, p_title: draft.title || null, p_note: draft.note || null,
      p_shuttle: draft.isAttending ? draft.needsShuttle : null };
    const { data, error } = view.kind === 'personal'
      ? await supabase.rpc('submit_rsvp', common)
      : await supabase.rpc('submit_registration', { ...common, p_name: draft.name, p_org: draft.org || null,
          p_line: lineProfile ? { user_id: lineProfile.profile.userId, name: lineProfile.profile.displayName, is_friend: lineProfile.isFriend } : null });
    setIsSubmitting(false);
    const result = data as { ok: boolean; error?: string } | null;
    if (error || !result?.ok) { setSubmitError(invitationErrorMessage(result?.error)); return; }
    setDone({ isAttending: draft.isAttending, companions: draft.isAttending ? draft.companions : 0 });
    setIsEditing(false);
    if (view.kind === 'personal') await load();
  };

  const accent = accentOf(view);
  if (loadError) {
    return <Shell><p className="rounded-3xl bg-white px-6 py-10 text-center text-lg text-stone-700 shadow">{loadError}</p></Shell>;
  }
  if (!view) return <Shell><p className="py-20 text-center text-stone-400">邀請卡載入中…</p></Shell>;

  const replied = view.guest?.rsvp_status;
  const showForm = !view.is_closed && !done && (isEditing || !replied);

  return (
    <Shell>
      <InvitationCardView view={view} accent={accent} />
      <LineStatus state={line} orgName={view.org.name} lineOaUrl={view.card.line_oa_url} />
      {view.guest?.table_no != null && (
        <p className="rounded-2xl bg-white px-6 py-4 text-center text-lg shadow ring-1 ring-stone-200">
          您的座位：<b className="text-2xl" style={{ color: accent }}>第 {view.guest.table_no} 桌</b>
        </p>
      )}
      {done && (
        <section className="rounded-3xl bg-white px-6 py-6 text-center shadow ring-1 ring-stone-200">
          <p className="text-2xl font-black" style={{ color: accent }}>🙏 感謝您的回覆</p>
          <p className="mt-2 text-stone-700">
            {done.isAttending ? `已登記出席${done.companions > 0 ? `，攜伴 ${done.companions} 位` : ''}。` : '已登記不克出席。'}
            {view.kind === 'public' && ' 主辦單位確認後會與您聯繫。'}
          </p>
          {view.kind === 'personal' && !view.is_closed && (
            <button type="button" onClick={() => { setDone(null); setIsEditing(true); }} className="mt-3 text-sm underline text-stone-500">修改回覆</button>
          )}
        </section>
      )}
      {!done && replied && !isEditing && (
        <section className="rounded-3xl bg-white px-6 py-6 text-center shadow ring-1 ring-stone-200">
          <p className="text-lg text-stone-700">
            您已回覆：<b>{replied === 'attending' ? `出席${(view.guest?.companions ?? 0) > 0 ? `（攜伴 ${view.guest?.companions} 位）` : ''}` : '不克出席'}</b>
          </p>
          {!view.is_closed && (
            <button type="button" onClick={() => setIsEditing(true)} className="mt-2 text-sm underline text-stone-500">修改回覆</button>
          )}
        </section>
      )}
      {view.is_closed && !done && (
        <p className="rounded-2xl bg-stone-100 px-6 py-4 text-center text-stone-600">{invitationErrorMessage('deadline_passed')}</p>
      )}
      {submitError && <p className="rounded-2xl bg-red-50 px-6 py-3 text-center text-red-700">{submitError}</p>}
      {showForm && (
        <RsvpForm key={`${isEditing ? 'edit' : 'new'}-${lineProfile?.profile.userId ?? ''}`} kind={view.kind} guest={view.guest} accent={accent}
          initialName={lineProfile?.profile.displayName}
          isSubmitting={isSubmitting} onSubmit={(draft) => void submit(draft)} />
      )}
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-screen bg-gradient-to-b from-amber-50 to-stone-100 px-4 py-6 text-stone-800">
      <div className="mx-auto max-w-2xl space-y-4">{children}</div>
    </main>
  );
}
