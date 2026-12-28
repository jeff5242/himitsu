// 桌次「安排入座」選人：關鍵字沿用名單搜尋（姓名、單位、職稱、手機、身分、序號…），結果過多時只列前幾筆
import { matchesAttendeeQuery } from './attendeeSearch';
import type { Attendee } from './types';

/** 一次最多列出幾位，避免幾百人的名單讓卡片拉得太長 */
export const MAX_SEAT_OPTIONS = 30;

export interface SeatOptions {
  shown: Attendee[];
  /** 符合但沒有列出的人數 */
  hidden: number;
}

export function seatOptions(candidates: Attendee[], query: string, limit = MAX_SEAT_OPTIONS): SeatOptions {
  const matched = candidates.filter((attendee) => matchesAttendeeQuery(attendee, query));
  return { shown: matched.slice(0, limit), hidden: Math.max(0, matched.length - limit) };
}
