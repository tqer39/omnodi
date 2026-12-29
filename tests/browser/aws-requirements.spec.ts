import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  boardIssues,
  deleteBoardEdge,
  deleteBoardNode,
  exceptBoardIssue,
  readAWSBoard,
  writeAWSBoard,
} from '../../src/core/aws-board.js';
import { generateAWSRequirements, initialAnswers } from '../../src/core/aws-requirements.js';
const offline = `file://${path.resolve('artifacts/aws-board/editor.html')}`;

test('保存ファイルの過去の記載を、現在の推奨と区別する', async ({ page }) => {
  const saved = JSON.parse(writeAWSBoard(generateAWSRequirements(initialAnswers())));
  saved.requirements.recommendation.controls = [
    { ...saved.requirements.recommendation.controls[0], action: 'MFA は不要（架空の過去の記載）' },
  ];
  await page.goto(offline);
  await page.locator('#board-open').setInputFiles({
    name: 'historical.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(saved)),
  });
  await page.getByText('答えと勧めた水準', { exact: true }).click();
  const current = page.locator('#board-saved-requirements .security-controls').first();
  await expect(current.locator('article')).toHaveCount(10);
  await expect(current).toContainText('管理者・ルートは MFA 必須');
  await expect(current).not.toContainText('MFA は不要');
  await page.getByText('保存時の対策（ファイル記載）', { exact: true }).click();
  await expect(page.locator('#board-saved-requirements')).toContainText(
    '現在の対応表による推奨は上の一覧',
  );
  await expect(page.getByText('MFA は不要（架空の過去の記載）', { exact: true })).toBeVisible();
});

for (const [width, height] of [
  [1280, 720],
  [760, 900],
  [375, 812],
]) {
  test(`古い v3 の例外だけを外し、通知と現在の違反を表示する (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    let b = generateAWSRequirements({ ...initialAnswers(), failure: 2, rto: 1 });
    const copy = b.diagram.connections.find(
      (e) => e.source === 'lockedvault1' && e.target === 'lockedvault2',
    )!;
    b = deleteBoardEdge(b, copy.id);
    b = exceptBoardIssue(
      b,
      boardIssues(b).find((i) => i.node === 'security-copy')!,
      '架空の旧版の例外',
    );
    const saved = JSON.parse(writeAWSBoard(b));
    saved.exceptions[0].placement = JSON.stringify([['rds1'], ['lockedvault1'], ['lockedvault2']]);
    await page.goto(offline);
    await page.locator('#board-open').setInputFiles({
      name: 'old-v3.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(saved)),
    });
    await expect(page.getByRole('alert')).toContainText('例外 1 件を外して開きました');
    await expect(page.locator('.board-node')).toHaveCount(17);
    await page.locator('[data-action="checks"]').click();
    await expect(page.locator('#board-checks')).toContainText(
      '別リージョンのロック予定保管庫までのバックアップ経路がありません',
    );
    await expect(page.locator('#board-checks')).toContainText('理由付きの例外 0 件');
  });
  test(`要件の入口・国内衝突・生成・編集・例外・保存再読込 (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const network: string[] = [];
    page.on('request', (request) => {
      if (/^https?:/.test(request.url())) network.push(request.url());
    });
    await page.goto(offline);
    await page.getByRole('button', { name: '要件から始める', exact: true }).click();
    await expect(page.locator('#board-requirements fieldset')).toHaveCount(6);
    await expect(page.locator('#requirement-recommendation')).toContainText(
      '侵害を前提に守る（最低水準）',
    );
    await expect(page.locator('.security-controls article')).toHaveCount(10);
    await expect(page.locator('[data-control="backup"]')).toContainText('7 日保持');
    await page
      .getByRole('group', { name: '業種・業態' })
      .getByLabel('金融・決済', { exact: true })
      .check();
    await page
      .getByRole('group', { name: 'BCP/DR で耐えたい障害' })
      .getByLabel('リージョン全体', { exact: true })
      .check();
    await page
      .getByRole('group', { name: '止まってよい時間' })
      .getByLabel('数分', { exact: true })
      .check();
    await page
      .getByRole('group', { name: '失ってよいデータ' })
      .getByLabel('数分', { exact: true })
      .check();
    await page
      .getByRole('group', { name: '扱うデータ' })
      .getByLabel('個人情報', { exact: true })
      .check();
    await page
      .getByRole('group', { name: 'データを国内だけに置く決まり' })
      .getByLabel('ある', { exact: true })
      .check();
    await expect(page.getByRole('button', { name: 'この水準で構成図を作る' })).toBeDisabled();
    await page.getByLabel('対象国', { exact: true }).fill('ニュージーランド');
    await expect(page.locator('#requirement-recommendation')).toContainText('衝突');
    await expect(page.getByRole('button', { name: 'この水準で構成図を作る' })).toBeDisabled();
    await page.getByLabel('対象国', { exact: true }).fill('日本');
    await expect(page.locator('#requirement-recommendation')).toContainText('ウォームスタンバイ');
    await expect(page.locator('#requirement-recommendation')).toContainText('各 3 AZ');
    await expect(page.locator('[data-control="backup"]')).toContainText('35 日保持');
    await expect(page.locator('[data-control="rotation"]')).toContainText('7 日ごと');
    for (const article of await page.locator('.security-controls article').all()) {
      expect(await article.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    const regionReason = page.locator('#requirement-recommendation > p').first();
    await expect(regionReason).toContainText('リージョン全体');
    await expect(regionReason).not.toContainText('AZ');
    const lastQuestion = page.locator('#board-requirements fieldset').last();
    const heading = await lastQuestion.locator('legend').boundingBox();
    const options = await lastQuestion.locator('.requirement-options').boundingBox();
    expect(heading!.y + heading!.height).toBeLessThanOrEqual(options!.y);
    expect(await lastQuestion.evaluate((element) => getComputedStyle(element).borderTopWidth)).toBe(
      '0px',
    );
    const questionBounds = await lastQuestion.boundingBox();
    expect(heading!.x + heading!.width).toBeLessThanOrEqual(
      questionBounds!.x + questionBounds!.width,
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `artifacts/aws-board/screenshots/requirements-${width}.png`,
      fullPage: true,
    });
    await page.getByRole('button', { name: 'この水準で構成図を作る' }).click();
    await expect(page.getByRole('alert')).toBeEmpty();
    await expect(page.locator('.region-frame')).toHaveCount(2);
    await expect(page.locator('.board-node')).toHaveCount(17);
    await expect(page.locator('[data-action="node:waf1"]')).toBeAttached();
    await expect(page.locator('[data-action="node:lockedvault2"]')).toBeAttached();
    await expect(page.locator('.board-edge.replication')).toHaveCount(3);
    await page.getByRole('button', { name: '要件から始める', exact: true }).click();
    await page.getByRole('button', { name: '図に戻る', exact: true }).click();
    await expect(page.locator('.board-node')).toHaveCount(17);
    await page.locator('[data-action="node:ecs2"]').click();
    await page.locator('#board-state').selectOption('stopped');
    await page.locator('[data-action="checks"]').click();
    await expect(page.locator('#board-checks')).toContainText('少数で稼働');
    await page
      .locator('#board-checks')
      .getByRole('button', { name: '理由を残して例外にする' })
      .first()
      .click();
    await page.getByLabel('例外にする理由').fill('架空の設計で復旧方針を検討中');
    await page.getByRole('button', { name: '理由を保存して例外にする' }).click();
    await expect(page.locator('#board-checks')).toContainText('理由付きの例外 1 件');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'ファイルに保存', exact: true }).click();
    const buffer = await readFile((await (await download).path())!);
    const saved = readAWSBoard(buffer.toString());
    expect(saved.requirements!.answers.country).toBe('日本');
    expect(saved.exceptions).toHaveLength(1);
    await page.reload();
    await page.getByRole('button', { name: '要件から始める', exact: true }).click();
    await page
      .locator('#board-open')
      .setInputFiles({ name: 'restored.json', mimeType: 'application/json', buffer });
    await expect(page.locator('#board-requirements')).toBeHidden();
    await expect(page.locator('.board-node')).toHaveCount(17);
    await page.locator('[data-action="checks"]').click();
    await expect(page.locator('#board-checks')).toContainText('理由付きの例外 1 件');
    await expect(page.locator('#board-checks')).toContainText('セキュリティ成熟度');
    await page.getByRole('button', { name: '例外を取り消す', exact: true }).click();
    await expect(page.locator('#board-checks .issue')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.screenshot({
      path: `artifacts/aws-board/screenshots/requirements-${width}-generated.png`,
      fullPage: true,
    });
    expect(network).toEqual([]);
  });
}

for (const [width, height] of [
  [1280, 720],
  [760, 900],
  [375, 812],
]) {
  test(`社内の最低水準・WAF 削除の点検・例外・保存再読込 (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(offline);
    await page.getByRole('button', { name: '要件から始める', exact: true }).click();
    await expect(page.locator('[data-control="authentication"]')).toContainText('社内 IdP');
    await expect(page.locator('[data-control="immutable"]')).toContainText(
      'コンプライアンスモード',
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.getByRole('button', { name: 'この水準で構成図を作る' }).click();
    await expect(page.getByRole('alert')).toBeEmpty();
    await expect(page.locator('[data-action="checks"]')).toContainText('違反 0 件');
    await page.locator('[data-action="node:waf1"]').click();
    await page.getByRole('button', { name: '部品を消す', exact: true }).click();
    await page.locator('[data-action="checks"]').click();
    await expect(page.locator('#board-checks')).toContainText('WAF の関連付けがありません');
    await expect(page.locator('#board-checks')).toContainText('直し方');
    await expect(page.locator('#board-checks')).toContainText('図からは点検していない項目');
    await page.getByRole('button', { name: '理由を残して例外にする', exact: true }).click();
    await page.getByLabel('例外にする理由').fill('架空の比較：入口の保護方法を確認する');
    await page.getByRole('button', { name: '理由を保存して例外にする' }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'ファイルに保存', exact: true }).click();
    const buffer = await readFile((await (await download).path())!);
    const saved = JSON.parse(buffer.toString());
    expect(saved.format).toBe('omnodi-aws-board-3');
    expect(saved.requirements.recommendation.controls).toHaveLength(10);
    expect(saved.exceptions[0].rule).toBe('security-waf');
    await page.reload();
    await page
      .locator('#board-open')
      .setInputFiles({ name: 'security.json', mimeType: 'application/json', buffer });
    await page.locator('[data-action="checks"]').click();
    await expect(page.locator('#board-checks')).toContainText('理由付きの例外 1 件');
    await expect(page.locator('.exception strong')).toContainText('WAF の関連付け');
    await page.getByRole('button', { name: '例外を取り消す' }).click();
    await expect(page.locator('#board-checks')).toContainText('WAF の関連付けがありません');
    await page.screenshot({
      path: `artifacts/aws-board/screenshots/security-checks-${width}.png`,
      fullPage: true,
    });
    await page.getByText('セキュリティ対策の部品', { exact: true }).click();
    await page.getByRole('button', { name: 'WAF', exact: true }).click();
    await page
      .locator('[data-action="place:service"][data-region="region"]')
      .click({ position: { x: 4, y: 4 } });
    await page.getByRole('button', { name: 'つなぐ', exact: true }).click();
    await page.locator('[data-action="node:alb1"]').click();
    await page.locator('[data-action="checks"]').click();
    await expect(page.locator('[data-action="checks"]')).toContainText('違反 0 件');
  });
  test(`v2 からの推奨移行を知らせ、補完せず対策の不足を点検する (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    let b = generateAWSRequirements(initialAnswers());
    for (const id of ['waf1', 'kms1', 'secrets1', 'lockedvault1']) b = deleteBoardNode(b, id);
    const old = JSON.parse(writeAWSBoard(b));
    old.format = 'omnodi-aws-board-2';
    delete old.inspection;
    delete old.requirements.recommendation.controls;
    await page.goto(offline);
    await page.locator('#board-open').setInputFiles({
      name: 'old-v2.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(old)),
    });
    await expect(page.getByRole('alert')).toContainText('新しい推奨へ移行');
    await expect(page.locator('.board-node')).toHaveCount(6);
    await page.locator('[data-action="checks"]').click();
    await expect(page.locator('#board-checks')).toContainText('WAF の関連付けがありません');
    await expect(page.locator('#board-checks')).toContainText(
      'バックアップの保管先への線がありません',
    );
  });
}

for (const [width, height] of [
  [1280, 720],
  [760, 900],
  [375, 812],
]) {
  test(`未反映の 6 問を往復で保ち、設計の読み込み・白紙・取消で回答を切り替える (${width})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto(offline);
    const enter = () => page.getByRole('button', { name: '要件から始める', exact: true }).click();
    const answer = (key: string, value: number) =>
      page.locator(`input[name="req-${key}"][value="${value}"]`);
    await enter();
    await answer('industry', 3).check();
    await page.getByRole('button', { name: '図に戻る', exact: true }).click();
    await enter();
    await expect(answer('industry', 3)).toBeChecked();
    const saved = generateAWSRequirements({
      ...initialAnswers(),
      industry: 2,
      domestic: 0,
      country: '日本',
    });
    const open = () =>
      page.locator('#board-open').setInputFiles({
        name: 'original.json',
        mimeType: 'application/json',
        buffer: Buffer.from(writeAWSBoard(saved)),
      });
    await open();
    await expect(page.locator('#board-requirements')).toBeHidden();
    await enter();
    await expect(answer('industry', 2)).toBeChecked();
    await expect(page.getByLabel('対象国', { exact: true })).toHaveValue('日本');
    const draft = { industry: 1, failure: 2, rto: 2, rpo: 2, data: 2, domestic: 0 };
    for (const [key, value] of Object.entries(draft)) await answer(key, value).check();
    await page.getByLabel('対象国', { exact: true }).fill('ニュージーランド');
    await page.getByRole('button', { name: '図に戻る', exact: true }).click();
    await expect(page.locator('.region-frame')).toHaveCount(1);
    await enter();
    for (const [key, value] of Object.entries(draft))
      await expect(answer(key, value)).toBeChecked();
    await expect(page.getByLabel('対象国', { exact: true })).toHaveValue('ニュージーランド');
    await expect(page.locator('#requirement-recommendation')).toContainText('衝突');
    await expect(page.getByRole('button', { name: 'この水準で構成図を作る' })).toBeDisabled();
    await open();
    await expect(page.locator('#board-requirements')).toBeHidden();
    await enter();
    await expect(answer('industry', 2)).toBeChecked();
    await expect(page.getByLabel('対象国', { exact: true })).toHaveValue('日本');
    await page.getByRole('button', { name: '白紙から作る', exact: true }).click();
    await enter();
    await expect(answer('industry', 0)).toBeChecked();
    await expect(answer('domestic', 2)).toBeChecked();
    await page.getByRole('button', { name: '図に戻る', exact: true }).click();
    await page.getByRole('button', { name: '変更を取り消す', exact: true }).click();
    await enter();
    await expect(answer('industry', 2)).toBeChecked();
    await expect(page.getByLabel('対象国', { exact: true })).toHaveValue('日本');
  });
}
