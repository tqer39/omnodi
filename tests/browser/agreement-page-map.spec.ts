import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { densityFixture } from '../fixtures/agreement-density.js';
import { embedAgreement } from '../../src/agreement/share.js';
import { expectAgreementGeometry } from './agreement-geometry.js';

test.use({ reducedMotion: 'reduce' });

for (const width of [400, 800, 1280, 1440, 1920])
  test(`固定の全体像は全ての部品をページに展開する ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.setContent(
      embedAgreement(readFileSync('dist/agreement-template.html', 'utf8'), {
        agreement: densityFixture(12, true),
        title: '架空の資料処理',
        allowFree: true,
      }),
    );
    for (const perspective of ['process', 'network', 'authentication', 'security']) {
      await page.locator(`#perspectives [data-value=${perspective}]`).click();
      for (const detail of ['simple', 'full']) {
        await page.locator(`#detail [data-value=${detail}]`).click();
        const metrics = await page.locator('.canvas').evaluate((canvas) => {
          const frame = canvas.getBoundingClientRect(),
            sequence = document.querySelector('.sequence-panel')!.getBoundingClientRect();
          return {
            height: canvas.clientHeight,
            scrollHeight: canvas.scrollHeight,
            width: canvas.clientWidth,
            scrollWidth: canvas.scrollWidth,
            sequenceGap: sequence.top - frame.bottom,
            nodes: [...canvas.querySelectorAll('.node rect')].map((n) => {
              const r = n.getBoundingClientRect();
              return { top: r.top - frame.top, bottom: r.bottom - frame.top };
            }),
          };
        });
        expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.height + 1);
        expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.width + 1);
        expect(metrics.sequenceGap).toBeCloseTo(0, 0);
        for (const node of metrics.nodes) {
          expect(node.top).toBeGreaterThanOrEqual(0);
          expect(node.bottom).toBeLessThanOrEqual(metrics.height + 1);
        }
        await expectAgreementGeometry(page);
      }
    }
  });

test('固定再生はページで現在の手順だけ追い、見えているときは送らない', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.setContent(
    embedAgreement(readFileSync('dist/agreement-template.html', 'utf8'), {
      agreement: densityFixture(12, true),
      title: '架空の資料処理',
      allowFree: true,
    }),
  );
  await page.locator('#perspectives [data-value=network]').click();
  const positions = () =>
    page.locator('.node rect').evaluateAll((nodes) => nodes.map((n) => n.outerHTML));
  const before = await positions();
  await page.locator('.step-list li').nth(7).click();
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  const visible = await page.evaluate(() => {
    const edge = document.querySelector('.edge.active')!,
      target = document
        .querySelector(`.node[data-component="${edge.getAttribute('data-target')}"] rect`)!
        .getBoundingClientRect();
    const badge = edge.querySelector('.step-badge')!.getBoundingClientRect(),
      panel = document.querySelector('.playback-panel')!.getBoundingClientRect();
    return {
      target: { top: target.top, bottom: target.bottom },
      badge: { top: badge.top, bottom: badge.bottom },
      bottom: Math.min(innerHeight, panel.top),
      inner: document.querySelector('.canvas')!.scrollTop,
    };
  });
  for (const box of [visible.target, visible.badge]) {
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(visible.bottom);
  }
  expect(visible.inner).toBe(0);
  const shown = await page.evaluate(() => scrollY);
  await page.locator('#previous').click();
  await page.locator('#next').click();
  expect(await page.evaluate(() => scrollY)).toBe(shown);
  await page.locator('#detail [data-value=full]').evaluate((b) => (b as HTMLButtonElement).click());
  expect(await page.evaluate(() => scrollY)).toBe(shown);
  expect(await positions()).toEqual(before);
  await page.locator('.canvas').hover();
  const beforeWheel = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, 140);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(beforeWheel);
  expect(await page.locator('.canvas').evaluate((c) => c.scrollTop)).toBe(0);
  await expect(page.locator('.world')).toHaveAttribute('transform', 'translate(0 0) scale(1)');
  await page
    .locator('#interaction [data-value=free]')
    .evaluate((b) => (b as HTMLButtonElement).click());
  expect(await page.locator('.canvas').evaluate((c) => c.clientHeight)).toBeLessThanOrEqual(550);
  await page.locator('.canvas').hover();
  await page.mouse.wheel(0, -80);
  await expect(page.locator('.world')).not.toHaveAttribute('transform', 'translate(0 0) scale(1)');
});

test('横幅を確保できない画面だけ、図の続きを案内する', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 900 });
  await page.setContent(
    embedAgreement(readFileSync('dist/agreement-template.html', 'utf8'), {
      agreement: densityFixture(5),
      title: '架空の資料処理',
      allowFree: true,
    }),
  );
  await expect(page.locator('.map-overflow-hint')).toBeVisible();
  const hint = await page.locator('.map-overflow-hint').boundingBox();
  const frame = await page.locator('.canvas').boundingBox();
  expect(hint!.y + hint!.height).toBeLessThanOrEqual(frame!.y);
  const size = await page.locator('.canvas').evaluate((c) => ({
    height: c.clientHeight,
    fullHeight: c.scrollHeight,
    width: c.clientWidth,
    fullWidth: c.scrollWidth,
  }));
  expect(size.fullWidth).toBeGreaterThan(size.width);
  expect(size.fullHeight).toBeLessThanOrEqual(size.height + 1);
});

test('通常設定ではページの滑らかな追従後も手順と札が操作帯に隠れない', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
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
    await expect
      .poll(() =>
        page.evaluate(() => {
          const edge = document.querySelector('.edge.active')!;
          const target = document.querySelector(
            `.node[data-component="${edge.getAttribute('data-target')}"] rect`,
          )!;
          const limit = Math.min(
            innerHeight,
            document.querySelector('.playback-panel')!.getBoundingClientRect().top,
          );
          return [target, edge.querySelector('.step-badge')!].every((n) => {
            const r = n.getBoundingClientRect();
            return r.top >= 0 && r.bottom <= limit;
          });
        }),
      )
      .toBe(true);
  }
  expect(await page.locator('.canvas').evaluate((c) => c.scrollTop)).toBe(0);
});
