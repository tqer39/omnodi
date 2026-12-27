import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  writeAWSBoard,
  readAWSBoard,
  boardNodes,
  boardRegions,
  configureBoard,
  emptyAWSBoard,
  addBoardNode,
  editAWSBoard,
  connectBoardNodes,
} from '../../src/core/aws-board.js';
import { levelBoard, levelEdges } from '../aws-board-level-fixture.js';
const offline = new URL('../../artifacts/aws-board/editor.html', import.meta.url).href;

test('AZ 数の混在から3 AZを選び b の所属を保って移動できる', async ({ page }) => {
  let b = configureBoard(emptyAWSBoard(), 3, 2);
  const [primary, recovery] = boardRegions(b);
  b = editAWSBoard(b, (d) => {
    const vpc = d.diagram.resources.find((r) => r.type === 'vpc' && r.parentId === recovery.id)!;
    d.diagram.resources = d.diagram.resources.filter(
      (r) => !(r.type === 'subnet' && r.parentId === vpc.id && r.attributes.az === 'b'),
    );
  });
  b = addBoardNode(b, 'ecs', 'application', 'b', primary.id);
  await page.goto(offline);
  await page.locator('#board-open').setInputFiles({
    name: 'mixed.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAWSBoard(b)),
  });
  await expect(page.locator('#board-az-count')).toHaveValue('');
  await expect(page.locator('#board-az-count option:checked')).toHaveText('リージョンごとに異なる');
  await page.locator('#board-az-count').selectOption('3');
  await page.locator('[data-action="node:ecs1"]').click();
  await expect(page.getByRole('button', { name: 'AZ b', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.locator('#board-node-region').selectOption(recovery.id);
  await expect(page.getByRole('alert')).toBeEmpty();
  await expect(page.getByRole('button', { name: 'AZ b', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'ECS', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'アプリ・3 つの AZに置く（リージョン 2）', exact: true }),
  ).toBeAttached();
  await expect(page.locator('[aria-label*="AZ all"]')).toHaveCount(0);
});

for (const azCount of [2, 3] as const)
  test(`横長部品の列の隙間を押すと最寄りの列に置く (${azCount})`, async ({ page }) => {
    let b = configureBoard(emptyAWSBoard(), azCount, 1);
    b = addBoardNode(b, 'alb', 'public', azCount === 3 ? 'all' : 'both');
    await page.goto(offline);
    await page.locator('#board-open').setInputFiles({
      name: 'gap.json',
      mimeType: 'application/json',
      buffer: Buffer.from(writeAWSBoard(b)),
    });
    await page.getByRole('button', { name: 'ALB', exact: true }).click();
    const point = await page.evaluate(
      (x) => {
        const svg = document.querySelector<SVGSVGElement>('#board-svg')!;
        const box = document.querySelector<SVGRectElement>('[data-action="node:alb1"] .node-box')!;
        const p = new DOMPoint(
          x,
          box.y.baseVal.value + box.height.baseVal.value / 2,
        ).matrixTransform(svg.getScreenCTM()!);
        return { x: p.x, y: p.y };
      },
      azCount === 2 ? 380 : 580,
    );
    await page.mouse.click(point.x, point.y);
    await expect(page.locator('.board-node')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'AZ c', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

test('接続目的を保護し、複製を外したフィルターと破線の区別を保存する', async ({ page }) => {
  let b = addBoardNode(
    addBoardNode(emptyAWSBoard(), 'ecs', 'application', 'a'),
    'rds',
    'data',
    'both',
  );
  b = connectBoardNodes(b, 'ecs1', 'rds1');
  b = editAWSBoard(b, (d) => {
    d.diagram.connections[0].attributes.purpose = 'entry';
    d.diagram.views = [{ id: 'filtered', level: 'resource', purposes: ['entry'] }];
  });
  await page.goto(offline);
  const open = async () => {
    await page.locator('#board-open').setInputFiles({
      name: 'purpose.json',
      mimeType: 'application/json',
      buffer: Buffer.from(writeAWSBoard(b)),
    });
    await page.locator('[data-action="edge:edge1"]').focus();
    await page.keyboard.press('Enter');
  };
  await open();
  await expect(page.locator('#board-replication')).toBeDisabled();
  await expect(page.locator('#board-inspector')).toContainText('entry');
  expect(
    await page
      .locator('.board-edge.selected .edge-line')
      .evaluate((e) => getComputedStyle(e).strokeDasharray),
  ).toBe('none');
  b = editAWSBoard(b, (d) => {
    d.diagram.connections[0].attributes.purpose = 'replication';
    d.diagram.views[0].purposes = ['replication'];
  });
  await open();
  expect(
    await page
      .locator('.board-edge.selected .edge-line')
      .evaluate((e) => getComputedStyle(e).strokeDasharray),
  ).not.toBe('none');
  await page.locator('#board-replication').uncheck();
  await expect(page.getByRole('alert')).toBeEmpty();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ファイルに保存', exact: true }).click();
  const saved = readAWSBoard(await readFile((await (await download).path())!, 'utf8'));
  expect(saved.diagram.views[0].purposes).toEqual([]);
  expect(saved.diagram.connections[0].attributes.purpose).toBeUndefined();
  await page.getByRole('button', { name: '変更を取り消す' }).click();
  await page.locator('[data-action="edge:edge1"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#board-replication')).toBeChecked();
});

test('長い復旧先VPC名と帯の見出しを別の行に表示する', async ({ page }) => {
  const b = editAWSBoard(levelBoard(), (d) => {
    d.diagram.resources.find(
      (r) => r.type === 'vpc' && r.parentId === boardRegions(d)[1].id,
    )!.label = '復旧先ネットワーク用VPC';
  });
  await page.goto(offline);
  await page.locator('#board-open').setInputFiles({
    name: 'caption.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAWSBoard(b)),
  });
  const name = await page
    .locator('svg text')
    .filter({ hasText: '復旧先ネットワーク用VPC' })
    .boundingBox();
  const caption = await page.locator('svg text').filter({ hasText: '復旧先・3 AZ' }).boundingBox();
  expect(name!.y + name!.height).toBeLessThanOrEqual(caption!.y);
});

for (const azCount of [2, 3] as const)
  for (const [width, height] of [
    [1280, 720],
    [760, 900],
    [375, 812],
  ]) {
    test(`複数 AZ の部品からキーボードで配置してもリージョンを保つ (${azCount} AZ, ${width})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      let board = configureBoard(emptyAWSBoard(), azCount, 2);
      const [primary, recovery] = boardRegions(board);
      const wide = azCount === 3 ? 'all' : 'both';
      board = addBoardNode(board, 'ecs', 'application', wide, primary.id);
      board = addBoardNode(board, 'ecs', 'application', wide, recovery.id);
      await page.goto(offline);
      await page.locator('#board-open').setInputFiles({
        name: 'keyboard.json',
        mimeType: 'application/json',
        buffer: Buffer.from(writeAWSBoard(board)),
      });
      for (const [node, region, az, addedId] of [
        ['ecs2', recovery.id, wide, 'ecs3'],
        ['ecs1', primary.id, 'a', 'ecs4'],
      ]) {
        await page.getByRole('button', { name: 'ECS', exact: true }).focus();
        await page.keyboard.press('Enter');
        await page.locator(`[data-action="node:${node}"]`).focus();
        await page.keyboard.press('Enter');
        await expect(
          page.locator(
            `[data-action="place:application"][data-region="${region}"][data-az="${az}"]`,
          ),
        ).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(page.getByRole('alert')).toBeEmpty();
        const download = page.waitForEvent('download');
        await page.getByRole('button', { name: 'ファイルに保存', exact: true }).focus();
        await page.keyboard.press('Enter');
        const saved = readAWSBoard(await readFile((await (await download).path())!, 'utf8'));
        const nodes = boardNodes(saved);
        expect(nodes.find((n) => n.id === addedId)!.region).toBe(region);
        expect(nodes.find((n) => n.id === addedId)!.az).toBe(az);
        expect(nodes.filter((n) => n.region === recovery.id)).toHaveLength(2);
        expect(nodes.filter((n) => n.region === primary.id)).toHaveLength(node === 'ecs1' ? 2 : 1);
        await page.keyboard.press('Escape');
      }
    });
  }

for (const [width, height] of [
  [1280, 720],
  [760, 900],
  [375, 812],
]) {
  test(`3 AZ と復旧先の12部品14本を操作・保存・取消する (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const network: string[] = [];
    page.on('request', (request) => {
      if (/^https?:/.test(request.url())) network.push(request.url());
    });
    await page.goto(offline);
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
