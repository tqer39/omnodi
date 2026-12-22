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

test('密な25手順のSVG書き出しも短時間で終わる', async ({ page }, info) => {
  const { execFileSync } = await import('node:child_process');
  const output = info.outputPath('dense.svg');
  const start = performance.now();
  execFileSync(process.execPath, [
    'dist/cli.js',
    'svg',
    'tests/fixtures/agreement-review/spacing-dense.infra',
    '--style',
    'agreement',
    '--out',
    output,
  ]);
  expect(performance.now() - start).toBeLessThan(1500);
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
