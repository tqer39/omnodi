import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { parseDSL } from '../../src/core/parser.js';
import { serializeDSL } from '../../src/core/serialize.js';

const base = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;
const simple = '利用者が受付へ資料を送り、受付が受け取ります。';
const detailed = '利用者が受付 API に資料を送信します。';

test('低い画面でもTabで入るシーケンスと一覧、判定の選択肢を操作部の裏に隠さない', async ({
  page,
}) => {
  await page.setViewportSize({ width: 600, height: 400 });
  await page.goto(`${base}/flow-editor.html`);
  await page.locator('#open').setInputFiles('examples/agreement-audience.infra');
  await page.getByRole('button', { name: 'くわしく', exact: true }).click();
  await page.locator('#next').click();
  await page.locator('.canvas').focus();
  const shown = async (selector: string) => {
    const bounds = await page.locator(selector).evaluate(async (target) => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      return {
        top: target.getBoundingClientRect().top,
        bottom: target.getBoundingClientRect().bottom,
        controls: document.querySelector('.playback-panel')!.getBoundingClientRect().top,
      };
    });
    expect(bounds.top).toBeGreaterThanOrEqual(0);
    expect(bounds.bottom).toBeLessThanOrEqual(bounds.controls);
  };
  await page.keyboard.press('Tab');
  await expect(page.locator('.sequence-scroll')).toBeFocused();
  await shown('.sequence-scroll');
  await page.keyboard.press('Tab');
  await expect(page.locator('.step-list li').first()).toBeFocused();
  await shown('.step-list li:first-child');
  await page.locator('#open').setInputFiles('examples/agreement-branch.infra');
  await page.getByRole('button', { name: 'くわしく', exact: true }).click();
  await page.locator('#next').click();
  await page.locator('#next').click();
  const choices = await page.locator('.branch-panel').evaluate((panel) => {
    const shell = panel.closest('.playback-panel')!.getBoundingClientRect();
    const buttons = [...panel.querySelectorAll('button')].map((button) =>
      button.getBoundingClientRect(),
    );
    return {
      top: Math.min(...buttons.map((b) => b.top)),
      bottom: Math.max(...buttons.map((b) => b.bottom)),
      shellTop: shell.top,
      shellBottom: shell.bottom,
    };
  });
  expect(choices.top).toBeGreaterThanOrEqual(choices.shellTop);
  expect(choices.bottom).toBeLessThanOrEqual(choices.shellBottom);
});

test('代替観点を SVG の再描画で保持し、共有 HTML の章移動でも復元する', async ({ page }) => {
  const source = `diagram "架空の受付" {
    agreement {
      component visitor "利用者" role="依頼する人"
      component desk "受付" role="依頼を受ける窓口"
      flow intake "受付" {
        chapter first "接続" components=[visitor, desk] {
          step connect visitor -> desk perspective=network action="届ける" description="利用者の依頼を受付へ届ける計画です。" intent=allow
        }
        chapter second "本人確認" components=[visitor, desk] {
          step check visitor -> desk perspective=authentication action="本人を確かめる" description="受付が利用者の本人確認を行います。" intent=allow
        }
        chapter third "受け付ける" components=[visitor, desk] {
          step receive visitor -> desk perspective=process action="受け取る" description="受付が依頼を受け取ります。" intent=allow
          step recheck visitor -> desk perspective=authentication action="もう一度確かめる" description="受付が本人確認をやり直します。" intent=allow
        }
      }
    }
  }`;
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-perspective-'));
  try {
    await page.goto(`${base}/flow-editor.html`);
    await page.locator('#open').setInputFiles({
      name: 'fictional.infra',
      mimeType: 'text/plain',
      buffer: Buffer.from(source),
    });
    await page.locator('.chapter-label select').selectOption('1');
    await page.locator('#next').click();
    await page.locator('#next').click();
    await page.mouse.move(0, 0);
    await expect(page.locator('#perspectives [data-value=authentication]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.locator('.file-menu > summary').click();
    const svgEvent = page.waitForEvent('download');
    await page
      .getByRole('button', { name: 'この観点・章の SVG をダウンロード', exact: true })
      .click();
    const svg = join(folder, 'authentication.svg');
    const download = await svgEvent;
    expect(download.suggestedFilename()).toBe('omnodi-authentication-3.svg');
    await download.saveAs(svg);
    const htmlEvent = page.waitForEvent('download');
    await page.getByRole('button', { name: 'HTML をダウンロード', exact: true }).click();
    const html = join(folder, 'shared.html');
    await (await htmlEvent).saveAs(html);
    await page.goto(pathToFileURL(html).href);
    await expect(page.locator('#map-title')).toHaveText('ネットワーク');
    await page.locator('#perspectives [data-value=network]').click();
    await page.locator('.chapter-label select').selectOption('1');
    await page.locator('#next').click();
    await page.locator('#next').click();
    await page.mouse.move(0, 0);
    await expect(page.locator('#map-title')).toHaveText('認証');
    await expect(page.locator('.sequence-message.active')).toHaveAttribute('data-step', 'recheck');
    await page.goto(pathToFileURL(svg).href);
    await expect(page.locator('#map-title')).toHaveText('認証');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

for (const width of [600, 1280]) {
  test(`操作部が一覧の末尾を覆わず、印刷では全体を表示する（${width}px）`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1280 ? 600 : 400 });
    await page.goto(`${base}/flow-editor.html`);
    await page.locator('#open').setInputFiles('examples/agreement-order.infra');
    await expect(page.locator('#perspective-help')).toBeHidden();
    await page.locator('.step-list li').first().focus();
    await page.keyboard.press('End');
    const bounds = await page
      .locator('.step-list li')
      .last()
      .evaluate((row) => ({
        bottom: row.getBoundingClientRect().bottom,
        controls: document.querySelector('.playback-panel')!.getBoundingClientRect().top,
        height: document.querySelector('.playback-panel')!.getBoundingClientRect().height,
      }));
    expect(bounds.bottom).toBeLessThanOrEqual(bounds.controls);
    expect(bounds.height).toBeLessThanOrEqual(width === 1280 ? 271 : 181);
    await page.keyboard.press('Enter');
    await page.emulateMedia({ media: 'print' });
    const print = await page
      .locator('.sequence-scroll')
      .evaluate((panel) => ({ height: panel.clientHeight, content: panel.scrollHeight }));
    expect(print.height).toBeGreaterThan(260);
    expect(print.height).toBeGreaterThanOrEqual(print.content);
  });
}

for (const surface of ['本体', '共有 HTML']) {
  for (const width of [1280, 900, 600, 500, 400]) {
    test(`地図直下のシーケンス・説明の書き分け・章ごとの観点を操作する（${surface}、${width}px）`, async ({
      page,
    }, info) => {
      const diagram = parseDSL(readFileSync('examples/agreement-branch.infra', 'utf8')).diagram!;
      const chapters = diagram.agreement!.flows[0].chapters;
      const first = chapters[0];
      first.steps[0].description = detailed;
      first.steps[0].simpleDescription = simple;
      first.steps.push({ ...first.steps[0], id: 'network', perspective: 'network' });
      chapters.push(
        {
          id: 'plain',
          label: '分岐のない章',
          components: first.components,
          steps: [
            { ...first.steps[0], id: 'plainOne', simpleDescription: undefined },
            { ...first.steps[0], id: 'plainTwo', simpleDescription: undefined },
          ],
        },
        {
          id: 'identity',
          label: '本人確認の章',
          components: first.components,
          steps: [{ ...first.steps[0], id: 'identify', perspective: 'authentication' }],
        },
        {
          id: 'later',
          label: '再び両方の観点がある章',
          components: first.components,
          steps: [
            { ...first.steps[0], id: 'laterProcess' },
            { ...first.steps[0], id: 'laterNetwork', perspective: 'network' },
          ],
        },
      );
      for (let i = 3; i <= 8; i++)
        chapters[1].steps.push({ ...chapters[1].steps[0], id: `plain${i}` });
      const folder = mkdtempSync(join(tmpdir(), 'omnodi-readable-'));
      try {
        const input = join(folder, 'fictional.infra');
        const html = join(folder, 'shared.html');
        writeFileSync(input, serializeDSL(diagram));
        await page.setViewportSize({ width, height: 900 });
        await page.clock.install();
        if (surface === '本体') {
          await page.goto(`${base}/flow-editor.html`);
          await page.locator('#open').setInputFiles(input);
        } else {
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
        const map = page.locator('.canvas');
        const sequence = page.locator('.sequence-panel');
        const order = await map.evaluate((canvas) => ({
          immediate: canvas.nextElementSibling?.classList.contains('sequence-panel'),
          mapBottom: canvas.getBoundingClientRect().bottom,
          sequenceTop: canvas.nextElementSibling!.getBoundingClientRect().top,
        }));
        expect(order.immediate).toBe(true);
        expect(Math.abs(order.mapBottom - order.sequenceTop)).toBeLessThan(2);
        await expect(sequence).toBeVisible();
        const panelHeight = (await sequence.boundingBox())!.height;
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const chapter = page.locator('.chapter-label select');
        await expect(button('認証')).toBeDisabled();
        await expect(button('セキュリティ')).toBeDisabled();
        await expect(button('認証')).toHaveAttribute('aria-describedby', 'perspective-help');
        await expect(page.locator('#perspective-help')).toContainText(
          'この章に手順がないため選べません',
        );
        expect(await page.locator('#perspectives').ariaSnapshot()).toMatch(
          /button "認証" \[disabled\]/,
        );
        expect(
          await button('認証').evaluate((el) => Number(getComputedStyle(el).opacity)),
        ).toBeLessThan(1);
        await button('ネットワーク').focus();
        await page.keyboard.press('Tab');
        await expect(button('やさしく')).toBeFocused();
        await button('ネットワーク').click();
        await chapter.selectOption('1');
        await expect(button('処理の流れ')).toHaveAttribute('aria-pressed', 'true');
        await expect(button('ネットワーク')).toBeDisabled();
        await chapter.selectOption('0');
        await expect(button('ネットワーク')).toHaveAttribute('aria-pressed', 'true');
        await chapter.selectOption('2');
        await expect(button('認証')).toHaveAttribute('aria-pressed', 'true');
        await expect(button('処理の流れ')).toBeDisabled();
        await chapter.selectOption('0');
        await expect(button('ネットワーク')).toHaveAttribute('aria-pressed', 'true');
        await chapter.selectOption('1');
        await page.locator('#previous').click();
        await expect(chapter).toHaveValue('0');
        await expect(button('ネットワーク')).toHaveAttribute('aria-pressed', 'true');
        await chapter.selectOption('1');
        await button('再生').click();
        await page.mouse.move(0, 0);
        await page.clock.runFor(26000);
        await expect(chapter).toHaveValue('3');
        await expect(button('ネットワーク')).toHaveAttribute('aria-pressed', 'true');
        await button('再生').click();
        await expect(chapter).toHaveValue('0');
        await expect(button('ネットワーク')).toHaveAttribute('aria-pressed', 'true');
        await chapter.selectOption('3');
        await button('処理の流れ').click();
        await button('ネットワーク').focus();
        await page.keyboard.press('ArrowLeft');
        await expect(chapter).toHaveValue('1');
        await expect(button('ネットワーク')).toBeDisabled();
        await expect(map).toBeFocused();
        await chapter.selectOption('0');
        await button('処理の流れ').click();
        await page.locator('#next').click();
        await page.mouse.move(0, 0);
        await expect(page.locator('#explanation')).toHaveText(simple);
        await expect(page.locator('.step-list [aria-current="step"]')).toContainText(simple);
        await expect(page.locator('#map-description')).toContainText(simple);
        const coordinates = await page
          .locator('.node rect')
          .evaluateAll((nodes) => nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')]));
        await button('くわしく').click();
        await expect(page.locator('#explanation')).toHaveText(detailed);
        await expect(page.locator('.step-list [aria-current="step"]')).toContainText(detailed);
        await expect(page.locator('#map-description')).not.toContainText(simple);
        await button('やさしく').click();
        await expect(page.locator('#explanation')).toHaveText(simple);
        expect(
          await page
            .locator('.node rect')
            .evaluateAll((nodes) => nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')])),
        ).toEqual(coordinates);
        await page.locator('#next').click();
        await expect(page.locator('#next')).toBeDisabled();
        await button('不足している').click();
        await expect(page.locator('.sequence-message.active')).toHaveAttribute(
          'data-step',
          'rejected',
        );
        await button('直前の分岐に戻る').click();
        await button('そろっている').click();
        await expect(page.locator('.sequence-message.active')).toHaveAttribute(
          'data-step',
          'store',
        );
        await expect(page.locator('.sequence-message[data-step="rejected"]')).toHaveCount(0);
        expect((await sequence.boundingBox())!.height).toBe(panelHeight);
        await chapter.selectOption('1');
        await page.locator('#next').click();
        await page.mouse.move(0, 0);
        await expect(page.locator('#explanation')).toHaveText(detailed);
        await button('くわしく').click();
        await expect(page.locator('#explanation')).toHaveText(detailed);
        await page.locator('#next').click();
        await page.mouse.move(0, 0);
        await expect(page.locator('.sequence-message.active')).toHaveAttribute(
          'data-step',
          'plainTwo',
        );
        await expect(page.locator('.sequence-message')).toHaveCount(2);
        await expect(page.locator('.branch-panel')).toBeHidden();
        await page.locator('.step-list li').last().click();
        await page.mouse.move(0, 0);
        const scrolling = await page.locator('.sequence-scroll').evaluate((panel) => {
          const bounds = panel.getBoundingClientRect();
          const header = panel.querySelector('.sequence-heading')!.getBoundingClientRect();
          const active = panel.querySelector('.sequence-message.active')!.getBoundingClientRect();
          return {
            headerTop: header.top,
            top: bounds.top,
            currentTop: active.top,
            currentBottom: active.bottom,
            bottom: bounds.bottom,
            headerBottom: header.bottom,
          };
        });
        expect(Math.abs(scrolling.headerTop - scrolling.top)).toBeLessThan(2);
        expect(scrolling.currentTop).toBeGreaterThanOrEqual(scrolling.headerBottom - 1);
        expect(scrolling.currentBottom).toBeLessThanOrEqual(scrolling.bottom + 1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.screenshot({ path: info.outputPath('readable.png'), fullPage: true });
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    });
  }
}

for (const surface of ['本体', '共有 HTML']) {
  for (const width of [400, 1280]) {
    test(`長い主体名は全文を保ち、現在のやり取りを覆わない（${surface}、${width}px）`, async ({
      page,
    }) => {
      const folder = mkdtempSync(join(tmpdir(), 'omnodi-long-name-'));
      try {
        const name = '架空の受付担当者名'.repeat(20);
        const source = readFileSync('examples/agreement-order.infra', 'utf8').replace(
          'component customer "利用者"',
          `component customer "${name}"`,
        );
        const input = join(folder, 'long.infra');
        const output = join(folder, 'long.html');
        writeFileSync(input, source);
        await page.setViewportSize({ width, height: 600 });
        if (surface === '本体') {
          await page.goto(`${base}/flow-editor.html`);
          await page.locator('#open').setInputFiles(input);
        } else {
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
        await page.mouse.move(0, 0);
        await expect(page.locator('.sequence-heading')).toHaveAttribute('data-sticky', 'false');
        const active = await page.locator('.sequence-message.active').evaluate((row) => {
          const panel = row.closest('.sequence-scroll')!;
          const a = row.getBoundingClientRect(),
            b = panel.getBoundingClientRect();
          return { top: a.top, bottom: a.bottom, panelTop: b.top, panelBottom: b.bottom };
        });
        expect(active.top).toBeGreaterThanOrEqual(active.panelTop - 1);
        expect(active.bottom).toBeLessThanOrEqual(active.panelBottom + 1);
        await expect(page.locator('.sequence')).toHaveAttribute('aria-label', new RegExp(name));
        await page.locator('.sequence-scroll').evaluate((panel) => {
          panel.scrollTop = 0;
        });
        const label = page.locator('.sequence-heading text').first();
        expect((await label.textContent())!.replace(/\s/g, '')).toBe(name);
        expect(
          await page
            .locator('.sequence-heading')
            .evaluate((heading) => getComputedStyle(heading).position),
        ).toBe('static');
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    });
  }
}
