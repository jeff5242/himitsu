import { useMemo, useState } from 'react';
import ShareButtons from './ShareButtons';
import { attendeeAffiliation, attendeeName } from '../../lib/attendee';
import { matchesAttendeeQuery, RSVP_LABELS, RSVP_PENDING_LABEL } from '../../lib/attendeeSearch';
import { formatTaipeiDateTime, inviteMessage, inviteUrl, rsvpSummary } from '../../lib/invitation';
import { liffInviteUrl } from '../../lib/liff';
import type { Attendee, OrgEvent } from '../../lib/types';

type Filter = 'all' | 'pending' | 'attending' | 'declined';

interface InvitationGuestListProps {
  event: OrgEvent;
  attendees: Attendee[];
  isEnabled: boolean;
  liffId?: string | null;
}

const BADGE: Record<Filter, string> = {
  all: '', pending: 'bg-stone-100 text-stone-600', attending: 'bg-green-50 text-green-700', declined: 'bg-red-50 text-red-700',
};

function statusOf(a: Attendee): Exclude<Filter, 'all'> {
  return a.rsvp_status ?? 'pending';
}

/** 每位來賓的專屬連結＋回覆進度 */
export default function InvitationGuestList({ event, attendees, isEnabled, liffId }: InvitationGuestListProps) {
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const active = useMemo(() => attendees.filter((a) => !a.removed_at), [attendees]);
  const summary = rsvpSummary(active);
  const visible = active.filter((a) => (filter === 'all' || statusOf(a) === filter) && matchesAttendeeQuery(a, query));
  const origin = window.location.origin;

  const chip = (key: Filter, label: string, count: number) => (
    <button key={key} type="button" onClick={() => setFilter(key)} aria-pressed={filter === key}
      className={`rounded-full border px-3 py-1 text-sm ${filter === key ? 'border-amber-600 bg-amber-600 font-bold text-white' : 'border-stone-300 hover:bg-stone-100'}`}>
      {label} {count}
    </button>
  );

  return (
    <section className="space-y-3 rounded-lg bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-2 font-bold">回覆進度</h3>
        {chip('all', '全部', summary.total)}
        {chip('pending', RSVP_PENDING_LABEL, summary.pending)}
        {chip('attending', RSVP_LABELS.attending, summary.attending)}
        {chip('declined', RSVP_LABELS.declined, summary.declined)}
        <span className="text-sm text-stone-500">出席座位（含攜伴）{summary.attendingSeats} 位</span>
      </div>
      {!isEnabled && (
        <p className="rounded bg-amber-50 px-3 py-2 text-sm text-amber-800">邀請卡尚未開放：貴賓打開連結會看到「邀請尚未開放」。請先在上方勾選「開放邀請連結」並儲存。</p>
      )}
      <input value={query} onChange={(e) => setQuery(e.target.value)} aria-label="搜尋邀請名單"
        placeholder="搜尋姓名／單位／手機／桌號…" className="w-full rounded border border-stone-300 px-3 py-2 text-sm" />
      <ul className="divide-y divide-stone-100">
        {visible.map((a) => {
          const status = statusOf(a);
          const name = attendeeName(a);
          const url = a.invite_token ? inviteUrl(origin, a.invite_token) : '';
          return (
            <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <span className="w-10 text-stone-400">#{a.seq_no}</span>
              <span className="font-bold">{name}</span>
              {attendeeAffiliation(a) && <span className="text-stone-500">{attendeeAffiliation(a)}</span>}
              <span className={`rounded-full px-2 py-0.5 text-xs ${BADGE[status]}`}>
                {status === 'pending' ? RSVP_PENDING_LABEL : RSVP_LABELS[status]}
              </span>
              {status === 'attending' && (a.companions ?? 0) > 0 && <span className="text-xs text-sky-700">攜伴 {a.companions}</span>}
              {status === 'attending' && a.diet && <span className="text-xs text-stone-500">{a.diet}</span>}
              {status === 'attending' && a.needs_shuttle && <span className="text-xs text-violet-700">🚌 接駁</span>}
              {a.rsvp_at && <span className="text-xs text-stone-400">{formatTaipeiDateTime(a.rsvp_at)}</span>}
              {a.rsvp_note && <span className="text-xs text-stone-500">「{a.rsvp_note}」</span>}
              {a.line_user_id && (
                <span className="rounded-full bg-green-50 px-2 py-0.5 text-xs text-green-700" title={a.line_display_name ?? undefined}>
                  {a.line_is_friend ? 'LINE 好友' : 'LINE 已登入'}
                </span>
              )}
              <span className="ml-auto">
                {url && <ShareButtons isCompact url={url} subject={`邀請函：${event.name}`} message={inviteMessage(event.name, url, name)}
                  lineMessage={liffId && a.invite_token ? inviteMessage(event.name, liffInviteUrl(liffId, a.invite_token), name) : undefined} />}
              </span>
            </li>
          );
        })}
      </ul>
      {visible.length === 0 && <p className="py-4 text-center text-sm text-stone-400">沒有符合的來賓。</p>}
    </section>
  );
}
