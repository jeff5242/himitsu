import { describe, expect, test } from 'vitest';
import { matchesScreenQuery } from './tableScreen';
import type { Attendee } from './types';

const attendee = { seq_no: 52, guest_name: '李蒼郎', identities: null } as unknown as Attendee;

describe('matchesScreenQuery（現場投影頁找桌）', () => {
  test('matches part of the name', () => {
    expect(matchesScreenQuery(attendee, '蒼郎')).toBe(true);
  });

  test('matches the serial number with or without #', () => {
    expect(matchesScreenQuery(attendee, '#52')).toBe(true);
    expect(matchesScreenQuery(attendee, '52')).toBe(true);
  });

  test('serial number must match exactly, and empty query matches nobody', () => {
    expect(matchesScreenQuery(attendee, '5')).toBe(false);
    expect(matchesScreenQuery(attendee, '#521')).toBe(false);
    expect(matchesScreenQuery(attendee, '  ')).toBe(false);
  });
});
