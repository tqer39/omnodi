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
  await expect(page.locator('.preview-layer')).toHaveAttribute('data-preview-step', 'persist');
  await expect(progress(page)).toHaveText('0 / 5');
  await expect(rows.nth(2)).toHaveClass(/preview/);
  await expect(rows.nth(2)).not.toHaveAttribute('aria-current', 'step');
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
  await expect(page.locator('.preview-layer')).toHaveAttribute('data-preview-step', 'receipt');
  await expect(progress(page)).toHaveText('0 / 5');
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
  await expect(progress(page)).toHaveText('2 / 5');
  await expect(page.locator('.preview-edge')).toHaveCount(1);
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
    await expect(page.locator('.preview-layer')).toHaveAttribute('data-preview-step', 'receipt');
    await expect(progress(page)).toHaveText('1 / 5');
    await expect(page.locator('.preview-layer')).toHaveCount(1);
    await page.clock.runFor(5000);
    await expect(progress(page)).toHaveText('1 / 5');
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

test('375pxではシーケンス図の下の一覧をタップで選び、確定位置を保持する', async ({ browser }) => {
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
  await expect(page.locator('.preview-edge')).toHaveCount(1);
  await expect(page.locator('.diagram-annotation')).toHaveCount(0);
  await page.locator('h1').hover();
  await expect(page.locator('.diagram-annotation')).toHaveCount(0);
  await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
  await expect(page.locator('.diagram-annotation')).toHaveCount(0);
});

test('一覧の追従を保ち、固定再生では必要な分だけページを送る', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(offline);
  await page.locator('.canvas').focus();
  await page.locator('.step-list li').nth(3).hover();
  await expect(progress(page)).toHaveText('0 / 5');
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
  const visible = await page.evaluate(() => {
    const edge = document.querySelector('.edge.active')!;
    const target = document
      .querySelector(`.node[data-component="${edge.getAttribute('data-target')}"] rect`)!
      .getBoundingClientRect();
    return {
      top: target.top,
      bottom: target.bottom,
      limit: Math.min(
        innerHeight,
        document.querySelector('.playback-panel')!.getBoundingClientRect().top,
      ),
      inner: document.querySelector('.canvas')!.scrollTop,
    };
  });
  expect(visible.top).toBeGreaterThanOrEqual(0);
  expect(visible.bottom).toBeLessThanOrEqual(visible.limit);
  expect(visible.inner).toBe(0);
  await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
  expect(await page.locator('.step-panel').evaluate((n) => n.scrollTop)).toBe(0);
});

test('画面が隠れた間は自動再生も進まず、未定の明記を図外へ残す', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.goto(offline);
  await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'));
  await expect(page.locator('.undecided-information')).toContainText('通信に使う住所の範囲は未定');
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

test('処理の一覧は上下キーで一時表示し、確定と区別してTabで抜けられる', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(offline);
  const rows = page.getByRole('listbox').getByRole('option');
  await page.locator('.canvas').focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('.sequence-scroll')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#reading-width')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(rows.first()).toBeFocused();
  await expect(rows.first()).toHaveAttribute('aria-selected', 'false');
  // 地図直下のシーケンスへの Tab は画面外の領域を表示する。その後の一覧操作で位置を変えない。
  const enteredScroll = await page.evaluate(() => scrollY);
  await page.keyboard.press('End');
  await expect(rows.last()).toBeFocused();
  await expect(progress(page)).toHaveText('0 / 5');
  await expect(rows.last()).toHaveClass(/preview/);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: '次のステップ' })).toBeFocused();
  await expect(progress(page)).toHaveText('0 / 5');
  await page.keyboard.press('Shift+Tab');
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toBeFocused();
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'false');
  await page.keyboard.press('Space');
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: '前のステップ' })).toBeFocused();
  await expect(progress(page)).toHaveText('2 / 5');
  expect(await page.evaluate(() => scrollY)).toBe(enteredScroll);
});

test('一区画の12部品は必要時だけ折り返し、12文字名と線と番号を読める', async ({ page }) => {
  test.setTimeout(60000);
  const names = [
    '注文受付決済依頼処理基盤',
    '商品在庫引当処理管理基盤',
    '顧客情報照会処理管理基盤',
    '請求金額計算処理管理基盤',
    '注文情報保存処理管理基盤',
    '支払結果確認処理管理基盤',
    '発送通知配信処理管理基盤',
    '返金要求受付処理管理基盤',
    '購入履歴参照処理管理基盤',
    '配送状況照会処理管理基盤',
    '割引条件確認処理管理基盤',
    '会員登録受付処理管理基盤',
  ];
  for (const name of names) expect([...name]).toHaveLength(12);
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const [longCount, returning] of [
    [0, false],
    [2, false],
    [2, true],
    [12, true],
  ] as const) {
    const components: Agreement['components'] = names.map((name, i) => ({
      id: `z${i}`,
      label: i < longCount ? name : `部品${i + 1}`,
      role: '処理基盤',
      product: 'PostgreSQL',
      facts: [
        {
          key: 'zone',
          state: 'confirmed',
          value: longCount === 0 ? (i < 6 ? '前半区画' : '後半区画') : '共通区画',
        },
      ],
    }));
    const data: Agreement = {
      components,
      flows: [
        {
          id: 'f',
          label: '一区画',
          chapters: [
            {
              id: 'c',
              label: '12部品',
              components: components.map((c) => c.id),
              steps: components.slice(0, returning ? 12 : 11).map((c, i) => ({
                id: `s${i}`,
                source: c.id,
                target: components[(i + 1) % 12].id,
                perspective: 'network',
                intent: 'allow',
                action: i === 11 ? '結果を返す' : '依頼する',
                description: '処理基盤が次の処理基盤に依頼します。',
                facts: [
                  { key: 'protocol', state: 'confirmed', value: 'HTTP' },
                  { key: 'port', state: 'confirmed', value: '8080' },
                ],
              })),
            },
          ],
        },
      ],
    };
    const bundle = await build({
      stdin: {
        contents: `import {mountAgreement} from './src/agreement/view.ts';mountAgreement(document.querySelector('main'),${JSON.stringify(data)},'一区画の12部品');`,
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
    const positions = await page
      .locator('.node rect')
      .evaluateAll((ns) => ns.map((n) => [n.getAttribute('x'), n.getAttribute('y')]));
    expect(new Set(positions.map((p) => p[0])).size).toBe(longCount === 0 ? 2 : 3);
    if (longCount === 0) {
      await expect(page.locator('.region')).toHaveCount(2);
      const regions = await page.locator('.region rect').evaluateAll((nodes) =>
        nodes.map((n) => ({
          y: Number(n.getAttribute('y')),
          height: Number(n.getAttribute('height')),
        })),
      );
      expect(regions[1].y).toBeGreaterThanOrEqual(regions[0].y + regions[0].height);
      expect(new Set(positions.slice(0, 6).map((p) => p[0])).size).toBe(2);
      expect(new Set(positions.slice(6).map((p) => p[0])).size).toBe(2);
    } else await expect(page.locator('.region')).toHaveCount(1);
    for (const color of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: color });
      for (const detail of ['やさしく', 'くわしく']) {
        await page.getByRole('button', { name: detail, exact: true }).click();
        await expectAgreementGeometry(page);
        if (longCount === 12) {
          for (const [i, name] of names.entries()) {
            await expect(page.locator('.node-label').nth(i)).toHaveText(name);
            expect(
              await page.locator('.node-label').nth(i).locator('tspan').count(),
            ).toBeLessThanOrEqual(2);
          }
        }
        await page.screenshot({
          path: `${shots}/inspect-single-zone-${longCount}-${returning ? 'return' : 'chain'}-${color}-${detail === 'やさしく' ? 'simple' : 'full'}-overview.png`,
        });
        for (const step of color === 'light'
          ? Array.from({ length: data.flows[0].chapters[0].steps.length }, (_, i) => i + 1)
          : [1, 6, data.flows[0].chapters[0].steps.length]) {
          await page
            .locator('.step-list li')
            .nth(step - 1)
            .click();
          await expectAgreementGeometry(page);
          await expect(page.locator('.edge.active')).toHaveAttribute('data-source', `z${step - 1}`);
          await expect(page.locator('.edge.active')).toHaveAttribute(
            'data-target',
            `z${step % 12}`,
          );
          await expect(page.locator('.edge.active .step-badge + text')).toHaveText(String(step));
          expect(
            await page
              .locator('.node rect')
              .evaluateAll((ns) => ns.map((n) => [n.getAttribute('x'), n.getAttribute('y')])),
          ).toEqual(positions);
          if (step === 6 || step === (returning ? 12 : 11))
            await page.screenshot({
              path: `${shots}/inspect-single-zone-${longCount}-${returning ? 'return' : 'chain'}-${color}-${detail === 'やさしく' ? 'simple' : 'full'}-${step}.png`,
            });
        }
        await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
      }
    }
  }
});

test('フォーカスが一覧を離れてもマウスが残る間は再生を止める', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.goto(offline);
  await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'));
  await page.getByRole('button', { name: '再生', exact: true }).click();
  const rows = page.locator('.step-list li');
  await rows.nth(3).hover();
  // ポインターを同じ行に残す条件なので、明示フォーカスではページを動かさない。
  await rows.nth(1).evaluate((row) => (row as HTMLElement).focus({ preventScroll: true }));
  await expect(page.locator('.preview-layer')).toHaveAttribute('data-preview-step', 'accept');
  await expect(progress(page)).toHaveText('1 / 5');
  await page
    .locator('.canvas')
    .evaluate((canvas) => (canvas as HTMLElement).focus({ preventScroll: true }));
  await page.clock.runFor(5000);
  await expect(page.locator('.preview-layer')).toHaveAttribute('data-preview-step', 'receipt');
  await expect(progress(page)).toHaveText('1 / 5');
  await page.locator('h1').hover();
  await expect(progress(page)).toHaveText('1 / 5');
  await page.clock.runFor(3200);
  await expect(progress(page)).toHaveText('2 / 5');
});

test('狭い画面のEndキーは画面外の最終処理を見える位置へ移す', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 });
  await page.goto(offline);
  const rows = page.locator('.step-list li');
  await rows.first().focus();
  await page.keyboard.press('End');
  await expect(rows.last()).toBeFocused();
  await expect(rows.last()).toBeInViewport();
  await expect(progress(page)).toHaveText('0 / 5');
  await expect(rows.last()).toHaveClass(/preview/);
});

test('省略した通信方式も明示的な未定と同じ未定一覧に残す', async ({ page }) => {
  const { parseDSL } = await import('../../src/core/parser.js');
  const data = parseDSL(await readFile('examples/agreement-order.infra', 'utf8')).diagram!
    .agreement!;
  const steps = data.flows[0].chapters[0].steps;
  const step = steps.find((s) => s.perspective === 'process')!;
  step.facts = step.facts.filter((f) => f.key !== 'protocol');
  step.facts.push({ key: '補足', state: 'undecided' });
  const summaries: string[][] = [];
  for (const explicit of [false, true]) {
    if (explicit) step.facts.push({ key: 'protocol', state: 'undecided' });
    const bundle = await build({
      stdin: {
        contents: `import {mountAgreement} from './src/agreement/view.ts';mountAgreement(document.querySelector('main'),${JSON.stringify(data)});`,
        resolveDir: process.cwd(),
        loader: 'ts',
      },
      bundle: true,
      write: false,
      format: 'iife',
    });
    await page.setContent('<main></main>');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    summaries.push(await page.locator('.undecided-information li').allTextContents());
  }
  expect(summaries[0]).toContain('処理1：やり取りの方法は未定');
  expect(summaries[0]).toContain('処理1：補足は未定');
  expect(summaries[0]).toEqual(summaries[1]);
});

for (const width of [1280, 375])
  for (const label of ['くわしく', 'ネットワーク'])
    test(`一覧のキーボード一時表示から${label}を初回クリックで切り替える（${width}px）`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 720 });
      for (const saved of [1, 4]) {
        await page.goto(offline);
        for (let i = 0; i < saved; i++)
          await page.getByRole('button', { name: '次のステップ', exact: true }).click();
        await page.mouse.move(1, 1);
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Home');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        const rows = page.locator('.step-list li');
        await expect(rows.nth(2)).toBeFocused();
        await expect(page.locator('.preview-layer')).toHaveAttribute(
          'data-preview-step',
          'persist',
        );
        await expect(progress(page)).toHaveText(`${saved} / 5`);
        await expect(rows.nth(saved - 1)).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('.caption')).toHaveAttribute('aria-live', 'off');
        const target = page.getByRole('button', { name: label, exact: true });
        await target.click();
        await expect(target).toHaveAttribute('aria-pressed', 'true');
        await expect(target).toBeFocused();
        await expect(progress(page)).toHaveText(label === 'くわしく' ? `${saved} / 5` : '0 / 5');
        await expect(page.locator('.caption')).toHaveAttribute('aria-live', 'polite');
        if (label === 'くわしく')
          await expect(rows.nth(saved - 1)).toHaveAttribute('aria-selected', 'true');
        else await expect(page.locator('.step-list li[aria-selected="true"]')).toHaveCount(0);
        if (saved === 1)
          await page.screenshot({
            path: `${shots}/toolbar-${width}-${label === 'くわしく' ? 'detail' : 'perspective'}-first-click.png`,
          });
        await page.locator('.canvas').focus();
        await page.getByRole('button', { name: '次のステップ', exact: true }).click();
        await expect(progress(page)).toHaveText(
          label === 'くわしく' ? `${saved + 1} / 5` : '1 / 5',
        );
      }
    });

for (const width of [1280, 375])
  for (const blocked of [false, true])
    test(`切り替えた点は最初の周期から進む（${width}px・${blocked ? '遮断' : '通常'}）`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 720 });
      await page.goto(offline);
      if (blocked) await page.getByRole('button', { name: 'セキュリティ', exact: true }).click();
      await page.getByRole('button', { name: '次のステップ', exact: true }).click();
      // SVGの時刻を操作せず、前の処理を表示した後の実時間で測る。
      await page.waitForTimeout(4000);
      await page.getByRole('button', { name: '次のステップ', exact: true }).click();
      if (blocked) await page.getByRole('button', { name: '次のステップ', exact: true }).click();
      const samples = await page.locator('.edge.active').evaluate(async (edge, isBlocked) => {
        const dot = edge.querySelector<SVGCircleElement>('.flow-dot')!;
        const path = edge.querySelector<SVGPathElement>('path')!;
        const svg = (edge as SVGGElement).ownerSVGElement!;
        const length = path.getTotalLength();
        const samples: { time: number; error: number; x: number; y: number }[] = [];
        const started = performance.now();
        await new Promise<void>((resolve) => {
          const frame = () => {
            const time = svg.getCurrentTime();
            const box = dot.getBBox();
            const q = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2)
              .matrixTransform(dot.getCTM()!)
              .matrixTransform(path.getCTM()!.inverse());
            const fraction = isBlocked ? Math.min((time % 1.6) / 1.28, 1) : (time % 1.6) / 1.6;
            const expected = path.getPointAtLength(length * fraction);
            samples.push({
              time,
              x: q.x,
              y: q.y,
              error: Math.hypot(q.x - expected.x, q.y - expected.y) / length,
            });
            if (
              (!isBlocked && performance.now() - started >= 450) ||
              (isBlocked && time >= 1.3 && time <= 1.5) ||
              performance.now() - started > 2500
            )
              resolve();
            else requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        });
        return samples;
      }, blocked);
      // 描画フレームを実時間で採り、最初の周期の進みを1.6秒の経路上の位置と照合する。
      const early = samples.filter((s) => s.time >= 0.2 && s.time <= 0.7);
      expect(early.length, JSON.stringify(samples)).toBeGreaterThan(0);
      for (const sample of early) expect(sample.error, JSON.stringify(sample)).toBeLessThan(0.08);
      if (blocked) {
        const stopped = samples.find((s) => s.time >= 1.3 && s.time <= 1.5);
        expect(stopped, JSON.stringify(samples)).toBeDefined();
        expect(stopped!.error).toBeLessThan(0.005);
        await expect(page.locator('.edge.active .stop-mark')).toBeVisible();
      }
    });

for (const label of ['くわしく', 'ネットワーク'])
  test(`再生中の一覧プレビューから${label}へ初回で切り替える`, async ({ page }) => {
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    await page.goto(offline);
    await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'));
    await page.getByRole('button', { name: '再生', exact: true }).click();
    await page.clock.runFor(1000);
    await page.mouse.move(1, 1);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(progress(page)).toHaveText('1 / 5');
    await expect(page.locator('.preview-layer')).toHaveAttribute('data-preview-step', 'persist');
    await page.clock.runFor(5000);
    await expect(progress(page)).toHaveText('1 / 5');
    const target = page.getByRole('button', { name: label, exact: true });
    await target.click();
    await expect(target).toHaveAttribute('aria-pressed', 'true');
    await expect(target).toBeFocused();
    await expect(progress(page)).toHaveText(label === 'くわしく' ? '1 / 5' : '0 / 5');
    await expect(page.locator('#play')).toHaveAttribute(
      'aria-pressed',
      String(label === 'くわしく'),
    );
    await page.clock.runFor(2199);
    await expect(progress(page)).toHaveText(label === 'くわしく' ? '1 / 5' : '0 / 5');
    await page.clock.runFor(1);
    await expect(progress(page)).toHaveText(label === 'くわしく' ? '2 / 5' : '0 / 5');
  });
