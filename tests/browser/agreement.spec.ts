import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import type { Agreement } from '../../src/core/model.js';
import { agreementPerspectives } from '../../src/core/model.js';

const base = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;
const shots = 'artifacts/agreement/screenshots';
mkdirSync(shots, { recursive: true });
const views = ['処理の流れ', 'ネットワーク', '認証', 'セキュリティ'];

for (const color of ['light', 'dark'] as const) {
  test(`合意用の図：4 観点・詳しさ・全再生状態を確認する（${color}）`, async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.emulateMedia({ colorScheme: color });
    await page.goto(`${base}/agreement.html`);
    for (const [viewIndex, view] of views.entries()) {
      for (const presentation of ['地図のまま', '描き足し']) {
        await page.getByRole('button', { name: presentation, exact: true }).click();
        for (const detail of ['やさしく', 'くわしく']) {
          await page.getByRole('button', { name: view, exact: true }).click();
          await page.getByRole('button', { name: detail, exact: true }).click();
          const coordinates = await page
            .locator('.node rect')
            .evaluateAll((nodes) => nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')]));
          const count = Number((await page.locator('#progress').innerText()).split('/')[1]);
          expect(count).toBeGreaterThan(0);
          for (let step = 0; step <= count; step++) {
            await expect(page.locator('#progress')).toHaveText(`${step} / ${count}`);
            expect(
              await page
                .locator('.node rect')
                .evaluateAll((nodes) =>
                  nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')]),
                ),
            ).toEqual(coordinates);
            await expect(page.locator('#tentative-count')).toContainText('仮の情報：残り');
            await page.screenshot({
              path: `${shots}/${color}-${viewIndex}-${detail === 'やさしく' ? 'simple' : 'full'}-${presentation === '描き足し' ? 'build-' : ''}${step}.png`,
              fullPage: true,
            });
            if (step < count) await page.getByRole('button', { name: '次のステップ' }).click();
          }
          await expect(page.getByRole('button', { name: '次のステップ' })).toBeDisabled();
        }
      }
    }
    await expect(page.locator('.blocked .stop-mark')).toHaveCount(1);
    await page.getByRole('button', { name: 'セキュリティ', exact: true }).click();
    await expect(page.locator('.details')).toContainText('許可が必要（仮）');
  });
}

test('固定、自由操作と復元、描き足し、キーボード、再生の停止', async ({ page }) => {
  await page.clock.install();
  await page.goto(`${base}/agreement.html`);
  const world = page.locator('.world');
  const original = await world.getAttribute('transform');
  await page.locator('.canvas').hover();
  await page.mouse.wheel(0, 100);
  await page.mouse.move(300, 250);
  await page.mouse.down();
  await page.mouse.move(400, 300);
  await page.mouse.up();
  await expect(world).toHaveAttribute('transform', original!);
  await page.getByRole('button', { name: '自由に動かす', exact: true }).click();
  await page.locator('.canvas').hover();
  await page.mouse.wheel(0, -50);
  await expect(world).not.toHaveAttribute('transform', original!);
  await page.mouse.move(300, 250);
  await page.mouse.down();
  await page.mouse.move(400, 300);
  await page.mouse.up();
  await expect(world).not.toHaveAttribute('transform', original!);
  await page.getByRole('button', { name: '説明（固定）', exact: true }).click();
  await expect(world).toHaveAttribute('transform', original!);
  await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#progress')).toHaveText('2 / 5');
  await page.getByRole('button', { name: '処理の流れ', exact: true }).click();
  await page.getByRole('button', { name: '描き足し', exact: true }).click();
  await expect(page.locator('.node:visible')).toHaveCount(0);
  await page.locator('.canvas').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.node:visible')).toHaveCount(2);
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.node:visible')).toHaveCount(0);
  await page.getByRole('button', { name: '再生', exact: true }).click();
  await page.clock.runFor(25000);
  await expect(page.getByRole('button', { name: '再生', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(page.getByRole('button', { name: '次のステップ' })).toBeDisabled();
  await expect(page.locator('.node.tentative:visible')).not.toHaveCount(0);
});

test('375px・ダーク・視差効果を減らす設定でも操作できる', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto(`${base}/agreement.html`);
  for (const [i, view] of views.entries()) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await page.getByRole('button', { name: 'くわしく', exact: true }).click();
    await page.getByRole('button', { name: '次のステップ' }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
    expect(await page.locator('.canvas').evaluate((e) => e.scrollWidth)).toBeLessThanOrEqual(355);
    const font = await page
      .locator('.node-label')
      .first()
      .evaluate(
        (e) =>
          parseFloat(getComputedStyle(e).fontSize) *
          ((e as SVGGraphicsElement).getScreenCTM()?.a ?? 1),
      );
    expect(font).toBeGreaterThanOrEqual(14);
    await expect(page.locator('.design-note')).toContainText('動きなし');
    await page.screenshot({ path: `${shots}/mobile-${i}.png`, fullPage: true });
  }
});

test('12 部品と戻り線・複数章・未知の値でも部品名と全体を維持する', async ({ page }) => {
  const components = Array.from({ length: 12 }, (_, i) => ({
    id: `c${i}`,
    label: `部品 ${i + 1}`,
    role: 'API',
    facts: [],
  }));
  const steps = components.slice(1).map((c, i) => ({
    id: `s${i}`,
    source: `c${i}`,
    target: c.id,
    perspective: 'process' as const,
    action: '依頼する',
    description: `部品 ${i + 1} が部品 ${i + 2} に依頼します。`,
    intent: 'allow' as const,
    facts: [],
  }));
  steps.push({
    ...steps[0],
    id: 'back',
    source: 'c11',
    target: 'c0',
    action: '結果を返す',
    description: '部品 12 が部品 1 に結果を返します。',
  });
  const data: Agreement = {
    components,
    flows: [
      {
        id: 'flow',
        label: '検証用の流れ',
        chapters: [
          { id: 'first', label: '12 部品', components: components.map((c) => c.id), steps },
          {
            id: 'second',
            label: '次の章',
            components: ['c0', 'c1'],
            steps: [{ ...steps[0], id: 'other' }],
          },
        ],
      },
    ],
  };
  data.components.forEach((component, i) => {
    component.facts = [
      { key: 'zone', state: 'confirmed', value: `区画 ${i + 1}` },
      {
        key: 'trustLevel',
        state: 'confirmed',
        value: ['external', 'public', 'internal', 'confidential'][Math.floor(i / 3)],
      },
    ];
  });
  data.flows[0].chapters[0].steps = agreementPerspectives.flatMap((p) =>
    steps.map((s, i) => ({
      ...s,
      id: `${p}-${s.id}`,
      perspective: p,
      facts:
        p === 'authentication'
          ? [
              {
                key: 'authenticationKind',
                state: 'confirmed' as const,
                value: i < 6 ? 'identity' : 'system',
              },
            ]
          : [],
    })),
  );
  const bundle = await build({
    stdin: {
      contents: `import {mountAgreement} from './src/agreement/view.ts';mountAgreement(document.querySelector('main'),${JSON.stringify(data)},'12 部品の図');`,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.setContent(
    `<html lang="ja"><head><style>${await readFile('src/agreement/style.css', 'utf8')}</style></head><body><main id="agreement-root"></main></body></html>`,
  );
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  for (const view of views) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await expect(page.locator('.node')).toHaveCount(12);
    const metrics = await page.locator('.node-label').evaluateAll((nodes) =>
      nodes.map((n) => {
        const e = n as SVGGraphicsElement;
        const box = e.getBoundingClientRect();
        return {
          font: parseFloat(getComputedStyle(e).fontSize) * (e.getScreenCTM()?.a ?? 1),
          x: box.x,
          y: box.y,
          right: box.right,
          bottom: box.bottom,
        };
      }),
    );
    for (const metric of metrics) {
      expect(metric.font).toBeGreaterThanOrEqual(14);
      expect(metric.x).toBeGreaterThan(0);
      expect(metric.right).toBeLessThanOrEqual(1280);
      expect(metric.bottom).toBeLessThanOrEqual(720);
    }
    await page.screenshot({ path: `${shots}/twelve-components-${views.indexOf(view)}.png` });
  }
  await page.getByRole('button', { name: '処理の流れ', exact: true }).click();
  await page.getByRole('combobox', { name: '章' }).selectOption('1');
  await expect(page.locator('.node')).toHaveCount(2);
  await expect(page.locator('#progress')).toHaveText('0 / 1');
});

test('単一 HTML は外部通信を試みず、file URL でも再生できる', async ({ page }) => {
  const html = await readFile('artifacts/agreement/order.html', 'utf8');
  expect(Buffer.byteLength(html)).toBeLessThan(512 * 1024);
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(`file://${process.cwd()}/artifacts/agreement/order.html`);
  await page.getByRole('button', { name: '次のステップ' }).click();
  await expect(page.locator('#progress')).toHaveText('1 / 5');
  expect(requests.filter((url) => !url.startsWith('file:'))).toEqual([]);
});

test('繰り返し・自己参照・共通部品・未定の境界を保持し、HTML の記号を安全に表示する', async ({
  page,
}) => {
  const data: Agreement = {
    components: [
      { id: 'a', label: '送り手', role: 'API', facts: [] },
      { id: 'b', label: '受け手', role: 'API', facts: [] },
      {
        id: 'common',
        label: '共通部品',
        role: '監視',
        facts: [{ key: 'constructor', state: 'tentative', value: '仮の情報' }],
      },
    ],
    flows: [
      {
        id: 'flow',
        label: '繰り返し',
        chapters: [{ id: 'chapter', label: '章', components: ['a', 'b', 'common'], steps: [] }],
      },
    ],
  };
  const steps = data.flows[0].chapters[0].steps;
  for (let i = 0; i < 4; i++)
    steps.push({
      id: `s${i}`,
      source: 'a',
      target: 'b',
      perspective: 'network',
      action: '依頼する',
      description: '送り手が受け手に依頼します。',
      intent: 'allow',
      facts: [],
    });
  steps.push({ ...steps[0], id: 'self', target: 'a', action: '自分で確認する' });
  steps.push({ ...steps[0], id: 'block', intent: 'block', action: '止める' });
  const title = '<!-- <script> </script> & 図';
  const renderHTML = () =>
    execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        `import {agreementHTML} from './scripts/build-agreement.mjs'; const result=await agreementHTML(${JSON.stringify(data)},${JSON.stringify(title)}); process.stdout.write(result.html);`,
      ],
      { encoding: 'utf8' },
    );
  await page.setContent(renderHTML());
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
  await expect(page.locator('.edge')).toHaveCount(3);
  await expect(page.locator('.edge').first()).toContainText('1–4');
  await expect(page.getByRole('region', { name: '仮の情報' })).toContainText('constructor');
  await page.getByRole('button', { name: '描き足し', exact: true }).click();
  await expect(page.locator('.node:visible')).toHaveCount(0);
  await page.getByRole('button', { name: '次のステップ' }).click();
  await expect(page.locator('.node:visible')).toHaveCount(3);
  for (let i = 0; i < 5; i++) await page.getByRole('button', { name: '次のステップ' }).click();
  await expect(page.locator('#explanation')).toContainText('停止する境界は未定');
  await page.screenshot({ path: `${shots}/repeated-and-undecided.png`, fullPage: true });
  data.components[0].facts = [{ key: 'zone', state: 'confirmed', value: '外部' }];
  data.components[1].facts = [{ key: 'zone', state: 'confirmed', value: '機密' }];
  steps.at(-1)!.facts = [{ key: 'permission', state: 'tentative', value: '許可が必要' }];
  await page.goto('about:blank');
  await page.setContent(renderHTML());
  await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
  await expect(page.locator('.stop-status')).toHaveText('仮');
  const statusBox = await page.locator('.stop-status').boundingBox();
  const badgeBoxes = await page.locator('.step-badge').evaluateAll((nodes) =>
    nodes.map((n) => {
      const r = n.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    }),
  );
  expect(statusBox).not.toBeNull();
  for (const box of badgeBoxes)
    expect(
      statusBox!.x + statusBox!.width <= box.x ||
        box.x + box.width <= statusBox!.x ||
        statusBox!.y + statusBox!.height <= box.y ||
        box.y + box.height <= statusBox!.y,
    ).toBe(true);
  expect(
    await page
      .locator('.blocked > path')
      .first()
      .evaluate((e) => getComputedStyle(e).strokeDasharray),
  ).not.toBe('none');
  for (let i = 0; i < 6; i++) await page.getByRole('button', { name: '次のステップ' }).click();
  await expect(page.locator('[data-component="b"]')).toHaveClass(/blocked-target/);
  await page.screenshot({ path: `${shots}/tentative-boundary-stop.png`, fullPage: true });
});

test('2 本指のピンチは固定中に効かず、自由操作の拡大とキー操作を元に戻せる', async ({
  browser,
}) => {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 1280, height: 720 },
  });
  const page = await context.newPage();
  await page.goto(`${base}/agreement.html`);
  const session = await context.newCDPSession(page);
  const pinch = async () => {
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { id: 1, x: 400, y: 350 },
        { id: 2, x: 500, y: 350 },
      ],
    });
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { id: 1, x: 370, y: 350 },
        { id: 2, x: 530, y: 350 },
      ],
    });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const world = page.locator('.world');
  const original = await world.getAttribute('transform');
  await pinch();
  await expect(world).toHaveAttribute('transform', original!);
  await page.getByRole('button', { name: '自由に動かす', exact: true }).click();
  await pinch();
  await expect(world).not.toHaveAttribute('transform', original!);
  await page.locator('.canvas').focus();
  await page.keyboard.press('0');
  await expect(world).toHaveAttribute('transform', original!);
  await page.keyboard.press('D');
  await expect(world).not.toHaveAttribute('transform', original!);
  await page.keyboard.press('0');
  await page.keyboard.press('+');
  await expect(world).not.toHaveAttribute('transform', original!);
  await page.getByRole('button', { name: '説明（固定）', exact: true }).click();
  await expect(world).toHaveAttribute('transform', original!);
  await context.close();
});
