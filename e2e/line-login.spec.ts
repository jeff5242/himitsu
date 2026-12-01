import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { guest, loginAs, mockSupabase } from './support/supabaseMock';
import type { MockState } from './support/supabaseMock';

// LINE Login 版邀請卡（L31）：用假的 window.liff 取代 LINE SDK，不連 LINE、不碰真後端

const base = (): MockState => ({ writes: [], attendees: [], greetings: [], submitted: [], rpcBodies: {} });
const LIFF_ID = '2001234567-AbCdEfGh';
const LINE_USER = 'U0123456789abcdef0123456789abcdef';

const VIEW = {
  ok: true, kind: 'personal', is_closed: false,
  org: { name: '米屋智農', logo_url: null, theme: {} },
  event: { name: '大橋稻米產區旺年會', starts_at: '2027-01-08T03:30:00.000Z', venue: '尚將美食會館' },
  card: { headline: null, greeting: '誠摯邀請', hero_image_url: null, map_url: null, agenda: null, contact: null,
    deadline: null, show_table: false, line_oa_url: 'https://lin.ee/miwu', liff_id: LIFF_ID },
  guest: { name: '王董', org: '米屋智農', title: null, mobile_masked: null, diet: null, companions: 0,
    rsvp_status: null, rsvp_note: null, table_no: null, line_linked: false },
};

async function fakeLiff(page: Page, options: { isLoggedIn: boolean; isFriend: boolean }) {
  await page.addInitScript(([userId, isLoggedIn, isFriend]) => {
    const w = window as unknown as Record<string, unknown>;
    w.__liffCalls = [];
    w.liff = {
      init: async (config: unknown) => { (w.__liffCalls as unknown[]).push(['init', config]); },
      isLoggedIn: () => isLoggedIn,
      login: (config: unknown) => { (w.__liffCalls as unknown[]).push(['login', config]); },
      getProfile: async () => ({ userId, displayName: '王董 Wang' }),
      getFriendship: async () => ({ friendFlag: isFriend }),
    };
  }, [LINE_USER, options.isLoggedIn, options.isFriend] as const);
}

test('專屬 LINE 連結：登入後記下 LINE 身分，未加好友時顯示加好友按鈕', async ({ page }) => {
  const state = { ...base(), invitationView: VIEW };
  await mockSupabase(page, state);
  await fakeLiff(page, { isLoggedIn: true, isFriend: false });
  await page.goto('/line/tok-wang');
  await expect(page.getByText('✓ 已用 LINE 登入')).toBeVisible();
  await expect(page.getByText('：王董 Wang')).toBeVisible();
  await expect(page.getByRole('link', { name: '加入 米屋智農 官方帳號好友' })).toHaveAttribute('href', 'https://lin.ee/miwu');
  await expect.poll(() => state.rpcBodies?.['/rest/v1/rpc/link_line']).toEqual([
    { p_token: 'tok-wang', p_line_user_id: LINE_USER, p_line_name: '王董 Wang', p_is_friend: false }]);
  const calls = await page.evaluate(() => (window as unknown as { __liffCalls: unknown[] }).__liffCalls);
  expect(calls).toEqual([['init', { liffId: LIFF_ID }]]);
});

test('LIFF 第一次打開（/line?liff.state=）：從 liff.state 取出公開報名 token，帶入 LINE 名稱並一起送出', async ({ page }) => {
  const state = { ...base(), invitationView: { ...VIEW, kind: 'public', guest: null } };
  await mockSupabase(page, state);
  await fakeLiff(page, { isLoggedIn: true, isFriend: true });
  await page.goto('/line?liff.state=%2Fpub-tok');
  await expect(page.getByText('您已是 米屋智農 LINE 官方帳號的好友。')).toBeVisible();
  await expect(page.getByPlaceholder('姓名（必填）')).toHaveValue('王董 Wang');
  await page.getByPlaceholder('手機（必填）').fill('0933444555');
  await page.getByRole('button', { name: '✓ 出席' }).click();
  await page.getByRole('button', { name: '送出報名' }).click();
  await expect(page.getByText('🙏 感謝您的回覆')).toBeVisible();
  expect(state.rpcBodies?.['/rest/v1/rpc/get_invitation']?.[0]).toEqual({ p_token: 'pub-tok' });
  expect(state.rpcBodies?.['/rest/v1/rpc/submit_registration']?.[0]).toMatchObject({
    p_token: 'pub-tok', p_name: '王董 Wang', p_line: { user_id: LINE_USER, name: '王董 Wang', is_friend: true } });
});

test('尚未登入：只跳一次 LINE 登入，回跳網址不帶 query；回來還沒登入就顯示錯誤、仍可填表', async ({ page }) => {
  const state = { ...base(), invitationView: VIEW };
  await mockSupabase(page, state);
  await fakeLiff(page, { isLoggedIn: false, isFriend: false });
  await page.goto('/line/tok-wang?code=old&state=old');
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __liffCalls: unknown[][] }).__liffCalls.filter((c) => c[0] === 'login')))
    .toEqual([['login', { redirectUri: `${new URL(page.url()).origin}/line/tok-wang` }]]);
  await page.reload();   // 模擬登入回來仍未登入
  await expect(page.getByText(/LINE 登入未完成/)).toBeVisible();
  await expect(page.getByRole('button', { name: '送出回覆' })).toBeVisible();
  expect(state.rpcBodies?.['/rest/v1/rpc/link_line']).toBeUndefined();
});

test('邀請卡沒設 LIFF ID：/line 連結照一般邀請卡顯示，不啟動 LINE 登入', async ({ page }) => {
  const state = { ...base(), invitationView: { ...VIEW, card: { ...VIEW.card, liff_id: null } } };
  await mockSupabase(page, state);
  await fakeLiff(page, { isLoggedIn: true, isFriend: true });
  await page.goto('/line/tok-wang');
  await expect(page.getByRole('heading', { name: '王董 您好，請回覆是否出席' })).toBeVisible();
  await expect(page.getByText('✓ 已用 LINE 登入')).toHaveCount(0);
});

test('工作人員：設了 LIFF ID 後，LINE 分享改用 LINE 登入連結，名單顯示 LINE 好友', async ({ page }) => {
  const state = base();
  state.invitation = { event_id: 'ev-1', org_id: 'org-1', is_enabled: true, is_public_open: true, public_token: 'pub-tok',
    headline: null, greeting: null, hero_image_url: null, map_url: null, agenda: null, contact: null, deadline: null,
    show_table: false, line_oa_url: null, liff_id: LIFF_ID };
  state.attendees = [{ ...guest('王董', '米屋智農', '貴賓', 1), invite_token: 'tok-wang', line_user_id: LINE_USER,
    line_display_name: '王董 Wang', line_is_friend: true } as never];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  await page.getByRole('button', { name: '邀請卡' }).click();
  await expect(page.getByText(`LINE 登入版：https://liff.line.me/${LIFF_ID}/pub-tok`)).toBeVisible();
  const row = page.locator('li', { hasText: '王董' });
  await expect(row.getByText('LINE 好友')).toBeVisible();
  const lineHref = decodeURIComponent((await row.getByRole('link', { name: 'LINE' }).getAttribute('href')) ?? '');
  expect(lineHref).toContain(`https://liff.line.me/${LIFF_ID}/tok-wang`);
  const mailHref = decodeURIComponent((await row.getByRole('link', { name: 'Email' }).getAttribute('href')) ?? '');
  expect(mailHref).toContain('/i/tok-wang');

  await page.getByText('LINE 登入版邀請卡（選填）').click();
  await page.getByPlaceholder('LIFF ID，例：2001234567-AbCdEfGh').fill('[待填]');
  await page.getByRole('button', { name: '儲存邀請卡' }).click();
  await expect(page.getByText('LIFF ID 格式不正確')).toBeVisible();
});
