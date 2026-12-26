import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { expectAgreementGeometry } from './agreement-geometry.js';

const input = 'tests/fixtures/agreement-review/search-limit.infra';

async function open(page: Page, surface: string, output: string): Promise<void> {
  if (surface === '本体') {
    await page.goto(`http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}/flow-editor.html`);
    await page.locator('#open').setInputFiles(input);
  } else {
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
  }
  await expect(page.locator('.node')).toHaveCount(9);
}

for (const surface of ['本体', '共有 HTML'])
  for (const width of [400, 1280])
    test(`探索が上限に達した図も横に広げず、間隔と直角の線を保つ（${surface}、${width}px）`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 720 });
      await open(page, surface, info.outputPath('search-limit.html'));
      const positions = () =>
        page
          .locator('.node rect')
          .evaluateAll((ns) => ns.map((n) => [n.getAttribute('x'), n.getAttribute('y')]));
      const before = await positions();
      for (const detail of ['やさしく', 'くわしく']) {
        await page.getByRole('button', { name: detail, exact: true }).click();
        const drawn = await page
          .locator('.canvas svg')
          .evaluate((svg) => (svg as SVGSVGElement).viewBox.baseVal.width);
        expect(drawn).toBeLessThanOrEqual(960);
        const lines = await page.locator('.edge > path:first-of-type').evaluateAll((paths) =>
          paths.map((path) => {
            const values = path
              .getAttribute('d')!
              .match(/-?\d+(?:\.\d+)?/g)!
              .map(Number);
            return Array.from({ length: values.length / 2 }, (_, i) => [
              values[i * 2],
              values[i * 2 + 1],
            ]);
          }),
        );
        for (const points of lines)
          for (const [i, p] of points.slice(1).entries())
            expect(p[0] === points[i][0] || p[1] === points[i][1]).toBe(true);
        // 長く平行に走る通路が実際にあり、中心をちょうど 24px 離していることを確かめる。
        const long = lines.flatMap((points) =>
          points.slice(1).flatMap((p, i) => {
            const [top, bottom] = [p[1], points[i][1]].sort((a, b) => a - b);
            return p[0] === points[i][0] && bottom - top >= 480 ? [{ x: p[0], top, bottom }] : [];
          }),
        );
        const gaps = long.flatMap((a, i) =>
          long
            .slice(i + 1)
            .filter((b) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) >= 240)
            .map((b) => Math.abs(a.x - b.x)),
        );
        expect(Math.min(...gaps)).toBe(24);
        await expectAgreementGeometry(page);
        await page.getByRole('button', { name: '次のステップ', exact: true }).click();
        await expectAgreementGeometry(page);
        expect(await positions()).toEqual(before);
      }
    });

test('間隔の検査は、近すぎる平行線と番号札のそばの線を見つける', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, '本体', '');
  await expectAgreementGeometry(page);
  const insert = (gap: number, target: 'line' | 'badge') =>
    page.locator('.canvas svg').evaluate(
      (svg, { gap, target }) => {
        const edges = [...svg.querySelectorAll('.edge')];
        const moved = edges.at(-1)!.querySelector('path')!;
        if (target === 'badge') {
          const badge = edges[0].querySelector('.step-badge')!;
          const [x, y, width] = ['x', 'y', 'width'].map((k) => Number(badge.getAttribute(k)));
          const half = parseFloat(getComputedStyle(moved).strokeWidth) / 2;
          // 札の上を横切る短い線を、外側の縁が札から gap だけ離れるように置く。
          moved.setAttribute('d', `M ${x} ${y - gap - half} L ${x + width} ${y - gap - half}`);
          return;
        }
        const values = edges[0]
          .querySelector('path')!
          .getAttribute('d')!
          .match(/-?\d+(?:\.\d+)?/g)!
          .map(Number);
        for (let i = 2; i < values.length; i += 2)
          if (values[i] === values[i - 2] && Math.abs(values[i + 1] - values[i - 1]) >= 480) {
            const x = values[i] + gap;
            moved.setAttribute('d', `M ${x} ${values[i - 1]} L ${x} ${values[i + 1]}`);
            return;
          }
        throw new Error('長い縦の線がありません');
      },
      { gap, target },
    );
  const parallel = /平行な線 0\/\d+ の中心が24px未満/;
  const badge = /番号札と別の線の外縁の空きが16px未満 s1:/;
  const failure = async () => {
    try {
      await expectAgreementGeometry(page);
      return '';
    } catch (error) {
      return String(error);
    }
  };
  await insert(23, 'line');
  expect(await failure()).toMatch(parallel);
  await insert(24, 'line');
  expect(await failure()).not.toMatch(parallel);
  await insert(15, 'badge');
  expect(await failure()).toMatch(badge);
  await insert(16, 'badge');
  expect(await failure()).not.toMatch(badge);
});
