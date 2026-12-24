import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

for (const width of [375, 1280])
  test(`スクロール・手順の場所を保ち、詳しさを変えても部品の枠を動かさず、キーボードでも操作する（${width}px）`, async ({
    page,
  }, info) => {
    const html = info.outputPath('dense.html');
    execFileSync(process.execPath, [
      'dist/cli.js',
      'html',
      'tests/fixtures/agreement-review/spacing-dense.infra',
      '--style',
      'agreement',
      '--out',
      html,
    ]);
    await page.setViewportSize({ width, height: 900 });
    await page.goto(pathToFileURL(html).href);
    const canvas = page.locator('.canvas');
    const coordinates = await page
      .locator('.node rect')
      .evaluateAll((ns) =>
        ns.map((n) => ['x', 'y', 'width', 'height'].map((k) => n.getAttribute(k))),
      );
    await page.getByRole('button', { name: 'くわしく', exact: true }).click();
    // 名前は補助行と合わせて中央へ揃え直すが、部品の枠は動かさない。
    expect(
      await page
        .locator('.node rect')
        .evaluateAll((ns) =>
          ns.map((n) => ['x', 'y', 'width', 'height'].map((k) => n.getAttribute(k))),
        ),
    ).toEqual(coordinates);
    await canvas.focus();
    await page.keyboard.press('Shift+ArrowDown');
    if (width <= 700) expect(await canvas.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
    else {
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      expect(await canvas.evaluate((e) => e.scrollTop)).toBe(0);
    }
    await page.keyboard.press('Shift+ArrowRight');
    if (await canvas.evaluate((e) => e.scrollWidth > e.clientWidth))
      expect(await canvas.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0);
    await expect(page.locator('#progress')).toHaveText('0 / 25');
    const before = await canvas.evaluate((e) => [e.scrollLeft, e.scrollTop]);
    await page.locator('.step-list li').last().click();
    await canvas.focus();
    await page.mouse.move(0, 0);
    expect(await canvas.evaluate((e) => [e.scrollLeft, e.scrollTop])).toEqual(before);
    await page.getByRole('button', { name: 'いまの手順へ', exact: true }).click();
    const visible = await page.locator('.edge.active .step-badge').evaluate((e) => {
      const b = e.getBoundingClientRect(),
        c = document.querySelector('.canvas')!.getBoundingClientRect();
      return (
        b.x + b.width / 2 >= c.left &&
        b.x + b.width / 2 <= c.right &&
        b.y + b.height / 2 >= c.top &&
        b.y + b.height / 2 <= c.bottom &&
        b.y + b.height / 2 >= 0 &&
        b.y + b.height / 2 <= innerHeight
      );
    });
    expect(visible).toBe(true);
    expect(
      await page
        .locator('.node rect')
        .evaluateAll((ns) =>
          ns.map((n) => ['x', 'y', 'width', 'height'].map((k) => n.getAttribute(k))),
        ),
    ).toEqual(coordinates);
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.map-scroll-note')).toBeHidden();
    const print = await canvas.evaluate((e) => ({
      height: e.clientHeight,
      svg: e.querySelector('svg')!.getBoundingClientRect().height,
      overflow: getComputedStyle(e).overflow,
    }));
    expect(print.height).toBeGreaterThanOrEqual(print.svg - 1);
    expect(print.overflow).toBe('visible');
  });
