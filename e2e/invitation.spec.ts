import { expect, test } from '@playwright/test';
import { guest, loginAs, mockSupabase } from './support/supabaseMock';
import type { MockState } from './support/supabaseMock';

// 邀請卡＋貴賓回覆＋公開報名（假後端，不碰真實資料）

const base = (): MockState => ({ writes: [], attendees: [], greetings: [], submitted: [], rpcBodies: {} });

const VIEW = {
  ok: true, kind: 'personal', is_closed: false,
  org: { name: '米屋智農', logo_url: null, theme: {} },
  event: { name: '大橋稻米產區旺年會', starts_at: '2027-01-08T03:30:00.000Z', venue: '尚將美食會館' },
  card: { headline: null, greeting: '誠摯邀請您蒞臨', hero_image_url: null, map_url: null,
    agenda: '11:00 貴賓報到\n11:30 午宴開始', contact: '煜軒 0912-345-678', deadline: '2026-12-31T10:00:00.000Z', show_table: true },
  guest: { name: '王董', org: '米屋智農', title: '董事長', mobile_masked: '0912***678', diet: null,
    companions: 0, rsvp_status: null, rsvp_note: null, table_no: 3 },
};

test('工作人員：編輯並儲存邀請卡、即時預覽、開放公開報名後出現公開連結', async ({ page }) => {
  const state = base();
  state.attendees = [
    { ...guest('王董', '米屋智農', '貴賓', 1), invite_token: 'tok-wang', rsvp_status: 'attending', companions: 2 } as never,
    { ...guest('李總', '彰化縣農會', '貴賓', 1), invite_token: 'tok-li', rsvp_status: 'declined' } as never,
    { ...guest('陳主任', '二林鎮', '農民', null), invite_token: 'tok-chen' } as never,
  ];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  await page.getByRole('button', { name: '邀請卡' }).click();

  await expect(page.getByText('邀請卡尚未開放')).toBeVisible();
  await page.getByPlaceholder('邀請文字，例：誠摯邀請您蒞臨……').fill('誠摯邀請您蒞臨旺年會');
  await expect(page.getByText('誠摯邀請您蒞臨旺年會').last()).toBeVisible();
  await page.getByLabel('開放邀請連結（關閉時，所有邀請連結都打不開）').check();
  await page.getByLabel(/開放公開報名連結/).check();
  await page.getByRole('button', { name: '儲存邀請卡' }).click();
  await expect(page.getByText('已儲存邀請卡')).toBeVisible();
  expect(state.invitation).toMatchObject({ event_id: 'ev-1', org_id: 'org-1', is_enabled: true, is_public_open: true,
    greeting: '誠摯邀請您蒞臨旺年會' });

  await expect(page.getByRole('heading', { name: '公開報名連結' })).toBeVisible();
  await expect(page.getByText(/\/i\/pub-tok$/)).toBeVisible();
  await expect(page.getByText('邀請卡尚未開放')).toHaveCount(0);

  await expect(page.getByRole('button', { name: '全部 3' })).toBeVisible();
  await expect(page.getByRole('button', { name: '未回覆 1' })).toBeVisible();
  await expect(page.getByText('出席座位（含攜伴）3 位')).toBeVisible();
  const wangRow = page.locator('li', { hasText: '王董' });
  const lineHref = await wangRow.getByRole('link', { name: 'LINE' }).getAttribute('href');
  expect(decodeURIComponent(lineHref ?? '')).toContain('王董 您好');
  expect(decodeURIComponent(lineHref ?? '')).toContain('/i/tok-wang');

  await page.getByRole('button', { name: '未回覆 1' }).click();
  await expect(page.locator('li', { hasText: '陳主任' })).toBeVisible();
  await expect(page.locator('li', { hasText: '王董' })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('invitation-admin.png'), fullPage: true });
});

test('名單與桌次顯示回覆狀態；不克出席保留桌次', async ({ page }) => {
  const state = base();
  state.attendees = [{ ...guest('李總', '彰化縣農會', '貴賓', 1), rsvp_status: 'declined' } as never];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  await expect(page.getByRole('button', { name: '不出席 1' })).toBeVisible();
  await page.getByRole('button', { name: '不出席 1' }).click();
  await expect(page.getByText('回覆不克出席', { exact: true })).toBeVisible();
  await expect(page.getByText('桌 1（保留中）')).toBeVisible();
  await page.getByRole('button', { name: '桌次' }).click();
  await page.getByRole('button', { name: '清單' }).click();
  await expect(page.getByText('李總（不克出席）').first()).toBeVisible();
});

test('貴賓專屬連結：看到卡片與本人資料，回覆出席＋攜伴＋素', async ({ page }) => {
  const state = { ...base(), invitationView: VIEW };
  await mockSupabase(page, state);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/i/tok-wang');
  await expect(page.getByRole('heading', { name: '大橋稻米產區旺年會' })).toBeVisible();
  await expect(page.getByText('2027/1/8（五）11:30')).toBeVisible();
  await expect(page.getByText('第 3 桌')).toBeVisible();
  await expect(page.getByRole('heading', { name: '王董 您好，請回覆是否出席' })).toBeVisible();

  await page.getByRole('button', { name: '送出回覆' }).click();
  await expect(page.getByText('請選擇是否出席。')).toBeVisible();

  await page.getByRole('button', { name: '✓ 出席' }).click();
  await page.getByRole('button', { name: '增加攜伴' }).click();
  await page.getByLabel('素', { exact: true }).check();
  await page.getByPlaceholder(/目前 0912\*\*\*678/).fill('0922-111-222');
  await page.getByRole('button', { name: '送出回覆' }).click();
  await expect(page.getByText('🙏 感謝您的回覆')).toBeVisible();
  await expect(page.getByText('已登記出席，攜伴 1 位。')).toBeVisible();
  expect(state.rpcBodies?.['/rest/v1/rpc/submit_rsvp']).toEqual([{
    p_token: 'tok-wang', p_attending: true, p_companions: 1, p_diet: '素', p_mobile: '0922-111-222',
    p_title: '董事長', p_note: null, p_shuttle: false }]);
  await page.screenshot({ path: test.info().outputPath('invitation-guest.png'), fullPage: true });
});

test('貴賓回覆失敗時顯示原因（桌子坐不下）', async ({ page }) => {
  const state = { ...base(), invitationView: VIEW, rpcResults: { submit_rsvp: { ok: false, error: 'table_full' } } };
  await mockSupabase(page, state);
  await page.goto('/i/tok-wang');
  await page.getByRole('button', { name: '✓ 出席' }).click();
  await page.getByRole('button', { name: '送出回覆' }).click();
  await expect(page.getByText(/座位桌已經坐滿/)).toBeVisible();
});

test('公開報名：必填姓名與手機，送出後進待確認', async ({ page }) => {
  const state = { ...base(), invitationView: { ...VIEW, kind: 'public', guest: null } };
  await mockSupabase(page, state);
  await page.goto('/i/pub-tok');
  await expect(page.getByRole('heading', { name: '報名參加' })).toBeVisible();
  await page.getByPlaceholder('姓名（必填）').fill('張班長');
  await page.getByPlaceholder('手機（必填）').fill('0933444555');
  await page.getByPlaceholder('任職單位').fill('大橋產銷班');
  await page.getByRole('button', { name: '不克出席' }).click();
  await page.getByRole('button', { name: '送出報名' }).click();
  await expect(page.getByText('已登記不克出席。 主辦單位確認後會與您聯繫。')).toBeVisible();
  expect(state.rpcBodies?.['/rest/v1/rpc/submit_registration']).toEqual([{
    p_token: 'pub-tok', p_attending: false, p_companions: 0, p_diet: null, p_mobile: '0933444555',
    p_title: null, p_note: null, p_shuttle: null, p_name: '張班長', p_org: '大橋產銷班', p_line: null }]);
});

test('邀請未開放時顯示說明，不顯示表單', async ({ page }) => {
  const state = { ...base(), invitationView: { ok: false, error: 'not_open' } };
  await mockSupabase(page, state);
  await page.goto('/i/tok-x');
  await expect(page.getByText('邀請尚未開放')).toBeVisible();
  await expect(page.getByRole('button', { name: '送出回覆' })).toHaveCount(0);
});

test('工作人員確認公開報名 → 呼叫 approve_registration', async ({ page }) => {
  const state = base();
  state.invitation = { event_id: 'ev-1', org_id: 'org-1', is_enabled: true, is_public_open: true, public_token: 'pub-tok',
    headline: null, greeting: null, hero_image_url: null, map_url: null, agenda: null, contact: null, deadline: null, show_table: false };
  state.registrations = [{ id: 'reg-1', name: '張班長', org_name: '大橋產銷班', title: null, mobile: '0933444555',
    attending: true, companions: 1, diet: '素', note: null, status: 'pending', created_at: '2026-12-01T02:00:00Z' }];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  await page.getByRole('button', { name: '邀請卡' }).click();
  await expect(page.getByRole('heading', { name: /公開報名待確認（1）/ })).toBeVisible();
  await expect(page.getByText('出席・攜伴 1・素')).toBeVisible();
  await page.getByRole('button', { name: '確認加入名單' }).click();
  await expect(page.getByText('已確認，加入名單')).toBeVisible();
  expect(state.rpcBodies?.['/rest/v1/rpc/approve_registration']).toEqual([{ p_id: 'reg-1' }]);
});

test('團隊邀請頁：登入信額度用完時改用密碼登入', async ({ page }) => {
  const state = base();
  await mockSupabase(page, state);
  const tokenBodies: unknown[] = [];
  await page.route('**/auth/v1/otp*', (route) => route.fulfill({
    status: 429, contentType: 'application/json',
    body: JSON.stringify({ code: 429, error_code: 'over_email_send_rate_limit', msg: 'email rate limit exceeded' }),
  }));
  await page.route('**/auth/v1/token*', (route) => {
    tokenBodies.push(route.request().postDataJSON());
    return route.fulfill({ status: 400, contentType: 'application/json',
      body: JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid login credentials' }) });
  });
  await page.goto('/invite/some-token');
  await page.getByPlaceholder('受邀 Email').fill('joshncarol@gmail.com');
  await page.getByRole('button', { name: '寄送登入連結' }).click();
  await expect(page.getByText(/寄送次數已達上限/)).toBeVisible();
  await page.getByLabel('密碼').fill('wrong-pass');
  await page.getByRole('button', { name: '密碼登入' }).click();
  await expect(page.getByText('登入失敗：Email 或密碼不正確')).toBeVisible();
  expect(tokenBodies).toEqual([expect.objectContaining({ email: 'joshncarol@gmail.com', password: 'wrong-pass' })]);
});

test('貴賓回覆可勾需要接駁；卡片顯示 LINE 官方帳號按鈕', async ({ page }) => {
  const view = { ...VIEW, card: { ...VIEW.card, line_oa_url: 'https://lin.ee/miwu' } };
  const state = { ...base(), invitationView: view };
  await mockSupabase(page, state);
  await page.goto('/i/tok-wang');
  await expect(page.getByRole('link', { name: /加入 米屋智農 LINE 官方帳號/ })).toHaveAttribute('href', 'https://lin.ee/miwu');
  await page.getByRole('button', { name: '✓ 出席' }).click();
  await page.getByLabel('🚌 需要接駁').check();
  await page.getByRole('button', { name: '送出回覆' }).click();
  await expect(page.getByText('🙏 感謝您的回覆')).toBeVisible();
  expect(state.rpcBodies?.['/rest/v1/rpc/submit_rsvp']?.[0]).toMatchObject({ p_attending: true, p_shuttle: true });
});

test('公開報名可以一次全部確認加入名單', async ({ page }) => {
  const state = base();
  state.invitation = { event_id: 'ev-1', org_id: 'org-1', is_enabled: true, is_public_open: true, public_token: 'pub-tok',
    headline: null, greeting: null, hero_image_url: null, map_url: null, agenda: null, contact: null, deadline: null,
    show_table: false, line_oa_url: null };
  const reg = (id: string, name: string) => ({ id, name, org_name: null, title: null, mobile: '0933444555', attending: true,
    companions: 0, diet: null, note: null, needs_shuttle: id === 'reg-1', status: 'pending', created_at: '2026-12-01T02:00:00Z' });
  state.registrations = [reg('reg-1', '張班長'), reg('reg-2', '林組長')];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  await page.getByRole('button', { name: '邀請卡' }).click();
  await expect(page.getByText('出席・接駁')).toBeVisible();
  await page.getByRole('button', { name: '全部確認加入名單（2 筆）' }).click();
  await expect(page.getByText('已確認 2 筆')).toBeVisible();
  expect(state.rpcBodies?.['/rest/v1/rpc/approve_registration']).toEqual([{ p_id: 'reg-1' }, { p_id: 'reg-2' }]);
});
