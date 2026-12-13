import { expect, type Page } from '@playwright/test';

/** 本番依存だけの CLI と、両 CPU の配布イメージで同じ画面操作を確認する。 */
export async function checkPreviewPages(
  page: Page,
  url: string,
  resourceId = 'api',
): Promise<void> {
  const errors: string[] = [];
  const external: string[] = [];
  const failed: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) failed.push(response.url());
  });
  await page.route('**/*', (route) => {
    if (route.request().url().startsWith(`${url}/`)) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  for (const pathname of [
    '/',
    '/index.html',
    '/flow-editor.html',
    '/agreement.html',
    '/aws-board.html',
    '/viewer.html',
  ]) {
    const response = await page.goto(url + pathname);
    expect(response?.status(), pathname).toBe(200);
    await expect(page.locator('#omnodi-license-notices')).toHaveCount(1);
    if (pathname === '/flow-editor.html') {
      await page.getByRole('combobox', { name: '誰が', exact: true }).fill('利用者');
      await page.getByRole('combobox', { name: '誰に', exact: true }).fill('受付 API');
      await page.getByRole('textbox', { name: '何をする', exact: true }).fill('申し込みを送る');
      await page.getByRole('button', { name: '流れを追加', exact: true }).click();
      await expect(page.locator('.node')).toHaveCount(2);
      await page.locator('.file-menu > summary').click();
      const saved = page.waitForEvent('download');
      await page.getByRole('button', { name: 'ファイルに保存', exact: true }).click();
      expect(await (await saved).failure()).toBeNull();
    } else if (pathname === '/agreement.html') {
      await expect(page.locator('.node')).not.toHaveCount(0);
      await page.getByRole('button', { name: '次のステップ', exact: true }).click();
      await expect(page.locator('#progress')).toContainText('1 /');
      await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
      await expect(page.locator('.node-badge').first()).toHaveText('仮');
    } else if (pathname === '/aws-board.html') {
      await page.getByRole('button', { name: '要件から始める', exact: true }).click();
      await expect(page.locator('#board-requirements fieldset')).toHaveCount(6);
      await page.getByRole('button', { name: 'この水準で構成図を作る', exact: true }).click();
      await expect(page.locator('.board-node')).not.toHaveCount(0);
    } else if (pathname === '/viewer.html') {
      await expect(page.locator('.react-flow')).toBeVisible();
      await expect(page.locator(`[data-id="${resourceId}"] .resource-label`)).toBeVisible();
    } else {
      await expect(page.getByRole('button', { name: '白紙から書く', exact: true })).toBeVisible();
    }
  }
  // 用途の入口からも、直接 URL と同じ画面へ移れる。
  for (const choice of ['AWS 構成図を作る', '実際の構成を見る', 'そのほかの図']) {
    await page.goto(url);
    await page.getByRole('button', { name: choice, exact: true }).click();
    await expect(page).toHaveURL(
      choice === 'AWS 構成図を作る' ? /aws-board\.html$/ : /viewer\.html$/,
    );
    await expect(
      page.locator(choice === 'AWS 構成図を作る' ? '#aws-board' : '.react-flow'),
    ).toBeVisible();
  }
  await page.goto(url);
  await page.getByRole('button', { name: '白紙から書く', exact: true }).click();
  await expect(page.locator('#flow-editor')).toBeVisible();
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
  expect(failed).toEqual([]);
}
