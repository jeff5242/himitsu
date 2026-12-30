// 出席名單的純函式：命名、person 聚合、三來源統計（AC-12 的計算核心）
import type { Attendee, AttendeeCategory } from './types';

// guest_name／guest_org 優先：會員列的 guest_org＝跟所屬法人不同的單位（rename_attendee 寫入）
export function attendeeName(attendee: Attendee): string {
  return attendee.guest_name ?? attendee.identities?.persons.name ?? '（未命名）';
}

export function attendeeAffiliation(attendee: Attendee): string | null {
  if (attendee.guest_org) return attendee.guest_org;
  if (attendee.identities?.legal_entities) {
    const title = attendee.identities.title ? `·${attendee.identities.title}` : '';
    return `${attendee.identities.legal_entities.name}${title}`;
  }
  return null;
}

/** 職稱：名單上填的優先，其次會員身分的職稱；沒有回空字串 */
export function attendeeTitle(attendee: Attendee): string {
  return attendee.guest_title?.trim() || attendee.identities?.title?.trim() || '';
}

/** 單位名稱（不含職稱）：名單上填的優先，其次所屬法人；沒有回空字串 */
export function attendeeOrgName(attendee: Attendee): string {
  return attendee.guest_org?.trim() || attendee.identities?.legal_entities?.name || '';
}

/** 桌次畫面的「序號＋姓名」，例：#12 李蒼郎（序號同名單、匯出檔） */
export function seqName(attendee: Attendee): string {
  return `#${attendee.seq_no} ${attendeeName(attendee)}`;
}

/** 唱名名單的唸法順序：單位 → 職稱 → 姓名（空白的略過） */
export function rollCallParts(attendee: Attendee): string[] {
  return [attendeeOrgName(attendee), attendeeTitle(attendee), attendeeName(attendee)]
    .filter((part) => part.length > 0);
}

/** 桌次畫面名字旁的補充：「職稱・單位」（空白的略過，都沒有回空字串） */
export function titleAndOrg(attendee: Attendee): string {
  return [attendeeTitle(attendee), attendeeOrgName(attendee)].filter((part) => part.length > 0).join('・');
}

/** 名單編輯表單的姓名、單位欄預設值：會員列帶會員資料 */
export function editableNameOrg(attendee: Attendee): { name: string; org: string } {
  return {
    name: attendeeName(attendee),
    org: attendee.guest_org ?? attendee.identities?.legal_entities?.name ?? attendee.identities?.persons.affiliation ?? '',
  };
}

/** 非會員列的類別標籤：來賓（含身分標籤）／現場報名；會員回 null（改顯示身分種類） */
export function categoryLabel(attendee: Attendee): string | null {
  if (attendee.category === 'member') return null;
  if (attendee.category === 'walkin') return '現場報名';
  return attendee.guest_tag ? `來賓·${attendee.guest_tag}` : '來賓';
}

/** 身分（guest_tag）只對來賓列有意義：會員列顯示會籍種類、現場報名固定顯示「現場報名」 */
export function canEditGuestTag(attendee: Attendee): boolean {
  return attendee.category === 'guest' && !attendee.identities;
}

/** 名單上來賓已用過的身分，用得多的排前面（編輯時的下拉建議，避免打錯字多出一種身分） */
export function guestTagOptions(attendees: Attendee[]): string[] {
  const counts = new Map<string, number>();
  for (const attendee of attendees) {
    const tag = attendee.guest_tag?.trim();
    if (tag && canEditGuestTag(attendee)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'))
    .map(([tag]) => tag);
}

export interface PersonGroup {
  /** person id 或（來賓）attendee id */
  key: string;
  name: string;
  mobile: string | null;
  attendees: Attendee[];
}

/** 報到卡聚合：同一自然人的多個身分列合成一張卡（雙身分一鍵全領的基礎） */
export function groupByPerson(attendees: Attendee[]): PersonGroup[] {
  const groups = new Map<string, PersonGroup>();
  for (const attendee of attendees) {
    if (attendee.removed_at) continue;
    const person = attendee.identities?.persons;
    const key = person ? `p:${person.id}` : `a:${attendee.id}`;
    const existing = groups.get(key);
    if (existing) {
      groups.set(key, { ...existing, attendees: [...existing.attendees, attendee] });
    } else {
      groups.set(key, {
        key,
        name: attendeeName(attendee),
        mobile: person?.mobile ?? null,
        attendees: [attendee],
      });
    }
  }
  return [...groups.values()];
}

export interface AttendanceStats {
  byCategory: Record<AttendeeCategory, { total: number; checkedIn: number }>;
  total: number;
  checkedIn: number;
}

/** 三來源各自小計＋單一總數（AC-12：總數必等於小計之和） */
export function attendanceStats(attendees: Attendee[]): AttendanceStats {
  const byCategory: AttendanceStats['byCategory'] = {
    member: { total: 0, checkedIn: 0 },
    guest: { total: 0, checkedIn: 0 },
    walkin: { total: 0, checkedIn: 0 },
  };
  for (const attendee of attendees) {
    if (attendee.removed_at) continue;
    const bucket = byCategory[attendee.category];
    bucket.total += 1;
    if (attendee.checked_in_at) bucket.checkedIn += 1;
  }
  const total = byCategory.member.total + byCategory.guest.total + byCategory.walkin.total;
  const checkedIn =
    byCategory.member.checkedIn + byCategory.guest.checkedIn + byCategory.walkin.checkedIn;
  return { byCategory, total, checkedIn };
}
