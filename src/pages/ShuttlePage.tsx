import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useOrg } from '../hooks/useOrg';
import { attendeeAffiliation, attendeeName } from '../lib/attendee';
import { isAbsent } from '../lib/guestExport';
import { seatsOf } from '../lib/seats';
import type { Attendee, OrgEvent } from '../lib/types';

const ATTENDEE_SELECT =
  '*, identities(id, kind, title, persons(id, name, mobile), legal_entities(name), memberships(id, member_no, status))';
const REFRESH_MS = 15_000;

/** 接駁名單：名單上勾「需接駁」且仍出席的人，依序號排，可列印給司機或接駁人員 */
export default function ShuttlePage() {
  const { slug, eventId } = useParams();
  const { org, isLoading } = useOrg(slug);
  const [event, setEvent] = useState<OrgEvent | null>(null);
  const [rows, setRows] = useState<Attendee[]>([]);

  const reload = useCallback(async () => {
    if (!org || !eventId) return;
    const [{ data: eventRow }, { data }] = await Promise.all([
      supabase.from('events').select('*').eq('id', eventId).maybeSingle(),
      supabase.from('event_attendees').select(ATTENDEE_SELECT).eq('event_id', eventId).eq('needs_shuttle', true).order('seq_no'),
    ]);
    if (eventRow) setEvent(eventRow as OrgEvent);
    if (data) setRows(data as Attendee[]);
  }, [org, eventId]);

  useEffect(() => {
    void reload();
    const timer = setInterval(() => void reload(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);

  const riders = useMemo(() => rows.filter((a) => !isAbsent(a)), [rows]);
  const dropped = rows.length - riders.length;
  const totalSeats = riders.reduce((sum, a) => sum + seatsOf(a), 0);
  const checkedIn = riders.filter((a) => a.checked_in_at).length;

  if (isLoading || !org) return <main className="min-h-screen bg-white" />;

  return (
    <main className="min-h-screen bg-white px-6 py-6 text-stone-800">
      <header className="mb-4 flex flex-wrap items-end gap-4">
        <div>
          <Link to={`/o/${org.slug}/events/${eventId}`} className="text-sm text-stone-400 hover:text-stone-600 print:hidden">← 返回活動</Link>
          <p className="text-stone-500">{event?.name ?? ''}</p>
          <h1 className="text-3xl font-black">🚌 接駁名單</h1>
        </div>
        <p className="text-lg tabular-nums">
          共 <b>{riders.length}</b> 人、含攜伴 <b>{totalSeats}</b> 位；已報到 {checkedIn} 人
        </p>
        <button type="button" onClick={() => window.print()}
          className="ml-auto rounded border border-stone-300 px-3 py-2 text-sm hover:bg-stone-100 print:hidden">🖨 列印</button>
      </header>
      {riders.length === 0 && <p className="py-16 text-center text-stone-400">名單上還沒有人勾「需接駁」。</p>}
      {riders.length > 0 && (
        <table className="w-full text-sm">
          <thead className="border-b-2 border-stone-300 text-left text-stone-500">
            <tr><th className="py-2 pr-3">序號</th><th className="pr-3">姓名</th><th className="pr-3">單位／職稱</th><th className="pr-3">手機</th>
              <th className="pr-3">人數</th><th className="pr-3">桌號</th><th className="pr-3">報到</th><th>備註</th></tr>
          </thead>
          <tbody>
            {riders.map((a) => (
              <tr key={a.id} className="border-b border-stone-100 align-top">
                <td className="py-2 pr-3 font-mono text-stone-400">#{a.seq_no}</td>
                <td className="pr-3 font-bold">{attendeeName(a)}</td>
                <td className="pr-3 text-stone-600">{[attendeeAffiliation(a), a.guest_title].filter(Boolean).join('・')}</td>
                <td className="pr-3 tabular-nums">{a.guest_mobile ?? a.identities?.persons.mobile ?? ''}</td>
                <td className="pr-3 tabular-nums">{seatsOf(a)}{(a.companions ?? 0) > 0 && <span className="text-stone-400">（攜伴 {a.companions}）</span>}</td>
                <td className="pr-3">{a.table_no ?? ''}</td>
                <td className="pr-3">{a.checked_in_at ? '✓' : ''}</td>
                <td className="text-stone-600">{a.note ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {dropped > 0 && <p className="mt-4 text-xs text-stone-400">另有 {dropped} 位勾了接駁但已不出席，未列入。</p>}
      <p className="mt-6 text-xs text-stone-400 print:hidden">名單每 15 秒自動更新。到「名單」分頁按「接駁」可以加入或取消。</p>
    </main>
  );
}
