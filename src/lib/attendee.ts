// 出席名單的純函式：命名、person 聚合、三來源統計（AC-12 的計算核心）
import type { Attendee, AttendeeCategory } from './types';

// 會員列的 guest_name／guest_org＝名單上改過的姓名、單位（只影響這場活動，會員資料不變），優先顯示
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

/** 唱名名單的唸法順序：單位 → 職稱 → 姓名（空白的略過）。職稱以名單上填的優先，其次會員身分的職稱 */
export function rollCallParts(attendee: Attendee): string[] {
  const title = attendee.guest_title?.trim() || attendee.identities?.title?.trim() || '';
  const org = attendee.guest_org?.trim() || attendee.identities?.legal_entities?.name || '';
  return [org, title, attendeeName(attendee)].filter((part) => part.length > 0);
}

/** 名單編輯表單的姓名、單位欄預設值：會員列沒改過時帶會員資料 */
export function editableNameOrg(attendee: Attendee): { name: string; org: string } {
  return {
    name: attendeeName(attendee),
    org: attendee.guest_org ?? attendee.identities?.legal_entities?.name ?? '',
  };
}

/**
 * 名單上改姓名、單位要寫入的欄位。來賓列直接存；會員列只存跟會員資料不同的部分
 * （相同或空白＝null，回到顯示會員資料），所以會員資料之後更正也會跟著顯示。
 */
export function nameOrgPatch(attendee: Attendee, name: string, org: string): { guest_name: string | null; guest_org: string | null } {
  const trimmedName = name.trim();
  const trimmedOrg = org.trim();
  if (!attendee.identities) return { guest_name: trimmedName, guest_org: trimmedOrg || null };
  return {
    guest_name: trimmedName === attendee.identities.persons.name ? null : trimmedName,
    guest_org: trimmedOrg === '' || trimmedOrg === attendee.identities.legal_entities?.name ? null : trimmedOrg,
  };
}

/** 非會員列的類別標籤：來賓（含身分標籤）／現場報名；會員回 null（改顯示身分種類） */
export function categoryLabel(attendee: Attendee): string | null {
  if (attendee.category === 'member') return null;
  if (attendee.category === 'walkin') return '現場報名';
  return attendee.guest_tag ? `來賓·${attendee.guest_tag}` : '來賓';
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
