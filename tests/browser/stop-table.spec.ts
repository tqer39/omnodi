import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import {
  addBoardNode,
  connectBoardNodes,
  emptyAWSBoard,
  writeAWSBoard,
} from '../../src/core/aws-board.js';

const offline = new URL('../../artifacts/aws-board/editor.html', import.meta.url).href;
const rows = (page: Page) =>
  page
    .locator('.stop-table tbody tr')
    .evaluateAll((items) =>
      items.map((r) => [r.querySelector('th')!.textContent, r.querySelector('td')!.textContent]),
    );
/** 表が欄からはみ出さず、文字が 14px 以上で、結果を色だけで示していない。 */
async function expectReadable(page: Page) {
  const table = page.locator('.stop-table');
  const { over, sizes } = await table.evaluate((section) => ({
    over: [section, ...section.querySelectorAll('table, th, td')].some(
      (e) => e.scrollWidth > e.clientWidth + 1,
    ),
    sizes: [...section.querySelectorAll('th, td, li, span')].map((e) =>
      parseFloat(getComputedStyle(e).fontSize),
    ),
  }));
  expect(over).toBe(false);
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(14);
}

function board() {
  let b = emptyAWSBoard();
  for (const [kind, zone, az] of [
    ['user', 'external', 'both'],
    ['alb', 'public', 'both'],
    ['ecs', 'application', 'a'],
    ['ec2', 'application', 'c'],
    ['rds', 'data', 'both'],
    ['s3', 'service', 'both'],
  ] as const)
    b = addBoardNode(b, kind, zone, az);
  for (const [from, to] of [
    ['user1', 'alb1'],
    ['alb1', 'ecs1'],
    ['alb1', 'ec21'],
    ['ecs1', 'rds1'],
    ['ec21', 'rds1'],
  ])
    b = connectBoardNodes(b, from, to);
  return b;
}

for (const width of [1280, 400])
  for (const scheme of ['light', 'dark'] as const) {
    test(`AWS 構成図の点検の一覧に、止まったら影響する流れの表を出す（${width}px・${scheme}）`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 860 });
      await page.goto(offline);
      await page.locator('#board-open').setInputFiles({
        name: 'board.json',
        mimeType: 'application/json',
        buffer: Buffer.from(writeAWSBoard(board())),
      });
      await expect(page.locator('.board-node')).toHaveCount(6);
      const before = await page.locator('#board-svg').innerHTML();
      await page.locator('[data-action="checks"]').first().click();
      expect(await rows(page)).toEqual([
        ['ALB', '止まる'],
        ['RDS', '止まる'],
        ['ECS', '問題なく続く'],
        ['EC2', '問題なく続く'],
        ['S3', '判断できない'],
      ]);
      await expect(page.locator('.stop-table')).toContainText(
        '止まる 2・機能を落として続く 0・問題なく続く 2・判断できない 1',
      );
      await expectReadable(page);
      expect(await page.locator('#board-svg').innerHTML()).toBe(before);
    });

    test(`合意用の図は、印をオンにしたときだけ表を出す（${width}px・${scheme}）`, async ({
      page,
    }) => {
      const folder = mkdtempSync(join(tmpdir(), 'omnodi-stop-table-'));
      try {
        const html = join(folder, 'diagram.html');
        execFileSync(process.execPath, [
          'dist/cli.js',
          'html',
          'examples/agreement-redundant.infra',
          '--style',
          'agreement',
          '--perspective',
          'network',
          '--out',
          html,
        ]);
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 860 });
        await page.goto(pathToFileURL(html).href);
        await expect(page.locator('.stop-table')).toHaveCount(0);
        await page.click('#single-points');
        const common = [
          ['予約の入口', '止まる'],
          ['予約データ 主', '止まる'],
        ];
        expect(await rows(page)).toEqual([...common, ['予約 API A・B', '問題なく続く']]);
        await expectReadable(page);
        await page.click('#detail [data-value="full"]');
        expect(await rows(page)).toEqual([
          ...common,
          ['予約 API A', '問題なく続く'],
          ['予約 API B', '問題なく続く'],
        ]);
        await expectReadable(page);
        await page.click('#perspectives [data-value="process"]');
        await expect(page.locator('.stop-table')).toHaveCount(0);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    });
  }
