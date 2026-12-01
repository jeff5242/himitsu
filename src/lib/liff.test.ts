import { describe, expect, test, vi } from 'vitest';
import { isValidLiffId, liffInviteUrl, LOGIN_ATTEMPT_KEY, loginRedirectUri, startLineLogin, tokenFromLiffState } from './liff';
import type { LiffLike } from './liff';

const memoryStorage = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); }, map };
};
const location = { origin: 'https://himitsu.milkidea.com', pathname: '/line/tok-1' };
const fakeLiff = (overrides: Partial<LiffLike> = {}): LiffLike => ({
  init: vi.fn(async () => {}), isLoggedIn: () => true, login: vi.fn(),
  getProfile: async () => ({ userId: 'U0123456789abcdef0123456789abcdef', displayName: '王董' }),
  getFriendship: async () => ({ friendFlag: true }), ...overrides,
});

describe('LIFF helpers', () => {
  test('validates LIFF IDs and builds deep links', () => {
    expect([isValidLiffId('2001234567-AbCdEfGh'), isValidLiffId('[待填]'), isValidLiffId('abc')]).toEqual([true, false, false]);
    expect(liffInviteUrl('2001234567-AbCdEfGh', 'tok-1')).toBe('https://liff.line.me/2001234567-AbCdEfGh/tok-1');
  });

  test('reads the token from liff.state, with or without extra query', () => {
    expect(tokenFromLiffState('?liff.state=%2Ftok-1')).toBe('tok-1');
    expect(tokenFromLiffState('?liff.state=%2Ftok-1%3Fa%3D1')).toBe('tok-1');
    expect(tokenFromLiffState('?foo=1')).toBeNull();
  });

  test('redirect URI keeps only origin + pathname (no code/state query)', () => {
    expect(loginRedirectUri({ origin: 'https://x', pathname: '/line/tok' })).toBe('https://x/line/tok');
  });
});

describe('startLineLogin', () => {
  test('logged in: returns profile and friendship, clears the loop flag', async () => {
    const storage = memoryStorage();
    storage.setItem(LOGIN_ATTEMPT_KEY, '1');
    const result = await startLineLogin(fakeLiff(), 'id', storage, location);
    expect(result).toEqual({ status: 'ready', profile: { userId: 'U0123456789abcdef0123456789abcdef', displayName: '王董' }, isFriend: true });
    expect(storage.map.has(LOGIN_ATTEMPT_KEY)).toBe(false);
  });

  test('not logged in: redirects once with origin+pathname, then shows an error instead of looping', async () => {
    const storage = memoryStorage();
    const liff = fakeLiff({ isLoggedIn: () => false });
    expect(await startLineLogin(liff, 'id', storage, location)).toEqual({ status: 'redirecting' });
    expect(liff.login).toHaveBeenCalledWith({ redirectUri: 'https://himitsu.milkidea.com/line/tok-1' });
    const second = await startLineLogin(liff, 'id', storage, location);
    expect(second.status).toBe('error');
    expect(liff.login).toHaveBeenCalledTimes(1);
  });

  test('friendship unavailable does not block; init failure returns a readable error', async () => {
    const noFriendship = await startLineLogin(fakeLiff({ getFriendship: async () => { throw new Error('x'); } }), 'id', memoryStorage(), location);
    expect(noFriendship).toMatchObject({ status: 'ready', isFriend: null });
    const broken = await startLineLogin(fakeLiff({ init: async () => { throw new Error('bad id'); } }), 'id', memoryStorage(), location);
    expect(broken).toMatchObject({ status: 'error' });
  });
});
