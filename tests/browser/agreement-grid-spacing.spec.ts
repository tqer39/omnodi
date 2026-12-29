import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { expectAgreementGeometry } from './agreement-geometry.js';

for (const surface of ['本体', '共有 HTML'])
  for (const fixture of ['spacing-roadmap', 'spacing-signin', 'network-12-chain', 'self-column'])
    test(`通常の二次元図を横に送らずページの縦送りで読む（${surface}、${fixture}）`, async ({
      page,
    }, info) => {
      const input = `tests/fixtures/agreement-review/${fixture}.infra`;
      await page.setViewportSize({ width: 1280, height: 720 });
      if (surface === '本体') {
        await page.goto(
          `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}/flow-editor.html`,
        );
        await page.locator('#open').setInputFiles(input);
      } else {
        const output = info.outputPath('grid.html');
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
      const aligned = await page
        .locator('.canvas')
        .evaluate(
          (e) =>
            e.getBoundingClientRect().right <=
            document.querySelector('.step-panel')!.getBoundingClientRect().left + 1,
        );
      expect(aligned).toBe(true);
      const canvas = page.locator('.canvas');
      const size = await canvas.evaluate((e) => ({
        width: e.clientWidth,
        scrollWidth: e.scrollWidth,
        height: e.clientHeight,
        scrollHeight: e.scrollHeight,
        svg: e.querySelector('svg')!.getBoundingClientRect().height,
      }));
      expect(size.scrollWidth).toBeLessThanOrEqual(size.width + 1);
      expect(size.scrollHeight).toBeLessThanOrEqual(size.height + 1);
      expect(size.height).toBeGreaterThanOrEqual(size.svg - 1);
      const columns = await page
        .locator('.node rect')
        .evaluateAll((ns) => new Set(ns.map((n) => n.getAttribute('x'))).size);
      expect(columns).toBeGreaterThanOrEqual(2);
      await expectAgreementGeometry(page);
      const positions = await page
        .locator('.node rect')
        .evaluateAll((ns) => ns.map((n) => [n.getAttribute('x'), n.getAttribute('y')]));
      await page.getByRole('button', { name: '次のステップ', exact: true }).click();
      expect(
        await page
          .locator('.node rect')
          .evaluateAll((ns) => ns.map((n) => [n.getAttribute('x'), n.getAttribute('y')])),
      ).toEqual(positions);
      await expectAgreementGeometry(page);
    });

test('図の下の一覧が操作部に近づいても、再生でページを一覧へ飛ばさない', async ({ page }, info) => {
  const html = info.outputPath('follow.html');
  execFileSync(process.execPath, [
    'dist/cli.js',
    'html',
    'tests/fixtures/agreement-review/spacing-dense.infra',
    '--style',
    'agreement',
    '--out',
    html,
  ]);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(pathToFileURL(html).href);
  const before = await page.evaluate(() => scrollY);
  await page.locator('#next').click();
  expect(await page.evaluate(() => scrollY)).toBe(before);
  await page.evaluate(() => {
    const panel = document.querySelector('.step-panel')!,
      controls = document.querySelector('.playback-panel')!;
    window.scrollBy(
      0,
      panel.getBoundingClientRect().top - controls.getBoundingClientRect().top + 40,
    );
  });
  const near = await page.evaluate(() => scrollY);
  await page.locator('#next').click();
  expect(await page.evaluate(() => scrollY)).toBe(near);
  await page.locator('.step-panel').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await expect
    .poll(() =>
      page.locator('.step-list [aria-current="step"]').evaluate((el) => {
        const r = el.getBoundingClientRect(),
          p = el.closest('.step-panel')!.getBoundingClientRect();
        return r.top >= p.top && r.bottom <= p.bottom;
      }),
    )
    .toBe(true);
});

test('375pxから通常幅へ移して戻しても、図枠は操作部の空きを再計算する', async ({ page }, info) => {
  const html = info.outputPath('rotate.html');
  execFileSync(process.execPath, [
    'dist/cli.js',
    'html',
    'tests/fixtures/agreement-review/spacing-dense.infra',
    '--style',
    'agreement',
    '--out',
    html,
  ]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(pathToFileURL(html).href);
  const original = await page
    .locator('.canvas')
    .evaluate((e) => (e as HTMLElement).style.maxHeight);
  expect(original).not.toBe('');
  await page.setViewportSize({ width: 800, height: 812 });
  await expect
    .poll(() => page.locator('.canvas').evaluate((e) => (e as HTMLElement).style.maxHeight))
    .toBe('');
  await page.setViewportSize({ width: 375, height: 812 });
  await expect
    .poll(() => page.locator('.canvas').evaluate((e) => (e as HTMLElement).style.maxHeight))
    .toBe(original);
});

test('自由操作では図枠を限定し、図の外からページを縦に送れる', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}/flow-editor.html`);
  await page.locator('#open').setInputFiles('tests/fixtures/agreement-review/spacing-dense.infra');
  await page.getByRole('button', { name: '自由に動かす', exact: true }).click();
  expect(await page.locator('.canvas').evaluate((e) => e.clientHeight)).toBeLessThanOrEqual(500);
  await expect(page.locator('.map-scroll-note span')).toContainText('枠の中を縦横に送って読めます');
  await page.locator('.canvas').focus();
  await page.keyboard.press('Shift+ArrowDown');
  expect(await page.locator('.canvas').evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
  await page.locator('.reader-help').hover();
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
});
