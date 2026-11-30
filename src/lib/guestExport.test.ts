import { describe, expect, test } from 'vitest';
import { buildGuestCsv, exportFileName, isAbsent } from './guestExport';
import { parseGuestCsv } from './guestCsv';
import type { Attendee } from './types';

const a = (overrides: Partial<Attendee>): Attendee => ({
  id: 'a1', event_id: 'e1', seq_no: 1, identity_id: null, guest_name: '王董', guest_org: '米屋智農', guest_tag: '貴賓',
  category: 'guest', table_no: 3, source: 'import', checked_in_at: null, removed_at: null, identities: null,
  guest_title: '董事長', guest_mobile: '0912345678', diet: '素', companions: 1, roll_call: true, needs_shuttle: true,
  note: '坐輪椅', rsvp_status: 'attending', ...overrides,
});

describe('buildGuestCsv', () => {
  test('starts with BOM, uses CRLF, sorts by 序號 and marks list status', () => {
    const csv = buildGuestCsv([a({ seq_no: 2, guest_name: '李總', removed_at: '2026-11-30T00:00:00Z' }), a({})]);
    expect(csv.startsWith('﻿序號,姓名,任職單位')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[1]).toBe('1,王董,米屋智農,貴賓,董事長,0912345678,素,1,是,是,3,坐輪椅,出席名單,出席,,');
    expect(lines[2].startsWith('2,李總,')).toBe(true);
    expect(lines[2]).toContain(',已除名,');
  });

  test('quotes commas, quotes and newlines; guards formulas', () => {
    const csv = buildGuestCsv([a({ note: '要, "靠走道"\n近出口', guest_name: '=HYPERLINK("x")' })]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"要, ""靠走道""\n近出口"');
  });

  test('round-trips through the importer as overwrite rows', () => {
    const { rows, errors } = parseGuestCsv(buildGuestCsv([a({ note: '=先到', guest_mobile: '+886912345678' })]).slice(1));
    expect(errors).toEqual([]);
    expect(rows[0]).toMatchObject({ seqNo: 1, name: '王董', org: '米屋智農', tag: '貴賓', title: '董事長', diet: '素',
      companions: 1, rollCall: true, needsShuttle: true, tableNo: 3, note: '=先到' });
  });
});

test('absent = removed or declined', () => {
  expect([isAbsent(a({})), isAbsent(a({ rsvp_status: 'declined' })), isAbsent(a({ removed_at: 'x' }))]).toEqual([false, true, true]);
});

test('file name uses Taipei date and strips illegal characters', () => {
  expect(exportFileName('旺年會/2027', new Date('2026-11-30T17:00:00Z'))).toBe('旺年會_2027-名單-20261201.csv');
});
