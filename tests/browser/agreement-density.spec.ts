import { test, expect } from '@playwright/test';
import { densityFixture } from '../fixtures/agreement-density.js';
import { serializeDSL } from '../../src/core/serialize.js';
import { expectAgreementGeometry } from './agreement-geometry.js';
import { readFileSync } from 'node:fs';
import { embedAgreement } from '../../src/agreement/share.js';

const base = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] }, reducedMotion: 'reduce' });

test('狭い画面の固定再生で受け手と番号を操作部の上へ出す', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 900 });
  await page.setContent(
    embedAgreement(readFileSync('dist/agreement-template.html', 'utf8'), {
      agreement: densityFixture(8),
      title: '架空の資料処理',
      allowFree: true,
    }),
  );
  await page.locator('#perspectives [data-value=network]').click();
  for (let i = 0; i < 5; i++) {
    await page.locator('#next').click();
    const bounds = await page.evaluate(() => {
      const edge = document.querySelector('.edge.active')!;
      const target = document
        .querySelector(`.node[data-component="${edge.getAttribute('data-target')}"] rect`)!
        .getBoundingClientRect();
      const badge = edge.querySelector('.step-badge')!.getBoundingClientRect();
      const canvas = document.querySelector('.canvas')!.getBoundingClientRect();
      const panel = document.querySelector('.playback-panel')!.getBoundingClientRect();
      return {
        top: Math.max(0, canvas.top),
        bottom: Math.min(innerHeight, canvas.bottom, panel.top),
        target: { top: target.top, bottom: target.bottom },
        badge: { top: badge.top, bottom: badge.bottom },
      };
    });
    for (const box of [bounds.target, bounds.badge]) {
      expect(box.top).toBeGreaterThanOrEqual(bounds.top);
      expect(box.bottom).toBeLessThanOrEqual(bounds.bottom);
    }
  }
});

test('固定再生は枠外の手順だけ追い、詳しさとマウスの確認では表示位置を動かさない', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const agreement = densityFixture(12);
  agreement.components.forEach((c, i) => {
    c.label = `資料受付確認連絡処理基盤 ${i + 1}`;
  });
  await page.setContent(
    embedAgreement(readFileSync('dist/agreement-template.html', 'utf8'), {
      agreement,
      title: '架空の資料処理',
      allowFree: true,
    }),
  );
  await page.locator('#perspectives [data-value=network]').click();
  const canvas = page.locator('.canvas');
  const scroll = () => page.evaluate(() => scrollY);
  await page.locator('#next').click();
  const firstShown = await scroll();
  await page.locator('#previous').click();
  await page.locator('#next').click();
  expect(await scroll()).toEqual(firstShown);
  await page.locator('.step-list li').nth(2).click();
  expect(await scroll()).toBeGreaterThan(firstShown);
  await page.evaluate(() => scrollTo(0, 0));
  const shown = await scroll();
  await page.getByRole('button', { name: 'くわしく', exact: true }).click();
  expect(await scroll()).toEqual(shown);
  await page.locator('.step-list li').first().hover();
  expect(await scroll()).toEqual(shown);
  await page.locator('h1').hover();
  await page.locator('#interaction [data-value=free]').click();
  await canvas.hover();
  await page.mouse.wheel(0, -100);
  await expect(page.locator('.world')).not.toHaveAttribute('transform', 'translate(0 0) scale(1)');
  await page.locator('#interaction [data-value=fixed]').click();
  await expect(page.locator('.world')).toHaveAttribute('transform', 'translate(0 0) scale(1)');
  expect(await canvas.evaluate((c) => ({ left: c.scrollLeft, top: c.scrollTop }))).toEqual({
    left: 0,
    top: 0,
  });
});

for (const surface of ['本体', '共有 HTML'])
  for (const width of [400, 800, 1280, 1440, 1920])
    for (const colorScheme of ['light', 'dark'] as const)
      test(`部品の多い区画と固定再生 ${surface}/${width}/${colorScheme}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 720 });
        await page.emulateMedia({ colorScheme });
        for (const count of [3, 5, 8, 12]) {
          const agreement = densityFixture(count, true, count === 5 || count === 12);
          const source = serializeDSL({
            version: 1,
            title: '架空の資料処理',
            agreement,
            resources: [],
            connections: [],
            views: [],
            diagnostics: [],
          });
          if (surface === '本体') {
            await page.goto(`${base}/flow-editor.html`);
            await page.locator('#open').setInputFiles({
              name: 'fictional.infra',
              mimeType: 'text/plain',
              buffer: Buffer.from(source),
            });
          } else
            await page.setContent(
              embedAgreement(readFileSync('dist/agreement-template.html', 'utf8'), {
                agreement,
                title: '架空の資料処理',
                allowFree: true,
              }),
            );
          await page.addStyleTag({ content: '::-webkit-scrollbar { width:15px; height:15px }' });
          for (const perspective of ['process', 'network', 'authentication', 'security']) {
            await page.locator(`#perspectives [data-value=${perspective}]`).click();
            for (const detail of ['やさしく', 'くわしく']) {
              await page.getByRole('button', { name: detail, exact: true }).click();
              await expectAgreementGeometry(page);
              const before = await page
                .locator('.node rect')
                .evaluateAll((nodes) => nodes.map((n) => n.outerHTML));
              await page.locator('#next').click();
              await expectAgreementGeometry(page);
              expect(
                await page
                  .locator('.node rect')
                  .evaluateAll((nodes) => nodes.map((n) => n.outerHTML)),
              ).toEqual(before);
              const geometry = await page.locator('.canvas').evaluate((canvas) => {
                const labels = [...canvas.querySelectorAll<SVGGraphicsElement>('svg text')];
                return {
                  font: Math.min(
                    ...labels.map(
                      (n) => parseFloat(getComputedStyle(n).fontSize) * n.getScreenCTM()!.a,
                    ),
                  ),
                  left: canvas.scrollLeft,
                  top: canvas.scrollTop,
                  height: canvas.clientHeight,
                  scrollHeight: canvas.scrollHeight,
                  width: canvas.clientWidth,
                  scrollWidth: canvas.scrollWidth,
                };
              });
              expect(geometry.font).toBeGreaterThanOrEqual(14);
              expect(geometry.scrollHeight).toBeLessThanOrEqual(geometry.height + 1);
              expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.width + 1);
              await page.locator('.canvas').hover();
              await page.mouse.wheel(0, 180);
              const after = await page
                .locator('.canvas')
                .evaluate((canvas) => ({ left: canvas.scrollLeft, top: canvas.scrollTop }));
              expect(after).toEqual({ left: geometry.left, top: geometry.top });
              await page.locator('#previous').click();
            }
          }
        }
      });
