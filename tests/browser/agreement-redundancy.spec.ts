import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { expectAgreementGeometry } from './agreement-geometry.js';

let folder: string, html: string;
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'omnodi-redundancy-'));
  html = join(folder, 'diagram.html');
  execFileSync(process.execPath, [
    'dist/cli.js',
    'html',
    'examples/agreement-redundant.infra',
    '--style',
    'agreement',
    '--out',
    html,
  ]);
});
test.afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** 線・番号札・区画・部品の位置。まとめた箱だけは部品の一覧から分ける。 */
const positions = (page: Page) =>
  page.locator('.canvas svg').evaluate((svg) => {
    const read = (selector: string, keys: string[]) =>
      [...svg.querySelectorAll(selector)].map((e) => keys.map((k) => e.getAttribute(k)));
    const box = ['x', 'y', 'width', 'height'];
    const boxes = (selector: string) =>
      Object.fromEntries(
        [...svg.querySelectorAll(selector)].map((e) => [
          e.getAttribute('data-component')!,
          box.map((k) => Number(e.querySelector('rect')!.getAttribute(k))),
        ]),
      );
    return {
      size: svg.getAttribute('viewBox'),
      lines: read('.edge > path:first-of-type', ['d']),
      badges: read('.step-badge', box),
      regions: read('.region > rect', box),
      nodes: boxes('.node:not([data-members])'),
      merged: boxes('.node[data-members]'),
    };
  });
const detail = (page: Page, value: string) => page.click(`#detail [data-value="${value}"]`);

for (const width of [1280, 400])
  for (const scheme of ['light', 'dark'] as const)
    test(`冗長な組をまとめても図を動かさない（${width}px・${scheme}）`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 860 });
      await page.goto(pathToFileURL(html).href);
      for (const view of ['process', 'network', 'authentication', 'security']) {
        await page.click(`#perspectives [data-value="${view}"]`);
        await detail(page, 'simple');
        const simple = await positions(page);
        await expectAgreementGeometry(page);
        const merged = page.locator('.node[data-members]');
        await expect(merged).toHaveCount(1);
        await expect(merged).toHaveAttribute('data-members', 'apiA apiB');
        await expect(merged.locator('.node-label')).toHaveText(/予約 API\s*A・B/);
        expect((await merged.locator('text.node-subtitle').allTextContents()).join('')).toContain(
          '1 台あれば動く',
        );
        for (const text of await merged.locator('text').all()) {
          expect(
            await text.evaluate(
              (t) =>
                parseFloat(getComputedStyle(t).fontSize) *
                (t as SVGGraphicsElement).getScreenCTM()!.a,
            ),
          ).toBeGreaterThanOrEqual(14);
        }
        await detail(page, 'full');
        const full = await positions(page);
        await expectAgreementGeometry(page);
        const { apiA, apiB, ...rest } = full.nodes;
        expect(simple.nodes).toEqual(rest);
        for (const key of ['size', 'lines', 'badges', 'regions'] as const)
          expect(simple[key]).toEqual(full[key]);
        // まとめた箱は、展開した 2 台の範囲とちょうど同じ。
        expect(simple.merged).toEqual({
          apiA: [apiA[0], apiA[1], apiA[2], apiB[1] + apiB[3] - apiA[1]],
        });
      }
    });

test('まとめた箱も、再生・描き足し・一覧の確認で両方の部品を指す', async ({ page }) => {
  await page.goto(pathToFileURL(html).href);
  const merged = page.locator('.node[data-members]');
  await page.click('#presentation [data-value="build"]');
  await expect(merged).toHaveAttribute('visibility', 'hidden');
  // 送り手だけの手順でも、もう 1 台（B）への手順でも、同じ箱を強める。
  for (const position of [2, 3, 5]) {
    await page.click(`.step-list [data-position="${position}"]`);
    await page.mouse.move(0, 0);
    await expect(merged).not.toHaveAttribute('visibility', 'hidden');
    await expect(merged).toHaveClass(/active/);
  }
  await page.click('#presentation [data-value="map"]');
  await page.hover('.step-list [data-position="3"]');
  const frame = await page
    .locator('.preview-layer .preview-node')
    .evaluateAll((items) => items.map((e) => Number(e.getAttribute('height'))));
  const height = Number(await merged.locator('rect').first().getAttribute('height'));
  expect(frame).toContain(height + 8);
  await expect(page.locator('.redundant-note')).toContainText('1 つの箱にまとめています');
  await expect(page.locator('#map-description')).toContainText('2 台のうち 1 台あれば動く');
  await detail(page, 'full');
  await expect(page.locator('.redundant-note')).toHaveCount(0);
});

test('SVG の書き出しでも、やさしくだけ 1 つの箱にする', () => {
  const svg = (level: string) => {
    const output = join(folder, `${level}.svg`);
    execFileSync(process.execPath, [
      'dist/cli.js',
      'svg',
      'examples/agreement-redundant.infra',
      '--style',
      'agreement',
      '--detail',
      level,
      '--out',
      output,
    ]);
    return readFileSync(output, 'utf8');
  };
  expect(svg('simple')).toContain('data-members="apiA apiB"');
  expect(svg('simple')).toContain('箱の左右の短い線は');
  expect(svg('full')).not.toContain('箱の左右の短い線は');
  expect(svg('full')).not.toContain('data-members');
});

test('アイコンと設定値のある組も、詳細で 1 台ずつ示し、間隔を保つ', async ({ page }) => {
  const input = join(folder, 'detail.infra');
  writeFileSync(
    input,
    readFileSync('examples/agreement-redundant.infra', 'utf8').replace(
      /("予約 API [AB]" role="API") \{/g,
      '$1 product="Lambda" icon="aws.lambda" {\n      fact memory state=confirmed value="512 MB"',
    ),
  );
  const output = join(folder, 'detail.html');
  execFileSync(process.execPath, [
    'dist/cli.js',
    'html',
    input,
    '--style',
    'agreement',
    '--out',
    output,
  ]);
  await page.goto(pathToFileURL(output).href);
  for (const view of ['process', 'network', 'authentication', 'security']) {
    await page.click(`#perspectives [data-value="${view}"]`);
    await detail(page, 'simple');
    await expect(page.locator('.node[data-members] .node-icon')).toHaveCount(1);
    await expectAgreementGeometry(page);
    const simple = await positions(page);
    await detail(page, 'full');
    const full = await positions(page);
    expect([simple.lines, simple.badges]).toEqual([full.lines, full.badges]);
    await detail(page, 'parameters');
    await expect(page.locator('.node[data-members]')).toHaveCount(0);
    await expectAgreementGeometry(page);
    // 詳細でも、2 台は縦に隣り合い、上から同じ順に並ぶ。
    const { apiA, apiB } = (await positions(page)).nodes;
    expect([apiB[0], apiB[1]]).toEqual([apiA[0], apiA[1] + apiA[3] + 24]);
  }
});
