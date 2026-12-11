import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { writeAWSBoard, readAWSBoard, boardNodes } from '../../src/core/aws-board.js';
import { levelBoard, levelEdges } from '../aws-board-level-fixture.js';
const offline = new URL('../../artifacts/aws-board/editor.html', import.meta.url).href;

for (const [width, height] of [
  [1280, 720],
  [760, 900],
  [375, 812],
]) {
  test(`3 AZ と復旧先の12部品14本を操作・保存・取消する (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(offline);
    const network: string[] = [];
    page.on('request', (request) => {
      if (/^https?:/.test(request.url())) network.push(request.url());
    });
    await page.locator('#board-az-count').selectOption('3');
    await page.getByRole('button', { name: '変更を取り消す' }).click();
    await expect(page.locator('#board-az-count')).toHaveValue('2');
    await page.locator('#board-az-count').selectOption('3');
    await page.locator('#board-region-count').selectOption('2');
    await page.getByRole('button', { name: '変更を取り消す' }).click();
    await expect(page.locator('.region-frame')).toHaveCount(1);
    await page.locator('#board-region-count').selectOption('2');
    await expect(page.locator('.region-frame')).toHaveCount(2);
    await page.getByRole('button', { name: 'ECS', exact: true }).click();
    await page
      .locator('[data-action="place:application"][data-az="b"]')
      .click({ position: { x: 8, y: 8 } });
    await expect(page.locator('.board-node')).toHaveCount(1);
    await page.getByRole('button', { name: '変更を取り消す' }).click();
    await expect(page.locator('.board-node')).toHaveCount(0);
    await page.getByRole('button', { name: 'RDS', exact: true }).click();
    await page
      .locator('[data-action="place:data"][data-region="region1"]')
      .click({ position: { x: 8, y: 24 } });
    await expect(page.locator('.board-node')).toHaveCount(1);
    await page.locator('#board-state').selectOption('replica');
    await expect(page.locator('.board-node')).toContainText('複製');
    await page.getByRole('button', { name: '変更を取り消す' }).click();
    await page.getByRole('button', { name: '変更を取り消す' }).click();
    await expect(page.locator('.board-node')).toHaveCount(0);
    await page.locator('#board-open').setInputFiles({
      name: 'level.json',
      mimeType: 'application/json',
      buffer: Buffer.from(writeAWSBoard(levelBoard())),
    });
    const indices = levelEdges.map((_, i) => i);
    if (width === 760) indices.reverse();
    if (width === 375) indices.push(...indices.splice(0, 7));
    for (const i of indices) {
      const [source, target] = levelEdges[i];
      const node = page.locator(`[data-action="node:${source}"]`);
      if (!(await node.getAttribute('class'))!.includes('selected')) await node.click();
      await page.getByRole('button', { name: 'つなぐ', exact: true }).click();
      await page.locator(`[data-action="node:${target}"]`).click();
      await expect(page.getByRole('alert')).toBeEmpty();
    }
    await expect(page.locator('.board-edge')).toHaveCount(14);
    await page.keyboard.press('Escape');
    // 接続の意味は利用者が明示し、リージョン間というだけで推測しない。
    const replicationIndex = indices.indexOf(9) + 1;
    await page.locator(`[data-action="edge:edge${replicationIndex}"]`).focus();
    await page.keyboard.press('Enter');
    await page.locator('#board-replication').check();
    await expect(page.locator('.board-edge.replication')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.locator('[data-action="node:ecs4"]').click();
    await page.locator('#board-state').selectOption('stopped');
    await expect(page.locator('[data-action="node:ecs4"]')).toContainText('止めておく');
    await page.getByRole('button', { name: '変更を取り消す' }).click();
    await expect(page.locator('[data-action="node:ecs4"]')).toContainText('少数で稼働');
    await page.locator('[data-action="node:alb1"]').click();
    await expect(page.getByRole('button', { name: '3 つの AZ', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByRole('button', { name: 'AZ a/b', exact: true }).click();
    await expect(page.locator('.board-node')).toHaveCount(12);
    await page.getByRole('button', { name: '変更を取り消す' }).click();
    await page.keyboard.press('Escape');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'ファイルに保存', exact: true }).click();
    const buffer = await readFile((await (await download).path())!);
    expect(boardNodes(readAWSBoard(buffer.toString()))).toHaveLength(12);
    await page.reload();
    await page
      .locator('#board-open')
      .setInputFiles({ name: 'restored.json', mimeType: 'application/json', buffer });
    await expect(page.locator('.board-node')).toHaveCount(12);
    await expect(page.locator('.board-edge')).toHaveCount(14);
    await expect(page.locator('.board-edge.replication')).toHaveCount(1);
    await expect(page.locator('#board-az-count')).toHaveValue('3');
    await expect(page.locator('#board-region-count')).toHaveValue('2');
    await page.locator('#board-region-count').selectOption('1');
    await expect(page.getByRole('alert')).toContainText('部品を消して');
    await expect(page.locator('.region-frame')).toHaveCount(2);
    await page.locator('#board-region-count').selectOption('2');
    await page.screenshot({
      path: `artifacts/aws-board/screenshots/level-${width}.png`,
      fullPage: true,
    });
    await page.locator('.board-scroll').evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await page.locator('.region-frame').nth(1).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `artifacts/aws-board/screenshots/level-${width}-recovery.png` });
    expect(network).toEqual([]);
  });
}
