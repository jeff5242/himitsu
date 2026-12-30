// 現場投影頁（給來賓看的找桌螢幕）的搜尋：姓名部分符合，或序號完全相同（可帶 #）
import { attendeeName } from './attendee';
import type { Attendee } from './types';

export function matchesScreenQuery(attendee: Attendee, query: string): boolean {
  const keyword = query.trim();
  if (keyword === '') return false;
  const seq = keyword.replace(/^#/, '');
  if (/^\d+$/.test(seq)) return String(attendee.seq_no) === seq;
  return attendeeName(attendee).includes(keyword);
}
