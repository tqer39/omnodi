import { test, expect, type Page, type Route } from '@playwright/test';
import { readFileSync } from 'node:fs';

const base = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;
const failures: [string, (route: Route) => Promise<void>, string][] = [
  ['503', (r) => r.fulfill({ status: 503, body: 'sample-error-body' }), '（503）'],
  [
    '200 の HTML',
    (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><p>sample-error-body</p>' }),
    '（画像ではない応答）',
  ],
  [
    '壊れた SVG',
    (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg sample-error-body' }),
    '（壊れた画像）',
  ],
  [
    'コードを含む SVG',
    (r) =>
      r.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg"><script>/* sample-error-body */</script></svg>',
      }),
    '（使えない内容を含む画像）',
  ],
  ['接続の切断', (r) => r.abort('connectionreset'), '（通信エラー）'],
];
/** モジュールとしての読み込み（?import）は通し、書き出しのための取得だけを失敗させる。 */
async function failIcons(page: Page, fail: (route: Route) => Promise<void>) {
  const state = { failing: true };
  await page.route('**/src/assets/**', (route) =>
    state.failing && route.request().resourceType() === 'fetch' ? fail(route) : route.continue(),
  );
  return state;
}
async function save(page: Page, click: () => Promise<void>): Promise<string> {
  const download = page.waitForEvent('download');
  await click();
  return readFileSync(await (await download).path(), 'utf8');
}
/** Vite は 4KB を超えるアイコンだけを URL で渡すので、取得が起きるアイコンを指定する。 */
async function openViewer(page: Page, icon: string) {
  await page.goto(`${base}/viewer.html`);
  await page.getByRole('button', { name: 'DSL を編集', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'DSL 入力', exact: true })
    .fill(`diagram "架空の構成" version=1 { aws.ec2 app "サンプル" icon="${icon}" }`);
  await page.getByRole('button', { name: '解析して反映', exact: true }).click();
  await expect(page.locator('.document-title')).toHaveText('架空の構成');
  await expect(page.locator('.canvas-footer')).toContainText('1 要素');
  await page.getByRole('button', { name: 'ダウンロード・印刷', exact: true }).click();
}

for (const [name, fail, reason] of failures) {
  test(`合意用の画面は、アイコンの取得が${name}なら書き出しを断り、直れば同じ画面で書き出す`, async ({
    page,
  }) => {
    const state = await failIcons(page, fail);
    await page.goto(`${base}/flow-editor.html`);
    await page.locator('#open').setInputFiles('examples/agreement-parameters.infra');
    await page.locator('#detail [data-value=parameters]').click();
    await page.locator('.file-menu').evaluate((menu) => {
      (menu as HTMLDetailsElement).open = true;
    });
    let downloads = 0;
    page.on('download', () => downloads++);
    for (const button of ['#export-html', '#export-svg']) {
      state.failing = true;
      await page.locator(button).click();
      await expect(page.locator('#editor-error')).toContainText(
        `アイコンを読み込めません${reason}`,
      );
      await expect(page.locator('#editor-status')).toBeEmpty();
    }
    expect(downloads).toBe(0);
    state.failing = false;
    for (const button of ['#export-html', '#export-svg']) {
      const text = await save(page, () => page.locator(button).click());
      expect(text).toContain('data:image/svg+xml');
      expect(text).not.toContain('sample-error-body');
    }
  });

  test(`構成図の画面は、アイコンの取得が${name}なら書き出しを断り、直れば同じ画面で書き出す`, async ({
    page,
  }) => {
    const state = await failIcons(page, fail);
    await openViewer(page, 'aws.kms');
    const button = page.getByRole('button', { name: 'SVG をダウンロード', exact: true });
    let downloads = 0;
    page.on('download', () => downloads++);
    await button.click();
    await expect(page.locator('.diagnostics')).toContainText(`アイコンを読み込めません${reason}`);
    expect(downloads).toBe(0);
    state.failing = false;
    const svg = await save(page, () => button.click());
    expect(svg).toContain('data:image/svg+xml');
    expect(svg).not.toContain('sample-error-body');
  });
}

test('構成図の画面は、PNG のアイコンを PNG として SVG に埋め込む', async ({ page }) => {
  await openViewer(page, 'gcp.cloud');
  const svg = await save(page, () =>
    page.getByRole('button', { name: 'SVG をダウンロード', exact: true }).click(),
  );
  const href = svg.match(/data:image\/png;base64,[^"]+/)?.[0];
  expect(href).toBeTruthy();
  const width = await page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    return image.naturalWidth;
  }, href!);
  expect(width).toBe(192);
});
