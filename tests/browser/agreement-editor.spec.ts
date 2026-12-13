import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  addAgreementStep,
  emptyAgreement,
  readAgreementDraft,
  writeAgreementDraft,
  agreementDraftMaxBytes,
} from '../../src/core/agreement-editor.js';

const offline = new URL('../../artifacts/agreement/editor.html', import.meta.url).href;

test('上限近くの設計を再び開けない大きさへ編集せず、保存した内容を復元できる', async ({ page }) => {
  const agreement = addAgreementStep(emptyAgreement(), {
    source: 'API',
    target: '記録',
    action: '保存する',
    perspective: 'process',
    intent: 'allow',
    tentative: true,
  });
  const note = { key: 'notes', state: 'confirmed' as const, value: '' };
  agreement.components[0].facts.push(note);
  const overhead = Buffer.byteLength(writeAgreementDraft(agreement));
  note.value = 'x'.repeat(agreementDraftMaxBytes - overhead - 10);
  await page.goto(offline);
  await page.locator('#open').setInputFiles({
    name: 'near-limit.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAgreementDraft(agreement)),
  });
  await expect(page.locator('.step-list li')).toHaveCount(1);
  await page.locator('#design-method').selectOption('questions');
  await expect(page.locator('#editor-error')).toContainText('2 MB 以下');
  await expect(page.locator('#design-method')).toHaveValue('flow');
  await expect(page.locator('.step-list li')).toHaveCount(1);
  await page.getByText('書いた流れと部品を見直す', { exact: true }).click();
  await page.getByLabel('APIの区画名', { exact: true }).fill('新しい区画名'.repeat(10));
  await page.getByLabel('APIの区画の状態', { exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('2 MB 以下');
  await expect(page.getByLabel('APIの区画名', { exact: true })).toHaveValue('検討中の区画');
  const downloadEvent = page.waitForEvent('download');
  await page.locator('.file-menu > summary').click();
  await page.getByRole('button', { name: 'ファイルに保存' }).click();
  const download = await downloadEvent;
  const saved = await readFile((await download.path())!, 'utf8');
  expect(Buffer.byteLength(saved)).toBeLessThanOrEqual(agreementDraftMaxBytes);
  expect(readAgreementDraft(saved)).toEqual(agreement);
  await page.getByRole('button', { name: '変更を取り消す' }).click();
  await expect(page.getByText('まずは、ひとつの流れから。')).toBeVisible();
});

test('追加ボタンは明色と暗色のどちらでも文字のコントラストを保つ', async ({ page }) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto(offline);
    const colors = await page
      .getByRole('button', { name: '流れを追加', exact: true })
      .evaluate((button) => {
        const style = getComputedStyle(button);
        return [style.color, style.backgroundColor];
      });
    const luminance = (color: string) => {
      const channels = color
        .match(/\d+/g)!
        .slice(0, 3)
        .map(Number)
        .map((value) => {
          const channel = value / 255;
          return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        });
      return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    };
    const [a, b] = colors.map(luminance);
    expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(4.5);
    if (colorScheme === 'dark') {
      await add(page, rows[0]);
      await page.screenshot({
        path: 'artifacts/agreement/screenshots/editor-dark.png',
        fullPage: true,
      });
    }
  }
});
const rows = [
  ['利用者', '受付 API', '申し込む'],
  ['受付 API', '記録', '保存する'],
  ['受付 API', '通知', '通知する'],
  ['通知', '利用者', '知らせる'],
  ['受付 API', '利用者', '結果を返す'],
];
async function add(page: Page, row: string[]) {
  await page.getByRole('combobox', { name: '誰が', exact: true }).fill(row[0]);
  await page.getByRole('combobox', { name: '誰に', exact: true }).fill(row[1]);
  await page.getByRole('textbox', { name: '何をする', exact: true }).fill(row[2]);
  await page.getByRole('button', { name: '流れを追加', exact: true }).click();
}

for (const width of [1280, 375]) {
  test(`白紙から5件・分岐・取り消し・仮と確定・保存復元・再生 (${width}px)`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 720 });
    await page.goto(offline);
    await expect(page.getByText('まずは、ひとつの流れから。')).toBeVisible();
    for (const row of rows) await add(page, row);
    await expect(page.locator('.node')).toHaveCount(4);
    await expect(page.locator('.step-list > li')).toHaveCount(5);
    for (const [i, row] of rows.entries())
      await expect(page.locator('.step-list > li').nth(i)).toContainText(row[2]);
    await page.getByRole('button', { name: '変更を取り消す' }).click();
    await expect(page.locator('.step-list > li')).toHaveCount(4);
    await add(page, rows[4]);
    await page.getByText('書いた流れと部品を見直す', { exact: true }).click();
    await page.getByLabel('1. 申し込むの状態', { exact: true }).selectOption('confirmed');
    await expect(page.locator('.step-list > li').first()).not.toHaveClass(/tentative/);
    await expect(page.locator('.node.tentative')).toHaveCount(4);
    await page.getByLabel('受付 APIの区画名', { exact: true }).fill('受付の区画');
    await page.getByLabel('受付 APIの区画の状態', { exact: true }).click();
    await expect(page.getByLabel('受付 APIの区画の状態', { exact: true })).toBeFocused();
    await page.getByLabel('受付 APIの区画の状態', { exact: true }).selectOption('confirmed');
    await expect(page.locator('.node.tentative')).toHaveCount(3);
    await expect(page.locator('#remaining')).toContainText('仮 7 件');
    const downloadEvent = page.waitForEvent('download');
    await page.locator('.file-menu > summary').click();
    await page.getByRole('button', { name: 'ファイルに保存' }).click();
    const download = await downloadEvent;
    const destination = testInfo.outputPath('saved-design.json');
    await download.saveAs(destination);
    const saved = readAgreementDraft(await readFile(destination, 'utf8'));
    expect(saved.components).toHaveLength(4);
    expect(saved.flows[0].chapters[0].steps.map((s) => s.action)).toEqual(
      rows.map((row) => row[2]),
    );
    expect(
      saved.flows[0].chapters[0].steps[0].facts.find((f) => f.key === 'permission')?.state,
    ).toBe('undecided');
    await page.reload();
    await expect(page.getByText('まずは、ひとつの流れから。')).toBeVisible();
    await page.locator('#open').setInputFiles(destination);
    await expect(page.locator('.step-list > li')).toHaveCount(5);
    await expect(page.locator('.step-list > li').first()).not.toHaveClass(/tentative/);
    await expect(page.locator('.node.tentative')).toHaveCount(3);
    await expect(page.locator('#remaining')).toContainText('仮 7 件');
    await page.getByRole('button', { name: '次のステップ', exact: true }).click();
    await expect(page.locator('.caption h2')).toContainText('申し込む');
    await expect(page.locator('.flow-dot')).toHaveCount(1);
    await page.locator('.step-list > li').nth(2).click();
    await expect(page.locator('.caption h2')).toContainText('通知する');
    await page.getByRole('button', { name: '再生', exact: true }).click();
    await expect(page.getByRole('button', { name: '一時停止', exact: true })).toBeVisible();
    await page.mouse.move(0, 0);
    await page.locator('.canvas').focus();
    await expect(page.locator('.caption h2')).toContainText('結果を返す', { timeout: 6000 });
    await expect(page.getByRole('button', { name: '再生', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `artifacts/agreement/screenshots/editor-${width}.png`,
      fullPage: true,
    });
    await page.getByRole('button', { name: '変更を取り消す' }).click();
    await expect(page.getByText('まずは、ひとつの流れから。')).toBeVisible();
  });
}

test('4観点の入力を既存ビューで選択し、通信を止める意図と未定を保つ', async ({ page }) => {
  await page.goto(offline);
  for (const [perspective, label] of [
    ['process', '処理の流れ'],
    ['network', 'ネットワーク'],
    ['authentication', '認証'],
    ['security', 'セキュリティ'],
  ]) {
    await page.getByRole('combobox', { name: '観点', exact: true }).selectOption(perspective);
    if (perspective === 'security')
      await page.getByRole('combobox', { name: '通信の意図', exact: true }).selectOption('block');
    await add(page, ['受付 API', '記録', `${label}を確認する`]);
    await expect(page.getByRole('button', { name: label, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.locator('.step-list > li')).toHaveCount(1);
    await page.getByRole('button', { name: 'くわしく', exact: true }).click();
    await page.getByRole('button', { name: '次のステップ', exact: true }).click();
    await expect(page.locator('.caption h2')).toContainText(label);
    await expect(page.locator('.caption')).toContainText('未定');
    await expect(page.locator('.node')).toHaveCount(2);
  }
  await expect(page.locator('.stop-mark')).toHaveCount(1);
  await expect(page.locator('.caption')).toContainText('止める設計');
  await expect(page.locator('body')).not.toContainText('許可済み');
});

test('壊れたファイルで図と取り消し履歴を失わず、区画を未定へ戻せる', async ({ page }) => {
  await page.goto(offline);
  await add(page, rows[0]);
  await page.locator('#open').setInputFiles({
    name: 'broken.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"format":"omnodi-agreement-1","agreement":null}'),
  });
  await expect(page.getByRole('alert')).not.toBeEmpty();
  await expect(page.locator('.step-list > li')).toHaveCount(1);
  await page.getByText('書いた流れと部品を見直す', { exact: true }).click();
  await page.getByLabel('利用者の区画の状態', { exact: true }).selectOption('undecided');
  await expect(page.getByLabel('利用者の区画名', { exact: true })).toHaveValue('');
  await page.getByLabel('利用者の区画の状態', { exact: true }).selectOption('confirmed');
  await expect(page.getByRole('alert')).toContainText('区画名を入力してから確定');
  await expect(page.getByLabel('利用者の区画の状態', { exact: true })).toHaveValue('undecided');
  await page.getByRole('button', { name: '変更を取り消す' }).click();
  await expect(page.getByLabel('利用者の区画名', { exact: true })).toHaveValue('検討中の区画');
  await page.getByRole('button', { name: '変更を取り消す' }).click();
  await expect(page.getByText('まずは、ひとつの流れから。')).toBeVisible();
});

test('開発用の直接入口も白紙から同じモデルを描く', async ({ page }) => {
  await page.goto(`http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}/flow-editor.html`);
  await add(page, rows[0]);
  await expect(page.locator('.node')).toHaveCount(2);
  await expect(page.locator('.step-list li')).toContainText('申し込む');
});

test('入力後の観点・詳しさ・選択を編集で保ち、状態欄のフォーカスを失わない', async ({ page }) => {
  await page.goto(offline);
  await page.getByRole('combobox', { name: '観点', exact: true }).selectOption('network');
  await add(page, rows[0]);
  await expect(page.getByRole('button', { name: 'ネットワーク', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'くわしく', exact: true }).click();
  await page.getByRole('button', { name: '次のステップ', exact: true }).click();
  await page.getByText('書いた流れと部品を見直す', { exact: true }).click();
  const status = page.getByLabel('1. 申し込むの状態', { exact: true });
  await status.focus();
  await status.selectOption('confirmed');
  await expect(status).toBeFocused();
  await expect(page.locator('#progress')).toHaveText('1 / 1');
  await expect(page.getByRole('button', { name: 'ネットワーク', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('button', { name: 'くわしく', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('.caption h2')).toContainText('申し込む');
  await page.getByLabel('利用者の区画名', { exact: true }).fill('');
  await page.getByLabel('利用者の区画の状態', { exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('区画名を入力');
  await expect(page.getByLabel('利用者の区画名', { exact: true })).toHaveValue('検討中の区画');
  await page.getByLabel('利用者の区画名', { exact: true }).fill('利用者側の区画');
  await page.getByLabel('利用者の区画の状態', { exact: true }).click();
  await page.getByLabel('利用者の区画の状態', { exact: true }).selectOption('confirmed');
  await page.getByLabel('利用者の区画名', { exact: true }).fill('別の区画');
  await page.getByLabel('利用者の区画の状態', { exact: true }).click();
  await expect(page.getByLabel('利用者の区画の状態', { exact: true })).toHaveValue('tentative');
  await page.getByLabel('利用者の区画名', { exact: true }).fill(' 別の区画 ');
  await page.getByLabel('利用者の区画の状態', { exact: true }).click();
  await expect(page.getByLabel('利用者の区画名', { exact: true })).toHaveValue('別の区画');
});

test('外部モデルへ追記すると最後の章へ追加し、最初の章は保持する', async ({ page }) => {
  const agreement = addAgreementStep(emptyAgreement(), {
    source: 'API',
    target: '記録',
    action: '保存する',
    perspective: 'process',
    intent: 'allow',
    tentative: true,
  });
  const chapter = structuredClone(agreement.flows[0].chapters[0]);
  chapter.id = 'secondChapter';
  chapter.label = '後の章';
  chapter.steps[0].id = 'secondStep';
  agreement.flows[0].chapters.push(chapter);
  await page.goto(offline);
  await page.locator('#open').setInputFiles({
    name: 'chapters.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAgreementDraft(agreement)),
  });
  await page.getByRole('combobox', { name: '章', exact: true }).selectOption('1');
  await add(page, rows[0]);
  await expect(page.locator('#editor-error')).toBeEmpty();
  await expect(page.getByRole('combobox', { name: '章', exact: true })).toHaveValue('1');
  await expect(page.locator('.step-list li')).toHaveCount(2);
  await page.getByRole('combobox', { name: '章', exact: true }).selectOption('0');
  await expect(page.locator('.step-list li')).toHaveCount(1);
});

test('別観点の追加を取り消すと前の図へ戻り、別の設計を開くと最初から表示する', async ({ page }) => {
  await page.goto(offline);
  await add(page, rows[0]);
  await page.getByRole('combobox', { name: '観点', exact: true }).selectOption('network');
  await add(page, rows[1]);
  await expect(page.getByRole('button', { name: 'ネットワーク', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: '変更を取り消す' }).click();
  await expect(page.getByRole('button', { name: '処理の流れ', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('.step-list li')).toHaveCount(1);
  await page.getByRole('button', { name: '次のステップ', exact: true }).click();
  const network = addAgreementStep(emptyAgreement(), {
    source: 'API',
    target: '記録',
    action: '通信を検討する',
    perspective: 'network',
    intent: 'allow',
    tentative: true,
  });
  await page.locator('#open').setInputFiles({
    name: 'network.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAgreementDraft(network)),
  });
  await expect(page.getByRole('button', { name: 'ネットワーク', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('#progress')).toHaveText('0 / 1');
  await page.getByRole('button', { name: '変更を取り消す' }).click();
  await expect(page.getByRole('button', { name: '処理の流れ', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('#progress')).toHaveText('1 / 1');
});

test('外部モデルの状態なし・未定を正しく示し、確定後も保存して再び開ける', async ({ page }) => {
  let draft = addAgreementStep(emptyAgreement(), {
    source: '利用者',
    target: '受付 API',
    action: '渡す',
    perspective: 'network',
    intent: 'allow',
    tentative: true,
  });
  draft = addAgreementStep(draft, {
    source: '受付 API',
    target: '利用者',
    action: '渡す',
    perspective: 'network',
    intent: 'allow',
    tentative: true,
  });
  const steps = draft.flows[0].chapters[0].steps;
  steps[0].facts = steps[0].facts.filter((f) => f.key !== 'flowStatus');
  steps[1].facts = steps[1].facts.map((f) =>
    f.key === 'flowStatus' ? { key: 'flowStatus', state: 'undecided' } : f,
  );
  await page.goto(offline);
  await page.locator('#open').setInputFiles({
    name: 'external.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAgreementDraft(draft)),
  });
  await expect(page.getByRole('button', { name: 'ネットワーク', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('.step-list li')).toHaveCount(2);
  await page.getByText('書いた流れと部品を見直す', { exact: true }).click();
  await expect(page.getByLabel('1. 渡すの状態', { exact: true })).toHaveValue('undecided');
  await expect(page.getByLabel('2. 渡すの状態', { exact: true })).toHaveValue('undecided');
  await page.getByLabel('1. 渡すの状態', { exact: true }).selectOption('tentative');
  await page.getByLabel('2. 渡すの状態', { exact: true }).selectOption('confirmed');
  const downloadEvent = page.waitForEvent('download');
  await page.locator('.file-menu > summary').click();
  await page.getByRole('button', { name: 'ファイルに保存' }).click();
  const download = await downloadEvent;
  const saved = readAgreementDraft(await readFile((await download.path())!, 'utf8'));
  expect(saved.flows[0].chapters[0].steps[0].facts.find((f) => f.key === 'flowStatus')?.state).toBe(
    'tentative',
  );
  expect(saved.flows[0].chapters[0].steps[1].facts.find((f) => f.key === 'flowStatus')?.state).toBe(
    'confirmed',
  );
});

test('構文が壊れたファイルと2 MB超のファイルは日本語で拒否して図を維持する', async ({ page }) => {
  await page.goto(offline);
  await add(page, rows[0]);
  await page
    .locator('#open')
    .setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await expect(page.getByRole('alert')).toContainText('JSON が壊れています');
  await page.locator('#open').setInputFiles({
    name: 'large.json',
    mimeType: 'application/json',
    buffer: Buffer.alloc(2_000_001, ' '),
  });
  await expect(page.getByRole('alert')).toContainText('2 MB 以下');
  await expect(page.locator('.step-list li')).toHaveCount(1);
});
