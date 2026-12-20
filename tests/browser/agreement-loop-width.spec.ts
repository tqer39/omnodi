import { test, expect } from '@playwright/test';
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
for (const surface of ['本体', '共有 HTML']) {
  for (const width of [1280, 400]) {
    test(`ループと説明幅を、再生・停止・分岐待ちで切り替える（${surface}、${width}px）`, async ({
      page,
    }, info) => {
      const folder = mkdtempSync(join(tmpdir(), 'omnodi-loop-width-'));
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
          loop = page.getByRole('button', { name: 'この章を繰り返す', exact: true });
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
        if (width === 1280) {
          await page.locator('#reading-width').click();
          await expect(page.locator('#reading-width')).toHaveAttribute('aria-pressed', 'true');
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
        await expect(chapter).toHaveValue('0');
        await expect(page.locator('.sequence-message[data-step="store"]')).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'この章を繰り返す' })).toHaveAttribute(
          'aria-pressed',
          'true',
        );
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    });
  }
}
