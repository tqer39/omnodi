import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  readAWSBoard,
  boardNodes,
  addBoardNode,
  emptyAWSBoard,
  connectBoardNodes,
  writeAWSBoard,
  moveBoardNode,
} from '../../src/core/aws-board.js';
import { serializeDSL } from '../../src/core/serialize.js';

const offline = new URL('../../artifacts/aws-board/editor.html', import.meta.url).href;
async function place(page: Page, kind: string, cell: string): Promise<void> {
  await page.getByRole('button', { name: kind, exact: true }).click();
  await expect(page.locator('.placeable')).not.toHaveCount(0);
  await page.getByRole('button', { name: cell, exact: true }).click({ position: { x: 8, y: 8 } });
  await expect(page.getByRole('alert')).toBeEmpty();
}
async function select(page: Page, id: string): Promise<void> {
  const node = page.locator(`[data-action="node:${id}"]`);
  if (!(await node.getAttribute('class'))!.includes('selected')) await node.click();
}
async function connect(page: Page, source: string, target: string): Promise<void> {
  await select(page, source);
  await page.getByRole('button', { name: 'つなぐ', exact: true }).click();
  await page.locator(`[data-action="node:${target}"]`).click();
  await expect(page.getByRole('alert')).toBeEmpty();
}
for (const width of [1280, 375])
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`白紙からマウスで設計・SG・同じマス2部品・保存復元 (${width}, ${colorScheme})`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: width === 1280 ? 720 : 812 });
      await page.emulateMedia({ colorScheme });
      const outgoing: string[] = [];
      page.on('request', (r) => {
        if (/^https?:/.test(r.url())) outgoing.push(r.url());
      });
      await page.goto(offline);
      await place(page, '利用者', '外部に置く');
      await place(page, 'ALB', '公開・AZ aに置く');
      await page.getByRole('button', { name: '2 つの AZ', exact: true }).click();
      await place(page, 'ECS', 'アプリ・AZ aに置く');
      await page.getByLabel('アプリ', { exact: true }).check();
      await page.getByLabel('監視', { exact: true }).check();
      await page.getByRole('textbox', { name: '部品名', exact: true }).fill('受付サービス');
      await page.getByRole('button', { name: '名前を変更', exact: true }).click();
      await place(page, 'RDS', 'データ・AZ cに置く');
      await place(page, 'S3', 'VPC の外に置く');
      await place(page, 'ECS', 'アプリ・AZ aに置く');
      for (const [from, to] of [
        ['user1', 'alb1'],
        ['alb1', 'ecs1'],
        ['ecs1', 'rds1'],
        ['ecs1', 's31'],
      ])
        await connect(page, from, to);
      await expect(page.locator('.board-node')).toHaveCount(6);
      await expect(page.locator('.board-edge')).toHaveCount(4);
      await expect(page.locator('[data-action="node:ecs1"] .sg-tag')).toHaveCount(2);
      const geometry = await page.locator('.node-name').evaluateAll((texts) =>
        texts.map((t) => {
          const style = getComputedStyle(t);
          return { font: parseFloat(style.fontSize), width: t.getBoundingClientRect().width };
        }),
      );
      expect(geometry.every((t) => t.font >= 14 && t.width > 0)).toBe(true);
      const boxes = await page
        .locator('[data-action="node:ecs1"] .node-box, [data-action="node:ecs2"] .node-box')
        .evaluateAll((nodes) =>
          nodes.map((n) => ({
            y: Number(n.getAttribute('y')),
            height: Number(n.getAttribute('height')),
          })),
        );
      expect(boxes[0].y + boxes[0].height).toBeLessThan(boxes[1].y);
      await page.getByRole('button', { name: '選択をやめる', exact: true }).click();
      await page.locator('.board-scroll').evaluate((element) => element.scrollTo(0, 0));
      await page.screenshot({
        path: `artifacts/aws-board/screenshots/board-${width}-${colorScheme}.png`,
        fullPage: true,
      });
      const downloadEvent = page.waitForEvent('download');
      await page.getByRole('button', { name: 'ファイルに保存', exact: true }).click();
      const saved = testInfo.outputPath('aws-design.json');
      await (await downloadEvent).saveAs(saved);
      const data = readAWSBoard(await readFile(saved, 'utf8'));
      expect(boardNodes(data)).toHaveLength(6);
      await page.reload();
      await expect(page.locator('.board-node')).toHaveCount(0);
      await page.locator('#board-open').setInputFiles(saved);
      await expect(page.locator('.board-node')).toHaveCount(6);
      await expect(page.locator('.board-edge')).toHaveCount(4);
      await expect(page.locator('[data-action="node:ecs1"] .sg-tag')).toHaveCount(2);
      await expect(page.getByRole('alert')).toBeEmpty();
      await page.locator('#board-open').setInputFiles({
        name: 'broken.json',
        mimeType: 'application/json',
        buffer: Buffer.from('{'),
      });
      await expect(page.getByRole('alert')).toContainText('JSON が壊れています');
      await expect(page.locator('.board-node')).toHaveCount(6);
      await page.getByRole('button', { name: '変更を取り消す', exact: true }).click();
      await expect(page.locator('.board-node')).toHaveCount(0);
      expect(outgoing).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    });
  }
test('悪い例を直し、空理由を拒否し、例外理由の復元と取消を確認する', async ({ page }, testInfo) => {
  await page.goto(offline);
  await page.getByRole('button', { name: '悪い例を入れる', exact: true }).click();
  await expect(page.locator('.issue')).toHaveCount(3);
  await page.getByRole('button', { name: '2 つの AZ に広げる', exact: true }).first().click();
  await page.getByRole('button', { name: 'データの段に移す', exact: true }).click();
  await expect(page.locator('.issue')).toHaveCount(1);
  await page.getByRole('button', { name: '理由を残して例外にする', exact: true }).click();
  await page.getByRole('textbox', { name: '例外にする理由', exact: true }).fill('   ');
  await page.getByRole('button', { name: '理由を保存して例外にする', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('理由');
  await page
    .getByRole('textbox', { name: '例外にする理由', exact: true })
    .fill('架空の比較設計。可用性の検討は別に行う。');
  await page.getByRole('button', { name: '理由を保存して例外にする', exact: true }).click();
  await expect(page.locator('.exception')).toHaveCount(1);
  await expect(
    page.getByRole('heading', { name: '図から分かる違反はありません', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: '理由付きの例外 1 件', exact: true }),
  ).toBeVisible();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ファイルに保存', exact: true }).click();
  const saved = testInfo.outputPath('excepted.json');
  await (await downloaded).saveAs(saved);
  await page.reload();
  await page.locator('#board-open').setInputFiles(saved);
  await expect(page.locator('.exception')).toContainText('架空の比較設計');
  await page.getByRole('button', { name: '例外を取り消す', exact: true }).click();
  await expect(page.locator('.issue')).toHaveCount(1);
  await expect(page.locator('#board-reason')).toHaveCount(0);
  await page.getByRole('button', { name: '変更を取り消す', exact: true }).click();
  await expect(page.locator('.exception')).toHaveCount(1);
});
test('フリーからの切り替えで配置を保ち、キーボードで追加・名前・SG・AZ・接続・削除・取消ができる', async ({
  page,
}) => {
  await page.goto(offline);
  const press = async (name: string) => {
    const b = page.getByRole('button', { name, exact: true });
    await b.focus();
    await b.press('Enter');
  };
  const cell = async (name: string) => {
    const b = page.getByRole('button', { name, exact: true });
    await b.focus();
    await b.press('Space');
  };
  await press('フリー');
  await press('RDS');
  await cell('公開・AZ aに置く');
  await page.getByRole('textbox', { name: '部品名' }).fill('記録');
  await press('名前を変更');
  const sg = page.getByLabel('DB', { exact: true });
  await sg.focus();
  await sg.press('Space');
  const before = await page.locator('.node-box').getAttribute('y');
  await press('Well-Architected');
  expect(await page.locator('.node-box').getAttribute('y')).toBe(before);
  await expect(page.locator('.issue')).toHaveCount(2);
  await press('データの段に移す');
  await press('2 つの AZ');
  await press('ECS');
  await cell('アプリ・AZ aに置く');
  await press('つなぐ');
  await expect(page.locator('[data-action="node:rds1"]')).toBeFocused();
  await page.locator('[data-action="node:rds1"]').press('Enter');
  await expect(page.locator('.board-edge')).toHaveCount(1);
  await page.locator('.board-edge').focus();
  await page.locator('.board-edge').press('Space');
  await press('線を消す');
  await expect(page.locator('.board-edge')).toHaveCount(0);
  await press('変更を取り消す');
  await expect(page.locator('.board-edge')).toHaveCount(1);
  await page.locator('[data-action="node:ecs1"]').focus();
  await page.locator('[data-action="node:ecs1"]').press('Enter');
  await press('部品を消す');
  await expect(page.locator('.board-node')).toHaveCount(1);
  await press('変更を取り消す');
  await expect(page.locator('.board-node')).toHaveCount(2);
  for (let i = 0; i < 10; i++) await press('変更を取り消す');
  await expect(page.locator('.board-node')).toHaveCount(0);
});
test('開発用の入口は既存画面とは別に白紙で開く', async ({ page }) => {
  await page.goto(`http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}/aws-board.html`);
  await expect(page.getByRole('heading', { name: 'AWS 構成図' })).toBeVisible();
  await expect(page.locator('.board-node')).toHaveCount(0);
});

test('ファイル由来の接続 ID を属性として実行せず、大文字拡張子と入力済み境界名を扱う', async ({
  page,
}) => {
  let b = addBoardNode(emptyAWSBoard(), 'ecs', 'application', 'a');
  b = addBoardNode(b, 'rds', 'data', 'c');
  b = connectBoardNodes(b, 'ecs1', 'rds1');
  const id = 'edge:" onfocus="document.body.dataset.injected=1" data-extra="';
  b.diagram.connections[0].id = id;
  b.diagram.resources.find((r) => r.type === 'region')!.label = '架空のリージョン名';
  b.diagram.resources.find((r) => r.type === 'vpc')!.label = '比較用 VPC';
  await page.goto(offline);
  await page.locator('#board-open').setInputFiles({
    name: 'SAFE.INFRA',
    mimeType: 'text/plain',
    buffer: Buffer.from(serializeDSL(b.diagram)),
  });
  await expect(page.getByRole('alert')).toBeEmpty();
  await expect(page.locator('#board-svg')).toContainText('架空のリージョン名');
  await expect(page.locator('#board-svg')).toContainText('比較用 VPC');
  await expect(page.locator('.board-edge')).toHaveAttribute('data-action', `edge:${id}`);
  await expect(page.locator('[onfocus], [data-extra]')).toHaveCount(0);
  await page.locator('.board-edge').focus();
  await page.locator('.board-edge').press('Enter');
  expect(await page.locator('body').getAttribute('data-injected')).toBeNull();
  await page.getByRole('button', { name: '線を消す', exact: true }).click();
  await expect(page.locator('.board-edge')).toHaveCount(0);
});
test('読めない用途・複数 VPC で現在の図と履歴を保持し、理由と既存画面を案内する', async ({
  page,
}) => {
  await page.goto(offline);
  await place(page, 'ECS', 'アプリ・AZ aに置く');
  const b = emptyAWSBoard();
  b.diagram.resources.find((r) => r.type === 'subnet')!.attributes.role = '';
  await page.locator('#board-open').setInputFiles({
    name: 'missing-role.infra',
    mimeType: 'text/plain',
    buffer: Buffer.from(serializeDSL(b.diagram)),
  });
  await expect(page.getByRole('alert')).toContainText('サブネットの用途');
  await expect(page.getByRole('alert')).toContainText('今の構成探索画面でなら開けます');
  b.diagram.resources.push({
    id: 'otherVPC',
    type: 'vpc',
    label: '別の VPC',
    parentId: 'region',
    attributes: {},
  });
  await page.locator('#board-open').setInputFiles({
    name: 'two-vpcs.infra',
    mimeType: 'text/plain',
    buffer: Buffer.from(serializeDSL(b.diagram)),
  });
  await expect(page.getByRole('alert')).toContainText('VPC が 2 つ');
  await expect(page.locator('.board-node')).toHaveCount(1);
  await page.getByRole('button', { name: '変更を取り消す', exact: true }).click();
  await expect(page.locator('.board-node')).toHaveCount(0);
});
test('変更のない操作で履歴を増やさず、別の接続口で追加した線を取り消せる', async ({ page }) => {
  await page.goto(offline);
  await place(page, 'ECS', 'アプリ・AZ aに置く');
  await page.getByRole('button', { name: 'Well-Architected', exact: true }).click();
  await page.getByRole('button', { name: 'AZ a', exact: true }).click();
  await page.getByRole('button', { name: '名前を変更', exact: true }).click();
  await page.getByRole('button', { name: '変更を取り消す', exact: true }).click();
  await expect(page.locator('.board-node')).toHaveCount(0);
  let b = addBoardNode(emptyAWSBoard(), 'ecs', 'application', 'a');
  for (let i = 0; i < 6; i++) b = addBoardNode(b, 's3', 'service', 'both');
  for (let i = 0; i < 5; i++) b = connectBoardNodes(b, 'ecs1', `s3${i + 1}`);
  await page.locator('#board-open').setInputFiles({
    name: 'ports.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAWSBoard(b)),
  });
  await select(page, 'ecs1');
  await page.getByRole('button', { name: 'つなぐ', exact: true }).click();
  await page.locator('[data-action="node:s36"]').click();
  await expect(page.getByRole('alert')).toBeEmpty();
  await expect(page.locator('.board-edge')).toHaveCount(6);
  await page.getByRole('button', { name: '変更を取り消す', exact: true }).click();
  await expect(page.locator('.board-edge')).toHaveCount(5);
  await expect(page.locator('.board-node')).toHaveCount(7);
});
test('ファイル読み込み中の編集を古いファイルで上書きしない', async ({ page }) => {
  await page.goto(offline);
  await page.evaluate(() => {
    File.prototype.text = function () {
      return new Promise<string>((resolve) => {
        Object.assign(window, { finishBoardRead: resolve });
      });
    };
  });
  await page.locator('#board-open').setInputFiles({
    name: 'delayed.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAWSBoard(emptyAWSBoard())),
  });
  await place(page, 'ECS', 'アプリ・AZ aに置く');
  await page.evaluate((text) => {
    (window as unknown as { finishBoardRead: (text: string) => void }).finishBoardRead(text);
  }, writeAWSBoard(emptyAWSBoard()));
  await expect(page.getByRole('alert')).toContainText('読み込み中に編集された');
  await expect(page.locator('.board-node')).toHaveCount(1);
});

test('フリーのアプリ行にある 2 AZ の ALB は、切り替え後も動かず用途の違反を示す', async ({
  page,
}) => {
  await page.goto(offline);
  await page.getByRole('button', { name: 'フリー', exact: true }).click();
  await place(page, 'ALB', 'アプリ・AZ aに置く');
  await page.getByRole('button', { name: '2 つの AZ', exact: true }).click();
  const before = await page
    .locator('.node-box')
    .evaluate((box) => ['x', 'y', 'width', 'height'].map((key) => box.getAttribute(key)));
  await page.getByRole('button', { name: 'Well-Architected', exact: true }).click();
  expect(
    await page
      .locator('.node-box')
      .evaluate((box) => ['x', 'y', 'width', 'height'].map((key) => box.getAttribute(key))),
  ).toEqual(before);
  await expect(page.locator('.issue')).toHaveCount(1);
  await expect(page.locator('#board-checks')).toContainText('4 項目だけ');
  await page.getByRole('button', { name: '公開の段に移す', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '図から分かる違反はありません', exact: true }),
  ).toBeVisible();
});

test('拒否した SG のチェックを戻し、再描画でも書きかけの名前と例外理由を保持する', async ({
  page,
}) => {
  const b = addBoardNode(emptyAWSBoard(), 'ecs', 'application', 'a');
  b.diagram.resources.push({
    id: 'sg5',
    type: 'sg',
    label: '比較用',
    parentId: 'vpc',
    attributes: { members: [] },
  });
  await page.goto(offline);
  await page.locator('#board-open').setInputFiles({
    name: 'groups.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAWSBoard(b)),
  });
  await select(page, 'ecs1');
  for (const name of ['入口', 'アプリ', 'DB', '監視'])
    await page.getByLabel(name, { exact: true }).check();
  await page.getByRole('textbox', { name: '部品名', exact: true }).fill('書きかけの名前');
  await page.getByRole('button', { name: '理由を残して例外にする', exact: true }).click();
  await page.getByRole('textbox', { name: '例外にする理由', exact: true }).fill('書きかけの理由');
  await page.getByLabel('比較用', { exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('4 つまで');
  await expect(page.getByLabel('比較用', { exact: true })).not.toBeChecked();
  await expect(page.getByRole('textbox', { name: '部品名', exact: true })).toHaveValue(
    '書きかけの名前',
  );
  await expect(page.getByRole('textbox', { name: '例外にする理由', exact: true })).toHaveValue(
    '書きかけの理由',
  );
  await page.getByLabel('監視', { exact: true }).uncheck();
  await expect(page.getByRole('textbox', { name: '例外にする理由', exact: true })).toHaveValue(
    '書きかけの理由',
  );
  await page.getByLabel('比較用', { exact: true }).check();
  await expect(page.getByLabel('比較用', { exact: true })).toBeChecked();
  await expect(page.getByRole('alert')).toBeEmpty();
});

test('高さに収まらない行への移動を拒否し、用途の選択欄も元に戻す', async ({ page }) => {
  let b = emptyAWSBoard();
  b.mode = 'free';
  for (let i = 0; i < 196; i++)
    b = addBoardNode(b, 'ecs', i < 100 ? 'public' : 'application', i % 2 ? 'c' : 'a');
  b = moveBoardNode(b, 'ecs1', 'application', 'a');
  await page.goto(offline);
  await page.locator('#board-open').setInputFiles({
    name: 'height.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAWSBoard(b)),
  });
  await select(page, 'ecs3');
  await page
    .getByRole('combobox', { name: 'サブネットの用途', exact: true })
    .selectOption('application');
  await expect(page.getByRole('alert')).toContainText('高さ');
  await expect(page.getByRole('combobox', { name: 'サブネットの用途', exact: true })).toHaveValue(
    'public',
  );
  await expect(page.locator('.board-node')).toHaveCount(196);
});

test('連続してファイルを選ぶと、完了順にかかわらず最後に選んだ設計を開く', async ({ page }) => {
  for (const order of [
    ['A.json', 'B.json'],
    ['B.json', 'A.json'],
  ]) {
    await page.goto(offline);
    await page.evaluate(() => {
      const pending: Record<string, (text: string) => void> = {};
      Object.assign(window, { boardReads: pending });
      File.prototype.text = function () {
        return new Promise<string>((resolve) => {
          pending[this.name] = resolve;
        });
      };
    });
    for (const name of ['A.json', 'B.json'])
      await page
        .locator('#board-open')
        .setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from('{}') });
    for (const name of order) {
      const b = addBoardNode(
        emptyAWSBoard(),
        name === 'A.json' ? 'ecs' : 'rds',
        name === 'A.json' ? 'application' : 'data',
        'a',
      );
      await page.evaluate(
        ({ name, text }) => {
          (window as unknown as { boardReads: Record<string, (text: string) => void> }).boardReads[
            name
          ](text);
        },
        { name, text: writeAWSBoard(b) },
      );
    }
    await expect(page.locator('[data-action="node:rds1"]')).toHaveCount(1);
    await expect(page.locator('[data-action="node:ecs1"]')).toHaveCount(0);
    await expect(page.getByRole('alert')).toBeEmpty();
  }
});
