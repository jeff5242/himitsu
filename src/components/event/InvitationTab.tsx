import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import InvitationCardEditor from '../invitation/InvitationCardEditor';
import type { CardDraft } from '../invitation/InvitationCardEditor';
import InvitationGuestList from '../invitation/InvitationGuestList';
import RegistrationReview from '../invitation/RegistrationReview';
import type { Registration } from '../invitation/RegistrationReview';
import ShareButtons from '../invitation/ShareButtons';
import { inviteMessage, inviteUrl } from '../../lib/invitation';
import { liffInviteUrl } from '../../lib/liff';
import type { InvitationCard } from '../../lib/invitation';
import type { Attendee, Organization, OrgEvent } from '../../lib/types';

interface InvitationTabProps {
  org: Organization;
  event: OrgEvent;
  attendees: Attendee[];
  canWrite: boolean;
  onChanged: () => Promise<void>;
}

const DEFAULT_ACCENT = '#b45309';

/** 邀請卡分頁：編輯卡片、公開報名連結、每位來賓專屬連結與回覆進度、確認公開報名 */
export default function InvitationTab({ org, event, attendees, canWrite, onChanged }: InvitationTabProps) {
  const [card, setCard] = useState<InvitationCard | null>(null);
  const [registrations, setRegistrations] = useState<Registration[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const accent = typeof org.theme?.primary_color === 'string' ? org.theme.primary_color : DEFAULT_ACCENT;

  const load = useCallback(async () => {
    const [{ data: cardRow }, { data: regRows }] = await Promise.all([
      supabase.from('event_invitations').select('*').eq('event_id', event.id).maybeSingle(),
      supabase.from('event_registrations').select('*').eq('event_id', event.id).order('created_at'),
    ]);
    setCard((cardRow as InvitationCard | null) ?? null);
    setRegistrations((regRows as Registration[] | null) ?? []);
    setIsLoaded(true);
  }, [event.id]);

  useEffect(() => { void load(); }, [load]);

  const save = async (draft: CardDraft): Promise<string | null> => {
    const { data, error } = await supabase.from('event_invitations')
      .upsert({ ...draft, event_id: event.id, org_id: org.id, updated_at: new Date().toISOString() }, { onConflict: 'event_id' })
      .select();
    if (error || !data?.length) return '儲存失敗（需要活動編輯權限）';
    setCard(data[0] as InvitationCard);
    return null;
  };

  const reloadAll = async () => { await Promise.all([load(), onChanged()]); };

  if (!isLoaded) return <p className="text-stone-400">邀請卡載入中…</p>;
  const publicUrl = card ? inviteUrl(window.location.origin, card.public_token) : null;
  const publicLineUrl = card?.liff_id ? liffInviteUrl(card.liff_id, card.public_token) : null;

  return (
    <div className="space-y-4">
      <InvitationCardEditor org={org} event={event} card={card} canWrite={canWrite} accent={accent} onSave={save} />
      {card?.is_enabled && card.is_public_open && publicUrl && (
        <section className="flex flex-wrap items-center gap-3 rounded-lg border border-sky-200 bg-sky-50 p-4">
          <div className="min-w-0 flex-1">
            <h3 className="font-bold text-sky-900">公開報名連結</h3>
            <p className="truncate text-sm text-sky-800">{publicUrl}</p>
            {publicLineUrl && <p className="truncate text-sm text-green-800">LINE 登入版：{publicLineUrl}</p>}
            <p className="text-xs text-sky-700">適合貼在群組或公告。報名的人會進下方「待確認」，確認後才加入名單。</p>
          </div>
          <ShareButtons url={publicUrl} subject={`報名邀請：${event.name}`} message={inviteMessage(event.name, publicUrl)}
            lineMessage={publicLineUrl ? inviteMessage(event.name, publicLineUrl) : undefined} />
        </section>
      )}
      <InvitationGuestList event={event} attendees={attendees} isEnabled={!!card?.is_enabled} liffId={card?.liff_id} />
      {(card?.is_public_open || registrations.length > 0) && (
        <RegistrationReview registrations={registrations} canWrite={canWrite} onChanged={reloadAll} />
      )}
    </div>
  );
}
