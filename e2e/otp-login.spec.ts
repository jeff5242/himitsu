import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { fakeSession, loginAs, mockSupabase } from './support/supabaseMock';
import type { MockState } from './support/supabaseMock';

// L32 Email 驗證碼登入＋團隊頁新增帳號（假後端，不碰真實資料、不寄信）

const base = (): MockState => ({ writes: [], attendees: [], greetings: [], submitted: [], rpcBodies: {} });

async function mockOtp(page: Page, otpStatus = 200, otpBody: unknown = {}) {
  const otpBodies: unknown[] = [];
  await page.route('**/auth/v1/otp*', (route) => {
    otpBodies.push(route.request().postDataJSON());
    return route.fulfill({ status: otpStatus, contentType: 'application/json', body: JSON.stringify(otpBody) });
  });
  return otpBodies;
}

test('登入頁：輸入 Email 收驗證碼，輸入驗證碼後登入，並自動接受團隊頁新增的帳號', async ({ page }) => {
  const state = base();
  await mockSupabase(page, state);
  const otpBodies = await mockOtp(page);
  const verifyBodies: unknown[] = [];
  await page.route('**/auth/v1/verify*', (route) => {
    verifyBodies.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fakeSession()) });
  });

  await page.goto('/login');
  await page.getByLabel('Email').fill('nita.lin@rice-house.com.tw');
  await page.getByRole('button', { name: '寄送驗證碼' }).click();
  await expect(page.getByText('驗證碼已寄到')).toBeVisible();
  await expect(page.getByRole('button', { name: /重新寄送（\d+ 秒）/ })).toBeDisabled();

  await page.getByLabel('驗證碼').fill('12 34 56');
  await page.getByRole('button', { name: '登入', exact: true }).click();
  await expect(page.getByRole('heading', { name: '🐝 我的協會' })).toBeVisible();

  expect(otpBodies).toEqual([expect.objectContaining({ email: 'nita.lin@rice-house.com.tw' })]);
  expect(verifyBodies).toEqual([expect.objectContaining({ email: 'nita.lin@rice-house.com.tw', token: '123456', type: 'email' })]);
  expect(state.writes).toContain('/rest/v1/rpc/claim_my_invitations');
});

test('登入頁：寄信次數用完時顯示中文說明', async ({ page }) => {
  await mockSupabase(page, base());
  await mockOtp(page, 429, { code: 429, error_code: 'over_email_send_rate_limit', msg: 'email rate limit exceeded' });
  await page.goto('/login');
  await page.getByLabel('Email').fill('nita.lin@rice-house.com.tw');
  await page.getByRole('button', { name: '寄送驗證碼' }).click();
  await expect(page.getByText(/寄信次數已達上限/)).toBeVisible();
});

test('登入頁：驗證碼錯誤或過期時提示重新寄送', async ({ page }) => {
  await mockSupabase(page, base());
  await mockOtp(page);
  await page.route('**/auth/v1/verify*', (route) => route.fulfill({
    status: 403, contentType: 'application/json',
    body: JSON.stringify({ code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' }),
  }));
  await page.goto('/login');
  await page.getByLabel('Email').fill('nita.lin@rice-house.com.tw');
  await page.getByRole('button', { name: '寄送驗證碼' }).click();
  await page.getByLabel('驗證碼').fill('000000');
  await page.getByRole('button', { name: '登入', exact: true }).click();
  await expect(page.getByText(/驗證碼錯誤或已過期/)).toBeVisible();
});

test('邀請頁：未登入時用 Email 驗證碼登入，不再出現密碼欄', async ({ page }) => {
  await mockSupabase(page, base());
  await page.goto('/invite/some-token');
  await expect(page.getByPlaceholder('受邀 Email')).toBeVisible();
  await expect(page.getByRole('button', { name: '寄送驗證碼' })).toBeVisible();
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
});

test('團隊頁：新增帳號後顯示可直接轉傳的登入說明', async ({ page }) => {
  const state = base();
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/team');
  await page.getByPlaceholder('同事的 Email').fill('cindy.hsu@rice-house.com.tw');
  await page.getByRole('button', { name: '新增帳號' }).click();
  await expect(page.getByText('已新增 cindy.hsu@rice-house.com.tw')).toBeVisible();
  await expect(page.getByText(/\/login ，輸入 cindy\.hsu@rice-house\.com\.tw，收信取得驗證碼登入/)).toBeVisible();
  expect(state.rpcBodies?.['/rest/v1/rpc/invite_user']).toEqual([
    expect.objectContaining({ p_email: 'cindy.hsu@rice-house.com.tw', p_role: 'secretary' }),
  ]);
});
