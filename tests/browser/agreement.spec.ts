import { test, expect, type Page } from '@playwright/test';
import { expectAgreementGeometry } from './agreement-geometry.js';
import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import type { Agreement } from '../../src/core/model.js';
import { agreementPerspectives } from '../../src/core/model.js';

const base = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;
const offline = new URL('../../artifacts/agreement/order.html', import.meta.url).href;
const shots = 'artifacts/agreement/screenshots';
mkdirSync(shots, { recursive: true });
const views = ['処理の流れ', 'ネットワーク', '認証', 'セキュリティ'];

// 全状態の撮影を一つの60秒枠に集めず、同じ状態と検査を組み合わせごとに実行する。
for (const color of ['light', 'dark'] as const)
  for (const [viewIndex, view] of views.entries())
    for (const presentation of ['地図のまま', '描き足し'])
      for (const detail of ['やさしく', 'くわしく'])
        test(`合意用の図：${view}・${detail}・${presentation}・全再生状態（${color}）`, async ({
          page,
        }) => {
          test.setTimeout(60000);
          await page.setViewportSize({ width: 1280, height: 720 });
          await page.emulateMedia({ colorScheme: color });
          await page.goto(offline);
          await page.getByRole('button', { name: presentation, exact: true }).click();
          await page.getByRole('button', { name: view, exact: true }).click();
          await page.getByRole('button', { name: detail, exact: true }).click();
          if (view === '処理の流れ')
            expect(await page.locator('#map-description').textContent()).not.toMatch(/^。/);
          if (view === '認証') {
            await expect(
              page.locator('.node-label').filter({ hasText: 'API の権限' }).locator('tspan'),
            ).toHaveCount(1);
          }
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
            await expectAgreementGeometry(page);
            await page.screenshot({
              path: `${shots}/${color}-${viewIndex}-${detail === 'やさしく' ? 'simple' : 'full'}-${presentation === '描き足し' ? 'build-' : ''}${step}.png`,
              fullPage: true,
            });
            if (step < count) await page.getByRole('button', { name: '次のステップ' }).click();
          }
          await expect(page.getByRole('button', { name: '次のステップ' })).toBeDisabled();
          if (view === 'セキュリティ') {
            await expect(page.locator('.blocked .stop-mark')).toHaveCount(1);
            if (detail === 'くわしく')
              await expect(page.locator('.details')).toContainText('許可が必要（仮）');
          }
        });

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
  await page.goto(offline);
  for (const [i, view] of views.entries()) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await page.getByRole('button', { name: 'くわしく', exact: true }).click();
    await page.getByRole('button', { name: '次のステップ' }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
    expect(await page.locator('.canvas').evaluate((e) => e.clientWidth)).toBeLessThanOrEqual(355);
    expect(
      await page
        .locator('.canvas svg')
        .evaluate((e) => (e as SVGGraphicsElement).getScreenCTM()!.a),
    ).toBeGreaterThanOrEqual(1);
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
    await expectAgreementGeometry(page);
    await page.screenshot({ path: `${shots}/mobile-${i}.png`, fullPage: true });
  }
});

/** 12 部品の検査用データは観点ごとの検査で共有し、バンドルはワーカーごとに 1 度だけ作る。 */
let twelveBundle: Promise<string> | undefined;
function twelveComponentsBundle(): Promise<string> {
  const components = Array.from({ length: 12 }, (_, i) => ({
    id: `c${i}`,
    label: i === 0 ? 'WWW' : `部品 ${i + 1}`,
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
  twelveBundle ??= build({
    stdin: {
      contents: `import {mountAgreement} from './src/agreement/view.ts';mountAgreement(document.querySelector('main'),${JSON.stringify(data)},'12 部品の図');`,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
  }).then((bundle) => bundle.outputFiles[0].text);
  return twelveBundle;
}

/** 12 部品の図を開く。 */
async function openTwelveComponents(page: Page): Promise<void> {
  const bundle = await twelveComponentsBundle();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.setContent(
    `<html lang="ja"><head><style>${await readFile('src/agreement/style.css', 'utf8')}</style></head><body><main id="agreement-root"></main></body></html>`,
  );
  await page.addScriptTag({ content: bundle });
}

/** 部品名が 14px 以上で図の中に収まり、線・札の間隔を保つことを確かめる。 */
async function expectTwelveComponents(page: Page): Promise<void> {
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
    expect(metric.right).toBeLessThanOrEqual(
      await page.locator('.canvas svg').evaluate((e) => e.getBoundingClientRect().right),
    );
    expect(metric.bottom).toBeLessThanOrEqual(
      await page.locator('.canvas svg').evaluate((e) => e.getBoundingClientRect().bottom),
    );
  }
  await expectAgreementGeometry(page);
}

// 1 件で 4 観点を回すと遅い環境で上限の 30 秒に近づくため、観点ごとに分ける。検査の内容は変えない。
for (const view of views)
  test(`12 部品と戻り線・複数章・未知の値でも部品名と全体を維持する（${view}）`, async ({
    page,
  }) => {
    await openTwelveComponents(page);
    await page.getByRole('button', { name: view, exact: true }).click();
    await expectTwelveComponents(page);
    await page.screenshot({ path: `${shots}/twelve-components-${views.indexOf(view)}.png` });
    await page.getByRole('button', { name: 'くわしく', exact: true }).click();
    await expectAgreementGeometry(page);
    await page.screenshot({ path: `${shots}/twelve-full-${views.indexOf(view)}.png` });
    for (let step = 0; step < 12; step++) {
      await page.getByRole('button', { name: '次のステップ' }).click();
      await expectAgreementGeometry(page);
    }
    await page.screenshot({ path: `${shots}/twelve-playing-${views.indexOf(view)}.png` });
    await page.setViewportSize({ width: 375, height: 812 });
    await expectAgreementGeometry(page);
    for (let step = 0; step < 12; step++) {
      await page.getByRole('button', { name: '前のステップ' }).click();
      await expectAgreementGeometry(page);
    }
    await page.screenshot({
      path: `${shots}/twelve-mobile-${views.indexOf(view)}.png`,
      fullPage: true,
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole('button', { name: '処理の流れ', exact: true }).click();
    await page.getByRole('combobox', { name: '章' }).selectOption('1');
    await expect(page.locator('.node')).toHaveCount(2);
    await expect(page.locator('#progress')).toHaveText('0 / 1');
  });

// 観点ごとの検査はどれも「やさしく」から始まるため、「くわしく」のまま続けて切り替える経路を別に確かめる。
test('12 部品で「くわしく」のまま観点を続けて切り替えても、部品名と全体を維持する', async ({
  page,
}) => {
  await openTwelveComponents(page);
  await page.getByRole('button', { name: 'くわしく', exact: true }).click();
  for (const view of views) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await expect(page.getByRole('button', { name: view, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByRole('button', { name: 'くわしく', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expectTwelveComponents(page);
  }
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

test('長い名前と区画名を含む 12 部品でも、14px と見出しの余白を保つ', async ({ page }) => {
  test.setTimeout(60000);
  for (const variant of ['name', 'heading', 'both']) {
    const data: Agreement = {
      components: Array.from({ length: 12 }, (_, i) => ({
        id: `c${i}`,
        label: i === 0 && variant !== 'heading' ? '長'.repeat(36) : `部品 ${i + 1}`,
        role: 'API',
        facts: [
          {
            key: 'zone',
            state: 'confirmed',
            value: i === 0 && variant !== 'name' ? '区画'.repeat(60) : `区画 ${i + 1}`,
          },
          {
            key: 'trustLevel',
            state: 'confirmed',
            value: ['external', 'public', 'internal', 'confidential'][Math.floor(i / 3)],
          },
        ],
      })),
      flows: [
        {
          id: 'f',
          label: '長い名前',
          chapters: [
            {
              id: 'c',
              label: '12 部品',
              components: Array.from({ length: 12 }, (_, i) => `c${i}`),
              steps: [],
            },
          ],
        },
      ],
    };
    data.flows[0].chapters[0].steps = agreementPerspectives.flatMap((perspective) =>
      Array.from({ length: 12 }, (_, i) => ({
        id: `${perspective}-${i}`,
        source: `c${i}`,
        target: `c${(i + 1) % 12}`,
        perspective,
        action: '依頼する',
        description: '送り手が受け手に依頼します。',
        intent: 'allow',
        facts:
          perspective === 'authentication'
            ? [
                {
                  key: 'authenticationKind',
                  state: 'confirmed',
                  value: i < 6 ? 'identity' : 'system',
                },
              ]
            : [],
      })),
    );
    const html = execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        `import {agreementHTML} from './scripts/build-agreement.mjs';process.stdout.write((await agreementHTML(${JSON.stringify(data)},'長い名前の検証')).html);`,
      ],
      { encoding: 'utf8' },
    );
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.setContent(html);
    for (const [i, view] of views.entries()) {
      await page.getByRole('button', { name: view, exact: true }).click();
      await expect(page.locator('.node')).toHaveCount(12);
      await expectAgreementGeometry(page);
      for (const bounds of await page.locator('.node rect').evaluateAll((nodes) =>
        nodes.map((n) => {
          const r = n.getBoundingClientRect();
          return { x: r.x, y: r.y, right: r.right, bottom: r.bottom };
        }),
      )) {
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.y).toBeGreaterThanOrEqual(0);
        expect(bounds.right).toBeLessThanOrEqual(
          await page.locator('.canvas svg').evaluate((e) => e.getBoundingClientRect().right),
        );
        expect(bounds.bottom).toBeLessThanOrEqual(
          await page.locator('.canvas svg').evaluate((e) => e.getBoundingClientRect().bottom),
        );
      }
      await page.getByRole('button', { name: '次のステップ' }).click();
      await expectAgreementGeometry(page);
      await page.screenshot({ path: `${shots}/long-${variant}-${i}.png` });
      await page.setViewportSize({ width: 375, height: 812 });
      await expectAgreementGeometry(page);
      await page.screenshot({ path: `${shots}/long-${variant}-mobile-${i}.png`, fullPage: true });
      await page.setViewportSize({ width: 1280, height: 720 });
    }
  }
});

test('再生中に経路の描画が失敗しても、停止状態とエラー表示に切り替える', async ({ page }) => {
  await page.clock.install();
  const data: Agreement = {
    components: [
      { id: 'a', label: '送り手', role: 'API', facts: [] },
      { id: 'b', label: '受け手', role: 'API', facts: [] },
    ],
    flows: [
      {
        id: 'f',
        label: '失敗時の表示',
        chapters: [
          {
            id: 'c',
            label: '章',
            components: ['a', 'b'],
            steps: [
              {
                id: 'valid',
                source: 'a',
                target: 'b',
                perspective: 'process',
                action: '依頼する',
                description: '送り手が受け手に依頼します。',
                intent: 'allow',
                facts: [],
              },
              {
                id: 'valid-return',
                source: 'b',
                target: 'a',
                perspective: 'process',
                action: '結果を返す',
                description: '受け手が送り手に結果を返します。',
                intent: 'allow',
                facts: [],
              },
              {
                id: 'invalid',
                source: '存在しない部品',
                target: 'b',
                perspective: 'network',
                action: '依頼する',
                description: '経路の失敗を再現します。',
                intent: 'allow',
                facts: [],
              },
            ],
          },
        ],
      },
    ],
  };
  const html = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `import {agreementHTML} from './scripts/build-agreement.mjs';process.stdout.write((await agreementHTML(${JSON.stringify(data)},'経路失敗の検証')).html);`,
    ],
    { encoding: 'utf8' },
  );
  await page.setContent(html);
  await page.getByRole('button', { name: '再生', exact: true }).click();
  await expect(page.locator('#play')).toHaveText('一時停止');
  await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
  await expect(page.locator('h2')).toHaveText('図を配置できませんでした');
  await expect(page.locator('.node')).toHaveCount(0);
  await expect(page.locator('.step-list li')).toHaveCount(0);
  await expect(page.locator('.caption')).toHaveAttribute('aria-live', 'polite');
  await expect(page.locator('#play')).toHaveText('再生');
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#play')).toBeDisabled();
});

test('共有線の仮と確定は再生中のステップに合わせ、全体像には仮を残す', async ({ page }) => {
  const data: Agreement = {
    components: [
      {
        id: 'a',
        label: '送り手',
        role: 'API',
        facts: [{ key: 'zone', state: 'tentative', value: '外部' }],
      },
      {
        id: 'b',
        label: '受け手',
        role: 'API',
        facts: [{ key: 'zone', state: 'confirmed', value: '内部' }],
      },
    ],
    flows: [
      {
        id: 'flow',
        label: '共有線',
        chapters: [
          {
            id: 'chapter',
            label: '章',
            components: ['a', 'b'],
            steps: [
              {
                id: 'confirmed',
                source: 'a',
                target: 'b',
                perspective: 'network',
                action: '確定した依頼',
                description: '送り手が受け手に確定した依頼を送ります。',
                intent: 'allow',
                facts: [{ key: 'permission', state: 'confirmed', value: '設計上の許可' }],
              },
              {
                id: 'tentative',
                source: 'a',
                target: 'b',
                perspective: 'network',
                action: '仮の依頼',
                description: '送り手が受け手に仮の依頼を送ります。',
                intent: 'allow',
                facts: [{ key: 'permission', state: 'tentative', value: '許可済み' }],
              },
            ],
          },
        ],
      },
    ],
  };
  const html = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `import {agreementHTML} from './scripts/build-agreement.mjs';process.stdout.write((await agreementHTML(${JSON.stringify(data)},'共有線の検証')).html);`,
    ],
    { encoding: 'utf8' },
  );
  await page.setContent(html);
  await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
  await page.getByRole('button', { name: 'くわしく', exact: true }).click();
  await expect(page.locator('.edge')).toHaveCount(1);
  await expect(page.locator('.edge')).toHaveClass(/tentative/);
  await expect(page.locator('.edge .provisional')).toHaveText('仮');
  await page.getByRole('button', { name: '次のステップ' }).click();
  await expect(page.locator('.edge')).not.toHaveClass(/tentative/);
  await expect(page.locator('.edge .provisional')).toHaveCount(0);
  await expect(page.locator('.edge > text')).toHaveText('1');
  await expect(page.locator('.caption')).not.toContainText('仮');
  await expect(page.locator('[data-component="a"]')).toHaveClass(/tentative/);
  await page.getByRole('button', { name: '次のステップ' }).click();
  await expect(page.locator('.edge')).toHaveClass(/tentative/);
  await expect(page.locator('.edge .provisional')).toHaveText('仮');
  await expect(page.locator('.caption')).toContainText('許可が必要（仮）');
  await expectAgreementGeometry(page);
  await page.screenshot({ path: `${shots}/mixed-shared-line-tentative.png`, fullPage: true });
  await page.getByRole('button', { name: '前のステップ' }).click();
  await page.screenshot({ path: `${shots}/mixed-shared-line-confirmed.png`, fullPage: true });
  await page.getByRole('button', { name: '前のステップ' }).click();
  await expect(page.locator('.edge')).toHaveClass(/tentative/);
});

test('12 部品の分岐・往復・停止が密な図でも番号と仮を重ねない', async ({ page }) => {
  const data: Agreement = {
    components: Array.from({ length: 12 }, (_, i) => ({
      id: `c${i}`,
      label: `部品 ${i + 1}`,
      role: 'API',
      facts: [
        { key: 'zone', state: 'confirmed', value: `区画 ${Math.floor(i / 3) + 1}` },
        {
          key: 'trustLevel',
          state: 'confirmed',
          value: ['external', 'public', 'internal', 'confidential'][Math.floor(i / 3)],
        },
      ],
    })),
    flows: [
      {
        id: 'f',
        label: '密な図',
        chapters: [
          {
            id: 'c',
            label: '12 部品',
            components: Array.from({ length: 12 }, (_, i) => `c${i}`),
            steps: [],
          },
        ],
      },
    ],
  };
  const pairs = [
    [0, 1],
    [0, 2],
    [0, 3],
    [1, 4],
    [2, 5],
    [3, 6],
    [4, 7],
    [5, 8],
    [6, 9],
    [7, 10],
    [8, 11],
    [11, 0],
    [4, 1],
    [5, 2],
    [0, 9],
  ];
  data.flows[0].chapters[0].steps = agreementPerspectives.flatMap((perspective) =>
    pairs.map(([source, target], i) => ({
      id: `${perspective}-${i}`,
      source: `c${source}`,
      target: `c${target}`,
      perspective,
      action: '依頼する',
      description: `部品 ${source + 1} が部品 ${target + 1} に依頼します。`,
      intent: i === 14 ? 'block' : 'allow',
      facts: [
        ...(i % 3 === 1
          ? [{ key: 'permission', state: 'tentative' as const, value: '検討中' }]
          : []),
        ...(perspective === 'authentication'
          ? [
              {
                key: 'authenticationKind',
                state: 'confirmed' as const,
                value: source < 6 && target < 6 ? 'identity' : 'system',
              },
            ]
          : []),
      ],
    })),
  );
  const html = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `import {agreementHTML} from './scripts/build-agreement.mjs';process.stdout.write((await agreementHTML(${JSON.stringify(data)},'密な 12 部品')).html);`,
    ],
    { encoding: 'utf8' },
  );
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.setContent(html);
  await page.getByRole('button', { name: 'くわしく', exact: true }).click();
  for (const [i, view] of views.entries()) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await expect(page.locator('.node')).toHaveCount(12);
    await expectAgreementGeometry(page);
    await page.screenshot({ path: `${shots}/dense-twelve-${i}.png`, fullPage: true });
    for (const font of await page
      .locator('.node-label')
      .evaluateAll((labels) =>
        labels.map(
          (e) =>
            parseFloat(getComputedStyle(e).fontSize) * (e as SVGGraphicsElement).getScreenCTM()!.a,
        ),
      ))
      expect(font).toBeGreaterThanOrEqual(14);
    await page.setViewportSize({ width: 375, height: 812 });
    await expectAgreementGeometry(page);
    await page.screenshot({ path: `${shots}/dense-mobile-${i}.png`, fullPage: true });
    await page.setViewportSize({ width: 1280, height: 720 });
    for (let step = 0; step < 15; step++) {
      await page.getByRole('button', { name: '次のステップ' }).click();
      await expectAgreementGeometry(page);
    }
    await expectAgreementGeometry(page);
  }
});

test('12 部品の大きな分岐と区画未定でも名前を 14px 以上で収める', async ({ page }) => {
  test.setTimeout(60000);
  const data: Agreement = {
    components: Array.from({ length: 12 }, (_, i) => ({
      id: `c${i}`,
      label: `部品 ${i + 1}`,
      role: 'API',
      facts: [{ key: 'product', state: 'tentative', value: '架空の候補' }],
    })),
    flows: [
      {
        id: 'f',
        label: '大きな分岐',
        chapters: [
          {
            id: 'c',
            label: '12 部品',
            components: Array.from({ length: 12 }, (_, i) => `c${i}`),
            steps: [],
          },
        ],
      },
    ],
  };
  data.flows[0].chapters[0].steps = agreementPerspectives.flatMap((perspective) =>
    data.components.slice(1).map((component, i) => ({
      id: `${perspective}-${i}`,
      source: 'c0',
      target: component.id,
      perspective,
      action: '依頼する',
      description: `部品 1 が部品 ${i + 2} に依頼します。`,
      intent: 'allow',
      facts:
        perspective === 'authentication'
          ? [{ key: 'authenticationKind', state: 'confirmed', value: 'system' }]
          : [],
    })),
  );
  const html = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `import {agreementHTML} from './scripts/build-agreement.mjs';process.stdout.write((await agreementHTML(${JSON.stringify(data)},'12 部品の大きな分岐')).html);`,
    ],
    { encoding: 'utf8' },
  );
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.setContent(html);
  for (const [i, view] of views.entries()) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await expect(page.locator('.node')).toHaveCount(12);
    await expectAgreementGeometry(page);
    for (const rect of await page.locator('.node rect').evaluateAll((nodes) =>
      nodes.map((node) => {
        const r = node.getBoundingClientRect();
        return { x: r.x, y: r.y, right: r.right, bottom: r.bottom };
      }),
    )) {
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.right).toBeLessThanOrEqual(
        await page.locator('.canvas svg').evaluate((e) => e.getBoundingClientRect().right),
      );
      expect(rect.bottom).toBeLessThanOrEqual(
        await page.locator('.canvas svg').evaluate((e) => e.getBoundingClientRect().bottom),
      );
    }
    await page.screenshot({ path: `${shots}/fanout-twelve-${i}.png` });
    await page.setViewportSize({ width: 375, height: 812 });
    await expectAgreementGeometry(page);
    await page.screenshot({ path: `${shots}/fanout-mobile-${i}.png`, fullPage: true });
    await page.setViewportSize({ width: 1280, height: 720 });
  }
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

test('12 個の普通の日本語名を二行以内で読み、線と番号を避ける', async ({ page }) => {
  const names = [
    '利用者の端末',
    '公開側の入口',
    '注文受付サービス',
    '注文処理機能',
    '在庫確認機能',
    '配送手配機能',
    '外向きの出口',
    '決済サービス',
    '注文保存機能',
    '通知配信機能',
    '監査記録サービス',
    '結果表示画面',
  ];
  const components = names.map((label, i) => ({ id: `j${i}`, label, role: 'API', facts: [] }));
  const data: Agreement = {
    components,
    flows: [
      {
        id: 'f',
        label: '日本語名',
        chapters: [
          {
            id: 'c',
            label: '12 部品',
            components: components.map((c) => c.id),
            steps: components.slice(1).map((c, i) => ({
              id: `s${i}`,
              source: `j${i}`,
              target: c.id,
              perspective: 'process',
              action: '依頼する',
              description: `${names[i]}が${c.label}に依頼します。`,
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
      contents: `import {mountAgreement} from './src/agreement/view.ts';mountAgreement(document.querySelector('main'),${JSON.stringify(data)},'日本語名');`,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.setContent(
    `<html lang="ja"><style>${await readFile('src/agreement/style.css', 'utf8')}</style><body><main id="agreement-root"></main></body></html>`,
  );
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  for (let step = 0; step <= 11; step++) {
    await expectAgreementGeometry(page);
    const labels = page.locator('.node-label:visible');
    await expect(labels).toHaveCount(12);
    for (const label of await labels.all()) {
      const lines = await label.locator('tspan').count();
      expect(lines).toBeGreaterThanOrEqual(1);
      expect(lines).toBeLessThanOrEqual(2);
    }
    if (step === 0 || step === 6)
      await page.screenshot({ path: `${shots}/japanese-twelve-${step}.png` });
    if (step < 11) await page.getByRole('button', { name: '次のステップ' }).click();
  }
});

test('12 区画の120文字の見出しを全文で読み、部品名14pxと間隔を保つ', async ({ page }) => {
  const components: Agreement['components'] = Array.from({ length: 12 }, (_, i) => ({
    id: `z${i}`,
    label: `部品${i + 1}`,
    role: 'API',
    facts: [
      {
        key: 'zone',
        state: i % 2 ? 'tentative' : 'confirmed',
        value:
          '長'.repeat(118) + String.fromCharCode(0xff10 + Math.floor(i / 10), 0xff10 + (i % 10)),
      },
    ],
  }));
  const data: Agreement = {
    components,
    flows: [
      {
        id: 'f',
        label: '12区画',
        chapters: [
          {
            id: 'c',
            label: '長い区画名',
            components: components.map((c) => c.id),
            steps: [
              {
                id: 's',
                source: 'z0',
                target: 'z1',
                perspective: 'network',
                action: '依頼する',
                description: '部品1が部品2に依頼します。',
                intent: 'allow',
                facts: [],
              },
            ],
          },
        ],
      },
    ],
  };
  const bundle = await build({
    stdin: {
      contents: `import {mountAgreement} from './src/agreement/view.ts';mountAgreement(document.querySelector('main'),${JSON.stringify(data)},'12区画の見出し');`,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.setContent(
    `<html lang="ja"><style>${await readFile('src/agreement/style.css', 'utf8')}</style><body><main id="agreement-root"></main></body></html>`,
  );
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
  for (const detail of ['やさしく', 'くわしく']) {
    await page.getByRole('button', { name: detail, exact: true }).click();
    await expect(page.locator('.node-label:visible')).toHaveCount(12);
    await expect(page.locator('.heading-details li')).toHaveCount(0);
    const headings = page.locator('.region-label');
    await expect(headings).toHaveCount(12);
    for (let i = 0; i < 12; i++) {
      expect(await headings.nth(i).locator('tspan').count()).toBeGreaterThan(2);
      const bounds = await headings.nth(i).evaluate((n) => {
        const heading = (n as SVGGraphicsElement).getBBox();
        const regions = [
          ...n.closest('.world')!.querySelectorAll('.region rect'),
        ] as SVGRectElement[];
        const region = regions.find(
          (r) =>
            heading.x >= r.x.baseVal.value &&
            heading.x < r.x.baseVal.value + r.width.baseVal.value &&
            heading.y >= r.y.baseVal.value &&
            heading.y < r.y.baseVal.value + r.height.baseVal.value,
        )!;
        return {
          right: heading.x + heading.width,
          bottom: heading.y + heading.height,
          regionRight: region.x.baseVal.value + region.width.baseVal.value,
          regionBottom: region.y.baseVal.value + region.height.baseVal.value,
        };
      });
      expect(bounds.right).toBeLessThanOrEqual(bounds.regionRight);
      expect(bounds.bottom).toBeLessThanOrEqual(bounds.regionBottom);
      expect(await headings.nth(i).textContent()).not.toContain('…');
      if (i % 2) expect(await headings.nth(i).textContent()).toContain('（仮）');
      const full = String(components[i].facts[0].value);
      await expect(page.locator('#map-description')).toContainText(full);
      await expect(headings.nth(i)).toContainText(full);
    }
    await expectAgreementGeometry(page);
    for (const bounds of await page.locator('.node rect,.region rect').evaluateAll((nodes) =>
      nodes.map((n) => {
        const r = n.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      }),
    )) {
      expect(bounds.left).toBeGreaterThanOrEqual(0);
      expect(bounds.right).toBeLessThanOrEqual(
        await page.locator('.canvas svg').evaluate((e) => e.getBoundingClientRect().right),
      );
      expect(bounds.top).toBeGreaterThanOrEqual(0);
      expect(bounds.bottom).toBeLessThanOrEqual(
        await page.locator('.canvas svg').evaluate((e) => e.getBoundingClientRect().bottom),
      );
    }
    await page.screenshot({
      path: `${shots}/all-long-zones-${detail === 'やさしく' ? 'simple' : 'full'}.png`,
      fullPage: true,
    });
  }
  await page.getByRole('button', { name: '次のステップ' }).click();
  await expectAgreementGeometry(page);
  await page.screenshot({ path: `${shots}/all-long-zones-playing.png`, fullPage: true });
});

test('375pxの停止線は配置された受け手側で止まり、仮と番号を重ねない', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const direction of ['up', 'down', 'same-up', 'same-down', 'self', 'both', 'network-up']) {
    const source = direction === 'down' || direction === 'same-down' ? 'outside' : 'inside';
    const target = direction === 'self' ? 'inside' : source === 'inside' ? 'outside' : 'inside';
    const data: Agreement = {
      components: [
        {
          id: 'outside',
          label: '外部',
          role: '利用者',
          facts: [
            {
              key: 'trustLevel',
              state: 'confirmed',
              value: direction.startsWith('same') ? 'internal' : 'external',
            },
          ],
        },
        {
          id: 'inside',
          label: '内部',
          role: 'API',
          facts: [{ key: 'trustLevel', state: 'confirmed', value: 'internal' }],
        },
      ],
      flows: [
        {
          id: 'f',
          label: '停止方向',
          chapters: [
            {
              id: 'c',
              label: direction,
              components: ['outside', 'inside'],
              steps: [
                {
                  id: 's',
                  source,
                  target,
                  perspective: 'security',
                  intent: 'block',
                  action: '通信を止める',
                  description:
                    direction === 'self'
                      ? '内部が自身への通信を止めます。'
                      : `${source === 'inside' ? '内部' : '外部'}から${target === 'inside' ? '内部' : '外部'}への通信を止めます。`,
                  facts: [{ key: 'permission', state: 'tentative', value: '許可が必要' }],
                },
              ],
            },
          ],
        },
      ],
    };
    const chapter = data.flows[0].chapters[0];
    if (direction === 'both')
      chapter.steps.push({
        ...chapter.steps[0],
        id: 'back',
        source: 'outside',
        target: 'inside',
        description: '外部から内部への通信を止めます。',
      });
    if (direction === 'network-up') {
      data.components.forEach((component, i) =>
        component.facts.push({
          key: 'zone',
          state: 'confirmed',
          value: i ? '内側の長い区画名'.repeat(12) : '外側',
        }),
      );
      chapter.steps[0].perspective = 'network';
    }
    const count = chapter.steps.length;
    const bundle = await build({
      stdin: {
        contents: `import {mountAgreement} from './src/agreement/view.ts';mountAgreement(document.querySelector('main'),${JSON.stringify(data)},'停止方向の検証');`,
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
    await page
      .getByRole('button', {
        name: direction === 'network-up' ? 'ネットワーク' : 'セキュリティ',
        exact: true,
      })
      .click();
    for (let step = 0; step <= count; step++) {
      await expect(page.locator('.step-badge:visible')).toHaveCount(count);
      await expect(page.locator('.provisional:visible')).toHaveText(Array(count).fill('仮'));
      await expect(page.locator('.stop-mark:visible')).toHaveCount(count);
      await expectAgreementGeometry(page);
      const marks = await page.locator('.stop-mark').evaluateAll((nodes) =>
        nodes.map((n) => {
          const b = (n as SVGGraphicsElement).getBBox();
          return { x: b.x, y: b.y, width: b.width, height: b.height };
        }),
      );
      for (let i = 0; i < marks.length; i++)
        for (const other of marks.slice(i + 1)) {
          const mark = marks[i];
          expect(
            mark.x + mark.width <= other.x ||
              other.x + other.width <= mark.x ||
              mark.y + mark.height <= other.y ||
              other.y + other.height <= mark.y,
          ).toBe(true);
        }
      const shape = await page.locator('.edge[data-step="s"]>path:first-of-type').getAttribute('d');
      const points = shape!.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
      const rect = async (id: string) =>
        page.locator(`.node[data-component="${id}"] rect`).evaluate((n) => ({
          x: Number(n.getAttribute('x')),
          y: Number(n.getAttribute('y')),
          width: Number(n.getAttribute('width')),
          height: Number(n.getAttribute('height')),
        }));
      const sourceRect = await rect(source),
        targetRect = await rect(target);
      expect(points[0]).toBeGreaterThanOrEqual(sourceRect.x);
      expect(points[0]).toBeLessThanOrEqual(sourceRect.x + sourceRect.width);
      expect(points[1]).toBeGreaterThanOrEqual(sourceRect.y);
      expect(points[1]).toBeLessThanOrEqual(sourceRect.y + sourceRect.height);
      if (source !== target) {
        // 区画が横に並ぶ場合も、送り手から実際の受け手がある側で停止する。
        const dx = targetRect.x + targetRect.width / 2 - sourceRect.x - sourceRect.width / 2;
        const dy = targetRect.y + targetRect.height / 2 - sourceRect.y - sourceRect.height / 2;
        if (Math.abs(dx) >= Math.abs(dy))
          expect((points.at(-2)! - points[0]) * Math.sign(dx)).toBeGreaterThan(0);
        else expect((points.at(-1)! - points[1]) * Math.sign(dy)).toBeGreaterThan(0);
      }
      await page.screenshot({
        path: `${shots}/mobile-block-${direction}-${step}.png`,
        fullPage: true,
      });
      if (step < count) await page.getByRole('button', { name: '次のステップ' }).click();
    }
  }
});
