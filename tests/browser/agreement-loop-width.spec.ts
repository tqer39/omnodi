import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { parseDSL } from '../../src/core/parser.js';
import { serializeDSL } from '../../src/core/serialize.js';

const base = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;
const simple = '利用者が受付へ資料を渡し、受付が受け取ります。';
const full = '利用者から受付へ資料を送る設計です。方式、確認方法、失敗時の応答は未定です。';
for (const surface of ['本体', '共有 HTML'])
  for (const colorScheme of ['light', 'dark'] as const)
    test(`一覧の見出し上に手順がはみ出さず、幅ボタンが次の操作を伝える（${surface}、${colorScheme}）`, async ({
      page,
    }, info) => {
      const folder = mkdtempSync(join(tmpdir(), 'omnodi-reader-heading-'));
      try {
        const diagram = parseDSL(readFileSync('examples/agreement-branch.infra', 'utf8')).diagram!;
        for (const step of diagram.agreement!.flows[0].chapters[0].steps)
          step.simpleDescription =
            '受付担当者が資料を受け取り、必要な項目を確かめ、利用者に結果を知らせます。'.repeat(4);
        const source = serializeDSL(diagram);
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.emulateMedia({ colorScheme });
        if (surface === '本体') {
          await page.goto(`${base}/flow-editor.html`);
          await page.locator('#open').setInputFiles({
            name: 'fictional.infra',
            mimeType: 'text/plain',
            buffer: Buffer.from(source),
          });
        } else {
          const input = join(folder, 'fictional.infra');
          writeFileSync(input, source);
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
        await page.locator('#next').click();
        await page.locator('#next').click();
        await page.getByRole('button', { name: 'そろっている', exact: true }).click();
        await page.mouse.move(0, 0);
        const panel = page.locator('.step-panel');
        await panel.evaluate((el) => (el.scrollTop = 137));
        await expect
          .poll(() =>
            panel.evaluate((el) => {
              const heading = el.querySelector('.step-heading')!,
                bounds = el.getBoundingClientRect();
              return {
                scrolled: el.scrollTop > 0,
                gap: heading.getBoundingClientRect().top - bounds.top,
                opaque: getComputedStyle(heading).backgroundColor !== 'rgba(0, 0, 0, 0)',
              };
            }),
          )
          .toEqual({ scrolled: true, gap: 0, opaque: true });
        await page.screenshot({ path: info.outputPath(`scrolled-${colorScheme}.png`) });
        const button = page.locator('#reading-width');
        await expect(button).toHaveAccessibleName('最大幅で読む');
        await expect(button).not.toHaveAttribute('aria-pressed');
        await expect(button).not.toHaveAttribute('title');
        await button.click();
        await expect(button).toHaveText('通常の幅に戻す');
        await expect(button).toHaveAccessibleName('通常の幅に戻す');
        await expect(button).not.toHaveAttribute('aria-pressed');
        await expect(page.locator('.step-heading h3')).toHaveAttribute('aria-live', 'polite');
        await expect(page.locator('.step-heading h3')).toHaveText('手順の説明（最大幅）');
        await button.click();
        await expect(button).toHaveAccessibleName('最大幅で読む');
        await expect(page.locator('.wide-steps')).toHaveCount(0);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    });

for (const surface of ['本体', '共有 HTML']) {
  for (const width of [1280, 400]) {
    test(`ループと説明幅を、再生・停止・分岐待ちで切り替える（${surface}、${width}px）`, async ({
      page,
    }, info) => {
      const folder = mkdtempSync(join(tmpdir(), 'omnodi-loop-width-'));
      // 仮想時計では滑らかな移動の途中を不動の基準にせず、即時移動で測る。
      await page.emulateMedia({ reducedMotion: 'reduce' });
      try {
        const diagram = parseDSL(readFileSync('examples/agreement-branch.infra', 'utf8')).diagram!;
        const agreement = diagram.agreement!;
        const first = agreement.flows[0].chapters[0];
        first.steps[0].simpleDescription = simple;
        first.steps[0].description = full;
        agreement.flows[0].chapters.push({
          id: 'plain',
          label: '分岐のない章',
          components: first.components,
          steps: [
            {
              ...first.steps[0],
              id: 'plainOne',
              simpleDescription: undefined,
              description: '受付が資料を受け取ります。',
            },
            {
              ...first.steps[0],
              id: 'plainTwo',
              simpleDescription: undefined,
              description: '受付が受け取ったことを知らせます。',
            },
          ],
        });
        agreement.flows[0].chapters.push({
          id: 'following',
          label: '次の章',
          components: first.components,
          steps: [
            { ...first.steps[0], id: 'followingOne', description: '次の章で資料を受け取ります。' },
          ],
        });
        const source = serializeDSL(diagram);
        await page.setViewportSize({ width, height: 900 });
        await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
        if (surface === '本体') {
          await page.goto(`${base}/flow-editor.html`);
          await page.locator('#open').setInputFiles({
            name: 'fictional.infra',
            mimeType: 'text/plain',
            buffer: Buffer.from(source),
          });
        } else {
          const input = join(folder, 'fictional.infra'),
            html = join(folder, 'shared.html');
          writeFileSync(input, source);
          execFileSync(process.execPath, [
            'dist/cli.js',
            'html',
            input,
            '--style',
            'agreement',
            '--out',
            html,
          ]);
          await page.goto(pathToFileURL(html).href);
        }
        await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'));
        const clear = async () => {
          await page.mouse.move(0, 0);
          await page.locator('.canvas').focus();
        };
        const step = (id: string) =>
          expect(page.locator('.sequence-message.active')).toHaveAttribute('data-step', id);
        const chapter = page.locator('.chapter-label select');
        const play = page.locator('#play'),
          loop = page.getByRole('button', { name: /^ループ / });
        await expect(loop).toHaveAttribute('aria-pressed', 'false');
        if (width === 1280) {
          const reading = await page
            .locator('.step-list li')
            .first()
            .evaluate((el) => el.getBoundingClientRect().width);
          expect(reading).toBeGreaterThanOrEqual(230);
          await expect(page.locator('#reading-width')).toBeVisible();
        } else await expect(page.locator('#reading-width')).toBeHidden();
        await chapter.selectOption('1');
        await play.click();
        await clear();
        await step('plainOne');
        await expect(page.locator('#explanation')).toHaveText('受付が資料を受け取ります。');
        await page.getByRole('button', { name: 'くわしく', exact: true }).click();
        await clear();
        await expect(page.locator('#explanation')).toHaveText('受付が資料を受け取ります。');
        await page.clock.runFor(3200);
        await step('plainTwo');
        await expect(play).toHaveAttribute('aria-pressed', 'true');
        await play.click();
        await clear();
        await loop.focus();
        await page.keyboard.press('Space');
        await expect(loop).toHaveAttribute('aria-pressed', 'true');
        await play.click();
        await clear();
        await step('plainOne');
        await page.clock.runFor(3200);
        await step('plainTwo');
        await expect(play).toHaveAttribute('aria-pressed', 'true');
        await page.clock.runFor(3199);
        await step('plainTwo');
        await page.clock.runFor(1);
        await step('plainOne');
        await expect(chapter).toHaveValue('1');
        await play.click();
        await page.locator('#next').click();
        await step('plainTwo');
        await page.locator('#next').click();
        await step('plainOne');
        await page.locator('.canvas').focus();
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('ArrowRight');
        await step('plainOne');
        await expect(chapter).toHaveValue('1');
        await play.click();
        await clear();
        await page.clock.runFor(3200);
        await step('plainOne');
        if (width === 1280) {
          await page.locator('#reading-width').click();
          await expect(page.locator('#reading-width')).toHaveText('通常の幅に戻す');
          const bounds = await page.locator('.step-panel').evaluate((panel) => ({
            width: panel.getBoundingClientRect().width,
            container: panel.closest('.agreement')!.getBoundingClientRect().width,
            mapNext: document
              .querySelector('.canvas')!
              .nextElementSibling!.classList.contains('sequence-panel'),
          }));
          expect(bounds.width).toBeGreaterThan(bounds.container - 4);
          expect(bounds.mapNext).toBe(true);
          await step('plainOne');
          await expect(play).toHaveAttribute('aria-pressed', 'true');
          await clear();
          const stayed = await page.evaluate(() => scrollY);
          await page.clock.runFor(3200);
          await step('plainTwo');
          expect(await page.evaluate(() => scrollY)).toBe(stayed);
          await page.clock.runFor(3200);
          await step('plainOne');
          expect(await page.evaluate(() => scrollY)).toBe(stayed);
          await page.locator('.agreement').screenshot({ path: info.outputPath('maximum.png') });
          await page.locator('#reading-width').click();
          await clear();
          await step('plainOne');
        }
        await page.locator('.agreement').screenshot({ path: info.outputPath('normal.png') });
        if (width === 400)
          await page.screenshot({
            path: info.outputPath('maximum-unavailable.png'),
            fullPage: true,
          });
        await loop.click();
        await clear();
        await page.clock.runFor(3200);
        await step('plainTwo');
        await expect(play).toHaveAttribute('aria-pressed', 'true');
        await page.clock.runFor(3200);
        await step('followingOne');
        await expect(chapter).toHaveValue('2');
        await expect(play).toHaveAttribute('aria-pressed', 'false');
        await chapter.selectOption('0');
        await loop.click();
        await play.click();
        await clear();
        await step('submit');
        await expect(page.locator('#explanation')).toHaveText(full);
        if (width === 1280) {
          await page.locator('#reading-width').click();
          await clear();
          await step('submit');
          await expect(play).toHaveAttribute('aria-pressed', 'true');
        }
        await page.clock.runFor(3200);
        await step('check');
        await expect(play).toBeDisabled();
        await expect(play).toHaveAttribute('aria-pressed', 'false');
        await page.clock.runFor(20000);
        await step('check');
        if (width === 1280) {
          await page.locator('#reading-width').click();
          await clear();
          await step('check');
        }
        await page.getByRole('button', { name: 'そろっている', exact: true }).click();
        await clear();
        await step('store');
        if (width === 1280) {
          await page.locator('#reading-width').focus();
          await page.keyboard.press('Enter');
          await clear();
          await step('store');
          // 次の周でも判定待ちにならないことを、この後の再生で確認する。
        }
        await play.click();
        await clear();
        await step('accepted');
        await page.clock.runFor(3199);
        await step('accepted');
        await page.clock.runFor(1);
        await step('submit');
        await page.clock.runFor(3200);
        await step('check');
        await expect(play).toHaveAttribute('aria-pressed', 'true');
        await page.clock.runFor(3200);
        await step('store');
        await page.locator('.step-list [data-position="4"]').hover();
        await expect(page.locator('.edge.active')).toHaveAttribute('data-current-step', 'store');
        await expect(page.locator('.preview-layer')).toHaveAttribute('data-preview-step', 'store');
        await page.clock.runFor(10000);
        await step('store');
        await clear();
        await page.clock.runFor(3200);
        await step('accepted');
        await play.click();
        await clear();
        if (width === 1280) {
          await page.locator('#reading-width').click();
          await clear();
          await step('accepted');
          await expect(play).toHaveAttribute('aria-pressed', 'false');
        }
        await page.getByRole('button', { name: '直前の分岐に戻る', exact: true }).click();
        await page.getByRole('button', { name: '不足している', exact: true }).click();
        await clear();
        await step('rejected');
        await page.getByRole('button', { name: '描き足し', exact: true }).click();
        await play.click();
        await clear();
        await step('submit');
        await page.clock.runFor(3200);
        await step('check');
        await page.clock.runFor(3200);
        await step('rejected');
        await page.clock.runFor(3199);
        await step('rejected');
        await page.clock.runFor(1);
        await step('submit');
        await expect(page.locator('.node[data-component="archive"]')).toHaveAttribute(
          'visibility',
          'hidden',
        );
        await expect(chapter).toHaveValue('0');
        await expect(page.locator('.sequence-message[data-step="store"]')).toHaveCount(0);
        await expect(page.getByRole('button', { name: /^ループ / })).toHaveAttribute(
          'aria-pressed',
          'true',
        );
        await page.clock.runFor(3200);
        await page.clock.runFor(3200);
        await step('rejected');
        await loop.click();
        await expect(play).toHaveAttribute('aria-pressed', 'false');
        await expect(play).toBeDisabled();
        await page.clock.runFor(6400);
        await step('rejected');
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    });
  }
}

test('再描画と幅変更でループ・説明幅・位置を保ち、1手順の章も繰り返す', async ({ page }) => {
  const agreement = parseDSL(readFileSync('examples/agreement-branch.infra', 'utf8')).diagram!
    .agreement!;
  const initial = {
    chapterIndex: 0,
    perspective: 'process',
    position: 4,
    detailed: false,
    build: false,
    free: false,
    loop: true,
    wideSteps: true,
    choices: { check: 'そろっている' },
    camera: { x: 0, y: 0, scale: 1 },
  };
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  const bundle = await build({
    stdin: {
      contents: `import {mountAgreement} from './src/agreement/view.ts';
   const agreement=${JSON.stringify(agreement)},initial=${JSON.stringify(initial)};
   const root=document.querySelector('#agreement-root');
   let view=mountAgreement(root,agreement,'架空の再描画',initial);
   document.querySelector('#snapshot').onclick=()=>{document.querySelector('#saved').textContent=JSON.stringify(view.getState());};
   document.querySelector('#remount').onclick=()=>{const state=view.getState();view();view=mountAgreement(root,agreement,'架空の再描画',state);};
   document.querySelector('#single').onclick=()=>{view();const data=structuredClone(agreement);data.flows[0].chapters[0].steps=[data.flows[0].chapters[0].steps[0]];view=mountAgreement(root,data,'架空の1手順');};`,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
  });
  await page.setContent(
    `<html lang="ja"><style>${readFileSync('src/agreement/style.css', 'utf8')}</style><body><button id="snapshot">状態を確認</button><button id="remount">再描画</button><button id="single">1手順にする</button><pre id="saved"></pre><main id="agreement-root"></main></body></html>`,
  );
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'));
  expect(await page.evaluate(() => scrollY)).toBe(0);
  const verify = async () => {
    await expect(page.locator('#loop')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#reading-width')).toHaveText('通常の幅に戻す');
    await expect(page.locator('.sequence-message.active')).toHaveAttribute('data-step', 'store');
    await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'false');
  };
  await verify();
  await page.locator('#snapshot').click();
  const saved = JSON.parse((await page.locator('#saved').textContent()) || '{}');
  expect(saved).toMatchObject({
    loop: true,
    wideSteps: true,
    position: 4,
    choices: { check: 'そろっている' },
  });
  await page.locator('#remount').click();
  await verify();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.setViewportSize({ width: 400, height: 900 });
  await expect(page.locator('#reading-width')).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator('#reading-width')).toBeVisible();
  await verify();
  await page.locator('#single').click();
  await page.locator('#loop').click();
  await page.locator('#play').click();
  await page.mouse.move(0, 0);
  await page.locator('.canvas').focus();
  await expect(page.locator('#progress')).toHaveText('1 / 1');
  await page.clock.runFor(3200);
  await expect(page.locator('#progress')).toHaveText('1 / 1');
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#loop').click();
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'false');
  await page.clock.runFor(6400);
  await expect(page.locator('#progress')).toHaveText('1 / 1');
});

for (const surface of ['本体', '共有 HTML']) {
  test(`低い広幅と400pxでも説明幅・操作部・現在のシーケンスを操作できる（${surface}）`, async ({
    page,
  }) => {
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-low-reader-'));
    try {
      await page.setViewportSize({ width: 1280, height: 400 });
      if (surface === '本体') {
        await page.goto(`${base}/flow-editor.html`);
        await page.locator('#open').setInputFiles('examples/agreement-branch.infra');
      } else {
        const output = join(folder, 'shared.html');
        execFileSync(process.execPath, [
          'dist/cli.js',
          'html',
          'examples/agreement-branch.infra',
          '--style',
          'agreement',
          '--out',
          output,
        ]);
        await page.goto(pathToFileURL(output).href);
      }
      await page.locator('#next').click();
      await page.locator('#next').click();
      await page.getByRole('button', { name: 'そろっている', exact: true }).click();
      await page.locator('#loop').click();
      const visibleControls = async () => {
        const controls = await page.locator('.playback-panel nav').evaluate((el) => ({
          top: el.getBoundingClientRect().top,
          bottom: el.getBoundingClientRect().bottom,
          height: innerHeight,
        }));
        expect(controls.top).toBeGreaterThanOrEqual(0);
        expect(controls.bottom).toBeLessThanOrEqual(controls.height);
      };
      const visibleRow = async (selector: string) => {
        await expect
          .poll(() =>
            page.locator(selector).evaluate((el) => {
              const a = el.getBoundingClientRect(),
                header = document.querySelector('.step-heading')!.getBoundingClientRect(),
                control = document.querySelector('.playback-panel')!.getBoundingClientRect();
              return a.top >= Math.max(0, header.bottom) - 1 && a.bottom <= control.top + 1;
            }),
          )
          .toBe(true);
      };
      const sequence = async () => {
        await page.locator('.canvas').focus();
        await page.keyboard.press('Tab');
        await expect(page.locator('.sequence-scroll')).toBeFocused();
        await expect
          .poll(() =>
            page.locator('.sequence-scroll').evaluate((el) => {
              const p = el.getBoundingClientRect(),
                row = el.querySelector('.sequence-message.active')?.getBoundingClientRect(),
                heading = el.querySelector('.sequence-heading')?.getBoundingClientRect(),
                controls = document.querySelector('.playback-panel')!.getBoundingClientRect();
              return (
                !!row &&
                !!heading &&
                p.top >= 0 &&
                p.bottom <= controls.top + 1 &&
                row.top >= heading.bottom - 1 &&
                row.bottom <= p.bottom + 1
              );
            }),
          )
          .toBe(true);
        await visibleControls();
      };
      await page.locator('.step-list li').first().focus();
      await page.keyboard.press('End');
      await page.keyboard.press('ArrowUp');
      await visibleRow('.step-list li[data-position="4"]');
      await visibleControls();
      await page.locator('#reading-width').click();
      await page.mouse.move(0, 0);
      await expect(page.locator('#reading-width')).toHaveText('通常の幅に戻す');
      await visibleControls();
      await sequence();
      await page.keyboard.press('Tab');
      await expect(page.locator('#reading-width')).toBeFocused();
      await expect
        .poll(() =>
          page.locator('#reading-width').evaluate((button) => {
            const bounds = button.getBoundingClientRect();
            return (
              bounds.top >= 0 &&
              bounds.bottom <=
                document.querySelector('.playback-panel')!.getBoundingClientRect().top
            );
          }),
        )
        .toBe(true);
      await page.keyboard.press('Tab');
      await visibleRow('.step-list li:first-child');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await visibleRow('.step-list li[data-position="4"]');
      await visibleControls();
      await expect(page.locator('#progress')).toHaveText('3 / 4');
      await page.setViewportSize({ width: 400, height: 900 });
      await expect(page.locator('#reading-width')).toBeHidden();
      await sequence();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await expect(page.locator('.sequence-message.active')).toHaveAttribute('data-step', 'store');
      await page.setViewportSize({ width: 1280, height: 400 });
      await expect(page.locator('#reading-width')).toBeVisible();
      await expect(page.locator('#reading-width')).toHaveText('通常の幅に戻す');
      await sequence();
      await page.locator('#reading-width').click();
      await expect(page.locator('#reading-width')).toHaveText('最大幅で読む');
      await expect(page.locator('#loop')).toHaveAttribute('aria-pressed', 'true');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
}
