// 桌次「安排入座」選人：關鍵字沿用名單搜尋（姓名、單位、職稱、手機、身分、序號…），結果過多時只列前幾筆；
// 身分篩選沿用貴賓報到畫面的身分（來賓看身分標籤、會員看身分種類、現場報名固定）
import { matchesAttendeeQuery } from './attendeeSearch';
import { vipTagOf } from './vip';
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

export interface TagCount {
  key: string;
  total: number;
}

/** 各身分的人數，多的排前面；同數依名稱排，順序才不會每次重新整理都跳動 */
export function tagCounts(attendees: Attendee[]): TagCount[] {
  const counts = new Map<string, number>();
  for (const attendee of attendees) {
    const tag = vipTagOf(attendee);
    counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([key, total]) => ({ key, total }))
    .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key, 'zh-Hant'));
}

/** tag 省略＝全部 */
export function filterByTag(attendees: Attendee[], tag: string | undefined): Attendee[] {
  return tag === undefined ? attendees : attendees.filter((attendee) => vipTagOf(attendee) === tag);
}
