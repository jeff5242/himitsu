import { vipTagOf } from '../../lib/vip';
import type { Attendee } from '../../lib/types';

/** 桌次畫面用的身分膠囊（農政機構、貴賓…），跟貴賓報到畫面的身分分類一致 */
export default function TagChip({ attendee }: { attendee: Attendee }) {
  return (
    <span className="ml-1.5 inline-block rounded-full border border-sky-200 bg-sky-50 px-1.5 text-xs leading-5 text-sky-700 whitespace-nowrap">
      {vipTagOf(attendee)}
    </span>
  );
}
