import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { parseDSL } from '../../src/core/parser.js';
import { serializeDSL } from '../../src/core/serialize.js';
import { addAgreementStep, emptyAgreement } from '../../src/core/agreement-editor.js';

const base = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;
// 通常のスクロールバーが占める幅も含めて確認する。
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });
function source(twelve = false): string {
  const diagram = parseDSL(readFileSync('examples/agreement-branch.infra', 'utf8')).diagram!;
  if (twelve) {
    let agreement = emptyAgreement();
    for (let i = 1; i < 12; i++)
      agreement = addAgreementStep(agreement, {
        source: `役割${i}`,
        target: `役割${i + 1}`,
        action: '渡す',
        perspective: 'process',
        intent: 'allow',
        tentative: true,
      });
    diagram.agreement = agreement;
  } else {
    for (const step of diagram.agreement!.flows[0].chapters[0].steps.slice(0, 2))
      step.action = 'FictionalRequestPayload'.repeat(12);
  }
  return serializeDSL(diagram);
}
async function open(page: Page, surface: string, folder: string, content = source()) {
  if (surface === '本体') {
    await page.goto(`${base}/flow-editor.html`);
    await page.locator('#open').setInputFiles({
      name: 'fictional.infra',
      mimeType: 'text/plain',
      buffer: Buffer.from(content),
    });
  } else {
    const input = join(folder, 'fictional.infra'),
      output = join(folder, 'shared.html');
    writeFileSync(input, content);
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
}
async function controls(page: Page) {
  await page.locator('.playback-panel').scrollIntoViewIfNeeded();
  expect(await page.locator('.caption').evaluate((el) => el.clientHeight)).toBeGreaterThanOrEqual(
    26,
  );
  await expect
    .poll(() =>
      page.locator('.playback-panel nav').evaluate((nav) => {
        const panel = nav.closest('.playback-panel')!.getBoundingClientRect();
        return [...nav.querySelectorAll('button')].every((button) => {
          const b = button.getBoundingClientRect();
          const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
          return (
            b.left >= 0 &&
            b.right <= innerWidth &&
            b.top >= Math.max(0, panel.top) &&
            b.bottom <= Math.min(innerHeight, panel.bottom) &&
            !!hit &&
            button.contains(hit)
          );
        });
      }),
    )
    .toBe(true);
}
for (const surface of ['本体', '共有 HTML']) {
  test(`300×400でも各手順と判定待ちでループを操作できる（${surface}）`, async ({ page }) => {
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-small-controls-'));
    try {
      await page.setViewportSize({ width: 300, height: 400 });
      await open(page, surface, folder);
      await controls(page);
      await page.locator('#loop').click();
      await page.locator('#next').click();
      await controls(page);
      await page.locator('.caption').focus();
      for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
      await expect
        .poll(() => page.locator('.caption').evaluate((el) => el.scrollTop))
        .toBeGreaterThan(0);
      await page.locator('#next').click();
      await controls(page);
      await page.waitForTimeout(400);
      expect(await page.locator('.caption').evaluate((el) => el.scrollTop)).toBe(0);
      const branch = page.getByRole('button', { name: 'そろっている', exact: true });
      expect(
        await branch.evaluate((button) => {
          const b = button.getBoundingClientRect(),
            panel = button.closest('.branch-panel')!.getBoundingClientRect();
          return b.top >= panel.top && b.bottom <= panel.bottom;
        }),
      ).toBe(true);
      await branch.focus();
      await controls(page);
      await page.getByRole('button', { name: 'そろっている', exact: true }).click();
      await controls(page);
      await page.locator('#loop').click();
      await expect(page.locator('#loop')).toHaveText('ループ オフ');
      await page.setViewportSize({ width: 320, height: 256 });
      expect(
        await page.locator('.playback-panel').evaluate((el) => getComputedStyle(el).position),
      ).toBe('static');
      expect(
        await page.locator('.sequence-scroll').evaluate((el) => el.clientHeight),
      ).toBeGreaterThan(0);
      await page.locator('#loop').scrollIntoViewIfNeeded();
      await expect(page.locator('#loop')).toBeInViewport();
      await page.locator('#loop').click();
      await expect(page.locator('#loop')).toHaveText('ループ オン');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
  test(`701pxの長い英数字でも操作部が欠けない（${surface}）`, async ({ page }) => {
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-word-controls-'));
    try {
      await page.setViewportSize({ width: 701, height: 900 });
      await open(page, surface, folder);
      await page.locator('#next').click();
      await controls(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.locator('#loop').click();
      await expect(page.locator('#loop')).toHaveText('ループ オン');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
  test(`1240・1280pxで通常のスクロールバーがあっても12部品の名前を14px以上に保つ（${surface}）`, async ({
    page,
  }) => {
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-scrollbar-labels-'));
    try {
      await page.setViewportSize({ width: 1280, height: 900 });
      await open(page, surface, folder, source(true));
      await page.addStyleTag({
        content: 'html{overflow-y:scroll;scrollbar-gutter:stable}::-webkit-scrollbar{width:15px}',
      });
      for (const width of [1240, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await expect
          .poll(() => page.evaluate(() => innerWidth - document.documentElement.clientWidth))
          .toBe(15);
        const sizes = await page
          .locator('.canvas svg')
          .evaluate((svg) =>
            [...svg.querySelectorAll('.node-label')].map(
              (node) =>
                parseFloat(getComputedStyle(node).fontSize) *
                Math.abs((node as SVGTextElement).getScreenCTM()!.a),
            ),
          );
        expect(sizes).toHaveLength(12);
        expect(Math.min(...sizes)).toBeGreaterThanOrEqual(14);
        await controls(page);
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
  test(`幅ボタンを隠す前にキーボードの操作位置をシーケンスへ移す（${surface}）`, async ({
    page,
  }) => {
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-width-focus-'));
    try {
      await page.setViewportSize({ width: 1280, height: 900 });
      await open(page, surface, folder);
      await page.locator('#reading-width').click();
      await page.locator('.canvas').focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(page.locator('#reading-width')).toBeFocused();
      await page.setViewportSize({ width: 400, height: 900 });
      await expect(page.locator('#reading-width')).toBeHidden();
      await expect(page.locator('.sequence-scroll')).toBeFocused();
      await page.setViewportSize({ width: 1240, height: 900 });
      await expect(page.locator('#reading-width')).toHaveText('通常の幅に戻す');
      await expect(page.locator('.sequence-scroll')).toBeFocused();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
  test(`指定の幅と低い画面を続けて切り替えても操作・幅・見出しを保つ（${surface}）`, async ({
    page,
  }) => {
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-controls-matrix-'));
    try {
      await open(page, surface, folder);
      await page.locator('#next').click();
      for (const [width, height] of [
        [300, 400],
        [400, 900],
        [701, 900],
        [1240, 900],
        [1280, 900],
        [1280, 400],
      ]) {
        await page.setViewportSize({ width, height });
        await controls(page);
        const button = page.locator('#reading-width');
        if (width < 1240) await expect(button).toBeHidden();
        else {
          await expect(button).toHaveText('最大幅で読む');
          await button.click();
          await expect(button).toHaveText('通常の幅に戻す');
          await controls(page);
          await button.click();
          await expect(button).not.toHaveAttribute('aria-pressed');
          await page.locator('.step-panel').evaluate((el) => (el.scrollTop = 30));
          expect(
            await page
              .locator('.step-heading')
              .evaluate(
                (el) =>
                  el.getBoundingClientRect().top - el.parentElement!.getBoundingClientRect().top,
              ),
          ).toBe(0);
        }
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
}
