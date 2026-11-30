import type { ReactNode } from 'react';
import { attendeeAffiliation, attendeeName, categoryLabel } from '../../lib/attendee';
import { RSVP_LABELS } from '../../lib/attendeeSearch';
import { KIND_LABELS, STATUS_LABELS } from '../../lib/labels';
import { isVegetarian } from '../../lib/seats';
import type { Attendee } from '../../lib/types';

export interface AttendeeRowActions {
  onToggleRollCall: (attendee: Attendee) => Promise<void>;
  onToggleShuttle: (attendee: Attendee) => Promise<void>;
  onRemove: (attendee: Attendee) => Promise<void>;
  onRestore: (attendee: Attendee) => Promise<void>;
  onEdit: (attendee: Attendee) => void;
}

interface AttendeeRowProps {
  attendee: Attendee;
  canWrite: boolean;
  actions: AttendeeRowActions;
  /** 展開的編輯表單 */
  children?: ReactNode;
}

const chip = 'text-xs rounded-full border px-2 py-0.5';

function Toggle({ isOn, label, onLabel, offLabel, onClick, onClass }: {
  isOn: boolean; label: string; onLabel: string; offLabel: string; onClick: () => void; onClass: string;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={isOn} aria-label={label}
      className={`rounded border px-2 py-1 ${isOn ? onClass : 'border-stone-200 text-stone-400 hover:bg-stone-50'}`}>
      {isOn ? onLabel : offLabel}
    </button>
  );
}

/** 名單一列：出席名單與不出席名單共用（不出席多顯示原因與「恢復」） */
export default function AttendeeRow({ attendee: a, canWrite, actions, children }: AttendeeRowProps) {
  const name = attendeeName(a);
  const isRemoved = !!a.removed_at;
  const isDeclined = a.rsvp_status === 'declined';
  const membership = a.identities?.memberships[0];

  return (
    <div className={`p-3 flex flex-wrap items-center gap-3 ${isRemoved ? 'bg-stone-50 text-stone-500' : ''}`}>
      <span className="font-mono text-stone-400 w-12">#{a.seq_no}</span>
      <span className="font-bold">{name}</span>
      {a.identities && (
        <span className={`${chip} border-transparent bg-stone-100 text-stone-500`}>
          {KIND_LABELS[a.identities.kind]}{membership && `｜${membership.member_no}·${STATUS_LABELS[membership.status]}`}
        </span>
      )}
      {categoryLabel(a) && <span className={`${chip} bg-blue-50 border-blue-200 text-blue-700`}>{categoryLabel(a)}</span>}
      {attendeeAffiliation(a) && <span className="text-stone-500">{attendeeAffiliation(a)}</span>}
      {a.guest_title && <span className="text-stone-500">{a.guest_title}</span>}
      {a.diet && (
        <span className={`${chip} ${isVegetarian(a.diet) ? 'bg-green-50 border-green-300 text-green-700' : 'bg-stone-50 border-stone-200 text-stone-500'}`}>
          {a.diet}
        </span>
      )}
      {(a.companions ?? 0) > 0 && <span className={`${chip} bg-sky-50 border-sky-200 text-sky-700`}>攜伴 {a.companions}</span>}
      {a.needs_shuttle && <span className={`${chip} bg-violet-50 border-violet-200 text-violet-700`}>🚌 接駁</span>}
      {isRemoved && <span className={`${chip} bg-stone-200 border-stone-300 text-stone-600`}>已除名</span>}
      {a.rsvp_status && (
        <span className={`${chip} ${isDeclined ? 'border-red-200 bg-red-50 text-red-700' : 'border-green-200 bg-green-50 text-green-700'}`}>
          {isDeclined ? '回覆不克出席' : RSVP_LABELS[a.rsvp_status]}
        </span>
      )}
      {a.table_no !== null && !isRemoved && (
        <span className={`${chip} bg-amber-50 border-amber-200 text-amber-700`}>
          桌 {a.table_no}{isDeclined ? '（保留中）' : ''}
        </span>
      )}
      {a.note && <span className="text-xs text-stone-500" title="備註">📝 {a.note}</span>}

      {canWrite ? (
        <span className="ml-auto flex items-center gap-2">
          {!isRemoved && !isDeclined && (
            <>
              <Toggle isOn={!!a.roll_call} label={`${name} 唱名`} onLabel="★ 唱名" offLabel="☆ 唱名"
                onClass="border-amber-400 bg-amber-50 font-bold text-amber-800" onClick={() => void actions.onToggleRollCall(a)} />
              <Toggle isOn={!!a.needs_shuttle} label={`${name} 接駁`} onLabel="🚌 接駁" offLabel="接駁"
                onClass="border-violet-400 bg-violet-50 font-bold text-violet-800" onClick={() => void actions.onToggleShuttle(a)} />
            </>
          )}
          {!isRemoved && (
            <button type="button" onClick={() => actions.onEdit(a)} className="rounded border border-stone-300 px-2 py-1 hover:bg-stone-100">編輯</button>
          )}
          {(isRemoved || isDeclined) && (
            <button type="button" onClick={() => void actions.onRestore(a)} aria-label={`${name} 恢復`}
              className="rounded border border-green-300 px-2 py-1 text-green-700 hover:bg-green-50">恢復</button>
          )}
          {!isRemoved && (
            <button type="button" onClick={() => void actions.onRemove(a)} aria-label={`${name} 除名`}
              className="rounded border border-red-200 px-2 py-1 text-red-600 hover:bg-red-50">
              {isDeclined ? '除名（釋出座位）' : '除名'}
            </button>
          )}
        </span>
      ) : a.roll_call ? <span className="ml-auto text-xs font-bold text-amber-700">★ 唱名</span> : null}
      {children}
    </div>
  );
}
