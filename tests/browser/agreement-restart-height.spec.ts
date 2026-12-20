import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { parseDSL } from '../../src/core/parser.js';
import { serializeDSL } from '../../src/core/serialize.js';

const base = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;
for (const surface of ['本体', '共有 HTML'])
  for (const width of [1280, 400]) {
    test(`最初から再生し直すと同じ流れの表示中と希望した観点の選択を両方消す（${surface}、${width}px）`, async ({
      page,
    }) => {
      const folder = mkdtempSync(join(tmpdir(), 'omnodi-restart-'));
      try {
        const model = parseDSL(readFileSync('examples/agreement-branch.infra', 'utf8')).diagram!;
        const agreement = model.agreement!,
          template = agreement.flows[0].chapters[0];
        const make = (perspective: 'process' | 'network') => ({
          ...template,
          id: perspective,
          label: perspective === 'process' ? '受付の確認' : '接続の確認',
          steps: template.steps.map((s) => ({
            ...s,
            id: `${perspective}_${s.id}`,
            perspective,
            terminal: undefined,
            ...(s.branch ? { branch: `${perspective}_${s.branch}` } : {}),
          })),
        });
        agreement.flows[0].chapters = [
          make('process'),
          make('network'),
          {
            id: 'last',
            label: '最後の章',
            components: template.components,
            steps: [{ ...template.steps[0], id: 'lastStep', terminal: undefined }],
          },
        ];
        const source = serializeDSL(model);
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
          const input = join(folder, 'fixture.infra'),
            output = join(folder, 'shared.html');
          writeFileSync(input, source);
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
        await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'));
        const chapter = page.locator('.chapter-label select');
        const choose = async () => {
          await page.locator('#next').click();
          await page.locator('#next').click();
          await page.getByRole('button', { name: 'そろっている', exact: true }).click();
          await page.locator('.step-list li').last().click();
          await page.mouse.move(0, 0);
          await page.locator('.canvas').focus();
        };
        await chapter.selectOption('1');
        await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
        await choose();
        await chapter.selectOption('0');
        await choose();
        await chapter.selectOption('2');
        await page.locator('#next').click();
        await page.locator('#play').click();
        await page.mouse.move(0, 0);
        await page.locator('.canvas').focus();
        await expect(chapter).toHaveValue('0');
        await page.clock.runFor(3200);
        await expect(page.locator('#play')).toBeDisabled();
        await expect(
          page.getByRole('button', { name: 'そろっている', exact: true }),
        ).toHaveAttribute('aria-pressed', 'false');
        await page.getByRole('button', { name: 'そろっている', exact: true }).click();
        await page.locator('.step-list li').last().click();
        await page.mouse.move(0, 0);
        await page.locator('.canvas').focus();
        await page.locator('#next').click();
        await page.locator('#next').click();
        await expect(chapter).toHaveValue('1');
        await expect(page.locator('.sequence-message.active')).toHaveAttribute(
          'data-step',
          'network_check',
        );
        await expect(page.locator('#play')).toBeDisabled();
        await expect(
          page.getByRole('button', { name: 'そろっている', exact: true }),
        ).toHaveAttribute('aria-pressed', 'false');
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    });
    test(`低い画面でもシーケンス全体と現在行が操作部の上に収まる（${surface}、${width}px）`, async ({
      page,
    }) => {
      const folder = mkdtempSync(join(tmpdir(), 'omnodi-low-sequence-'));
      try {
        await page.setViewportSize({ width, height: 400 });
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
        await page.locator('#next').click();
        await page.mouse.move(0, 0);
        await page.locator('.canvas').focus();
        await page.keyboard.press('Tab');
        await expect(page.locator('.sequence-scroll')).toBeFocused();
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        );
        const bounds = await page.locator('.sequence-scroll').evaluate((panel) => {
          const p = panel.getBoundingClientRect(),
            row = panel.querySelector('.sequence-message.active')!.getBoundingClientRect(),
            header = panel.querySelector('.sequence-heading')!.getBoundingClientRect();
          return {
            top: p.top,
            bottom: p.bottom,
            controls: document.querySelector('.playback-panel')!.getBoundingClientRect().top,
            rowTop: row.top,
            rowBottom: row.bottom,
            headerBottom: header.bottom,
          };
        });
        expect(bounds.top).toBeGreaterThanOrEqual(0);
        expect(bounds.bottom).toBeLessThanOrEqual(bounds.controls);
        expect(bounds.rowTop).toBeGreaterThanOrEqual(bounds.headerBottom - 1);
        expect(bounds.rowBottom).toBeLessThanOrEqual(bounds.bottom + 1);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    });
  }
