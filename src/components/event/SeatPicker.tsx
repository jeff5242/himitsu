import { useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { attendeeName, titleAndOrg } from '../../lib/attendee';
import { seatsOf } from '../../lib/seats';
import { seatOptions } from '../../lib/seatPicker';
import { vipTagOf } from '../../lib/vip';
import type { Attendee } from '../../lib/types';

interface SeatPickerProps {
  tableNo: number;
  /** 未排桌的人 */
  candidates: Attendee[];
  /** 這桌還剩幾個座位 */
  freeSeats: number;
  onPick: (attendeeId: string) => void;
}

/** 安排入座：輸入關鍵字找人（姓名／單位／職稱／手機…），每位顯示身分、職稱與單位；坐不下的人不能選 */
export default function SeatPicker({ tableNo, candidates, freeSeats, onPick }: SeatPickerProps) {
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const { shown, hidden } = useMemo(() => seatOptions(candidates, query), [candidates, query]);
  const fits = (attendee: Attendee): boolean => seatsOf(attendee) <= freeSeats;

  const pick = (attendee: Attendee) => {
    if (!fits(attendee)) return;
    onPick(attendee.id);
    setQuery('');
    setIsOpen(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') setIsOpen(false);
    if (e.key === 'Enter') {
      const first = shown.find(fits);
      if (first) pick(first);
    }
  };

  return (
    <div>
      <input
        value={query}
        onChange={(e) => { setQuery(e.target.value); setIsOpen(true); }}
        onFocus={() => setIsOpen(true)}
        onBlur={() => setIsOpen(false)}
        onKeyDown={onKeyDown}
        placeholder="＋ 安排入座（輸入姓名／單位／職稱）"
        aria-label={`桌 ${tableNo} 安排入座`}
        className="w-full rounded border border-stone-300 px-2 py-1.5 text-sm"
      />
      {isOpen && (
        <ul role="listbox" aria-label={`桌 ${tableNo} 可安排的來賓`}
          className="mt-1 max-h-64 overflow-y-auto rounded border border-stone-200 bg-white text-sm shadow-sm">
          {shown.length === 0 && <li className="px-2 py-2 text-stone-400">找不到符合的未排桌來賓</li>}
          {shown.map((attendee) => {
            const detail = titleAndOrg(attendee);
            const companions = attendee.companions ?? 0;
            const canFit = fits(attendee);
            return (
              <li key={attendee.id} role="option" aria-selected={false} aria-disabled={!canFit}>
                <button type="button" disabled={!canFit}
                  // 用 mousedown 搶在輸入框 blur 收起清單之前選到
                  onMouseDown={(e) => { e.preventDefault(); pick(attendee); }}
                  className="w-full text-left px-2 py-1.5 hover:bg-amber-50 disabled:cursor-not-allowed disabled:text-stone-300 disabled:hover:bg-white">
                  <span className="text-stone-400 tabular-nums">#{attendee.seq_no}</span>{' '}
                  <span className="font-medium">{attendeeName(attendee)}</span>
                  {companions > 0 && <span className="text-stone-500">＋{companions}</span>}
                  <span className="ml-1.5 rounded-full border border-sky-200 bg-sky-50 px-1.5 text-xs text-sky-700">{vipTagOf(attendee)}</span>
                  {!canFit && <span className="ml-1 text-xs">（坐不下）</span>}
                  {detail && <span className="block text-xs text-stone-500 leading-snug">{detail}</span>}
                </button>
              </li>
            );
          })}
          {hidden > 0 && (
            <li className="px-2 py-1.5 text-xs text-stone-400 border-t border-stone-100">
              還有 {hidden} 人沒列出，請輸入關鍵字縮小範圍
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
