import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { guest, loginAs, mockSupabase } from './support/supabaseMock';
import type { MockState } from './support/supabaseMock';

// 旺年會後台調整（L30）：不出席頁籤、除名／恢復、接駁、備註、匯出、序號覆寫匯入（假後端）

const base = (): MockState => ({ writes: [], attendees: [], greetings: [], submitted: [], rpcBodies: {} });

test('除名後移到「不出席」頁籤，按恢復移回出席名單', async ({ page }) => {
  const state = base();
  state.attendees = [{ ...guest('王董', '米屋智農', '貴賓', 1), seq_no: 1 } as never, { ...guest('李總', '農會', '貴賓', 1), seq_no: 2 } as never];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  await expect(page.getByRole('button', { name: '出席名單 2' })).toBeVisible();
  await page.getByRole('button', { name: '王董 除名' }).click();
  await expect(page.getByRole('button', { name: '出席名單 1' })).toBeVisible();
  await page.getByRole('button', { name: '不出席 1' }).click();
  await expect(page.getByText('已除名')).toBeVisible();
  await page.getByRole('button', { name: '王董 恢復' }).click();
  await expect(page.getByRole('button', { name: '出席名單 2' })).toBeVisible();
  const patches = state.writes?.filter((w) => w.startsWith('PATCH')) ?? [];
  expect(patches).toHaveLength(2);
  expect((state.attendees[0] as { removed_at: string | null }).removed_at).toBeNull();
});

test('接駁按鈕、備註編輯，並出現在接駁名單', async ({ page }) => {
  const state = base();
  state.attendees = [{ ...guest('王董', '米屋智農', '貴賓', 3), seq_no: 1, guest_mobile: '0912345678', companions: 1 } as never];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  await page.getByRole('button', { name: '王董 接駁' }).click();
  await expect(page.getByRole('button', { name: '王董 接駁' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '編輯' }).click();
  await page.getByLabel('備註').fill('高鐵台中站接');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('📝 高鐵台中站接')).toBeVisible();

  await page.goto('/o/miwu/events/ev-1/shuttle');
  await expect(page.getByRole('heading', { name: '🚌 接駁名單' })).toBeVisible();
  await expect(page.getByText('共 1 人、含攜伴 2 位')).toBeVisible();
  await expect(page.getByRole('cell', { name: '0912345678' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '高鐵台中站接' })).toBeVisible();
});

test('名單編輯：來賓可改姓名、單位；姓名不可空白', async ({ page }) => {
  const state = base();
  state.attendees = [{ ...guest('王董', '米屋智農', '貴賓', 3), seq_no: 1 } as never];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  await page.getByRole('button', { name: '編輯' }).click();
  await expect(page.getByLabel('姓名')).toHaveValue('王董');
  await expect(page.getByLabel('單位')).toHaveValue('米屋智農');

  await page.getByLabel('姓名').fill('   ');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('姓名不可空白')).toBeVisible();
  expect(state.writes?.filter((w) => w.startsWith('PATCH')) ?? []).toHaveLength(0);
  expect(state.rpcBodies?.['/rest/v1/rpc/rename_attendee']).toBeUndefined();

  await page.getByLabel('姓名').fill('王大董');
  await page.getByLabel('單位').fill('米屋智農股份有限公司');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByRole('button', { name: '王大董 除名' })).toBeVisible();
  await expect(page.getByText('米屋智農股份有限公司')).toBeVisible();
  expect(state.attendees[0]).toMatchObject({ guest_name: '王大董', guest_org: '米屋智農股份有限公司' });
  const attendeeId = (state.attendees[0] as { id: string }).id;
  expect(state.rpcBodies?.['/rest/v1/rpc/rename_attendee']).toEqual([
    { p_attendee: attendeeId, p_name: '王大董', p_org: '米屋智農股份有限公司' },
  ]);
  await expect(page.getByText('其他活動名單上的這個人也會一起改')).toHaveCount(0);
});

test('名單編輯：來賓可改身分，清空就變回「來賓」', async ({ page }) => {
  const state = base();
  state.attendees = [
    { ...guest('陳圓融', '米屋智農股份有限公司', '米屋關係人及親友', 3), seq_no: 1 } as never,
    { ...guest('李總', '農會', '農會及農業公協會', 3), seq_no: 2 } as never,
  ];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  await page.getByRole('button', { name: '編輯' }).first().click();
  await expect(page.getByLabel('身分')).toHaveValue('米屋關係人及親友');
  // 下拉建議列出名單上已有的身分，避免打錯字
  await expect(page.locator('datalist#guest-tag-options option[value="農會及農業公協會"]')).toBeAttached();

  await page.getByLabel('身分').fill('農會及農業公協會');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect.poll(() => (state.attendees[0] as { guest_tag: string | null }).guest_tag).toBe('農會及農業公協會');
  await expect(page.getByText('來賓·農會及農業公協會')).toHaveCount(2);

  await page.getByRole('button', { name: '編輯' }).first().click();
  await page.getByLabel('身分').fill('');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect.poll(() => (state.attendees[0] as { guest_tag: string | null }).guest_tag).toBeNull();
});

test('名單編輯：只改備註不呼叫改名', async ({ page }) => {
  const state = base();
  state.attendees = [{ ...guest('王董', '米屋智農', '貴賓', 3), seq_no: 1 } as never];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  await page.getByRole('button', { name: '編輯' }).click();
  await page.getByLabel('備註').fill('坐輪椅');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('📝 坐輪椅')).toBeVisible();
  expect(state.rpcBodies?.['/rest/v1/rpc/rename_attendee']).toBeUndefined();
});

test('名單編輯：會員列改姓名、單位，會員資料一起改', async ({ page }) => {
  const state = base();
  state.attendees = [{
    ...guest('ignored', null, '', null), seq_no: 1, category: 'member', identity_id: 'i1', guest_name: null,
    identities: { id: 'i1', kind: 'group_rep', title: '總經理', persons: { id: 'p1', name: '林會員', mobile: null },
      legal_entities: { name: '彰化農產' }, memberships: [] },
  } as never];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  await page.getByRole('button', { name: '編輯' }).click();
  await expect(page.getByLabel('姓名')).toHaveValue('林會員');
  await expect(page.getByLabel('單位')).toHaveValue('彰化農產');
  await expect(page.getByText('其他活動名單上的這個人也會一起改')).toBeVisible();

  await page.getByLabel('姓名').fill('林大會員');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByRole('button', { name: '林大會員 除名' })).toBeVisible();
  const attendeeId = (state.attendees[0] as { id: string }).id;
  expect(state.rpcBodies?.['/rest/v1/rpc/rename_attendee']).toEqual([{ p_attendee: attendeeId, p_name: '林大會員', p_org: '彰化農產' }]);
});

test('名單編輯：沒有會員權限時顯示原因、不關閉表單', async ({ page }) => {
  const state = base();
  state.rpcResults = { rename_attendee: { ok: false, error: 'forbidden_persons' } };
  state.attendees = [{ ...guest('陳農友', '二林鎮', '農民', 3), seq_no: 1, person_id: 'p9' } as never];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  await page.getByRole('button', { name: '編輯' }).click();
  await expect(page.getByText('其他活動名單上的這個人也會一起改')).toBeVisible();
  await page.getByLabel('姓名').fill('陳大農友');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('沒有修改會員資料的權限，姓名、單位沒有改')).toBeVisible();
  await expect(page.getByLabel('姓名')).toBeVisible();
  expect(state.writes?.filter((w) => w.startsWith('PATCH')) ?? []).toHaveLength(0);
});

test('匯出名單 CSV：含序號與不出席的人', async ({ page }) => {
  const state = base();
  state.attendees = [
    { ...guest('王董', '米屋智農', '貴賓', 1), seq_no: 1, needs_shuttle: true, note: '坐輪椅' } as never,
    { ...guest('李總', '農會', '貴賓', null), seq_no: 2, removed_at: '2026-11-30T00:00:00Z' } as never,
  ];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '⬇ 匯出名單 CSV' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^2026 忘年會-名單-\d{8}\.csv$/);
  const text = await readFile(await download.path(), 'utf-8');
  expect(text.startsWith('﻿序號,姓名')).toBe(true);
  expect(text).toContain('1,王董,米屋智農,貴賓,,,,0,,是,1,坐輪椅,出席名單');
  expect(text).toContain('2,李總,農會,貴賓,,,,0,,,,,已除名');
});

test('CSV 有序號＝覆寫：預覽列出差異，送出帶序號', async ({ page }) => {
  const state = base();
  state.attendees = [{ ...guest('王董', '米屋智農', '貴賓', 1), seq_no: 1, diet: '葷' } as never];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  const csv = '﻿序號,姓名,任職單位,身分,葷素,接駁,桌號,備註\n1,王董,米屋智農,貴賓,素,是,1,坐輪椅\n,陳大華,二林鎮,農民,,,,\n';
  await page.getByLabel('選擇 CSV 檔').setInputFiles({ name: '名單.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf-8') });
  await expect(page.getByText('覆寫 1 人')).toBeVisible();
  await expect(page.getByText(/#1 王董：葷素 葷→素、接駁 否→是、備註 （空白）→坐輪椅/)).toBeVisible();
  await page.getByRole('button', { name: '確認匯入（新增 1、覆寫 1）' }).click();
  expect(state.rpcBodies?.['/rest/v1/rpc/import_guests']?.[0]).toMatchObject({
    p_rows: [
      { line: 2, seq_no: 1, name: '王董', diet: '素', needs_shuttle: true, note: '坐輪椅', table_no: 1 },
      { line: 3, seq_no: null, name: '陳大華' },
    ],
  });
});

test('CSV 序號不在名單上：顯示錯誤、不能匯入', async ({ page }) => {
  const state = base();
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  const csv = '序號,姓名\n99,不存在\n';
  await page.getByLabel('選擇 CSV 檔').setInputFiles({ name: '名單.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf-8') });
  await expect(page.getByText(/第 2 列：序號 99 不在本活動名單上/)).toBeVisible();
  await expect(page.getByRole('button', { name: /確認匯入/ })).toBeDisabled();
});

test('L38 Tab 分隔＋名單狀態：預覽標出不出席，送出帶 list_status', async ({ page }) => {
  const state = base();
  state.attendees = [{ ...guest('王董', '米屋智農', '貴賓', 1), seq_no: 1 } as never];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  const tsv = '序號\t姓名\t任職單位\t聯絡手機\t名單狀態\r\n1\t王董\t米屋智農\t\t除名\r\n\t陳靜婷\tHOLA\t928273575\t除名\r\n\t\t\t\t\r\n';
  await page.getByLabel('選擇 CSV 檔').setInputFiles({ name: '範例.csv', mimeType: 'text/csv', buffer: Buffer.from(tsv, 'utf-8') });
  await expect(page.getByText('新增 1 人（其中 1 人直接放進不出席）')).toBeVisible();
  await expect(page.getByText(/#1 王董：.*名單狀態 出席名單→不出席/)).toBeVisible();
  await page.getByRole('button', { name: '確認匯入（新增 1、覆寫 1）' }).click();
  expect(state.rpcBodies?.['/rest/v1/rpc/import_guests']?.[0]).toMatchObject({
    p_rows: [
      { line: 2, seq_no: 1, name: '王董', list_status: 'out' },
      { line: 3, seq_no: null, name: '陳靜婷', mobile: '0928273575', list_status: 'out' },
    ],
  });
});
