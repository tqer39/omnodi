import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { test, expect, type Page } from './fixtures';

const html = 'file://' + resolve('artifacts/viewer-overview.html');
const title =
  '架空の通販サイトの注文処理と在庫連携および配送手配までを一枚で見渡すための構成図（説明用の見本）';
const sizes = [
  [1440, 900],
  [1280, 800],
  [1024, 768],
] as const;

/** 10 コマ続けて同じ位置になるまで待つ。 */
const settled = (page: Page) =>
  page
    .locator('.react-flow__viewport')
    .first()
    .evaluate(
      (element) =>
        new Promise<void>((done) => {
          let last = '';
          let still = 0;
          const check = () => {
            const now = (element as HTMLElement).style.transform;
            still = now === last ? still + 1 : 0;
            last = now;
            if (still >= 10) done();
            else requestAnimationFrame(check);
          };
          check();
        }),
    );

for (const [width, height] of sizes)
  test(`書き出した HTML は題名を全文で出し、全体表示で縮小地図に部品を重ねない ${width}×${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto(html);
    const heading = page.locator('.document-title');
    await expect(heading).toHaveText(title);
    await expect(heading).toBeVisible();
    // 行の打ち切りも横のはみ出しもなく、全文が見えている。
    const box = await heading.evaluate((element) => ({
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }));
    expect(box.scrollHeight).toBeLessThanOrEqual(box.clientHeight);
    expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);

    const nodes = page.locator('.react-flow__node');
    await expect(nodes).toHaveCount(22);
    // 全体表示が済むと、縦に長い図の部品がすべて画面に収まる。
    await expect
      .poll(() =>
        page.evaluate(() => {
          const pane = document.querySelector('.react-flow')!.getBoundingClientRect();
          return [...document.querySelectorAll('.react-flow__node')].every((node) => {
            const rect = node.getBoundingClientRect();
            return rect.top >= pane.top && rect.bottom <= pane.bottom;
          });
        }),
      )
      .toBe(true);
    await settled(page);
    const hidden = await page.evaluate(() => {
      const map = document.querySelector('.react-flow__minimap')!.getBoundingClientRect();
      return [...document.querySelectorAll<HTMLElement>('.react-flow__node')]
        .filter((node) => {
          const rect = node.getBoundingClientRect();
          return (
            rect.right > map.left &&
            rect.left < map.right &&
            rect.bottom > map.top &&
            rect.top < map.bottom
          );
        })
        .map((node) => node.dataset.id);
    });
    expect(hidden).toEqual([]);
  });

test('上の帯と全体表示を変えても、画面から書き出す SVG は CLI の SVG と同じ', async ({
  page,
}, info) => {
  const out = info.outputPath('cli.svg');
  execFileSync(process.execPath, [
    'dist/cli.js',
    'svg',
    'tests/fixtures/viewer-overview.infra',
    '--out',
    out,
  ]);
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(html);
  await expect(page.locator('.react-flow__node')).toHaveCount(22);
  await page.getByRole('button', { name: 'ダウンロード・印刷', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'SVG をダウンロード', exact: true }).click();
  const saved = readFileSync(await (await download).path(), 'utf8');
  expect(saved).toBe(readFileSync(out, 'utf8'));
});

/** 元の上の帯の高さ。題名の段を足しても、図の領域を狭くしない。 */
const headerHeights = [
  [1440, 900, 74],
  [600, 800, 64],
] as const;
const titles = [
  ['1 行', '架空の構成'],
  ['2 行を超える長さ', title.repeat(4)],
  ['空', ''],
] as const;

for (const [width, height, expected] of headerHeights)
  test(`題名が 1 行・長い・空のどれでも、上の部分の高さは元と同じ ${width}×${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}/viewer.html`);
    const heading = page.locator('.document-title');
    const panes = new Set<string>();
    for (const [name, text] of titles) {
      await page.locator('input[type=file]').setInputFiles({
        name: 'title.infra',
        mimeType: 'text/plain',
        buffer: Buffer.from(`diagram "${text}" version=1 { external.user user "利用者" }`),
      });
      await expect(page.locator('.react-flow__node')).toHaveCount(1);
      await expect(heading, name).toHaveText(text);
      await expect(heading, name).toHaveAttribute('title', text);
      const box = await page.evaluate(() => ({
        header: document.querySelector('.app-header')!.getBoundingClientRect().height,
        pane: JSON.stringify(document.querySelector('.react-flow')!.getBoundingClientRect()),
      }));
      expect(box.header, name).toBe(expected);
      panes.add(box.pane);
    }
    // 図の領域の位置と大きさも、題名で変わらない。
    expect(panes.size).toBe(1);
  });
