import { describe, expect, it } from 'vitest';
import { isResetConfirmed, resetErrorMessage, resetSummaryLines } from './eventReset';

describe('resetSummaryLines', () => {
  it('lists only the items that have records', () => {
    const lines = resetSummaryLines({ status: 'open', checkins: 3, pickups: 0, called: 1, greetings: 0, walkins: 2 });
    expect(lines).toEqual(['報到 3 位', '唱名標記 1 位', '現場報名 2 位（會除名）']);
  });

  it('returns an empty list when nothing was tested', () => {
    expect(resetSummaryLines({ status: 'closed', checkins: 0, pickups: 0, called: 0, greetings: 0, walkins: 0 })).toEqual([]);
  });
});

describe('isResetConfirmed', () => {
  it('accepts the exact event name with surrounding spaces', () => {
    expect(isResetConfirmed('  2027 旺年會 ', '2027 旺年會')).toBe(true);
  });

  it('rejects a different or empty name', () => {
    expect(isResetConfirmed('2027 忘年會', '2027 旺年會')).toBe(false);
    expect(isResetConfirmed('   ', '   ')).toBe(false);
  });
});

describe('resetErrorMessage', () => {
  it('explains a permission refusal', () => {
    expect(resetErrorMessage('forbidden')).toContain('負責人和秘書長');
  });

  it('falls back to the raw error', () => {
    expect(resetErrorMessage('boom')).toBe('重設失敗：boom');
  });
});
