import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { compareAgreements } from '../../src/core/agreement-compare.js';
import { compareStatusLabels } from '../../src/core/comparison.js';
import { parseDSL } from '../../src/core/parser.js';

const offline = new URL('../../artifacts/agreement/editor.html', import.meta.url).href;
const plans = readFileSync(new URL('../fixtures/agreement-plans.infra', import.meta.url), 'utf8');
const infra = (name: string, text = plans) => ({
  name,
  mimeType: 'text/plain',
  buffer: Buffer.from(text),
});
const figure = (page: Page, side: string) => page.locator(`[data-side="${side}"]`);
const undo = (page: Page) => page.getByRole('button', { name: '変更を取り消す' });
const status = (page: Page) => page.locator('#editor-status');
const chapter = (page: Page) => page.getByRole('combobox', { name: '章', exact: true });
async function openPlans(page: Page): Promise<void> {
  await page.goto(offline);
  await page.locator('#open').setInputFiles(infra('plans.infra'));
  await expect(status(page)).toContainText('開きました');
}
async function compareChapters(page: Page): Promise<void> {
  await openPlans(page);
  await page.getByRole('button', { name: '章を比べる' }).click();
  await page.getByRole('button', { name: /^ネットワーク（/ }).click();
}
async function chooseFiles(page: Page): Promise<void> {
  await page.locator('.file-menu > summary').click();
  await page.getByRole('button', { name: '別の設計と比べる' }).click();
}

test('章を 2 つ選び、compare と同じ判定を表と左右の図に出す', async ({ page }) => {
  await compareChapters(page);
  const agreement = parseDSL(plans).diagram!.agreement!;
  const [before, after] = agreement.flows.map((f) => ({ agreement, chapter: f.chapters[0] }));
  const expected = compareAgreements(before, after, 'network');
  for (const item of [...expected.items, ...expected.stops!]) {
    const row = page.locator(`[data-item="${item.id}"]`);
    await expect(row.locator('.compare-status')).toHaveText(compareStatusLabels[item.status]);
    await expect(row.locator('td').nth(0)).toHaveText(item.before);
    await expect(row.locator('td').nth(1)).toHaveText(item.after);
  }
  await expect(page.locator('.compare-change')).toHaveCount(expected.changes.length);
  await expect(page.locator('.compare-result')).not.toContainText('違反');
  // 変更の種類は、色のほかに文字と枠の線の種類で分かる。
  await expect(figure(page, 'before').locator('[data-mark="api"]')).toHaveClass(/change-remove/);
  await expect(figure(page, 'before').locator('[data-point="api"]')).toContainText(
    '−削除・▲ 止まると全体停止',
  );
  await expect(figure(page, 'after').locator('[data-point="apiA"]')).toContainText('＋追加');
  await expect(figure(page, 'after').locator('.mark-frame')).toHaveCount(2);
  const dash = (side: string) =>
    figure(page, side)
      .locator('.change-box')
      .first()
      .evaluate((e) => getComputedStyle(e).strokeDasharray);
  expect(await dash('before')).not.toBe('none');
  expect(await dash('after')).toBe('none');
  // 2 つの図の矢印などの定義が混ざらない。
  const ids = await page
    .locator('#agreement-comparison [id]')
    .evaluateAll((all) => all.map((e) => e.id));
  expect(new Set(ids).size).toBe(ids.length);
});

test('部品名のない注記は、ほかの注記に押し出されず部品の隣に付く', async ({ page }) => {
  const order = readFileSync('examples/agreement-order.infra', 'utf8');
  await page.goto(offline);
  await chooseFiles(page);
  await page.locator('#compare-before').setInputFiles(infra('before.infra', order));
  await page
    .locator('#compare-after')
    .setInputFiles(infra('after.infra', order.replace(/(component \w+ ")([^"]*)"/g, '$1$2改"')));
  await page.getByRole('button', { name: /^処理の流れ（/ }).click();
  const unnamed = await page.locator('[data-point]').evaluateAll((notes) =>
    notes
      .filter((note) => !note.querySelector('text')!.textContent!.includes('：'))
      .map((note) => {
        const id = (note as SVGElement).dataset.point;
        const part = note
          .closest('.compare-figure')!
          .querySelector<SVGGraphicsElement>(`[data-component="${id}"] > rect`)!
          .getBBox();
        const box = note.querySelector('rect')!.getBBox();
        const across = Math.max(part.x - box.x - box.width, box.x - part.x - part.width);
        const down = Math.max(part.y - box.y - box.height, box.y - part.y - part.height);
        return across <= 0 && down <= 20;
      }),
  );
  expect(unnamed.length).toBeGreaterThan(0);
  expect(unnamed).not.toContain(false);
});

test('ネットワークのほかの観点では、手順と部品の違いだけを出す', async ({ page }) => {
  await compareChapters(page);
  await page.getByRole('button', { name: /^処理の流れ（/ }).click();
  await expect(page.locator('.compare-item')).toHaveCount(0);
  await expect(page.locator('#compare-scenario')).toHaveCount(0);
  await expect(page.locator('.compare-figures')).not.toContainText('▲');
  await expect(figure(page, 'after').locator('[data-point="mail"]')).toContainText('＋追加');
  await expect(page.getByRole('button', { name: /^認証（/ })).toBeDisabled();
  await page.getByRole('button', { name: /^セキュリティ（/ }).click();
  await expect(page.locator('.compare-changes')).toContainText('図の違いはありません');
});

for (const [width, height] of [
  [1280, 900],
  [400, 800],
])
  test(`幅 ${width}px で、変えた場所と止まる部品へ両方の図が動き、文字が 14px 以上になる`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await compareChapters(page);
    // 上から線が入る部品でも、▲ の注記は部品の上に付ける。離れたときだけ付く部品名はない。
    for (const side of ['before', 'after']) {
      const note = figure(page, side).locator('[data-point="records"]');
      expect((await note.locator('text').textContent())!.replace(/\s/g, '')).toBe(
        '▲止まると全体停止',
      );
      const [label, part] = await Promise.all([
        note.locator('rect').boundingBox(),
        figure(page, side).locator('[data-component="records"] > rect').first().boundingBox(),
      ]);
      expect(label!.x).toBeGreaterThanOrEqual(part!.x - 8);
      expect(label!.x + label!.width).toBeLessThanOrEqual(part!.x + part!.width + 8);
      const gap = part!.y - (label!.y + label!.height);
      expect(gap).toBeGreaterThanOrEqual(16);
      expect(gap).toBeLessThanOrEqual(20);
    }
    const visible = (side: string, selector: string) =>
      figure(page, side).evaluate((section, target) => {
        const area = section.querySelector('.compare-scroll')!.getBoundingClientRect();
        return [...section.querySelectorAll(target)]
          .filter((e) => {
            const box = e.getBoundingClientRect();
            return (
              box.left >= area.left - 1 &&
              box.right <= area.right + 1 &&
              box.top >= area.top - 1 &&
              box.bottom <= area.bottom + 1
            );
          })
          .map((e) => e.textContent);
      }, selector);
    await page.getByRole('button', { name: '＋追加 部品：予約 API B' }).click();
    expect(await visible('after', '[data-component="apiB"] .node-label')).toHaveLength(1);
    await expect(figure(page, 'before').locator('.compare-figure-notes')).toContainText(
      '修正前の図にない',
    );
    expect(await visible('before', '.node-label')).not.toEqual([]);
    await page.getByRole('button', { name: /^変更 手順/ }).click();
    for (const side of ['before', 'after']) {
      await expect(figure(page, side).locator('.edge.compare-selected')).toHaveCount(1);
      expect(await visible(side, '.edge.compare-selected .step-badge')).toHaveLength(1);
    }
    await page.locator('#compare-scenario').selectOption('part:records');
    for (const side of ['before', 'after']) {
      expect(await visible(side, '[data-component="records"] .node-label')).toHaveLength(1);
      await expect(figure(page, side).locator('[data-point="records"]')).toContainText('×止まる');
    }
    // 片方の図にない部品を「問題なく続く」としない。
    await page.locator('#compare-scenario').selectOption('part:apiA');
    await expect(page.locator('.compare-outcome')).toContainText('修正前 修正前の図にない');
    const small = await page.locator('#agreement-comparison').evaluate((root) =>
      [...root.querySelectorAll<Element>('*')]
        .filter((e) =>
          [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim()),
        )
        .filter((e) => !['title', 'desc'].includes(e.tagName.toLowerCase()))
        .filter((e) => {
          const scale = e instanceof SVGGraphicsElement ? (e.getScreenCTM()?.a ?? 1) : 1;
          return parseFloat(getComputedStyle(e).fontSize) * scale < 13.99;
        })
        .map((e) => e.outerHTML.slice(0, 80)),
    );
    expect(small).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(0);
    if (width > 700) {
      await expect(figure(page, 'before')).toBeVisible();
      await expect(figure(page, 'after')).toBeVisible();
      return;
    }
    const columns = await page
      .locator('.compare-table [role="columnheader"]')
      .evaluateAll((all) =>
        all.filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.textContent),
      );
    expect(columns).toEqual(['修正前', '修正後']);
    for (const [name, shown, hidden] of [
      ['修正前', 'before', 'after'],
      ['修正後', 'after', 'before'],
    ]) {
      await page.locator('.compare-switch').getByRole('button', { name }).click();
      await expect(figure(page, shown)).toBeVisible();
      await expect(figure(page, hidden)).toBeHidden();
    }
  });

test('別のファイルと比べ、修正後を編集で開いても、元の設計へ戻せる', async ({ page }) => {
  await openPlans(page);
  await chapter(page).selectOption('1');
  await chooseFiles(page);
  await expect(page.getByRole('button', { name: '修正後を編集' })).toBeDisabled();
  const renamed = plans.replace('component records "予約の記録"', 'component records "予約の台帳"');
  await page.locator('#compare-before').setInputFiles(infra('before.infra', renamed));
  // 同じ ID の章を選ぶ。
  await expect(page.locator('#compare-before-chapter')).toHaveValue('after');
  await expect(page.locator('.compare-changes')).toContainText('名前 予約の台帳 → 予約の記録');
  // 読めないファイルでは、選んであった設計を残して理由を出す。
  await page.locator('#compare-before').setInputFiles(infra('broken.infra', 'diagram {'));
  await expect(page.getByRole('alert').filter({ hasText: 'broken.infra' })).toBeVisible();
  await expect(page.locator('.compare-changes')).toContainText('名前 予約の台帳 → 予約の記録');
  await page.locator('#compare-after').setInputFiles(infra('other.infra', renamed));
  await expect(page.locator('.compare-changes')).toContainText('図の違いはありません');
  await page.getByRole('button', { name: '修正後を編集' }).click();
  await expect(status(page)).toContainText('other.infra');
  await expect(page.getByRole('button', { name: '章を比べる' })).toBeFocused();
  await expect(chapter(page)).toHaveValue('1');
  await expect(page.locator('#agreement-root')).toContainText('予約の台帳');
  await undo(page).click();
  await expect(page.locator('#agreement-root')).not.toContainText('予約の台帳');
  await expect(chapter(page)).toHaveValue('1');
});

test('同じ設計の章を比べて戻ると、手順の位置と書きかけの入力が残る', async ({ page }) => {
  await openPlans(page);
  await page.getByRole('button', { name: '次のステップ' }).click();
  await page.locator('[name=action]').first().fill('架空の書きかけ');
  await page.getByRole('button', { name: '再生', exact: true }).click();
  await page.getByRole('button', { name: '章を比べる' }).click();
  await expect(page.locator('#flow-form')).toBeHidden();
  await page.getByRole('button', { name: '編集画面に戻る' }).click();
  // 比べている間は再生しない。
  await expect(page.locator('#play')).toHaveText('再生');
  await expect(page.locator('#progress')).toHaveText('2 / 3');
  await expect(page.locator('[name=action]').first()).toHaveValue('架空の書きかけ');
  await expect(page.getByRole('button', { name: '章を比べる' })).toBeFocused();
  await page.getByRole('button', { name: '章を比べる' }).click();
  await page.getByRole('button', { name: /^ネットワーク（/ }).click();
  await page.getByRole('button', { name: '修正後を編集' }).click();
  // 設計は変わっていないので、開き直しただけの履歴は足さない。
  await expect(chapter(page)).toHaveValue('1');
  await expect(page.locator('#perspectives [data-value="network"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await undo(page).click();
  await expect(page.locator('#agreement-root')).toContainText('まずは、ひとつの流れから。');
});

test('白紙では、ファイルを 2 つ選ぶまで比べず、章が 1 つなら「章を比べる」を出さない', async ({
  page,
}) => {
  await page.goto(offline);
  await chooseFiles(page);
  await expect(page.locator('.compare-file')).toContainText([
    'まだ選んでいません',
    'まだ選んでいません',
  ]);
  await page.locator('#compare-before').setInputFiles(infra('before.infra'));
  await page.locator('#compare-after').setInputFiles(infra('after.infra'));
  await expect(page.locator('.compare-table')).toBeVisible();
  await page.locator('#compare-after-chapter').selectOption('after');
  await expect(page.locator('.compare-changes')).toContainText('変えたところ');
  await page.getByRole('button', { name: '編集画面に戻る' }).click();
  await page
    .locator('#open')
    .setInputFiles(infra('order.infra', readFileSync('examples/agreement-order.infra', 'utf8')));
  await expect(chapter(page)).toBeVisible();
  await expect(page.getByRole('button', { name: '章を比べる' })).toHaveCount(0);
});

test('選んだ観点の手順がない章へ替えて戻すと、選んだ観点を出し直す', async ({ page }) => {
  const source = plans.replace(
    /( {4}flow afterFlow)/,
    `    flow other "ほか" {
      chapter only "処理だけ" components=[reader, desk] {
        step onlyAsk reader -> desk perspective=process action="予約する" description="予約します。" intent=allow
      }
    }
$1`,
  );
  await page.goto(offline);
  await page.locator('#open').setInputFiles(infra('plans.infra', source));
  await page.getByRole('button', { name: '章を比べる' }).click();
  const network = page.getByRole('button', { name: /^ネットワーク（/ });
  await network.click();
  for (const side of ['before', 'after'])
    await page.locator(`#compare-${side}-chapter`).selectOption('only');
  await expect(network).toBeDisabled();
  await expect(page.getByRole('button', { name: /^処理の流れ（/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.locator('#compare-after-chapter').selectOption('after');
  await expect(network).toHaveAttribute('aria-pressed', 'true');
});

test('反映していない DSL があるときは比べず、理由を出す', async ({ page }) => {
  await openPlans(page);
  await page.locator('.file-menu > summary').click();
  await page.getByRole('button', { name: 'DSL を編集' }).click();
  await page.locator('#dsl-source').fill(`${plans}\n`);
  await page.getByRole('button', { name: '章を比べる' }).click();
  await expect(page.locator('#editor-error')).toContainText('DSL を反映してから');
  await expect(page.locator('#agreement-comparison')).toBeHidden();
});
