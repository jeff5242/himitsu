import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { supabase } from '../../lib/supabase';
import GuestImportCard from './GuestImportCard';
import ImportByCategoryCard from './ImportByCategoryCard';
import GuestDetailEditor from './GuestDetailEditor';
import { guestTagOptions } from '../../lib/attendee';
import AttendeeRow from './AttendeeRow';
import type { AttendeeRowActions } from './AttendeeRow';
import { buildGuestCsv, exportFileName, isAbsent } from '../../lib/guestExport';
import { ATTENDEE_SEARCH_PLACEHOLDER, matchesAttendeeQuery } from '../../lib/attendeeSearch';
import { useOrgFeatures } from '../../hooks/useOrgFeatures';
import { STATUS_LABELS } from '../../lib/labels';
import type { Attendee, MembershipStatus, Organization, OrgEvent } from '../../lib/types';

interface RosterTabProps {
  org: Organization;
  event: OrgEvent;
  attendees: Attendee[];
  canWrite: boolean;
  onChanged: () => Promise<void>;
}

const IMPORTABLE_STATUSES: MembershipStatus[] = ['active', 'renewal_due', 'honorary', 'permanent'];

/** 名單分頁：會員匯入＋來賓＋出席／不出席兩個頁籤（除名＝不出席，可恢復；序號終身制） */
export default function RosterTab({ org, event, attendees, canWrite, onChanged }: RosterTabProps) {
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const features = useOrgFeatures(org.id);

  const [view, setView] = useState<'present' | 'absent'>('present');
  const present = useMemo(() => attendees.filter((a) => !isAbsent(a)), [attendees]);
  const absent = useMemo(() => attendees.filter(isAbsent), [attendees]);
  const visible = useMemo(
    () => (view === 'present' ? present : absent).filter((a) => matchesAttendeeQuery(a, query)),
    [view, present, absent, query],
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const tagOptions = useMemo(() => guestTagOptions(attendees), [attendees]);

  const update = async (attendee: Attendee, patch: Partial<Attendee>, failLabel: string) => {
    const { data, error } = await supabase.from('event_attendees').update(patch).eq('id', attendee.id).select();
    if (error || !data?.length) setNotice(`${failLabel}${error ? `：${error.message}` : '（權限不足）'}`);
    else { setNotice(null); await onChanged(); }
  };

  const actions: AttendeeRowActions = {
    onToggleRollCall: (a) => update(a, { roll_call: !a.roll_call }, '唱名設定被拒'),
    onToggleShuttle: (a) => update(a, { needs_shuttle: !a.needs_shuttle }, '接駁設定被拒'),
    onRemove: (a) => update(a, { removed_at: new Date().toISOString() }, '除名被拒'),
    // 恢復：移回出席名單；回覆過不克出席的改回未回覆。原桌坐滿時 DB 會擋，請先改桌號
    onRestore: (a) => update(a, { removed_at: null, ...(a.rsvp_status === 'declined' ? { rsvp_status: null } : {}) }, '恢復被拒'),
    onEdit: (a) => setEditingId(editingId === a.id ? null : a.id),
  };

  const exportCsv = () => {
    const url = URL.createObjectURL(new Blob([buildGuestCsv(attendees)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = exportFileName(event.name);
    link.click();
    URL.revokeObjectURL(url);
  };

  const tabClass = (isActive: boolean) =>
    `rounded px-3 py-1.5 text-sm ${isActive ? 'bg-stone-800 font-bold text-white' : 'border border-stone-300 hover:bg-stone-100'}`;

  return (
    <div className="space-y-4">
      {canWrite && event.status !== 'closed' && (
        <div className="grid gap-3 sm:grid-cols-2">
          {features.members && <ImportMembersCard org={org} event={event} attendees={attendees} onDone={onChanged} />}
          {features.members && <ImportByCategoryCard org={org} event={event} onDone={onChanged} />}
          <AddGuestCard org={org} event={event} onDone={onChanged} />
          <PickupItemsCard org={org} event={event} />
          <GuestImportCard org={org} event={event} attendees={attendees} onDone={onChanged} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setView('present')} aria-pressed={view === 'present'} className={tabClass(view === 'present')}>
          出席名單 {present.length}
        </button>
        <button type="button" onClick={() => setView('absent')} aria-pressed={view === 'absent'} className={tabClass(view === 'absent')}>
          不出席 {absent.length}
        </button>
        <input value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder={ATTENDEE_SEARCH_PLACEHOLDER} aria-label="搜尋名單"
          className="flex-1 min-w-56 rounded border border-stone-300 px-3 py-2 text-sm" />
        <button type="button" onClick={exportCsv} className="rounded border border-stone-300 px-3 py-2 text-sm hover:bg-stone-100">
          ⬇ 匯出名單 CSV
        </button>
      </div>
      {view === 'absent' && (
        <p className="text-xs text-stone-500">不出席＝按了「除名」或在邀請卡回覆「不克出席」的人。回覆不克出席的人先保留桌次，按「除名」才釋出座位；按「恢復」移回出席名單。</p>
      )}

      {notice && (
        <p className="rounded bg-red-50 border border-red-200 text-red-700 text-sm px-3 py-2">{notice}</p>
      )}

      <section className="bg-white rounded-xl shadow divide-y divide-stone-100 text-sm">
        {visible.length === 0 && <p className="p-4 text-stone-400">沒有符合的名單。</p>}
        {visible.map((attendee) => (
          <AttendeeRow key={attendee.id} attendee={attendee} canWrite={canWrite} actions={actions}>
            {editingId === attendee.id && (
              <GuestDetailEditor attendee={attendee} tagOptions={tagOptions}
                onDone={async (error) => {
                  if (error) { setNotice(error); return; }
                  setNotice(null);
                  setEditingId(null);
                  await onChanged();
                }} />
            )}
          </AttendeeRow>
        ))}
      </section>
    </div>
  );
}

function ImportMembersCard({
  org, event, attendees, onDone,
}: { org: Organization; event: OrgEvent; attendees: Attendee[]; onDone: () => Promise<void> }) {
  const [statuses, setStatuses] = useState<MembershipStatus[]>(['active', 'honorary', 'permanent']);
  const [message, setMessage] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);

  const toggle = (status: MembershipStatus) => {
    setStatuses(statuses.includes(status)
      ? statuses.filter((s) => s !== status)
      : [...statuses, status]);
  };

  const handleImport = async () => {
    setIsImporting(true);
    setMessage(null);
    try {
      const { data: memberships, error } = await supabase
        .from('memberships')
        .select('identity_id, status')
        .eq('org_id', org.id)
        .in('status', statuses);
      if (error) { setMessage(`讀取會員失敗：${error.message}`); return; }

      const existing = new Set(
        attendees.filter((a) => !a.removed_at && a.identity_id).map((a) => a.identity_id),
      );
      const rows = [...new Set((memberships ?? []).map((m) => m.identity_id))]
        .filter((identityId) => !existing.has(identityId))
        .map((identityId) => ({
          org_id: org.id, event_id: event.id, identity_id: identityId,
          category: 'member', source: 'import',
        }));
      if (rows.length === 0) { setMessage('沒有可新增的會員（都已在名單上）'); return; }

      const { error: insertError } = await supabase.from('event_attendees').insert(rows);
      if (insertError) { setMessage(`匯入被拒：${insertError.message}`); return; }
      setMessage(`已匯入 ${rows.length} 人`);
      await onDone();
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <section className="bg-white rounded-xl shadow p-4 space-y-2 text-sm">
      <h3 className="font-bold">依會籍狀態匯入</h3>
      <p className="text-xs text-stone-500">只匯入有會籍（會員編號）的會員；農民、貴賓請用「依人員分類匯入」。</p>
      <div className="flex flex-wrap gap-2">
        {IMPORTABLE_STATUSES.map((status) => (
          <label key={status} className="inline-flex items-center gap-1">
            <input type="checkbox" checked={statuses.includes(status)} onChange={() => toggle(status)} />
            {STATUS_LABELS[status]}
          </label>
        ))}
      </div>
      <button onClick={() => void handleImport()} disabled={isImporting || statuses.length === 0}
        className="rounded bg-amber-600 px-4 py-2 font-bold text-white hover:bg-amber-700 disabled:opacity-40">
        {isImporting ? '匯入中…' : '匯入名單'}
      </button>
      {message && <p className="text-stone-600">{message}</p>}
    </section>
  );
}

function PickupItemsCard({ org, event }: { org: Organization; event: OrgEvent }) {
  const [items, setItems] = useState<{ id: string; key: string; label: string }[]>([]);
  const [label, setLabel] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const reload = async () => {
    const { data } = await supabase
      .from('pickup_items').select('id, key, label').eq('event_id', event.id).order('sort');
    setItems(data ?? []);
  };

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event.id]);

  const addItem = async (formEvent: FormEvent) => {
    formEvent.preventDefault();
    const key = `p${Date.now().toString(36)}`;
    const { error } = await supabase.from('pickup_items').insert({
      org_id: org.id, event_id: event.id, key, label: label.trim(), sort: items.length,
    });
    if (error) { setMessage(`新增失敗：${error.message}`); return; }
    setMessage(null);
    setLabel('');
    await reload();
  };

  const removeItem = async (id: string) => {
    const { error } = await supabase.from('pickup_items').delete().eq('id', id);
    if (error) setMessage(`刪除失敗：${error.message}`);
    else await reload();
  };

  return (
    <section className="bg-white rounded-xl shadow p-4 space-y-2 text-sm">
      <h3 className="font-bold">領取項目（報到台發放用）</h3>
      <div className="flex flex-wrap gap-2">
        {items.length === 0 && <span className="text-stone-400">尚未定義——例如：名牌、禮品、選票</span>}
        {items.map((item) => (
          <span key={item.id} className="inline-flex items-center gap-1 rounded-full border border-stone-200 bg-stone-50 px-2.5 py-1">
            {item.label}
            <button onClick={() => void removeItem(item.id)} className="text-stone-400 hover:text-red-600">×</button>
          </span>
        ))}
      </div>
      <form onSubmit={addItem} className="flex gap-2">
        <input required value={label} onChange={(e) => setLabel(e.target.value)} placeholder="項目名稱"
          className="flex-1 rounded border border-stone-300 px-3 py-2" />
        <button type="submit" className="rounded border border-stone-300 px-3 py-2 hover:bg-stone-100">新增</button>
      </form>
      {message && <p className="text-red-600">{message}</p>}
    </section>
  );
}

function AddGuestCard({
  org, event, onDone,
}: { org: Organization; event: OrgEvent; onDone: () => Promise<void> }) {
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [title, setTitle] = useState('');
  const [mobile, setMobile] = useState('');
  const [diet, setDiet] = useState('');
  const [companions, setCompanions] = useState(0);
  const [rollCall, setRollCall] = useState(false);
  const [needsShuttle, setNeedsShuttle] = useState(false);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const handleSubmit = async (formEvent: FormEvent) => {
    formEvent.preventDefault();
    const { error } = await supabase.from('event_attendees').insert({
      org_id: org.id, event_id: event.id, category: 'guest', source: 'manual',
      guest_name: name.trim(), guest_org: company.trim() || null,
      guest_title: title.trim() || null, guest_mobile: mobile.trim() || null,
      diet: diet || null, companions, roll_call: rollCall, needs_shuttle: needsShuttle, note: note.trim() || null,
    });
    if (error) { setMessage(`新增被拒：${error.message}`); return; }
    setMessage(null);
    setName(''); setCompany(''); setTitle(''); setMobile(''); setDiet(''); setCompanions(0); setRollCall(false);
    setNeedsShuttle(false); setNote('');
    await onDone();
  };

  return (
    <section className="bg-white rounded-xl shadow p-4 space-y-2 text-sm sm:col-span-2">
      <h3 className="font-bold">加來賓</h3>
      <form onSubmit={handleSubmit} className="flex flex-wrap gap-2">
        <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="姓名"
          className="flex-1 min-w-28 rounded border border-stone-300 px-3 py-2" />
        <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="任職單位（選填）"
          className="flex-1 min-w-28 rounded border border-stone-300 px-3 py-2" />
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="職稱（選填）"
          className="flex-1 min-w-24 rounded border border-stone-300 px-3 py-2" />
        <input value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder="聯絡手機（選填）"
          className="flex-1 min-w-28 rounded border border-stone-300 px-3 py-2" />
        <select value={diet} onChange={(e) => setDiet(e.target.value)} aria-label="葷素"
          className="rounded border border-stone-300 px-2 py-2">
          <option value="">葷素（未填）</option>
          <option value="葷">葷</option>
          <option value="素">素</option>
          <option value="蛋奶素">蛋奶素</option>
        </select>
        <label className="inline-flex items-center gap-1">攜伴
          <input type="number" min={0} max={20} value={companions} aria-label="攜伴人數"
            onChange={(e) => setCompanions(Math.max(0, Math.min(20, Number(e.target.value) || 0)))}
            className="w-16 rounded border border-stone-300 px-2 py-2" />人
        </label>
        <label className="inline-flex items-center gap-1">
          <input type="checkbox" checked={rollCall} onChange={(e) => setRollCall(e.target.checked)} />唱名
        </label>
        <label className="inline-flex items-center gap-1">
          <input type="checkbox" checked={needsShuttle} onChange={(e) => setNeedsShuttle(e.target.checked)} />需接駁
        </label>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="備註（選填）" maxLength={500}
          className="flex-1 min-w-40 rounded border border-stone-300 px-3 py-2" />
        <button type="submit" className="rounded bg-amber-600 px-4 py-2 font-bold text-white hover:bg-amber-700">
          新增
        </button>
      </form>
      {message && <p className="text-red-600">{message}</p>}
    </section>
  );
}
