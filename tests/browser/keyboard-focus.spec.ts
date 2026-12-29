import { test, expect, type Locator, type Page } from '@playwright/test';
import { resolve } from 'node:path';

const viewers = [
  ['開発画面', `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}/viewer.html`],
  ['HTML', 'file://' + resolve('artifacts/saas.html')],
] as const;

async function open(page: Page, url: string) {
  await page.goto(url);
  await page.locator('input[type=file]').setInputFiles({
    name: 'focus.infra',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      'diagram "フォーカス" {\n group area "区画" {\n external.service api "入口"\n }\n external.service other "別のサービス" shape=diamond\n api -> other label="呼び出し"\n}',
    ),
  });
  await expect(page.locator('.react-flow__node[data-id="other"]')).toBeVisible();
  await still(page);
}
/** 図の位置が 10 コマ続けて同じになるまで待つ。 */
const still = (page: Page) =>
  page.locator('.react-flow__viewport').evaluate(
    (element) =>
      new Promise<void>((done) => {
        let last = '';
        let count = 0;
        const check = () => {
          const now = (element as HTMLElement).style.transform;
          count = now === last ? count + 1 : 0;
          last = now;
          if (count >= 10) done();
          else requestAnimationFrame(check);
        };
        check();
      }),
  );
/** 要素の周りを含めた画像。 */
async function around(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  return page.screenshot({
    animations: 'disabled',
    clip: { x: box.x - 12, y: box.y - 12, width: box.width + 24, height: box.height + 24 },
  });
}
/** 今フォーカスしている図の要素と、画面上での枠の太さ・色。 */
const focused = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null;
    if (!element?.closest('.react-flow__viewport')) return undefined;
    const style = getComputedStyle(element);
    const scale = element.getBoundingClientRect().width / element.offsetWidth;
    return {
      name: element.dataset.id ?? element.getAttribute('aria-label') ?? element.tagName,
      kind: element.classList.contains('react-flow__node')
        ? '部品'
        : element.classList.contains('connection-label')
          ? '矢印'
          : 'その他',
      style: style.outlineStyle,
      width: Number.parseFloat(style.outlineWidth) * scale,
      color: style.outlineColor,
    };
  });
/** 図の直前から Tab で進み、図の中で止まった要素を順に返す。 */
async function tabThrough(page: Page) {
  const stops: NonNullable<Awaited<ReturnType<typeof focused>>>[] = [];
  await page.locator('.canvas-toolbar button:enabled').last().focus();
  for (let index = 0; index < 40; index++) {
    await page.keyboard.press('Tab');
    const stop = await focused(page);
    if (stop) stops.push(stop);
    else if (stops.length) break;
  }
  return stops;
}
/** Tab で目的の要素まで進む。 */
async function tabTo(page: Page, target: Locator) {
  await page.locator('.canvas-toolbar button:enabled').last().focus();
  for (let index = 0; index < 40; index++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error('Tab で届かない');
}

for (const [name, url] of viewers) {
  test(`Tab で止まった部品と矢印に、選択と違う枠が見える（${name}）`, async ({ page }) => {
    await open(page, url);
    const node = page.locator('.react-flow__node[data-id="api"]');
    const label = page.locator('.connection-label');
    await tabTo(page, node);
    await still(page);
    const withFocus = await around(page, node);
    // 途中で通る矢印は選ばれて周りの見た目も変えるので、同じ状態でフォーカスだけを外して比べる。
    await node.evaluate((element) => element.blur());
    const plain = await around(page, node);
    expect(withFocus.equals(plain), 'フォーカスで見た目が変わる').toBe(false);

    await tabTo(page, node);
    await still(page);
    await page.keyboard.press('Enter');
    await expect(node).toHaveClass(/selected/);
    const selectedFocus = await around(page, node);
    await node.evaluate((element) => element.blur());
    const selectedOnly = await around(page, node);
    expect(selectedFocus.equals(selectedOnly), '選択中でもフォーカスが分かる').toBe(false);
    expect(withFocus.equals(selectedOnly), 'フォーカスと選択を見分けられる').toBe(false);

    await tabTo(page, label);
    await still(page);
    const labelFocus = await around(page, label);
    await label.evaluate((element) => element.blur());
    await expect(label).toHaveAttribute('aria-pressed', 'true');
    expect(labelFocus.equals(await around(page, label)), '矢印もフォーカスが分かる').toBe(false);
  });

  test(`図の中の Tab の停止は、縮小してもすべて枠が見える（${name}）`, async ({ page }) => {
    await open(page, url);
    for (const zoomOut of [0, 6]) {
      for (let index = 0; index < zoomOut; index++)
        await page.locator('.react-flow__controls-zoomout').click();
      await still(page);
      const stops = await tabThrough(page);
      expect(stops.filter((stop) => stop.kind === '部品').map((stop) => stop.name)).toEqual(
        expect.arrayContaining(['area', 'api', 'other']),
      );
      expect(stops.filter((stop) => stop.kind === '矢印')).toHaveLength(1);
      for (const stop of stops) expect(stop.style, stop.name).not.toBe('none');
      for (const stop of stops.filter((stop) => stop.kind !== 'その他')) {
        expect(stop.width, `${stop.name} の枠の太さ`).toBeGreaterThan(2);
        expect(stop.width, `${stop.name} の枠の太さ`).toBeLessThan(4);
        expect(stop.color, stop.name).toBe('rgb(20, 33, 61)');
      }
    }
  });

  test(`マウスで押した部品と矢印には、フォーカスの枠を出さない（${name}）`, async ({ page }) => {
    await open(page, url);
    for (const target of [
      page.locator('.react-flow__node[data-id="api"]'),
      page.locator('.connection-label'),
    ]) {
      await target.click();
      await expect(target).toBeFocused();
      await expect(target).toHaveCSS('outline-style', 'none');
    }
  });
}
