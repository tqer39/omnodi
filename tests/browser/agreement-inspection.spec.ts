import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import type { Agreement } from '../../src/core/model.js';
import { test, expect } from '@playwright/test';
import { expectAgreementGeometry } from './agreement-geometry.js';
const offline = new URL('../../artifacts/agreement/order.html', import.meta.url).href;
const shots = 'artifacts/agreement/screenshots';
const progress = (page: import('@playwright/test').Page) => page.locator('#progress');

test('一覧の一時表示・復元・確定と描き足しを図と並べて操作する', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(offline);
  const original = await page
    .locator('.node rect')
    .evaluateAll((nodes) => nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')]));
  const rows = page.locator('.step-list li');
  await expect(rows).toHaveCount(5);
  await rows.nth(2).hover();
  await expect(progress(page)).toHaveText('3 / 5');
  await expect(rows.nth(2)).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('.caption')).toHaveAttribute('aria-live', 'off');
  expect(await page.evaluate(() => scrollY)).toBe(0);
  const frames = await page.locator('.node rect').evaluateAll((nodes) =>
    nodes.map((n) => {
      const b = n.getBoundingClientRect();
      return { top: b.top, bottom: b.bottom };
    }),
  );
  for (const b of frames) {
    expect(b.top).toBeGreaterThan(0);
    expect(b.bottom).toBeLessThanOrEqual(720);
  }
  await page.screenshot({ path: `${shots}/inspect-hover.png` });
  await page.locator('h1').hover();
  await expect(progress(page)).toHaveText('0 / 5');
  await expect(page.locator('.caption')).toHaveAttribute('aria-live', 'polite');
  await rows.nth(3).focus();
  await expect(progress(page)).toHaveText('4 / 5');
  await page.keyboard.press('Enter');
  await page.locator('.canvas').focus();
  await expect(progress(page)).toHaveText('4 / 5');
  await rows.nth(1).click();
  await page.locator('h1').hover();
  await expect(progress(page)).toHaveText('2 / 5');
  expect(
    await page
      .locator('.node rect')
      .evaluateAll((nodes) => nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')])),
  ).toEqual(original);
  await page.getByRole('button', { name: 'くわしく', exact: true }).click();
  await page.getByRole('button', { name: '描き足し', exact: true }).click();
  await rows.nth(4).hover();
  await expect(progress(page)).toHaveText('5 / 5');
  await expect(page.locator('.edge[visibility="hidden"]')).toHaveCount(0);
  await expect(rows).toHaveCount(5);
  await page.locator('h1').hover();
  await expect(progress(page)).toHaveText('2 / 5');
  await expectAgreementGeometry(page);
});

for (const method of ['hover', 'focus'] as const)
  test(`一覧の${method}中だけ再生を止め、残りの待ち時間から再開する`, async ({ page }) => {
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    await page.goto(offline);
    await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'));
    await page.getByRole('button', { name: '再生', exact: true }).click();
    await expect(progress(page)).toHaveText('1 / 5');
    await page.clock.runFor(1000);
    await page.locator('.step-list li').nth(3)[method]();
    await expect(progress(page)).toHaveText('4 / 5');
    await page.clock.runFor(5000);
    await expect(progress(page)).toHaveText('4 / 5');
    if (method === 'hover') await page.locator('h1').hover();
    else await page.locator('.canvas').focus();
    await expect(progress(page)).toHaveText('1 / 5');
    await page.clock.runFor(2199);
    await expect(progress(page)).toHaveText('1 / 5');
    await page.clock.runFor(1);
    await expect(progress(page)).toHaveText('2 / 5');
    await page.locator('.step-list li').nth(3).click();
    await page.locator('h1').hover();
    await page.clock.runFor(10000);
    await expect(progress(page)).toHaveText('4 / 5');
    await expect(page.getByRole('button', { name: '再生', exact: true })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

for (const color of ['light', 'dark'] as const)
  test(`図の中の詳細を4観点の全体像と選択中で確認する（${color}）`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.emulateMedia({ colorScheme: color });
    await page.goto(offline);
    for (const [index, view] of ['処理の流れ', 'ネットワーク', '認証', 'セキュリティ'].entries()) {
      await page.getByRole('button', { name: view, exact: true }).click();
      const fixedCoords = await page
        .locator('.node rect')
        .evaluateAll((nodes) => nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')]));
      for (const detail of ['やさしく', 'くわしく']) {
        await page.getByRole('button', { name: detail, exact: true }).click();
        expect(
          await page
            .locator('.node rect')
            .evaluateAll((nodes) => nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')])),
        ).toEqual(fixedCoords);
        const coords = await page
          .locator('.node rect')
          .evaluateAll((nodes) => nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')]));
        if (detail === 'やさしく') {
          await expect(page.locator('.node-subtitle')).toHaveCount(0);
        } else {
          expect(await page.locator('.node-subtitle').count()).toBeGreaterThan(0);
          expect(await page.locator('.diagram-annotation').count()).toBeGreaterThan(0);
          expect(
            (await page.locator('.diagram-detail-label').allTextContents()).join(''),
          ).not.toContain('未定');
        }
        await expect(page.locator('.detail-overflow')).toHaveCount(0);
        await expectAgreementGeometry(page);
        await page.screenshot({
          path: `${shots}/inspect-${color}-${index}-${detail === 'やさしく' ? 'simple' : 'full'}-overview.png`,
          fullPage: true,
        });
        await page.locator('.step-list li').nth(2).click();
        await page.locator('h1').hover();
        await expect(progress(page)).toContainText('3 /');
        await expect(page.locator('.detail-overflow')).toHaveCount(0);
        if (view === '認証' && detail === 'くわしく') {
          await expect(page.locator('.diagram-detail-label')).toContainText('注文書の保存のみ');
          await expect(page.locator('.diagram-detail-label')).toContainText('許可が必要');
          await expect(page.locator('.step-list [aria-current]')).toContainText('注文書の保存のみ');
        }
        await expectAgreementGeometry(page);
        expect(
          await page
            .locator('.node rect')
            .evaluateAll((nodes) => nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')])),
        ).toEqual(coords);
        await page.screenshot({
          path: `${shots}/inspect-${color}-${index}-${detail === 'やさしく' ? 'simple' : 'full'}-current.png`,
          fullPage: true,
        });
        await page.getByRole('button', { name: view, exact: true }).click();
      }
    }
    await page.getByRole('button', { name: '処理の流れ', exact: true }).click();
    await page.getByRole('button', { name: 'くわしく', exact: true }).click();
    await expect(page.locator('.node-subtitle').filter({ hasText: 'PostgreSQL' })).toHaveCount(1);
    await expect(page.locator('.node-subtitle').filter({ hasText: '仮' })).toHaveCount(1);
    await page.locator('.step-list li').nth(1).click();
    await expect(page.locator('.diagram-detail-label').filter({ hasText: '未定' })).toHaveCount(1);
  });

test('点が送り手から進み、停止印で止まり、隠れた画面と視差効果設定では動かない', async ({
  page,
}) => {
  await page.goto(offline);
  await page.getByRole('button', { name: '次のステップ' }).click();
  const point = () =>
    page.locator('.flow-dot').evaluate((n) => {
      const m = (n as SVGGraphicsElement).getScreenCTM()!;
      return { x: m.e, y: m.f };
    });
  await page.locator('.canvas svg').evaluate((n) => {
    const svg = n as SVGSVGElement;
    svg.pauseAnimations();
    svg.setCurrentTime(0.16);
  });
  const first = await point();
  await page.screenshot({ path: `${shots}/inspect-motion-016.png` });
  await page.locator('.canvas svg').evaluate((n) => (n as SVGSVGElement).setCurrentTime(1.28));
  const later = await point();
  expect(later.x).toBeGreaterThan(first.x + 10);
  await page.screenshot({ path: `${shots}/inspect-motion-128.png` });
  await page.locator('.canvas svg').evaluate((n) => (n as SVGSVGElement).unpauseAnimations());
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(
    await page.locator('.canvas svg').evaluate((n) => (n as SVGSVGElement).animationsPaused()),
  ).toBe(true);
  const paused = await point();
  await page.waitForTimeout(150);
  expect(await point()).toEqual(paused);
  await page.evaluate(() => {
    delete (document as unknown as { hidden?: boolean }).hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(
    await page.locator('.canvas svg').evaluate((n) => (n as SVGSVGElement).animationsPaused()),
  ).toBe(false);
  await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
  await page.locator('.step-list li').nth(2).click();
  await expect(page.locator('.edge.active')).toHaveClass(/tentative/);
  await expect(page.locator('.edge.active .provisional')).toHaveText('仮');
  await page.locator('.canvas svg').evaluate((n) => {
    const svg = n as SVGSVGElement;
    svg.pauseAnimations();
    svg.setCurrentTime(0.16);
  });
  const provisionalStart = await point();
  await page.screenshot({ path: `${shots}/inspect-motion-tentative-016.png` });
  await page.locator('.canvas svg').evaluate((n) => (n as SVGSVGElement).setCurrentTime(1.28));
  const provisionalEnd = await point();
  expect(
    Math.hypot(provisionalEnd.x - provisionalStart.x, provisionalEnd.y - provisionalStart.y),
  ).toBeGreaterThan(10);
  await expect(page.locator('.edge.active .provisional')).toHaveText('仮');
  await page.screenshot({ path: `${shots}/inspect-motion-tentative-128.png` });
  const uncovered = await page.locator('.canvas svg').evaluate((svg) => {
    const masks = [...svg.querySelectorAll<SVGRectElement>('#flow-mask rect[fill="black"]')].map(
      (r) => r.getBBox(),
    );
    return [
      ...svg.querySelectorAll<SVGGraphicsElement>('.step-badge,.diagram-annotation rect'),
    ].filter((n) => {
      const b = n.getBBox();
      return !masks.some(
        (m) =>
          m.x <= b.x &&
          m.y <= b.y &&
          m.x + m.width >= b.x + b.width &&
          m.y + m.height >= b.y + b.height,
      );
    }).length;
  });
  expect(uncovered, '点は番号と図内注記の範囲で隠れる').toBe(0);
  await page.getByRole('button', { name: 'セキュリティ', exact: true }).click();
  await page.locator('.step-list li').nth(2).click();
  await page.locator('.canvas svg').evaluate((n) => {
    const svg = n as SVGSVGElement;
    svg.pauseAnimations();
    svg.setCurrentTime(1.4);
  });
  const end = await page
    .locator('.edge.active>path')
    .first()
    .evaluate((n) => {
      const p = n as SVGPathElement;
      const q = p.getPointAtLength(p.getTotalLength());
      const r = new DOMPoint(q.x, q.y).matrixTransform(p.getScreenCTM()!);
      return { x: r.x, y: r.y };
    });
  const dot = await point();
  expect(dot.x).toBeCloseTo(end.x, 1);
  expect(dot.y).toBeCloseTo(end.y, 1);
  await page.screenshot({ path: `${shots}/inspect-motion-block-stop.png` });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('.flow-dot')).toHaveCount(0);
  await expect(page.locator('.flow-direction')).toHaveCount(1);
  await page.screenshot({ path: `${shots}/inspect-motion-reduced.png` });
});

test('375pxではタップで選び、図のすぐ下の一覧に保持する', async ({ browser }) => {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 375, height: 812 },
  });
  const page = await context.newPage();
  try {
    await page.goto(offline);
    await page.locator('.step-list li').nth(2).tap();
    await expect(progress(page)).toHaveText('3 / 5');
    await page.locator('h1').tap();
    await expect(progress(page)).toHaveText('3 / 5');
    await page.getByRole('button', { name: 'くわしく', exact: true }).tap();
    await expectAgreementGeometry(page);
    await page.screenshot({ path: `${shots}/inspect-mobile.png`, fullPage: true });
    await page.getByRole('button', { name: 'ネットワーク', exact: true }).tap();
    await page.locator('.step-list li').nth(2).tap();
    await expect(page.locator('.detail-overflow')).toHaveCount(0);
    await expect(page.locator('.component-details')).toContainText(
      '外部から直接依頼を受けないため。',
    );
    await expectAgreementGeometry(page);
    await page.screenshot({ path: `${shots}/inspect-mobile-network.png`, fullPage: true });
  } finally {
    await context.close();
  }
});

test('くわしくの描き足しは白紙から始まり、表示済みの線の注記だけ出す', async ({ page }) => {
  await page.goto(offline);
  await page.getByRole('button', { name: 'くわしく', exact: true }).click();
  await page.getByRole('button', { name: '描き足し', exact: true }).click();
  await expect(page.locator('.diagram-annotation')).toHaveCount(0);
  await page.locator('.step-list li').first().hover();
  await expect(page.locator('.diagram-annotation')).toHaveCount(1);
  await page.locator('h1').hover();
  await expect(page.locator('.diagram-annotation')).toHaveCount(0);
  await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
  await expect(page.locator('.diagram-annotation')).toHaveCount(0);
});

test('保存位置からの明示移動と一覧の追従は図をスクロールさせない', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(offline);
  await page.locator('.canvas').focus();
  await page.locator('.step-list li').nth(3).hover();
  await expect(progress(page)).toHaveText('4 / 5');
  await page.keyboard.press('ArrowRight');
  await page.locator('h1').hover();
  await expect(progress(page)).toHaveText('1 / 5');
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: '次のステップ' }).click();
  const bounds = await page.locator('.step-list [aria-current]').evaluate((n) => {
    const a = n.getBoundingClientRect(),
      b = n.closest('.step-panel')!.getBoundingClientRect();
    return { top: a.top, bottom: a.bottom, panelTop: b.top, panelBottom: b.bottom };
  });
  expect(bounds.top).toBeGreaterThanOrEqual(bounds.panelTop);
  expect(bounds.bottom).toBeLessThanOrEqual(bounds.panelBottom);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
  expect(await page.locator('.step-panel').evaluate((n) => n.scrollTop)).toBe(0);
});

test('画面が隠れた間は自動再生も進まず、未定の明記を図外へ残す', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.goto(offline);
  await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'));
  await expect(page.locator('.undecided-information')).toContainText('CIDRは未定');
  await page.getByRole('button', { name: '再生', exact: true }).click();
  await page.clock.runFor(1000);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.runFor(10000);
  await expect(progress(page)).toHaveText('1 / 5');
  await page.evaluate(() => {
    delete (document as unknown as { hidden?: boolean }).hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.runFor(2199);
  await expect(progress(page)).toHaveText('1 / 5');
  await page.clock.runFor(1);
  await expect(progress(page)).toHaveText('2 / 5');
});

test('短い縦列の補助行と12部品の縮小境界でも名前14pxと枠内を保つ', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const count of [6, 12]) {
    const components: Agreement['components'] = Array.from({ length: count }, (_, i) => ({
      id: `c${i}`,
      label: count === 12 ? 'A語A' : '部品',
      role: '処理基盤',
      product: 'PostgreSQL',
      facts: [{ key: 'zone', state: 'confirmed', value: count === 12 ? `区画${i}` : '共通' }],
    }));
    const data: Agreement = {
      components,
      flows: [
        {
          id: 'f',
          label: '詳細の境界',
          chapters: [
            {
              id: 'c',
              label: String(count),
              components: components.map((c) => c.id),
              steps: components.slice(1).map((c, i) => ({
                id: `s${i}`,
                source: `c${i}`,
                target: c.id,
                perspective: 'network',
                action: '依頼する',
                description: '処理を依頼します。',
                intent: 'allow',
                facts: [],
              })),
            },
          ],
        },
      ],
    };
    const bundle = await build({
      stdin: {
        contents: `import {mountAgreement} from './src/agreement/view.ts';mountAgreement(document.querySelector('main'),${JSON.stringify(data)},'詳細の境界');`,
        resolveDir: process.cwd(),
        loader: 'ts',
      },
      bundle: true,
      write: false,
      format: 'iife',
    });
    await page.setContent(
      `<html lang="ja"><style>${await readFile('src/agreement/style.css', 'utf8')}</style><body><main id="agreement-root"></main></body></html>`,
    );
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
    await page.getByRole('button', { name: 'くわしく', exact: true }).click();
    await expectAgreementGeometry(page);
    await page.getByRole('button', { name: '次のステップ' }).click();
    await expectAgreementGeometry(page);
    await page.screenshot({ path: `${shots}/inspect-boundary-${count}.png`, fullPage: true });
  }
});
