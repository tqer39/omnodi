import { test, expect } from '@playwright/test';
import {
  addBoardNode,
  connectBoardNodes,
  emptyAWSBoard,
  writeAWSBoard,
  type AWSBoard,
} from '../../src/core/aws-board.js';
const offline = new URL('../../artifacts/aws-board/editor.html', import.meta.url).href;

function board(): AWSBoard {
  let b = emptyAWSBoard();
  for (const [kind, zone, az] of [
    ['user', 'external', 'both'],
    ['alb', 'public', 'both'],
    ['ecs', 'application', 'a'],
    ['rds', 'data', 'both'],
    ['s3', 'service', 'both'],
  ] as const)
    b = addBoardNode(b, kind, zone, az);
  for (const [from, to] of [
    ['user1', 'alb1'],
    ['alb1', 'ecs1'],
    ['ecs1', 'rds1'],
    ['ecs1', 's31'],
  ])
    b = connectBoardNodes(b, from, to);
  return b;
}
const boxes = (page: import('@playwright/test').Page) =>
  page
    .locator('.board-node .node-box')
    .evaluateAll((rects) =>
      rects.map((r) => (r as SVGRectElement).getBBox()).map((b) => [b.x, b.y, b.width, b.height]),
    );

for (const [width, height] of [
  [1280, 720],
  [375, 812],
])
  for (const scheme of ['light', 'dark'] as const)
    test(`止まる部品の印と AZ が止まる筋書き (${width}, ${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height });
      await page.goto(offline);
      await page.locator('#board-open').setInputFiles({
        name: 'board.json',
        mimeType: 'application/json',
        buffer: Buffer.from(writeAWSBoard(board())),
      });
      await expect(page.locator('.board-node .node-box')).toHaveCount(5);
      const before = await boxes(page);
      // 選ぶまでは従来の図のまま。
      await expect(page.locator('.node-mark')).toHaveCount(0);
      await expect(page.locator('.board-node.failed')).toHaveCount(0);

      await page.getByRole('button', { name: '止まる部品の印 オフ' }).click();
      const mark = page.locator('[data-action="node:ecs1"] .node-mark');
      await expect(mark).toHaveText('▲ 全体停止');
      expect(
        // 図の縮小を含めた画面上の大きさで確かめる。
        await mark.evaluate((t) => {
          const svg = (t as SVGTextElement).ownerSVGElement!;
          const scale = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
          return parseFloat(getComputedStyle(t).fontSize) * scale;
        }),
      ).toBeGreaterThanOrEqual(14);
      // 印の行を足しても、部品同士の間隔は縮めない。
      const marked = await boxes(page);
      for (let i = 0; i < before.length; i++)
        for (let j = 0; j < before.length; j++) {
          if (i === j) continue;
          const gap = (a: number[], b: number[]) =>
            Math.max(
              b[1] - (a[1] + a[3]),
              a[1] - (b[1] + b[3]),
              b[0] - (a[0] + a[2]),
              a[0] - (b[0] + b[2]),
            );
          expect(gap(marked[i], marked[j])).toBeGreaterThanOrEqual(
            Math.min(gap(before[i], before[j]), 16),
          );
        }

      await page.locator('#board-scenario').selectOption('az:a:region');
      await expect(page.locator('.resilience-result')).toContainText('結果：止まる');
      await expect(page.locator('[data-action="node:ecs1"]')).toHaveClass(/failed/);
      await expect(page.locator('[data-action="node:alb1"]')).toHaveClass(/reduced/);
      // 筋書きを選んでも部品は動かさない。
      expect(await boxes(page)).toEqual(marked);
      await page.screenshot({
        path: `artifacts/aws-board/screenshots/resilience-${width}-${scheme}.png`,
        fullPage: true,
      });
      await page.locator('#board-scenario').selectOption('az:c:region');
      await expect(page.locator('.resilience-result')).toContainText('結果：問題なく続く');
      await expect(page.locator('.board-edge.remaining')).toHaveCount(4);

      await page.getByRole('button', { name: /違反/ }).click();
      await expect(page.locator('.inspection-scope')).toHaveText(
        /^点検の範囲：AWS 構成図・Well-Architected／点検した項目 \d+ 件／読まなかったもの：IAM の中身/,
      );
      await expect(page.locator('.inspection-results li.unknown')).toContainText('S3');
      await page.screenshot({
        path: `artifacts/aws-board/screenshots/inspection-${width}-${scheme}.png`,
        fullPage: true,
      });
    });

test('要件の耐えたい障害を、そのまま筋書きとして選べる', async ({ page }) => {
  await page.goto(offline);
  await page.getByRole('button', { name: '要件から始める' }).click();
  await page.locator('input[name="req-failure"][value="1"]').check();
  await page.getByRole('button', { name: 'この水準で構成図を作る' }).click();
  const group = page.locator('#board-scenario optgroup').first();
  await expect(group).toHaveAttribute('label', '要件の耐えたい障害：1 つの AZ');
  await expect(group.locator('option')).toHaveCount(2);
});
