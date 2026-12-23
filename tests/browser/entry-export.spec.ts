import { test, expect, type Page } from './fixtures';
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { agreementPerspectives } from '../../src/core/model.js';
import { parseDSL } from '../../src/core/parser.js';
import { writeAgreementDraft } from '../../src/core/agreement-editor.js';
import { serializeDSL } from '../../src/core/serialize.js';

const base = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;
const entry = 'file://' + resolve('artifacts/agreement/entry.html');
const rows = [
  ['利用者', '受付 API', '申し込む'],
  ['受付 API', '記録', '保存する'],
  ['受付 API', '通知', '通知する'],
  ['通知', '利用者', '知らせる'],
  ['受付 API', '利用者', '返す'],
];
async function add(page: Page, row: string[]) {
  await page.getByRole('combobox', { name: '誰が', exact: true }).fill(row[0]);
  await page.getByRole('combobox', { name: '誰に', exact: true }).fill(row[1]);
  await page.getByRole('textbox', { name: '何をする', exact: true }).fill(row[2]);
  await page.getByRole('button', { name: '流れを追加', exact: true }).click();
}
for (const [width, height] of [
  [1280, 720],
  [760, 900],
  [375, 812],
]) {
  test(`入口から5件作成しHTML・SVGを書き出して開く ${width}×${height}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const requests: string[] = [];
    page.on('request', (request) => {
      if (/^https?:/.test(request.url())) requests.push(request.url());
    });
    await page.goto(entry);
    await page.screenshot({
      path: `artifacts/agreement/screenshots/entry-${width}.png`,
      fullPage: true,
    });
    await page.getByRole('button', { name: '白紙から書く', exact: true }).click();
    for (const row of rows) await add(page, row);
    await expect(page.locator('.node')).toHaveCount(4);
    await expect(page.locator('.step-list > li')).toHaveCount(5);
    await page.getByRole('button', { name: '再生', exact: true }).click();
    await expect(page.locator('#progress')).toHaveText('1 / 5');
    await page.getByRole('button', { name: '一時停止', exact: true }).click();
    await page.locator('.file-menu > summary').click();
    const svgEvent = page.waitForEvent('download');
    await page.getByRole('button', { name: 'この観点・章の SVG をダウンロード' }).click();
    const svg = await svgEvent;
    const svgPath = info.outputPath('agreement.svg');
    await svg.saveAs(svgPath);
    const source = await readFile(svgPath, 'utf8');
    expect(source).toMatch(/stroke-dasharray:(?!none)[^;]+/);
    expect(source).toContain('>仮<');
    expect(source.replace('http://www.w3.org/2000/svg', '')).not.toMatch(
      /(?:https?:\/\/|<script|<foreignObject)/g,
    );
    const htmlEvent = page.waitForEvent('download');
    await page.getByRole('button', { name: 'HTML をダウンロード' }).click();
    const html = await htmlEvent;
    const htmlPath = info.outputPath('agreement.html');
    await html.saveAs(htmlPath);
    const content = await readFile(htmlPath, 'utf8');
    expect(content).toContain("connect-src 'none'");
    expect(content).not.toMatch(/<(?:script|link)[^>]+(?:src|href)=/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.goto('file://' + htmlPath);
    await expect(page.getByRole('button', { name: '説明（固定）', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByRole('button', { name: '自由に動かす', exact: true })).toHaveCount(0);
    await expect(page.locator('.node.tentative')).toHaveCount(4);
    // 埋め込みデータと画面の文は確かめ、同梱アイコンの座標を含むプログラム本体は除く。
    expect(
      await page.evaluate(() => {
        const body = document.body.cloneNode(true) as HTMLElement;
        body.querySelectorAll('script:not([type="application/json"])').forEach((s) => s.remove());
        return body.textContent;
      }),
    ).not.toMatch(/\b(?:443|5432|10\.\d+\.\d+\.\d+)\b/);
    await page.getByRole('button', { name: 'くわしく', exact: true }).click();
    await page.getByRole('button', { name: '次のステップ', exact: true }).click();
    await expect(page.locator('.caption')).toContainText('申し込む');
    await expect(page.locator('.node-badge').first()).toHaveText('仮');
    for (const label of ['ネットワーク', '認証', 'セキュリティ'])
      await expect(page.getByRole('button', { name: label, exact: true })).toBeDisabled();
    await page.getByRole('button', { name: '処理の流れ', exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(requests).toEqual([]);
    await page.screenshot({
      path: `artifacts/agreement/screenshots/share-${width}.png`,
      fullPage: true,
    });
    await page.goto('file://' + svgPath);
    await expect(page.locator('svg')).toBeVisible();
    await expect(page.locator('.node-badge').first()).toHaveText('仮');
  });
}
test('開発用入口から既存画面・AWSへ入り、今の構成探索を使える', async ({ page }) => {
  for (const choice of ['実際の構成を見る', 'そのほかの図']) {
    await page.goto(base);
    await page.getByRole('button', { name: choice, exact: true }).click();
    // 開発サーバーは約 270 件のモジュールを個別に返すため、読み込みの完了を待ってから描画を 5 秒以内で確かめる。
    await page.waitForURL(/viewer\.html$/);
    await expect(page.locator('.react-flow')).toBeVisible();
  }
  await page.goto(base);
  await page.getByRole('button', { name: 'AWS 構成図を作る', exact: true }).click();
  await expect(page).toHaveURL(/aws-board\.html$/);
  await expect(page.locator('#aws-board')).toBeVisible();
});
test('保存した設計の入口、DSL失敗時の保持、自由操作を許可する共有', async ({ page }, info) => {
  await page.goto(base);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '保存した設計を開く', exact: true }).click();
  const agreement = parseDSL(await readFile('examples/agreement-order.infra', 'utf8')).diagram!
    .agreement!;
  await (
    await chooser
  ).setFiles({
    name: 'design.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAgreementDraft(agreement)),
  });
  await expect(page.locator('.node')).not.toHaveCount(0);
  const count = await page.locator('.node').count();
  await page.getByRole('button', { name: 'DSL を編集', exact: true }).click();
  const original = await page.locator('#dsl-source').inputValue();
  await page.locator('#dsl-source').fill('diagram { broken');
  await page.getByRole('button', { name: 'DSL を反映', exact: true }).click();
  await expect(page.getByRole('alert')).not.toBeEmpty();
  await expect(page.locator('.node')).toHaveCount(count);
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await page.locator('.file-menu > summary').click();
  await page.getByRole('button', { name: 'HTML をダウンロード' }).click();
  await expect(page.getByRole('alert')).toContainText('未反映の変更');
  await page.getByRole('button', { name: 'DSL を編集', exact: true }).click();
  await expect(page.locator('#dsl-source')).toHaveValue('diagram { broken');
  await page.getByRole('button', { name: '下書きを現在の設計に戻す', exact: true }).click();
  await expect(page.locator('#dsl-source')).toHaveValue(original);
  await page.getByRole('button', { name: 'DSL を反映', exact: true }).click();
  await expect(page.locator('#editor-error')).toBeEmpty();
  await page.locator('.file-menu > summary').click();
  await page.locator('#hide-free').uncheck();
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name: 'HTML をダウンロード' }).click();
  const path = info.outputPath('free.html');
  await (await event).saveAs(path);
  await page.goto('file://' + path);
  await page.getByRole('button', { name: '自由に動かす', exact: true }).click();
  await expect(page.getByRole('button', { name: '自由に動かす', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const positions = [];
  for (const label of ['処理の流れ', 'ネットワーク', '認証', 'セキュリティ']) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await expect(page.locator('.node-badge').first()).toHaveText('仮');
    await page.getByRole('button', { name: '次のステップ', exact: true }).click();
    await expect(page.locator('.flow-dot')).toHaveCount(1);
    positions.push(
      await page
        .locator('.node rect')
        .evaluateAll((nodes) => nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')])),
    );
  }
  expect(new Set(positions.map((p) => JSON.stringify(p))).size).toBe(4);
});
test('CLIと画面で観点・章別SVG、共有HTMLの章と固定操作、旧SVGを維持する', async ({
  page,
}, info) => {
  const diagram = parseDSL(await readFile('examples/agreement-order.infra', 'utf8')).diagram!;
  const agreement = diagram.agreement!;
  const chapter = structuredClone(agreement.flows[0].chapters[0]);
  chapter.id = 'chapterExportSecond';
  chapter.label = '次の章';
  chapter.steps.forEach((step) => {
    step.id += 'Second';
  });
  agreement.flows[0].chapters.push(chapter);
  const input = info.outputPath('chapters.infra');
  await writeFile(input, serializeDSL(diagram));
  const html = info.outputPath('chapters.html');
  const model = info.outputPath('chapters.json');
  await writeFile(model, JSON.stringify(diagram));
  execFileSync(process.execPath, [
    'dist/cli.js',
    'html',
    model,
    '--style',
    'agreement',
    '--allow-free',
    'true',
    '--out',
    html,
  ]);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('file://' + html);
  await expect(page.getByRole('button', { name: '自由に動かす', exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: '章', exact: true }).selectOption('1');
  await expect(page.locator('.node')).not.toHaveCount(0);
  await page.getByRole('button', { name: 'くわしく', exact: true }).click();
  const before = await page.locator('.world').getAttribute('transform');
  const canvas = page.locator('.canvas');
  await canvas.hover();
  await page.mouse.wheel(0, -100);
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + 80, box.y + 80);
  await page.mouse.down();
  await page.mouse.move(box.x + 180, box.y + 140);
  await page.mouse.up();
  expect(await page.locator('.world').getAttribute('transform')).toBe(before);
  await page.getByRole('button', { name: '次のステップ', exact: true }).click();
  await expect(page.locator('#progress')).toContainText('1 /');
  for (const perspective of agreementPerspectives) {
    const output = info.outputPath(`${perspective}.svg`);
    execFileSync(process.execPath, [
      'dist/cli.js',
      'svg',
      input,
      '--style',
      'agreement',
      '--perspective',
      perspective,
      '--chapter',
      chapter.id,
      '--detail',
      'full',
      '--out',
      output,
    ]);
    await page.goto('file://' + output);
    await expect(page.locator('svg')).toBeVisible();
    await expect(page.locator('.node-badge').first()).toHaveText('仮');
    expect(await page.locator('svg').textContent()).not.toMatch(/\b10\.\d+\.\d+\.\d+\b/);
    if (perspective === 'network') {
      await expect(page.locator('svg')).toContainText('443');
      await expect(page.locator('svg')).toContainText('5432');
    }
  }
  await page.goto(entry);
  await page.getByRole('button', { name: '白紙から書く', exact: true }).click();
  await page.locator('#open').setInputFiles({
    name: 'chapters.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAgreementDraft(agreement)),
  });
  await page.getByRole('combobox', { name: '章', exact: true }).selectOption('1');
  await page.getByRole('button', { name: '認証', exact: true }).click();
  await page.locator('.file-menu > summary').click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'この観点・章の SVG をダウンロード' }).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe('omnodi-authentication-2.svg');
  const legacy = info.outputPath('legacy.svg');
  execFileSync(process.execPath, [
    'dist/cli.js',
    'svg',
    'examples/expressions.infra',
    '--out',
    legacy,
  ]);
  await page.goto('file://' + legacy);
  await expect(page.locator('svg')).toBeVisible();
  const legacySVG = await readFile(legacy, 'utf8');
  expect(legacySVG).not.toContain('node-badge');
  expect(createHash('sha256').update(legacySVG).digest('hex')).toBe(
    '23c946dd1f8b1f5e671426673d1eba24b78fab71a5e2c4b23a8edc642b87fef8',
  );
});
test('単一HTMLの入口からAWSと既存画面もオフラインで開く', async ({ page }) => {
  for (const choice of ['AWS 構成図を作る', '実際の構成を見る', 'そのほかの図']) {
    await page.goto(entry);
    await page.getByRole('button', { name: choice, exact: true }).click();
    const frame = page.frameLocator('iframe');
    if (choice === 'AWS 構成図を作る') await expect(frame.locator('#aws-board')).toBeVisible();
    else {
      await expect(frame.locator('.react-flow')).toBeVisible();
      await frame.getByRole('button', { name: 'ダウンロード・印刷', exact: true }).click();
      const download = page.waitForEvent('download');
      await frame.getByRole('button', { name: 'PNG をダウンロード', exact: true }).click();
      const png = await readFile((await (await download).path())!);
      expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    }
  }
});
test('共有する設計の文字を実行せず、外部リクエストも送らない', async ({ page }, info) => {
  const agreement = parseDSL(await readFile('examples/agreement-order.infra', 'utf8')).diagram!
    .agreement!;
  agreement.components[0].label = '</script><script>window.injected=true</script>';
  await page.goto(entry);
  await page.getByRole('button', { name: '白紙から書く', exact: true }).click();
  await page.locator('#open').setInputFiles({
    name: 'text.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAgreementDraft(agreement)),
  });
  await page.locator('.file-menu > summary').click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'HTML をダウンロード' }).click();
  const file = info.outputPath('text.html');
  await (await download).saveAs(file);
  const requests: string[] = [];
  page.on('request', (request) => {
    if (/^https?:/.test(request.url())) requests.push(request.url());
  });
  await page.goto('file://' + file);
  await expect(page.locator('.node-label').first()).toContainText('window.injected=true');
  expect(await page.evaluate(() => 'injected' in window)).toBe(false);
  expect(requests).toEqual([]);
});
test('DSL読み込みの重複名を拒否し、印刷と未保存の離脱を確かめる', async ({ page }) => {
  await page.goto(entry);
  await page.getByRole('button', { name: '白紙から書く', exact: true }).click();
  await add(page, rows[0]);
  const source = await readFile('examples/agreement-order.infra', 'utf8');
  await page.locator('#open').setInputFiles({
    name: 'same.infra',
    mimeType: 'text/plain',
    buffer: Buffer.from(source.replace('"注文 API" role=', '"利用者" role=')),
  });
  await expect(page.getByRole('alert')).toContainText('同じ名前');
  await expect(page.locator('.node')).toHaveCount(2);
  await page
    .locator('#open')
    .setInputFiles({ name: 'design.INFRA', mimeType: 'text/plain', buffer: Buffer.from(source) });
  await expect(page.locator('#editor-error')).toBeEmpty();
  await expect(page.locator('.node')).not.toHaveCount(2);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.editor-heading')).toBeHidden();
  await expect(page.locator('.toolbar').first()).toBeHidden();
  await expect(page.locator('#play')).toBeHidden();
  await expect(page.locator('.canvas svg')).toBeVisible();
  await page.emulateMedia({ media: 'screen' });
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('link', { name: '用途を選ぶ' }).click();
  await expect(page.locator('#flow-editor')).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('link', { name: '用途を選ぶ' }).click();
  await expect(page.getByRole('button', { name: '白紙から書く', exact: true })).toBeVisible();
});
test('配置エラーと空のSVGを正常な出力として扱わない', async ({ page }) => {
  await page.goto(base);
  const results = await page.evaluate(async () => {
    const modulePath = '/src/agreement/share.ts';
    const { standaloneSVG } = await import(modulePath);
    return ['0 0 0 0', '0 0 1160 420'].map((viewBox) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', viewBox);
      svg.innerHTML = '<title>処理の流れ</title><desc>線を配置できませんでした。</desc>';
      try {
        standaloneSVG(svg);
        return '';
      } catch (cause) {
        return (cause as Error).message;
      }
    });
  });
  expect(results).toEqual(
    Array(2).fill('図を配置できないため SVG を書き出せません。章または観点を確認してください。'),
  );
});
