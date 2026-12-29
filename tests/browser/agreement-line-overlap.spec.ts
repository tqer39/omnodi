import { parseDSL } from '../../src/core/parser.js';
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expectAgreementGeometry } from './agreement-geometry.js';

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

for (const surface of ['本体', '共有 HTML'])
  for (const width of [375, 1280])
    for (const fixture of [
      'spacing-dense',
      'spacing-roadmap',
      'spacing-signin',
      'network-12-chain',
      'self-column',
      'network-9-return',
      'network-3-return',
      'boundary-stops',
      'boundary-long-stops',
    ])
      test(`別手順と自己ループの主線を重ねない（${surface}、${width}px、${fixture}）`, async ({
        page,
      }) => {
        const folder = mkdtempSync(join(tmpdir(), 'omnodi-line-overlap-'));
        try {
          const input = join(process.cwd(), 'tests/fixtures/agreement-review', `${fixture}.infra`);
          await page.setViewportSize({ width, height: 900 });
          await page.emulateMedia({ reducedMotion: 'reduce' });
          if (surface === '本体') {
            await page.goto(
              `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}/flow-editor.html`,
            );
            await page.locator('#open').setInputFiles(input);
          } else {
            const output = join(folder, 'shared.html');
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
          await expect(page.locator('.node')).toHaveCount(
            parseDSL(readFileSync(input, 'utf8')).diagram!.agreement!.components.length,
          );
          if (fixture === 'boundary-long-stops' && surface === '共有 HTML') {
            const legend = await page.evaluate(() => {
              const svg = (window as unknown as { __agreementSVG: () => string }).__agreementSVG();
              const exported = new DOMParser().parseFromString(svg, 'image/svg+xml');
              return [...exported.querySelectorAll('.region-label')]
                .map((n) => n.textContent)
                .join('');
            });
            expect(legend).toContain('資料を受け付けて確認する内側の区画'.repeat(5));
            expect(legend).toContain('資料を外の担当へ届ける外側の区画'.repeat(5));
          }
          const positions = await page
            .locator('.node rect')
            .evaluateAll((nodes) => nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')]));
          const scroll = await page.locator('.canvas').evaluate((element) => {
            element.scrollLeft = 120;
            element.scrollTop = 120;
            return {
              left: element.scrollLeft,
              top: element.scrollTop,
              width: element.scrollWidth,
              clientWidth: element.clientWidth,
              height: element.scrollHeight,
              clientHeight: element.clientHeight,
            };
          });
          if (scroll.width > scroll.clientWidth) expect(scroll.left).toBeGreaterThan(0);
          if (scroll.height > scroll.clientHeight) expect(scroll.top).toBeGreaterThan(0);
          for (const detail of ['やさしく', 'くわしく']) {
            await page.getByRole('button', { name: detail, exact: true }).click();
            await expectAgreementGeometry(page);
            await page.locator('.step-list li').last().click();
            await page.locator('.canvas').focus();
            await page.mouse.move(0, 0);
            await expectAgreementGeometry(page);
            expect(
              await page
                .locator('.node rect')
                .evaluateAll((nodes) =>
                  nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')]),
                ),
            ).toEqual(positions);
            expect(
              await page
                .locator('.canvas')
                .evaluate((element) => ({ left: element.scrollLeft, top: element.scrollTop })),
            ).toEqual({ left: scroll.left, top: scroll.top });
          }
        } finally {
          rmSync(folder, { recursive: true, force: true });
        }
      });
