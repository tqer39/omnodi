import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  boardNodes,
  addBoardNode,
  emptyAWSBoard,
  editAWSBoard,
  readAWSBoard,
  toggleBoardGroup,
  writeAWSBoard,
} from '../../src/core/aws-board.js';
import { denseBoard, denseEdges, orderBoard, usabilityBoard } from '../aws-board-fixture.js';
const offline = new URL('../../artifacts/aws-board/editor.html', import.meta.url).href;
for (const [width, height] of [
  [1280, 720],
  [760, 900],
  [375, 812],
])
  for (const variant of [0, 1]) {
    test(`12 部品14本の接続と ALB の点検・例外・保存復元 (${width}, ${variant})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await page.goto(offline);
      const requests: string[] = [];
      page.on('request', (r) => {
        if (/^https?:/.test(r.url())) requests.push(r.url());
      });
      await page.locator('#board-open').setInputFiles({
        name: 'dense.json',
        mimeType: 'application/json',
        buffer: Buffer.from(writeAWSBoard(denseBoard(variant))),
      });
      const indices = denseEdges.map((_, i) => i);
      if (variant === 1) indices.reverse();
      for (const i of indices) {
        const [source, target] = denseEdges[i];
        const node = page.locator(`[data-action="node:${source}"]`);
        if (!(await node.getAttribute('class'))!.includes('selected')) await node.click();
        await page.getByRole('button', { name: 'つなぐ', exact: true }).click();
        await page.locator(`[data-action="node:${target}"]`).click();
        await expect(page.getByRole('alert')).toBeEmpty();
      }
      await expect(page.locator('.board-node')).toHaveCount(12);
      await expect(page.locator('.board-edge')).toHaveCount(14);
      await page.screenshot({
        path: `artifacts/aws-board/screenshots/dense-${width}-${variant}.png`,
      });
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'ファイルに保存', exact: true }).click();
      const buffer = await readFile((await (await download).path())!);
      await page.reload();
      await page
        .locator('#board-open')
        .setInputFiles({ name: 'restored.json', mimeType: 'application/json', buffer });
      await expect(page.locator('.board-edge')).toHaveCount(14);

      let alb = emptyAWSBoard();
      alb.mode = 'free';
      alb = addBoardNode(alb, 'alb', variant === 0 ? 'application' : 'data', 'both');
      await page.locator('#board-open').setInputFiles({
        name: 'internal.json',
        mimeType: 'application/json',
        buffer: Buffer.from(writeAWSBoard(alb)),
      });
      await expect(page.locator('.issue')).toHaveCount(0);
      await page.getByRole('button', { name: 'Well-Architected', exact: true }).click();
      await page.locator('[data-action="checks"]').click();
      await expect(page.locator('.issue')).toContainText('公開用のサブネットにありません');
      await expect(page.locator('#board-checks')).toContainText('4 項目だけ');
      await expect(page.locator('#board-checks')).toContainText(
        '図から分からない項目は点検していません',
      );
      await expect(page.locator('#board-checks')).not.toContainText('準拠');
      await page.getByRole('button', { name: '理由を残して例外にする', exact: true }).click();
      await page.locator('#board-reason').fill('架空の社内向け ALB として設計する。');
      await page.getByRole('button', { name: '理由を保存して例外にする', exact: true }).click();
      await expect(page.locator('.issue')).toHaveCount(0);
      await expect(page.locator('.exception')).toContainText('架空の社内向け');
      const excepted = page.waitForEvent('download');
      await page.getByRole('button', { name: 'ファイルに保存', exact: true }).click();
      const saved = await readFile((await (await excepted).path())!);
      await page.reload();
      await page
        .locator('#board-open')
        .setInputFiles({ name: 'exception.json', mimeType: 'application/json', buffer: saved });
      await page.locator('[data-action="checks"]').click();
      await expect(page.locator('.exception')).toContainText('架空の社内向け');
      await page.getByRole('button', { name: 'フリー', exact: true }).click();
      await expect(page.locator('.issue')).toHaveCount(0);
      await page.getByRole('button', { name: 'Well-Architected', exact: true }).click();
      await page.getByRole('button', { name: '例外を取り消す', exact: true }).click();
      await expect(page.locator('.issue')).toHaveCount(1);
      await page.screenshot({
        path: `artifacts/aws-board/screenshots/alb-${width}-${variant}.png`,
      });
      await page.getByRole('button', { name: '公開の段に移す', exact: true }).click();
      await expect(page.locator('.issue')).toHaveCount(0);
      expect(requests).toEqual([]);
    });
  }
async function openExample(page: Page) {
  await page.goto(offline);
  await page.locator('#board-open').setInputFiles({
    name: 'example.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAWSBoard(usabilityBoard())),
  });
  await expect(page.locator('.board-node')).toHaveCount(9);
}
for (const scheme of ['light', 'dark'] as const)
  for (const [width, height] of [
    [1280, 720],
    [760, 900],
    [375, 812],
  ]) {
    test(`図と編集への導線を実 viewport で確認する (${width}, ${scheme})`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme });
      await openExample(page);
      await page.screenshot({
        path: `artifacts/aws-board/screenshots/usability-${width}-${scheme}-initial.png`,
        fullPage: false,
      });
      await page.locator('[data-action="node:alb1"]').click();
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      const positions = await page.evaluate(() => {
        const rect = (selector: string) => {
          const b = document.querySelector(selector)!.getBoundingClientRect();
          return { top: b.top, bottom: b.bottom, left: b.left, right: b.right };
        };
        const svg = document.querySelector('svg')!;
        return {
          diagram: rect('#board-svg'),
          input: rect('#board-name'),
          node: rect('[data-action="node:alb1"] .node-box'),
          side: rect('#board-side'),
          scale: Math.min(
            svg.getBoundingClientRect().width / svg.viewBox.baseVal.width,
            svg.getBoundingClientRect().height / svg.viewBox.baseVal.height,
          ),
          scroll:
            document.querySelector('.board-scroll')!.scrollWidth >
            document.querySelector('.board-scroll')!.clientWidth,
        };
      });
      expect(positions.input.top).toBeGreaterThanOrEqual(0);
      expect(positions.input.bottom).toBeLessThanOrEqual(height);
      expect(positions.node.bottom).toBeLessThanOrEqual(width < 1100 ? positions.side.top : height);
      if (width === 1280) {
        expect(positions.diagram.top).toBeGreaterThanOrEqual(0);
        expect(positions.diagram.bottom).toBeLessThanOrEqual(height);
      }
      if (width === 760) expect(positions.scroll).toBe(false);
      expect(16 * positions.scale).toBeGreaterThanOrEqual(14);
      await page.screenshot({
        path: `artifacts/aws-board/screenshots/usability-${width}-${scheme}.png`,
        fullPage: false,
      });
    });
  }
test('部品の中央から同じマスへ追加でき、横長部品では押した列へ置く', async ({ page }) => {
  await page.goto(offline);
  await page.getByRole('button', { name: 'ECS', exact: true }).click();
  await page
    .getByRole('button', { name: 'アプリ・AZ aに置く', exact: true })
    .click({ position: { x: 8, y: 8 } });
  await page.getByRole('button', { name: '2 つの AZ', exact: true }).click();
  for (const ratio of [0.25, 0.75]) {
    await page.getByRole('button', { name: 'ECS', exact: true }).click();
    const rect = await page.locator('[data-action="node:ecs1"] .node-box').boundingBox();
    await page.mouse.click(rect!.x + rect!.width * ratio, rect!.y + rect!.height / 2);
  }
  await expect(page.locator('.board-node')).toHaveCount(3);
  await page.getByRole('button', { name: 'ECS', exact: true }).click();
  await page.locator('[data-action="node:ecs1"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.board-node')).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'アプリ・AZ aに置く', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  const cell = page.getByRole('button', { name: 'アプリ・AZ cに置く', exact: true });
  await expect(cell).toBeFocused();
  await cell.press('Enter');
  await expect(page.locator('.board-node')).toHaveCount(4);
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ファイルに保存', exact: true }).click();
  const text = await readFile((await (await downloaded).path())!, 'utf8');
  expect(boardNodes(readAWSBoard(text)).map((n) => n.az)).toEqual(['both', 'a', 'c', 'c']);
});
test('SG なしの名前を中央に置き、違反への hover と focus で部品を強調する', async ({ page }) => {
  await openExample(page);
  const centers = await page.locator('[data-action="node:ecs1"]').evaluate((node) => {
    const a = node.querySelector('.node-box')!.getBoundingClientRect(),
      b = node.querySelector('.node-name')!.getBoundingClientRect();
    return [a.y + a.height / 2, b.y + b.height / 2];
  });
  expect(Math.abs(centers[0] - centers[1])).toBeLessThanOrEqual(3);
  const row = page.locator('.issue[data-node="ecs2"]').first();
  await row.hover();
  await expect(page.locator('[data-action="node:ecs2"]')).toHaveClass(/inspection-highlight/);
  const other = page.locator('.issue[data-node="ecs3"]').first();
  await other.focus();
  await expect(page.locator('[data-action="node:ecs3"]')).toHaveClass(/inspection-highlight/);
  await expect(page.locator('[data-action="node:ecs2"]')).not.toHaveClass(/inspection-highlight/);
  await row.hover();
  await page.mouse.move(0, 0);
  await row.focus();
  await expect(page.locator('[data-action="node:ecs2"]')).toHaveClass(/inspection-highlight/);
});
test('設計を入れ替えると配置待ちと接続待ちを解除する', async ({ page }) => {
  await page.goto(offline);
  await page.getByRole('button', { name: 'ECS', exact: true }).click();
  await page.getByRole('button', { name: '悪い例を入れる', exact: true }).click();
  await expect(page.locator('.placeable')).toHaveCount(0);
  await page.locator('[data-action="node:ecs1"]').click();
  await page.getByRole('button', { name: 'つなぐ', exact: true }).click();
  await page.getByRole('button', { name: '白紙に戻す', exact: true }).click();
  await expect(page.locator('#board-guide')).not.toContainText('つなぐ先');
  await page.getByRole('button', { name: 'ECS', exact: true }).click();
  await page.locator('#board-open').setInputFiles({
    name: 'new.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAWSBoard(usabilityBoard())),
  });
  await expect(page.locator('.placeable')).toHaveCount(0);
});

test('レビューの接続順でマウスから3本つなぎ、保存して開き直せる', async ({ page }) => {
  await page.goto(offline);
  await page.locator('#board-open').setInputFiles({
    name: 'order.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAWSBoard(orderBoard([]))),
  });
  for (const [source, target] of [
    ['alb1', 'ecs1'],
    ['rds1', 'ecs1'],
    ['ecs2', 'alb2'],
  ]) {
    await page.locator(`[data-action="node:${source}"]`).click();
    await page.getByRole('button', { name: 'つなぐ', exact: true }).click();
    await page.locator(`[data-action="node:${target}"]`).click();
  }
  await expect(page.locator('.board-edge')).toHaveCount(3);
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ファイルに保存', exact: true }).click();
  const file = (await (await downloaded).path())!;
  const buffer = await readFile(file);
  await page.reload();
  await page
    .locator('#board-open')
    .setInputFiles({ name: 'restore.json', mimeType: 'application/json', buffer });
  await expect(page.locator('.board-node')).toHaveCount(5);
  await expect(page.locator('.board-edge')).toHaveCount(3);
  await expect(page.getByRole('alert')).toBeEmpty();
});

test('描画された矢印の先の距離は矢印幅より広い', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openExample(page);
  const geometry = await page.locator('svg').evaluate((svg) => {
    const edges = [...svg.querySelectorAll<SVGPathElement>('.edge-line')];
    const incoming = edges.filter((p) =>
      p.closest('.board-edge')!.getAttribute('aria-label')?.endsWith('からRDSへの線'),
    );
    const tips = incoming.map((p) =>
      p.getPointAtLength(p.getTotalLength()).matrixTransform(p.getScreenCTM()!),
    );
    const marker = svg.querySelector('marker')!;
    const matrix = (svg as SVGSVGElement).getScreenCTM()!;
    const scale = Math.hypot(matrix.a, matrix.b);
    return {
      count: tips.length,
      distance: Math.hypot(tips[0].x - tips[1].x, tips[0].y - tips[1].y),
      width: Number(marker.getAttribute('markerHeight')) * scale,
    };
  });
  expect(geometry.count).toBe(2);
  expect(geometry.distance).toBeGreaterThan(geometry.width);
});

test('狭い画面の点検一覧を同じボタンと Escape で閉じられる', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 900 });
  await openExample(page);
  const toggle = page.locator('[data-action="checks"]');
  await toggle.click();
  await expect(page.locator('#board-side')).toBeVisible();
  await toggle.click();
  await expect(page.locator('#board-side')).toBeHidden();
  await toggle.click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#board-side')).toBeHidden();
  await page.getByRole('button', { name: 'フリー', exact: false }).click();
  await expect(toggle).toContainText('点検しない');
});

test('例外理由の下書きを配置変更で失効させ、無関係な再描画では保つ', async ({ page }) => {
  await openExample(page);
  await page.locator('[data-action="node:ecs1"]').click();
  await page
    .locator('.issue[data-node="ecs1"]')
    .getByRole('button', { name: '理由を残して例外にする' })
    .click();
  await page.locator('#board-reason').fill('AZ a で検証する理由');
  await page.getByLabel('監視', { exact: true }).check();
  await expect(page.locator('#board-reason')).toHaveValue('AZ a で検証する理由');
  await page.getByRole('button', { name: 'AZ c', exact: true }).click();
  await expect(page.locator('#board-reason')).toHaveCount(0);
  await page
    .locator('.issue[data-node="ecs1"]')
    .getByRole('button', { name: '理由を残して例外にする' })
    .click();
  await expect(page.locator('#board-reason')).toHaveValue('');
});
test('SG の印を Unicode の文字境界で短縮し、全文をツールチップに保つ', async ({ page }) => {
  let board = usabilityBoard();
  for (let i = 1; i <= 4; i++) board = toggleBoardGroup(board, 's31', `sg${i}`);
  board = editAWSBoard(board, (d) => {
    d.diagram.resources.find((r) => r.id === 'sg1')!.label = '🛡保護';
  });
  await page.goto(offline);
  await page.locator('#board-open').setInputFiles({
    name: 'unicode.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAWSBoard(board)),
  });
  const tag = page.locator('[data-action="node:s31"] .sg-tag').first();
  await expect(tag.locator('text')).toHaveText('🛡');
  await expect(tag.locator('title')).toContainText('🛡保護');
});
