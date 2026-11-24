import { describe, expect, test } from 'vitest';
import {
  formatTaipeiDateTime, fromTaipeiInput, invitationErrorMessage, inviteMessage, inviteUrl, isHttpsUrl,
  lineShareUrl, mailtoUrl, mapSearchUrl, rsvpSummary, toTaipeiInput,
} from './invitation';
import type { Attendee } from './types';

let seq = 0;
const a = (overrides: Partial<Attendee>): Attendee => {
  seq += 1;
  return {
    id: `a${seq}`, event_id: 'e1', seq_no: seq, identity_id: null, guest_name: `來賓${seq}`, guest_org: null,
    guest_tag: null, category: 'guest', table_no: 1, source: 'import', checked_in_at: null, removed_at: null,
    identities: null, ...overrides,
  };
};

describe('links and share text', () => {
  test('personal link uses /i/<token>', () => {
    expect(inviteUrl('https://himitsu.milkidea.com', 'tok-1')).toBe('https://himitsu.milkidea.com/i/tok-1');
  });

  test('message greets the guest by name when given', () => {
    expect(inviteMessage('旺年會', 'https://x/i/1', '王董')).toBe(
      '王董 您好：\n誠摯邀請您參加「旺年會」。\n請點以下連結查看邀請卡並回覆是否出席：\nhttps://x/i/1');
    expect(inviteMessage('旺年會', 'https://x/i/1').startsWith('誠摯邀請')).toBe(true);
  });

  test('LINE and mail links encode Chinese and newlines', () => {
    expect(lineShareUrl('你好\nhttps://x')).toBe('https://line.me/R/msg/text/?%E4%BD%A0%E5%A5%BD%0Ahttps%3A%2F%2Fx');
    expect(mailtoUrl('邀請', 'a b')).toBe('mailto:?subject=%E9%82%80%E8%AB%8B&body=a%20b');
  });

  test('map search falls back to venue text; only https urls are accepted', () => {
    expect(mapSearchUrl('尚將美食會館')).toContain('query=%E5%B0%9A');
    expect([isHttpsUrl('https://a.b/c.jpg'), isHttpsUrl('http://a.b'), isHttpsUrl('javascript:alert(1)')])
      .toEqual([true, false, false]);
  });
});

describe('rsvpSummary', () => {
  test('counts replies and seats of attending guests, ignoring removed rows', () => {
    const rows = [
      a({ rsvp_status: 'attending', companions: 2 }),
      a({ rsvp_status: 'attending' }),
      a({ rsvp_status: 'declined', companions: 3 }),
      a({}),
      a({ rsvp_status: 'attending', removed_at: '2026-12-01T00:00:00Z' }),
    ];
    expect(rsvpSummary(rows)).toEqual({ total: 4, attending: 2, declined: 1, pending: 1, attendingSeats: 4 });
  });
});

describe('Taipei time', () => {
  test('round-trips datetime-local values as Taipei time regardless of machine zone', () => {
    expect(fromTaipeiInput('2026-12-31T18:00')).toBe('2026-12-31T10:00:00.000Z');
    expect(toTaipeiInput('2026-12-31T10:00:00.000Z')).toBe('2026-12-31T18:00');
    expect(toTaipeiInput('2026-12-31T16:30:00.000Z')).toBe('2027-01-01T00:30');
    expect([fromTaipeiInput(''), toTaipeiInput(null)]).toEqual([null, '']);
  });

  test('formats event time with weekday', () => {
    expect(formatTaipeiDateTime('2027-01-08T03:30:00.000Z')).toBe('2027/1/8（五）11:30');
  });
});

test('unknown error codes fall back to a generic message', () => {
  expect(invitationErrorMessage('table_full')).toContain('坐滿');
  expect(invitationErrorMessage('weird')).toBe('送出失敗，請稍後再試。');
});
