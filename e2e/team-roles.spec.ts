import { expect, test } from '@playwright/test';
import { loginAs, mockSupabase, USER_ID } from './support/supabaseMock';
import type { MockState } from './support/supabaseMock';

// 團隊頁改身分（假後端，不碰真實資料）

const team = (): MockState => ({
  writes: [], attendees: [], greetings: [], submitted: [],
  orgUsers: [
    { user_id: 'owner-1', role: 'owner', email: 'boss@example.com', status: 'active' },
    { user_id: USER_ID, role: 'secretary_general', email: 'staff@example.com', status: 'active' },
    { user_id: 'sec-1', role: 'secretary', email: 'nita@example.com', status: 'active' },
  ],
});

test('秘書長把秘書改成秘書長：選新身分按儲存，清單更新並提示對方重新整理', async ({ page }) => {
  const state = team();
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/team');

  // 負責人與自己的帳號沒有選單
  await expect(page.getByLabel('boss@example.com 的身分')).toHaveCount(0);
  await expect(page.getByLabel('staff@example.com 的身分')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '儲存' })).toHaveCount(0);

  await page.getByLabel('nita@example.com 的身分').selectOption('secretary_general');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('已把 nita@example.com 改成「秘書長」。對方重新整理頁面後生效。')).toBeVisible();
  await expect(page.getByLabel('nita@example.com 的身分')).toHaveValue('secretary_general');
  await expect(page.getByRole('button', { name: '儲存' })).toHaveCount(0);
  expect(state.writes).toContain('PATCH /rest/v1/org_users');
  expect(state.orgUsers?.find((u) => u.user_id === 'sec-1')?.role).toBe('secretary_general');
});

test('選了又按取消：不寫入', async ({ page }) => {
  const state = team();
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/team');
  await page.getByLabel('nita@example.com 的身分').selectOption('staff');
  await page.getByRole('button', { name: '取消' }).click();
  await expect(page.getByLabel('nita@example.com 的身分')).toHaveValue('secretary');
  expect(state.writes).not.toContain('PATCH /rest/v1/org_users');
});

test('資料庫拒絕時顯示沒有權限，身分不變', async ({ page }) => {
  const state = { ...team(), orgUsersDeny: true };
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/team');
  await page.getByLabel('nita@example.com 的身分').selectOption('secretary_general');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('改身分被拒（沒有帳號管理權限）')).toBeVisible();
  expect(state.orgUsers?.find((u) => u.user_id === 'sec-1')?.role).toBe('secretary');
});
