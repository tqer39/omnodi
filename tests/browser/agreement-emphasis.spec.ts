import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const base = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;

test('共有線の別手順の番号・遮断の停止・未再生の仮部品の破線を確認表示でも残す', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const source = `diagram "架空の受付の保護" {
    agreement {
      component visitor "利用者" role="外部の人"
      component gate "受付" role="窓口"
      component archive "保管先" role="保管先" { fact zone state=tentative value="検討中の区画" }
      flow protection "保護" {
        chapter first "接続の計画" components=[visitor, gate, archive] {
          step read visitor -> gate perspective=security action="外部の読み取りを止める" description="この読み取りを止める設計です。" intent=block
          step write visitor -> gate perspective=security action="外部の変更を止める" description="この変更を止める設計です。" intent=block
          step record gate -> archive perspective=security action="記録する" description="受付が記録を保管先へ送る計画です。" intent=allow
        }
      }
    }
  }`;
  await page.goto(`${base}/flow-editor.html`);
  await page.locator('#open').setInputFiles({
    name: 'fictional.infra',
    mimeType: 'text/plain',
    buffer: Buffer.from(source),
  });
  await page.locator('#next').click();
  await page.locator('.step-list [data-position="2"]').hover();
  await expect(page.locator('.edge.active')).toHaveAttribute('data-current-step', 'read');
  await expect(page.locator('.preview-layer')).toHaveAttribute('data-preview-step', 'write');
  await expect(page.locator('#preview-status')).toContainText('手順 2');
  await expect(page.locator('.preview-stop')).toHaveCount(1);
  await expect(page.locator('.flow-dot')).toHaveCount(0);
  await expect(page.locator('.preview-layer [marker-end]')).toHaveCount(0);
  await expect(page.locator('.sequence-message.preview [marker-end]')).toHaveCount(0);
  await page.mouse.move(0, 0);
  await page.getByRole('button', { name: '描き足し', exact: true }).click();
  await page.locator('.step-list [data-position="3"]').hover();
  const clone = page.locator('.preview-only-node[data-preview-component="archive"]');
  await expect(clone).toHaveClass(/tentative/);
  await expect(clone).toContainText('仮');
  expect(
    await clone.locator('rect').evaluate((rect) => getComputedStyle(rect).strokeDasharray),
  ).not.toBe('none');
  await expect(page.locator('[data-component="archive"]')).toHaveCount(1);
  await expect(page.locator('.sequence-message[data-preview-only]')).toContainText(
    '未再生・確認中',
  );
});
for (const surface of ['本体', '共有 HTML'])
  for (const width of [1280, 400])
    for (const colorScheme of ['light', 'dark'] as const)
      test(`現在と一覧の確認表示を分け、重なり・再生・判定・描き足しを保つ（${surface}、${width}px、${colorScheme}）`, async ({
        page,
      }, info) => {
        const folder = mkdtempSync(join(tmpdir(), 'omnodi-emphasis-'));
        try {
          await page.setViewportSize({ width, height: 900 });
          await page.emulateMedia({ colorScheme });
          await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
          if (surface === '本体') {
            await page.goto(`${base}/flow-editor.html`);
            await page.locator('#open').setInputFiles('examples/agreement-branch.infra');
          } else {
            const html = join(folder, 'shared.html');
            execFileSync(process.execPath, [
              'dist/cli.js',
              'html',
              'examples/agreement-branch.infra',
              '--style',
              'agreement',
              '--out',
              html,
            ]);
            await page.goto(pathToFileURL(html).href);
          }
          await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'));
          const row = (at: number) => page.locator(`.step-list [data-position="${at}"]`);
          const current = (id: string) =>
            expect(page.locator('.edge.active')).toHaveAttribute('data-current-step', id);
          const clear = async () => {
            await page.mouse.move(0, 0);
            await page.locator('.canvas').focus();
            await expect(page.locator('.preview-layer')).toHaveCount(0);
          };
          await page.locator('#play').click();
          await page.mouse.move(0, 0);
          await current('submit');
          const caption = await page.locator('.caption').textContent();
          await page.clock.runFor(1000);
          await row(2).hover();
          await expect(page.locator('.preview-layer')).toHaveAttribute(
            'data-preview-step',
            'check',
          );
          await current('submit');
          await expect(page.locator('.sequence-message.active')).toHaveAttribute(
            'data-step',
            'submit',
          );
          await expect(page.locator('.sequence-message.preview')).toHaveAttribute(
            'data-step',
            'check',
          );
          expect(await page.locator('.caption').textContent()).toBe(caption);
          await page.clock.runFor(5000);
          await current('submit');
          await clear();
          await page.clock.runFor(2199);
          await current('submit');
          await page.clock.runFor(1);
          await current('check');
          await expect(page.locator('#next')).toBeDisabled();
          const decision = await page.locator('.branch-panel').textContent();
          const decisionCaption = await page.locator('.caption').textContent();
          await row(1).hover();
          await current('check');
          expect(await page.locator('.branch-panel').textContent()).toBe(decision);
          expect(await page.locator('.caption').textContent()).toBe(decisionCaption);
          await clear();
          await expect(page.locator('#next')).toBeDisabled();
          await page.getByRole('button', { name: 'そろっている', exact: true }).click();
          await current('store');
          await row(4).hover();
          await current('store');
          await expect(page.locator('.sequence-message.active.preview')).toHaveAttribute(
            'data-step',
            'store',
          );
          const overlap = await page.locator('.preview-layer').evaluate((layer) => {
            const current = document.querySelector('.edge.active > path')!;
            const preview = layer.querySelector('.preview-edge')!;
            return {
              front: layer.parentElement!.lastElementChild === layer,
              currentWidth: Number(getComputedStyle(current).strokeWidth.replace('px', '')),
              previewWidth: Number(getComputedStyle(preview).strokeWidth.replace('px', '')),
              currentColor: getComputedStyle(current).stroke,
              previewColor: getComputedStyle(preview).stroke,
              dash: getComputedStyle(preview).strokeDasharray,
              frames: layer.querySelectorAll('.preview-node').length,
              core: getComputedStyle(layer.querySelector('.preview-core.current')!).stroke,
              hiddenNumber:
                getComputedStyle(layer.querySelector('.preview-number')!).fill !== 'none',
            };
          });
          expect(overlap.front).toBe(true);
          // 指している手順は現在の線より太い実線の帯にし、破線にしない。
          expect(overlap.previewWidth).toBeGreaterThan(overlap.currentWidth * 2);
          expect(overlap.previewColor).not.toBe(overlap.currentColor);
          expect(overlap.dash).toBe('none');
          expect(overlap.frames).toBe(2);
          // 同じ手順を指しても、現在の線の色を帯の芯に、現在の番号を札に残す。
          expect(overlap.core).toBe(overlap.currentColor);
          expect(overlap.hiddenNumber).toBe(false);
          await page.screenshot({
            path: info.outputPath(`overlap-${surface}-${width}-${colorScheme}.png`),
            fullPage: true,
          });
          await row(4).click();
          await current('store');
          await expect(page.locator('.caption')).toHaveAttribute('aria-live', 'polite');
          await expect(page.locator('.preview-layer')).toHaveCount(1);
          await page.mouse.move(0, 0);
          await expect(page.locator('.preview-layer')).toHaveCount(0);
          await row(5).hover();
          await current('store');
          await expect(page.locator('.sequence-message.active')).toHaveAttribute(
            'data-step',
            'store',
          );
          await expect(page.locator('.sequence-message.preview')).toHaveAttribute(
            'data-step',
            'accepted',
          );
          await clear();
          await row(5).focus();
          await expect(page.locator('.preview-layer')).toHaveAttribute(
            'data-preview-step',
            'accepted',
          );
          await current('store');
          await page.keyboard.press('Enter');
          await current('accepted');
          await expect(page.locator('.caption')).toHaveAttribute('aria-live', 'polite');
          await clear();
          await page.locator('#previous').click();
          await page.getByRole('button', { name: '描き足し', exact: true }).click();
          await page.locator('#previous').click();
          await current('check');
          const choices = await page.locator('.branch-panel').textContent();
          const committedViewBox = await page.locator('.sequence').getAttribute('viewBox');
          await row(4).hover();
          await expect(
            page.locator('.preview-only-node[data-preview-component="archive"]'),
          ).toHaveCount(1);
          await current('check');
          if (surface === '本体') {
            const svg = await page.evaluate(async () => {
              const modulePath = '/src/agreement/share.ts';
              const { standaloneSVG } = await import(modulePath);
              return standaloneSVG(document.querySelector<SVGSVGElement>('.canvas svg')!);
            });
            expect(svg).not.toContain('preview-layer');
            expect(svg).not.toContain('preview-only-node');
          }
          if (surface === '共有 HTML') {
            const svg = await page.evaluate(() =>
              (window as unknown as { __agreementSVG: () => string }).__agreementSVG(),
            );
            expect(svg).not.toContain('preview-layer');
          }
          await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
          expect(await page.locator('.sequence').getAttribute('viewBox')).toBe(committedViewBox);
          await page.emulateMedia({ media: 'print' });
          await expect(page.locator('.preview-layer')).toBeHidden();
          await expect(page.locator('.sequence-message[data-preview-only]')).toBeHidden();
          await expect(page.locator('.reader-help')).toBeHidden();
          await page.emulateMedia({ media: 'screen' });
          await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
          await clear();
          await expect(page.locator('.preview-only-node')).toHaveCount(0);
          expect(await page.locator('.branch-panel').textContent()).toBe(choices);
          await expect(page.locator('.node[data-component="archive"]')).toHaveAttribute(
            'visibility',
            'hidden',
          );
          await page.locator('#next').click();
          await current('store');
          await page.locator('#next').click();
          await current('accepted');
          await expect(page.locator('#next')).toBeDisabled();
        } finally {
          rmSync(folder, { recursive: true, force: true });
        }
      });
