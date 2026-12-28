import { useMemo } from 'react';
import { attendeeName, titleAndOrg } from '../../lib/attendee';
import { filterByTag, tagCounts } from '../../lib/seatPicker';
import type { Attendee } from '../../lib/types';

interface UnassignedTagFilterProps {
  /** 未排桌的人 */
  unassigned: Attendee[];
  /** 選中的身分；undefined＝全部 */
  selected: string | undefined;
  onSelect: (tag: string | undefined) => void;
}

/** 一次最多列幾位，人多時請改用安排入座的關鍵字 */
const MAX_LISTED = 100;

/** 桌次頁上方的身分篩選：點一個身分，只列出這類未排桌的人，圓桌卡的「安排入座」也只找這類人。
 * 只有一種身分時也顯示（附說明），免得使用者以為功能壞掉 */
export default function UnassignedTagFilter({ unassigned, selected, onSelect }: UnassignedTagFilterProps) {
  const counts = useMemo(() => tagCounts(unassigned), [unassigned]);
  const listed = useMemo(() => filterByTag(unassigned, selected), [unassigned, selected]);
  const hasOneTag = counts.length <= 1;

  const pill = (isActive: boolean) =>
    `shrink-0 rounded-full border px-3 py-1 text-sm whitespace-nowrap ${isActive
      ? 'border-amber-600 bg-amber-600 font-bold text-white'
      : 'border-stone-300 bg-white text-stone-700 hover:border-amber-500'}`;

  return (
    <section aria-label="未排桌身分篩選" className="bg-white rounded-xl shadow p-3 space-y-2">
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        <span className="shrink-0 text-sm font-bold text-stone-500">未排桌身分</span>
        <button type="button" onClick={() => onSelect(undefined)} className={pill(selected === undefined)}>
          全部<span className="ml-1 tabular-nums opacity-80">{unassigned.length}</span>
        </button>
        {counts.map((c) => (
          <button key={c.key} type="button" onClick={() => onSelect(selected === c.key ? undefined : c.key)}
            className={pill(selected === c.key)}>
            {c.key}<span className="ml-1 tabular-nums opacity-80">{c.total}</span>
          </button>
        ))}
      </div>
      {hasOneTag && selected === undefined && (
        <p className="text-xs text-stone-500">
          {unassigned.length === 0
            ? '全部的人都排好桌了。'
            : '目前未排桌的人只有一種身分。在 Excel 的「身分」欄填單位屬性（例如農政機構）再匯入，就可以依身分篩選。'}
        </p>
      )}
      {selected !== undefined && (
        <div className="text-sm">
          <p className="text-stone-500">
            「{selected}」未排桌 {listed.length} 人。圓桌卡的「安排入座」現在只會找這類人；點「全部」取消篩選。
          </p>
          {listed.length === 0 && <p className="text-stone-400 mt-1">這類的人都排好桌了。</p>}
          <ul className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
            {listed.slice(0, MAX_LISTED).map((attendee) => (
              <li key={attendee.id} className="min-w-0">
                <span className="text-stone-400 tabular-nums">#{attendee.seq_no}</span>{' '}
                <span className="font-medium">{attendeeName(attendee)}</span>
                {(attendee.companions ?? 0) > 0 && <span className="text-stone-500">＋{attendee.companions}</span>}
                {titleAndOrg(attendee) && <span className="text-xs text-stone-500">　{titleAndOrg(attendee)}</span>}
              </li>
            ))}
          </ul>
          {listed.length > MAX_LISTED && (
            <p className="text-xs text-stone-400 mt-1">還有 {listed.length - MAX_LISTED} 人沒列出，請用「安排入座」輸入關鍵字。</p>
          )}
        </div>
      )}
    </section>
  );
}
