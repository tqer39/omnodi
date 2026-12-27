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
      // 止まった ECS に触れない利用者→ALB も、終点へ届かなくなるので通れない線にする。
      await expect(page.locator('.board-edge.blocked')).toHaveCount(4);
      await expect(page.locator('.board-edge.remaining')).toHaveCount(0);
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
        /^点検の範囲：AWS 構成図・Well-Architected／点検した項目 \d+ 項目／読まなかったもの：IAM の中身/,
      );
      await expect(page.locator('.inspection-results li.unknown')).toContainText('S3');
      // 違反の件数は、ボタン・見出し・違反の点検の項目でそろえ、止まる部品は別の見出しに分ける。
      await expect(page.getByRole('button', { name: /違反 1 件/ })).toBeVisible();
      await expect(page.locator('#board-checks h2')).toHaveText('図から分かる違反 1 件');
      await expect(page.locator('#board-checks .inspection-summary').first()).toHaveText(
        /^違反の点検 4 項目：問題あり 1 項目・判断できない 0 項目・問題なし 3 項目$/,
      );
      await expect(page.locator('#board-checks .inspection-results').first()).toContainText(
        '違反 1 件',
      );
      await expect(page.locator('#board-checks h3').first()).toHaveText(
        '影響と要件の確認（違反の件数に含めない）',
      );
      await expect(page.locator('#board-checks .inspection-results').nth(1)).toContainText(
        '1 か所で止まる部品',
      );
      await page.screenshot({
        path: `artifacts/aws-board/screenshots/inspection-${width}-${scheme}.png`,
        fullPage: true,
      });
    });

for (const [name, extra] of [
  ['近道', [['alb1', 'rds1']]],
  // u→a→b→c→z に、近道 u→c と戻り線 c→a を足した形。
  [
    '戻り線のある近道',
    [
      ['user1', 'ec21'],
      ['ec21', 'alb1'],
    ],
  ],
] as const)
  test(`${name}と長い経路が合流する図で、唯一の終点が止まると「止まる」`, async ({ page }) => {
    let b = emptyAWSBoard();
    for (const [kind, zone, az] of [
      ['user', 'external', 'both'],
      ['alb', 'public', 'both'],
      ['ecs', 'application', 'both'],
      ['ec2', 'application', 'both'],
      ['rds', 'data', 'a'],
    ] as const)
      b = addBoardNode(b, kind, zone, az);
    for (const [from, to] of [
      ['user1', 'alb1'],
      ['alb1', 'ecs1'],
      ['ecs1', 'ec21'],
      ['ec21', 'rds1'],
      ...extra,
    ])
      b = connectBoardNodes(b, from, to);
    await page.goto(offline);
    await page.locator('#board-open').setInputFiles({
      name: 'merge.json',
      mimeType: 'application/json',
      buffer: Buffer.from(writeAWSBoard(b)),
    });
    await expect(page.locator('.board-node .node-box')).toHaveCount(5);
    await page.locator('#board-scenario').selectOption('node:rds1');
    await expect(page.locator('.resilience-result')).toContainText('結果：止まる');
    await expect(page.locator('.resilience-result')).toContainText('経路 1 本のうち 0 本');
    await expect(page.locator('.board-edge.remaining')).toHaveCount(0);
    await page.locator('#board-scenario').selectOption('node:ecs1');
    await expect(page.locator('.resilience-result')).toContainText('結果：問題なく続く');
  });

test('距離が同じ往復があっても唯一の DB は「止まる」とし、読み方で分かれることを添える', async ({
  page,
}) => {
  let b = emptyAWSBoard();
  for (const [kind, zone, az] of [
    ['user', 'external', 'both'],
    ['alb', 'public', 'both'],
    ['ecs', 'application', 'a'],
    ['ec2', 'application', 'a'],
    ['rds', 'data', 'a'],
  ] as const)
    b = addBoardNode(b, kind, zone, az);
  for (const [from, to] of [
    ['user1', 'alb1'],
    ['alb1', 'ecs1'],
    ['alb1', 'ec21'],
    ['ecs1', 'ec21'],
    ['ec21', 'ecs1'],
    ['ecs1', 'rds1'],
  ])
    b = connectBoardNodes(b, from, to);
  await page.goto(offline);
  await page.locator('#board-open').setInputFiles({
    name: 'peers.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAWSBoard(b)),
  });
  await expect(page.locator('.board-node .node-box')).toHaveCount(5);
  const split = '対等なやり取りと読むか中継と読むかで結果が分かれるため、重いほうを示しています';
  await page.locator('#board-scenario').selectOption('node:rds1');
  await expect(page.locator('.resilience-result')).toContainText('結果：止まる');
  await expect(page.locator('.resilience-result')).toContainText(split);
  await expect(page.locator('.board-edge.remaining')).toHaveCount(0);
  await page.locator('#board-scenario').selectOption('node:alb1');
  await expect(page.locator('.resilience-result')).toContainText('結果：止まる');
  await expect(page.locator('.resilience-result')).not.toContainText(split);
  await page.getByRole('button', { name: '止まる部品の印 オフ' }).click();
  await expect(page.locator('.board-node.single-point.stop')).toHaveCount(2);
  await expect(page.locator('.board-node.single-point.partial')).toHaveCount(1);
  await expect(page.locator('.resilience-note')).toContainText(split);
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

test('印がオンのとき、印の行が入らなくなる編集も捨てずに反映し、印をオフにする', async ({
  page,
}) => {
  // 58 台の ECS の一本道は印を付けて置けるが、ECS を 1 台足すと印の行が入らなくなる。
  let b = addBoardNode(emptyAWSBoard(), 'user', 'external', 'both');
  let previous = 'user1';
  for (let i = 1; i <= 58; i++) {
    b = addBoardNode(b, 'ecs', 'application', 'a');
    b = connectBoardNodes(b, previous, `ecs${i}`);
    previous = `ecs${i}`;
  }
  await page.goto(offline);
  await page.locator('#board-open').setInputFiles({
    name: 'long.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAWSBoard(b)),
  });
  await page.getByRole('button', { name: '止まる部品の印 オフ' }).click();
  await expect(page.getByRole('button', { name: '止まる部品の印 オン' })).toBeVisible();
  await expect(page.locator('.node-mark').first()).toBeVisible();
  await page.getByRole('button', { name: 'ECS', exact: true }).click();
  await page
    .locator('[data-action="place:application"][data-az="a"]')
    .first()
    .click({ position: { x: 8, y: 8 } });
  // 部品は増え、印はオフになり、理由を知らせる。
  await expect(page.locator('.board-node .node-box')).toHaveCount(60);
  await expect(page.getByRole('button', { name: '止まる部品の印 オフ' })).toBeVisible();
  await expect(page.locator('.node-mark')).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('印をオフにしました');
});
