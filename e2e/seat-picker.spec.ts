import { expect, test } from '@playwright/test';
import { guest, loginAs, mockSupabase } from './support/supabaseMock';
import type { MockState } from './support/supabaseMock';

// L39 桌次：安排入座可用關鍵字找人，圓桌卡／清單顯示職稱與單位（假後端）

const base = (): MockState => ({ writes: [], attendees: [], greetings: [], submitted: [], rpcBodies: {} });

test('安排入座：輸入單位關鍵字找人，選了就入座並顯示職稱・單位', async ({ page }) => {
  const state = base();
  state.attendees = [
    { ...guest('粘緯豐', '尚禾科技管理顧問有限公司', '來賓', null), guest_title: '總經理' } as never,
    { ...guest('張奐雲', '台灣農業跨領域發展協會', '來賓', null), guest_title: '秘書長', guest_mobile: '0912345678' } as never,
    { ...guest('王大桌', '米屋智農', '來賓', null), companions: 10 } as never,
  ];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  await page.getByRole('button', { name: '桌次' }).click();
  await page.getByRole('button', { name: '圓桌卡' }).click();

  const picker = page.getByLabel('桌 5 安排入座');
  await picker.fill('尚禾');
  const options = page.getByRole('listbox', { name: '桌 5 可安排的來賓' });
  await expect(options.getByRole('option')).toHaveCount(1);
  await expect(options).toContainText('總經理・尚禾科技管理顧問有限公司');

  await picker.fill('');
  await expect(options.getByRole('option', { name: /王大桌/ })).toHaveAttribute('aria-disabled', 'true');

  await picker.fill('尚禾');
  await options.getByRole('button', { name: /粘緯豐/ }).click();
  await expect.poll(() => (state.attendees[0] as { table_no: number | null }).table_no).toBe(5);
  await expect(page.getByText('總經理・尚禾科技管理顧問有限公司')).toBeVisible();

  await page.getByLabel('桌 1 安排入座').fill('678');
  await expect(page.getByRole('listbox', { name: '桌 1 可安排的來賓' }).getByRole('option')).toHaveCount(1);

  await page.getByRole('button', { name: '清單' }).click();
  await expect(page.getByText('粘緯豐（總經理・尚禾科技管理顧問有限公司）')).toBeVisible();
});
