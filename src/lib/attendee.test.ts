import { describe, expect, test } from 'vitest';
import { attendanceStats, attendeeAffiliation, attendeeName, categoryLabel, editableNameOrg, groupByPerson, rollCallParts, seqName, titleAndOrg, canEditGuestTag, guestTagOptions } from './attendee';
import type { Attendee } from './types';

function makeAttendee(overrides: Partial<Attendee>): Attendee {
  return {
    id: crypto.randomUUID(),
    event_id: 'e1',
    seq_no: 1,
    identity_id: null,
    guest_name: null,
    guest_org: null,
    guest_tag: null,
    category: 'member',
    table_no: null,
    source: 'import',
    checked_in_at: null,
    removed_at: null,
    identities: null,
    ...overrides,
  };
}

function memberIdentity(personId: string, name: string): Attendee['identities'] {
  return {
    id: crypto.randomUUID(),
    kind: 'individual_member',
    title: null,
    persons: { id: personId, name, mobile: '0911' },
    legal_entities: null,
    memberships: [],
  };
}

describe('groupByPerson（AC-9 雙身分聚合）', () => {
  test('merges two attendee rows of the same person into one card', () => {
    // Arrange：洪柏聲型——同一 person 兩個身分
    const rows = [
      makeAttendee({ seq_no: 1, identity_id: 'i1', identities: memberIdentity('p1', '洪柏聲') }),
      makeAttendee({ seq_no: 2, identity_id: 'i2', identities: memberIdentity('p1', '洪柏聲') }),
      makeAttendee({ seq_no: 3, category: 'guest', guest_name: '王來賓' }),
    ];

    // Act
    const groups = groupByPerson(rows);

    // Assert
    expect(groups).toHaveLength(2);
    const hong = groups.find((g) => g.name === '洪柏聲');
    expect(hong?.attendees).toHaveLength(2);
  });

  test('excludes removed attendees from cards', () => {
    const rows = [
      makeAttendee({ seq_no: 1, category: 'guest', guest_name: 'A', removed_at: '2026-09-06' }),
      makeAttendee({ seq_no: 2, category: 'guest', guest_name: 'B' }),
    ];
    expect(groupByPerson(rows)).toHaveLength(1);
  });
});

describe('attendanceStats（AC-12 三來源一個總數）', () => {
  test('total always equals the sum of the three category subtotals', () => {
    const rows = [
      makeAttendee({ identity_id: 'i1', identities: memberIdentity('p1', '甲'), checked_in_at: 't' }),
      makeAttendee({ identity_id: 'i2', identities: memberIdentity('p2', '乙') }),
      makeAttendee({ category: 'guest', guest_name: '丙', checked_in_at: 't' }),
      makeAttendee({ category: 'walkin', guest_name: '丁', checked_in_at: 't' }),
      makeAttendee({ category: 'member', identity_id: 'i3', identities: memberIdentity('p3', '戊'), removed_at: 't' }),
    ];

    const stats = attendanceStats(rows);

    expect(stats.total).toBe(4); // 除名者不計
    expect(stats.checkedIn).toBe(3);
    expect(stats.byCategory.member.checkedIn + stats.byCategory.guest.checkedIn + stats.byCategory.walkin.checkedIn)
      .toBe(stats.checkedIn);
    expect(stats.byCategory.member.total + stats.byCategory.guest.total + stats.byCategory.walkin.total)
      .toBe(stats.total);
  });
});

describe('categoryLabel', () => {
  test('shows the guest tag after 來賓 when present', () => {
    expect(categoryLabel(makeAttendee({ category: 'guest', guest_name: '王小明', guest_tag: '貴賓' }))).toBe('來賓·貴賓');
  });

  test('falls back to 來賓 / 現場報名 without a tag', () => {
    expect(categoryLabel(makeAttendee({ category: 'guest', guest_name: '甲' }))).toBe('來賓');
    expect(categoryLabel(makeAttendee({ category: 'walkin', guest_name: '乙' }))).toBe('現場報名');
  });

  test('returns null for members (they show their identity kind instead)', () => {
    expect(categoryLabel(makeAttendee({ category: 'member', identity_id: 'i1' }))).toBeNull();
  });
});

describe('rollCallParts（唱名順序：單位 → 職稱 → 姓名）', () => {
  test('guest: org, title, name in that order', () => {
    const a = makeAttendee({ category: 'guest', guest_name: '王大明', guest_org: '米屋智農', guest_title: '董事長' });
    expect(rollCallParts(a)).toEqual(['米屋智農', '董事長', '王大明']);
  });

  test('skips empty title and org', () => {
    expect(rollCallParts(makeAttendee({ category: 'guest', guest_name: '陳主任' }))).toEqual(['陳主任']);
    expect(rollCallParts(makeAttendee({ category: 'guest', guest_name: '甲', guest_org: '二林鎮', guest_title: ' ' })))
      .toEqual(['二林鎮', '甲']);
  });

  test('member representative: identity title and legal entity name, not the combined affiliation', () => {
    const identities = { ...memberIdentity('p1', '林代表')!, title: '總經理', legal_entities: { name: '彰化農產' } };
    expect(rollCallParts(makeAttendee({ identity_id: 'i1', identities }))).toEqual(['彰化農產', '總經理', '林代表']);
  });

  test('guest_title overrides the member identity title', () => {
    const identities = { ...memberIdentity('p1', '林代表')!, title: '總經理', legal_entities: { name: '彰化農產' } };
    expect(rollCallParts(makeAttendee({ identity_id: 'i1', identities, guest_title: '理事長' })))
      .toEqual(['彰化農產', '理事長', '林代表']);
  });
});

describe('titleAndOrg（桌次畫面：職稱・單位）', () => {
  test('guest: title then org', () => {
    expect(titleAndOrg(makeAttendee({ category: 'guest', guest_name: '粘緯豐', guest_org: '尚禾科技', guest_title: '總經理' })))
      .toBe('總經理・尚禾科技');
  });

  test('skips empty parts and returns empty text when both are missing', () => {
    expect(titleAndOrg(makeAttendee({ category: 'guest', guest_name: '甲', guest_org: '真慶行' }))).toBe('真慶行');
    expect(titleAndOrg(makeAttendee({ category: 'guest', guest_name: '乙' }))).toBe('');
  });

  test('member representative uses identity title and legal entity name', () => {
    const identities = { ...memberIdentity('p1', '林代表')!, title: '總經理', legal_entities: { name: '彰化農產' } };
    expect(titleAndOrg(makeAttendee({ identity_id: 'i1', identities }))).toBe('總經理・彰化農產');
  });
});

describe('名單上的會員姓名、單位', () => {
  const memberRow = (overrides: Partial<Attendee> = {}) => makeAttendee({
    identity_id: 'i1',
    identities: { ...memberIdentity('p1', '林代表')!, title: '總經理', legal_entities: { name: '彰化農產' } },
    ...overrides,
  });

  test('without overrides, member name and affiliation come from the member record', () => {
    expect(attendeeName(memberRow())).toBe('林代表');
    expect(attendeeAffiliation(memberRow())).toBe('彰化農產·總經理');
  });

  test('guest_name / guest_org on a member row override the member record', () => {
    const a = memberRow({ guest_name: '林大代表', guest_org: '彰化農產股份有限公司' });
    expect(attendeeName(a)).toBe('林大代表');
    expect(attendeeAffiliation(a)).toBe('彰化農產股份有限公司');
    expect(rollCallParts(a)).toEqual(['彰化農產股份有限公司', '總經理', '林大代表']);
  });

  test('editableNameOrg: member row prefills member name, entity name, else person affiliation', () => {
    expect(editableNameOrg(memberRow())).toEqual({ name: '林代表', org: '彰化農產' });
    const individual = makeAttendee({
      identity_id: 'i2',
      identities: { ...memberIdentity('p2', '張會員')!, persons: { id: 'p2', name: '張會員', mobile: null, affiliation: '芳苑鄉' } },
    });
    expect(editableNameOrg(individual)).toEqual({ name: '張會員', org: '芳苑鄉' });
    expect(editableNameOrg(memberRow({ guest_org: '彰化農產二廠' })).org).toBe('彰化農產二廠');
  });
});

describe('seqName（桌次畫面：序號＋姓名）', () => {
  test('puts the serial number before the name', () => {
    expect(seqName(makeAttendee({ category: 'guest', guest_name: '李蒼郎', seq_no: 12 }))).toBe('#12 李蒼郎');
  });
});

describe('canEditGuestTag（名單編輯可改身分）', () => {
  test('guest rows can edit 身分', () => {
    expect(canEditGuestTag(makeAttendee({ category: 'guest', guest_name: '甲', guest_tag: '貴賓' }))).toBe(true);
  });

  test('member and walk-in rows show a fixed label, so 身分 is not editable', () => {
    expect(canEditGuestTag(makeAttendee({ identity_id: 'i1', identities: memberIdentity('p1', '林代表') }))).toBe(false);
    expect(canEditGuestTag(makeAttendee({ category: 'walkin', guest_name: '乙' }))).toBe(false);
  });
});

describe('guestTagOptions（身分下拉建議）', () => {
  test('distinct non-empty 身分 of guest rows, most used first', () => {
    const rows = [
      makeAttendee({ category: 'guest', guest_name: 'a', guest_tag: '農政機構' }),
      makeAttendee({ category: 'guest', guest_name: 'b', guest_tag: '貴賓' }),
      makeAttendee({ category: 'guest', guest_name: 'c', guest_tag: '貴賓' }),
      makeAttendee({ category: 'guest', guest_name: 'd', guest_tag: null }),
    ];
    expect(guestTagOptions(rows)).toEqual(['貴賓', '農政機構']);
  });
});
