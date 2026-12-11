import { expect, test } from '@playwright/test';
import { EVENT, guest, loginAs, mockSupabase } from './support/supabaseMock';
import type { MockState } from './support/supabaseMock';

// L37 重設活動（假後端，不碰真實資料）

const ALL_PERMS = ['events.write', 'events.reset', 'checkin.write', 'persons.write', 'org_settings.write', 'org_users.manage'];

const resetState = (perms: string[] = ALL_PERMS): MockState => ({
  writes: [], rpcBodies: {}, greetings: [], submitted: [], perms,
  event: { ...EVENT },
  attendees: [guest('王董', '米屋', '貴賓', 1, true)],
  resetCounts: { status: 'open', checkins: 2, pickups: 0, called: 1, greetings: 1, walkins: 1 },
});

test('秘書長重設活動：先看會清掉的筆數，輸入活動名稱後回到籌備中', async ({ page }) => {
  const state = resetState();
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');

  await page.getByRole('button', { name: '↺ 重設活動' }).click();
  const panel = page.getByRole('region', { name: '重設活動' });
  await expect(panel.getByText('報到 2 位')).toBeVisible();
  await expect(panel.getByText('唱名標記 1 位')).toBeVisible();
  await expect(panel.getByText('祝福與簽名 1 則')).toBeVisible();
  await expect(panel.getByText('現場報名 1 位（會除名）')).toBeVisible();
  await expect(panel.getByText('發放')).toHaveCount(0);

  const confirm = panel.getByRole('button', { name: '清除並回到籌備中' });
  await expect(confirm).toBeDisabled();
  await panel.getByLabel('輸入活動名稱確認').fill('2026 旺年會');
  await expect(confirm).toBeDisabled();
  await panel.getByLabel('輸入活動名稱確認').fill('2026 忘年會');
  await confirm.click();

  await expect(page.getByText('已重設活動，活動回到「籌備中」。')).toBeVisible();
  await expect(page.getByRole('button', { name: '開放報到' })).toBeVisible();
  await expect(page.getByRole('button', { name: '↺ 重設活動' })).toHaveCount(0);
  // 預覽（開發模式 StrictMode 可能呼叫兩次）只帶活動；真正執行只有一次，且帶活動名稱
  const calls = (state.rpcBodies?.['/rest/v1/rpc/reset_event'] ?? []) as Record<string, unknown>[];
  expect(calls.filter((c) => c.p_dry_run === false)).toEqual([
    { p_event: 'ev-1', p_confirm_name: '2026 忘年會', p_dry_run: false },
  ]);
  expect(calls.filter((c) => c.p_dry_run !== false).every((c) => JSON.stringify(c) === '{"p_event":"ev-1"}')).toBe(true);
});

test('按取消：只預覽，不執行重設', async ({ page }) => {
  const state = resetState();
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');

  await page.getByRole('button', { name: '↺ 重設活動' }).click();
  await expect(page.getByText('報到 2 位')).toBeVisible();
  await page.getByRole('button', { name: '取消' }).click();
  await expect(page.getByRole('region', { name: '重設活動' })).toHaveCount(0);
  const calls = (state.rpcBodies?.['/rest/v1/rpc/reset_event'] ?? []) as Record<string, unknown>[];
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.some((c) => c.p_dry_run === false)).toBe(false);
  expect(state.event?.status).toBe('open');
});

test('秘書（沒有重設權限）看不到重設按鈕', async ({ page }) => {
  const state = resetState(['events.write', 'checkin.write', 'persons.write']);
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');

  await expect(page.getByRole('button', { name: '結束活動' })).toBeVisible();
  await expect(page.getByRole('button', { name: '↺ 重設活動' })).toHaveCount(0);
});
