import { expectAgreementGeometry } from './agreement-geometry.js';
import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseDSL } from '../../src/core/parser.js';
import { agreementSequence } from '../../src/agreement/sequence.js';

for (const font of ['Arial', '"Hiragino Sans","Yu Gothic",sans-serif'])
  for (const weight of [400, 700])
    test(`シーケンスの広い英字も隣接する160pxに収まる（${font}・${weight}）`, async ({ page }) => {
      const agreement = parseDSL(readFileSync('examples/agreement-order.infra', 'utf8')).diagram!
        .agreement!;
      agreement.components.forEach((c) => (c.label = 'w'.repeat(30)));
      for (const action of ['w'.repeat(45), 'W'.repeat(45), '漢字'.repeat(22), '👩‍💻'.repeat(22)]) {
        const step = { ...agreement.flows[0].chapters[0].steps[0], action };
        await page.setContent(
          `<style>.sequence text,.sequence-heading text {font: ${weight} 14px ${font}}</style>` +
            agreementSequence(agreement, [step], [1], 1),
        );
        const boxes = await page.locator('.sequence-message tspan').evaluateAll((nodes) =>
          nodes.map((n) => {
            const r = (n as SVGGraphicsElement).getBBox();
            return { x: r.x, right: r.x + r.width };
          }),
        );
        for (const box of boxes) {
          expect(box.x).toBeGreaterThanOrEqual(80);
          expect(box.right).toBeLessThanOrEqual(240);
        }
        for (const label of await page.locator('.sequence-heading text').evaluateAll((nodes) =>
          nodes.map((n) => {
            const r = (n as SVGGraphicsElement).getBBox();
            return { x: r.x, right: r.x + r.width, center: Number(n.getAttribute('x')) };
          }),
        )) {
          expect(label.x).toBeGreaterThanOrEqual(label.center - 80);
          expect(label.right).toBeLessThanOrEqual(label.center + 80);
        }
      }
    });

// 書き出し時間の大半はブラウザーの起動で、CI の混み具合により数倍揺れる。
// 同じ起動だけをする処理と交互に測り、混雑の影響を打ち消して書き出し自体の重さを比べる。
const browserOnly = `
  import { chromium } from '@playwright/test';
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  await page.evaluate(() => document.querySelector('svg').outerHTML);
  await browser.close();
`;

test('密な25手順のSVG書き出しも短時間で終わる', async ({ page }, info) => {
  test.setTimeout(60_000);
  const { execFileSync } = await import('node:child_process');
  const output = info.outputPath('dense.svg');
  const measure = (args: string[]): number => {
    const start = performance.now();
    execFileSync(process.execPath, args);
    return performance.now() - start;
  };
  const measureBaseline = () => measure(['--input-type=module', '--eval', browserOnly]);
  const measureExport = () =>
    measure([
      'dist/cli.js',
      'svg',
      'tests/fixtures/agreement-review/spacing-dense.infra',
      '--style',
      'agreement',
      '--out',
      output,
    ]);
  // 初回だけのファイル読み込みを測定に含めない。
  measureBaseline();
  measureExport();
  const baseline: number[] = [];
  const dense: number[] = [];
  for (let run = 0; run < 5; run++) {
    baseline.push(measureBaseline());
    dense.push(measureExport());
  }
  // 混雑は時間を延ばす方向にだけ働くため、最小値が処理本来の時間に最も近い。
  const ratio = Math.min(...dense) / Math.min(...baseline);
  const summary = `起動のみ ${baseline.map(Math.round)}ms、書き出し ${dense.map(Math.round)}ms、比 ${ratio.toFixed(2)}`;
  console.log(summary);
  // 通常は 2 弱。混雑の残りを許しつつ、書き出し固有の処理が倍を超えて延びれば検出する。
  expect(ratio, summary).toBeLessThan(3);
  await page.setContent(readFileSync(output, 'utf8'));
  await expect(page.locator('.node')).toHaveCount(9);
});

test('通路の部品名も広い英字を枠内に収める', async ({ page }, info) => {
  const input = info.outputPath('wide.infra'),
    output = info.outputPath('wide.html');
  writeFileSync(
    input,
    readFileSync('tests/fixtures/agreement-review/spacing-dense.infra', 'utf8').replace(
      '"窓口a8"',
      '"' + 'w'.repeat(30) + '"',
    ),
  );
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, [
    'dist/cli.js',
    'html',
    input,
    '--style',
    'agreement',
    '--out',
    output,
  ]);
  const { pathToFileURL } = await import('node:url');
  await page.setViewportSize({ width: 375, height: 900 });
  await page.goto(pathToFileURL(output).href);
  await expectAgreementGeometry(page);
});
