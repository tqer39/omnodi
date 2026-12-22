import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { expectAgreementGeometry } from './agreement-geometry.js';

for (const surface of ['本体', '共有 HTML'])
  for (const width of [400, 1280])
    test(`区画の枠・全文・直角の線・線上の番号を保つ ${surface}/${width}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 720 });
      const input = 'tests/fixtures/agreement-review/region-corridors.infra';
      if (surface === '本体') {
        await page.goto(
          `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}/flow-editor.html`,
        );
        await page.locator('#open').setInputFiles(input);
      } else {
        const output = info.outputPath('regions.html');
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
      const positions = await page
        .locator('.node rect')
        .evaluateAll((ns) => ns.map((n) => [n.getAttribute('x'), n.getAttribute('y')]));
      for (const detail of ['やさしく', 'くわしく']) {
        await page.getByRole('button', { name: detail, exact: true }).click();
        await expect(
          page.locator('.region-label').filter({ hasText: '中間の連絡と確認を受け持つ担当の区画' }),
        ).toHaveCount(1);
        expect((await page.locator('.region-label').allTextContents()).join('')).not.toContain('…');
        await expect(
          page.locator('.region-label').filter({ hasText: '外側の担当' }).locator('tspan'),
        ).toHaveCount(1);
        const headings = await page.locator('.region-label').evaluateAll((labels) => {
          const regions = [...document.querySelectorAll<SVGRectElement>('.region rect')];
          return labels.map((label, i) => {
            const text = label as SVGTextElement;
            return {
              left: text.x.baseVal[0].value - regions[i].x.baseVal.value,
              top: text.y.baseVal[0].value - regions[i].y.baseVal.value,
              anchor: getComputedStyle(text).textAnchor,
            };
          });
        });
        for (const heading of headings) {
          expect(heading.left).toBe(10);
          expect(heading.top).toBe(22);
          expect(heading.anchor).toBe('start');
        }
        await expect(page.locator('.badge-leader')).toHaveCount(0);
        const orthogonal = await page.locator('.edge > path:first-of-type').evaluateAll((ps) =>
          ps.every((p) => {
            const values = p
              .getAttribute('d')!
              .match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)!
              .map(Number);
            for (let i = 2; i < values.length; i += 2)
              if (values[i] !== values[i - 2] && values[i + 1] !== values[i - 1]) return false;
            return true;
          }),
        );
        expect(orthogonal).toBe(true);
        await expectAgreementGeometry(page);
        const scroll = await page.locator('.canvas').evaluate((canvas) => {
          canvas.scrollTop = canvas.scrollHeight;
          canvas.scrollLeft = canvas.scrollWidth;
          const band = document.querySelector('.playback-panel')!.getBoundingClientRect();
          window.scrollBy(0, canvas.getBoundingClientRect().bottom - band.top + 20);
          return {
            horizontal: canvas.scrollWidth > canvas.clientWidth + 1,
            bottom: canvas.querySelector('svg')!.getBoundingClientRect().bottom,
            band: document.querySelector('.playback-panel')!.getBoundingClientRect().top,
          };
        });
        expect(scroll.bottom).toBeLessThanOrEqual(scroll.band);
        if (scroll.horizontal) await expect(page.locator('.map-scroll-note')).toBeVisible();
        await page.getByRole('button', { name: '次のステップ', exact: true }).click();
        await expectAgreementGeometry(page);
        expect(
          await page
            .locator('.node rect')
            .evaluateAll((ns) => ns.map((n) => [n.getAttribute('x'), n.getAttribute('y')])),
        ).toEqual(positions);
      }
    });
