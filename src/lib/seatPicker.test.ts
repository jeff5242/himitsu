import { describe, expect, test } from 'vitest';
import { MAX_SEAT_OPTIONS, filterByTag, seatOptions, tagCounts } from './seatPicker';
import type { Attendee } from './types';

let seq = 0;
function guest(name: string, overrides: Partial<Attendee> = {}): Attendee {
  seq += 1;
  return {
    id: `a${seq}`, event_id: 'e1', seq_no: seq, identity_id: null,
    guest_name: name, guest_org: null, guest_tag: null, category: 'guest',
    table_no: null, source: 'import', checked_in_at: null, removed_at: null, identities: null,
    ...overrides,
  };
}

describe('seatOptions（安排入座選人）', () => {
  const people = [
    guest('粘緯豐', { guest_org: '尚禾科技管理顧問有限公司', guest_title: '總經理' }),
    guest('張奐雲', { guest_org: '社團法人台灣農業跨領域發展協會', guest_title: '秘書長', guest_mobile: '0912-345-678' }),
    guest('吳法子', { guest_org: '真慶行', guest_title: '執行長', guest_tag: '農政機構' }),
  ];
  const names = (query: string) => seatOptions(people, query).shown.map((a) => a.guest_name);

  test('lists everyone when the keyword is empty', () => {
    expect(names('')).toEqual(['粘緯豐', '張奐雲', '吳法子']);
  });

  test('finds people by 姓名, 單位, 職稱, 身分 and 手機', () => {
    expect(names('張')).toEqual(['張奐雲']);
    expect(names('尚禾')).toEqual(['粘緯豐']);
    expect(names('執行長')).toEqual(['吳法子']);
    expect(names('農政')).toEqual(['吳法子']);
    expect(names('678')).toEqual(['張奐雲']);
  });

  test('shows at most the limit and reports how many are hidden', () => {
    const crowd = Array.from({ length: MAX_SEAT_OPTIONS + 5 }, (_, i) => guest(`來賓${i}`));
    const result = seatOptions(crowd, '');
    expect(result.shown).toHaveLength(MAX_SEAT_OPTIONS);
    expect(result.hidden).toBe(5);
  });
});

describe('身分篩選（未排桌）', () => {
  const people = [
    guest('甲', { guest_tag: '農政機構' }),
    guest('乙', { guest_tag: '貴賓' }),
    guest('丙', { guest_tag: '農政機構' }),
    guest('丁'),
    guest('戊', { category: 'walkin' }),
  ];

  test('counts each 身分, most first; guests without a tag count as 來賓', () => {
    expect(tagCounts(people)).toEqual([
      { key: '農政機構', total: 2 },
      { key: '來賓', total: 1 },
      { key: '現場報名', total: 1 },
      { key: '貴賓', total: 1 },
    ]);
  });

  test('keeps only the chosen 身分, or everyone when none is chosen', () => {
    expect(filterByTag(people, '農政機構').map((a) => a.guest_name)).toEqual(['甲', '丙']);
    expect(filterByTag(people, undefined)).toHaveLength(5);
  });
});
