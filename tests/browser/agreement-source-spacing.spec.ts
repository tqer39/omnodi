import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseDSL } from '../../src/core/parser.js';
import { serializeDSL } from '../../src/core/serialize.js';
import type { AgreementTrace } from '../../src/core/model.js';
import { expectAgreementGeometry } from './agreement-geometry.js';

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const states = ['confirmed', 'tentative', 'unavailable'] as const;
/** 間隔の検査に使う密な図へ、確認・推測・コードなしの対応を順に付ける。 */
function withTrace(fixture: string): string {
  const diagram = parseDSL(
    readFileSync(join('tests/fixtures/agreement-review', `${fixture}.infra`), 'utf8'),
  ).diagram!;
  const agreement = diagram.agreement!;
  agreement.sources = [
    {
      id: 'site',
      repository: 'https://git.example.com/sample/site',
      commit: '0123456789abcdef0123456789abcdef01234567',
      visibility: 'public',
    },
  ];
  let index = 0;
  for (const flow of agreement.flows)
    for (const chapter of flow.chapters)
      for (const step of chapter.steps) {
        const state = states[index++ % 3];
        const call = {
          kind: 'call' as const,
          id: `handle${index}`,
          file: 'src/desk/handle.ts',
          lines: [10, 24] as [number, number],
          description: '資料を受け取って確かめる',
        };
        step.trace = (
          state === 'unavailable'
            ? { state, reason: '外部の窓口の内部処理で、読めるコードがない', items: [] }
            : state === 'tentative'
              ? { source: 'site', state, reason: '送り先が設定で決まる', items: [call] }
              : { source: 'site', state, endpoint: 'POST /documents', items: [call] }
        ) as AgreementTrace;
      }
  return serializeDSL(diagram);
}
const geometry = (page: import('@playwright/test').Page) =>
  page.locator('.canvas svg').evaluate((svg) => ({
    viewBox: svg.getAttribute('viewBox'),
    shapes: [
      ...svg.querySelectorAll(
        '.node rect, .edge > path, .step-badge, .provisional, .diagram-annotation rect, .badge-leader, .stop-mark, .region-label',
      ),
    ].map((element) => {
      const box = (element as SVGGraphicsElement).getBBox();
      return [
        element.getAttribute('class'),
        element.getAttribute('d'),
        getComputedStyle(element).visibility,
        box.x,
        box.y,
        box.width,
        box.height,
      ];
    }),
  }));

for (const surface of ['本体', '共有 HTML'])
  for (const width of [375, 1280])
    for (const fixture of [
      'spacing-dense',
      'spacing-roadmap',
      'spacing-signin',
      'network-12-chain',
      'self-column',
      'boundary-long-stops',
      'branch-width',
    ])
      test(`アプリの処理でも配置を変えず、線・部品・番号札・注記の間隔を保つ（${surface}、${width}px、${fixture}）`, async ({
        page,
      }, info) => {
        const folder = mkdtempSync(join(tmpdir(), 'omnodi-source-spacing-'));
        try {
          const input = join(folder, `${fixture}.infra`);
          writeFileSync(input, withTrace(fixture));
          await page.setViewportSize({ width, height: 900 });
          await page.emulateMedia({ reducedMotion: 'reduce' });
          if (surface === '本体') {
            await page.goto(
              `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}/flow-editor.html`,
            );
            await page.locator('#open').setInputFiles(input);
          } else {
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
          const detail = (name: string) =>
            page.locator('#detail').getByRole('button', { name, exact: true });
          await expect(detail('アプリの処理')).toBeVisible();
          const steps = Math.min(await page.locator('.step-list li').count(), 12);
          for (const index of [-1, ...Array(steps).keys()]) {
            await detail('くわしく').click();
            if (index >= 0) await page.locator('.step-list li').nth(index).click();
            await page.mouse.move(0, 0);
            const full = await geometry(page);
            await detail('アプリの処理').click();
            await expect(detail('アプリの処理')).toHaveAttribute('aria-pressed', 'true');
            await page.mouse.move(0, 0);
            // 対応欄は図の外に出し、図の座標と線の通り道は「くわしく」と同じにする。
            expect(await geometry(page)).toEqual(full);
            await expectAgreementGeometry(page);
          }
          const shown = await page
            .locator('.step-list [data-source-status]')
            .evaluateAll((items) => [
              ...new Set(items.map((i) => i.getAttribute('data-source-status'))),
            ]);
          // 分岐の図は、結果を選ぶまで判定までの手順だけを一覧に出す。
          if (steps >= 3) expect(shown.sort()).toEqual([...states].sort());
          else expect(shown.length).toBeGreaterThan(0);
          await expect(page.locator('.source-panel')).toBeVisible();
          // 文字を縮めて収めない。
          const size = await page
            .locator('.canvas svg text, .source-panel *')
            .evaluateAll((items) =>
              Math.min(
                ...items
                  .filter((i) => i.getClientRects().length && i.textContent!.trim())
                  .map((i) => parseFloat(getComputedStyle(i).fontSize)),
              ),
            );
          expect(size).toBeGreaterThanOrEqual(14);
          if (width === 375)
            expect(
              await page.evaluate(
                () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
              ),
            ).toBeLessThanOrEqual(0);
          // 固定の操作欄と重ならない位置で撮るため、図の枠をページの上端へ送る。
          await page.locator('.canvas').evaluate((element) => element.scrollIntoView());
          await page.screenshot({
            path: info.outputPath(
              `${surface === '本体' ? 'editor' : 'shared'}-${width}-${fixture}-map.png`,
            ),
          });
          await page.locator('.source-panel').screenshot({
            path: info.outputPath(
              `${surface === '本体' ? 'editor' : 'shared'}-${width}-${fixture}-panel.png`,
            ),
          });
        } finally {
          rmSync(folder, { recursive: true, force: true });
        }
      });
