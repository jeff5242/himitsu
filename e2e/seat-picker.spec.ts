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
  // 圓桌卡名字前有序號
  await expect(page.locator('section', { hasText: '桌 5' }).first()).toContainText(/#\d+\s*粘緯豐/);
  // 只有一種身分（都是來賓）時，篩選列仍顯示並附說明
  const filter = page.getByRole('region', { name: '未排桌身分篩選' });
  await expect(filter).toContainText('只有一種身分');
  await expect(filter.getByRole('button', { name: /^來賓\s*2$/ })).toBeVisible();

  await page.getByLabel('桌 1 安排入座').fill('678');
  await expect(page.getByRole('listbox', { name: '桌 1 可安排的來賓' }).getByRole('option')).toHaveCount(1);

  await page.getByRole('button', { name: '清單' }).click();
  // 清單一人一列，名字前有序號
  const listed = page.getByRole('list', { name: '桌 5 的來賓' }).getByRole('listitem');
  await expect(listed).toHaveCount(1);
  await expect(listed.first()).toHaveText(/^#\d+\s*粘緯豐\s*來賓\s*（總經理・尚禾科技管理顧問有限公司）$/);

  await page.getByRole('button', { name: '平面圖' }).click();
  await expect(page.locator('[title^="#"][title*=" 粘緯豐（總經理・尚禾科技管理顧問有限公司）"]').first()).toBeAttached();
});

test('身分篩選：點農政機構只列出這類未排桌的人，安排入座也只找這類人並顯示身分', async ({ page }) => {
  const state = base();
  state.attendees = [
    { ...guest('林處長', '農業部農糧署', '農政機構', null), guest_title: '處長' } as never,
    { ...guest('陳課長', '彰化縣政府農業處', '農政機構', null), guest_title: '課長' } as never,
    { ...guest('王董', '米屋智農', '貴賓', null), guest_title: '董事長' } as never,
    { ...guest('李總', '尚禾科技', '貴賓', 5) } as never,
  ];
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1');
  await page.getByRole('button', { name: '桌次' }).click();
  await page.getByRole('button', { name: '圓桌卡' }).click();

  const filter = page.getByRole('region', { name: '未排桌身分篩選' });
  await expect(filter.getByRole('button', { name: /^全部\s*3$/ })).toBeVisible();
  await filter.getByRole('button', { name: /^農政機構\s*2$/ }).click();
  await expect(filter).toContainText('「農政機構」未排桌 2 人');
  await expect(filter).toContainText('處長・農業部農糧署');
  await expect(filter).not.toContainText('王董');

  await page.getByLabel('桌 1 安排入座').click();
  const options = page.getByRole('listbox', { name: '桌 1 可安排的來賓' });
  await expect(options.getByRole('option')).toHaveCount(2);
  await expect(options.getByRole('option').first()).toContainText('農政機構');

  // 已入座的人顯示身分
  await expect(page.locator('section').filter({ hasText: '桌 5' }).getByText('貴賓', { exact: true })).toBeVisible();

  await filter.getByRole('button', { name: /^全部/ }).click();
  await page.getByLabel('桌 1 安排入座').click();
  await expect(page.getByRole('listbox', { name: '桌 1 可安排的來賓' }).getByRole('option')).toHaveCount(3);
});

test('現場投影頁列表：一人一列，名字前有序號，輸入序號也能找到', async ({ page }) => {
  const state = base();
  state.attendees = [
    { ...guest('林處長', '農業部農糧署', '農政機構', 1), guest_title: '處長' } as never,
    { ...guest('王董', '米屋智農', '貴賓', 1) } as never,
  ];
  const seqOf = (index: number): number => (state.attendees[index] as { seq_no: number }).seq_no;
  await mockSupabase(page, state);
  await loginAs(page);
  await page.goto('/o/miwu/events/ev-1/screen');
  await page.getByRole('button', { name: '列表' }).click();

  const table1 = page.locator('section', { hasText: '桌 1' }).first().getByRole('listitem');
  await expect(table1).toHaveCount(2);
  await expect(table1.nth(0)).toHaveText(new RegExp(`^#${seqOf(0)}\\s*林處長$`));
  await expect(table1.nth(1)).toHaveText(new RegExp(`^#${seqOf(1)}\\s*王董$`));

  await page.getByPlaceholder('輸入姓名或序號找桌…').fill(`#${seqOf(1)}`);
  await expect(table1.nth(1)).toHaveClass(/bg-amber-400/);
  await expect(table1.nth(0)).not.toHaveClass(/bg-amber-400/);
});
