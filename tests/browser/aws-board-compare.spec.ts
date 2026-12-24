import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import {
  addBoardNode,
  boardIssues,
  boardNodes,
  boardRegions,
  configureBoard,
  connectBoardNodes,
  deleteBoardNode,
  editAWSBoard,
  exceptBoardIssue,
  moveBoardNode,
  readAWSBoard,
  writeAWSBoard,
  type AWSBoard,
} from '../../src/core/aws-board.js';
import { layoutAWSBoard } from '../../src/core/aws-board-layout.js';
import { compareAWSBoards } from '../../src/core/aws-board-compare.js';
import { compareStatusLabels } from '../../src/core/comparison.js';
const offline = new URL('../../artifacts/aws-board/editor.html', import.meta.url).href;
const source = (name: string) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');

const infra = (name: string) => {
  const board = readAWSBoard(source(name), true);
  board.mode = 'wa';
  return board;
};
/** 予約サイトの架空の 2 案。アプリを 1 つの AZ だけに置いた図を、広げて控えを足した図へ直す。 */
function plans(): { before: AWSBoard; after: AWSBoard } {
  const base = infra('aws-board-2az.infra');
  let before = moveBoardNode(base, 'ecs1', 'application', 'a');
  before = addBoardNode(before, 's3', 'service', 'both');
  before = connectBoardNodes(before, 'ecs1', 's31');
  let after = deleteBoardNode(infra('aws-board-3az.infra'), 's31');
  after = addBoardNode(after, 'ec2', 'application', 'a');
  after = connectBoardNodes(after, 'alb1', 'ec21');
  return { before, after };
}
const json = (name: string, board: AWSBoard) => ({
  name,
  mimeType: 'application/json',
  buffer: Buffer.from(writeAWSBoard(board)),
});
async function compareFiles(page: Page, before: AWSBoard, after: AWSBoard): Promise<void> {
  await page.goto(offline);
  await page.getByRole('button', { name: '2 つの案を比べる' }).click();
  await page.locator('#compare-before').setInputFiles(json('before.json', before));
  await expect(page.locator('.compare-file').first()).toContainText('before.json');
  await page.locator('#compare-after').setInputFiles(json('after.json', after));
  await expect(page.locator('.compare-table')).toBeVisible();
}
/** 図の表示範囲に全体が入っている要素の文字。 */
const visibleTexts = (page: Page, side: string, selector: string) =>
  page.locator(`[data-side="${side}"]`).evaluate((section, target) => {
    const area = section.querySelector('.compare-scroll')!.getBoundingClientRect();
    return [...section.querySelectorAll(target)]
      .filter((e) => {
        const box = e.getBoundingClientRect();
        return (
          box.left >= area.left &&
          box.right <= area.right &&
          box.top >= area.top &&
          box.bottom <= area.bottom
        );
      })
      .map((e) => e.textContent);
  }, selector);
const row = (page: Page, id: string) => page.locator(`[data-item="${id}"]`);

for (const [width, height] of [
  [1280, 800],
  [400, 800],
])
  for (const scheme of ['light', 'dark'] as const)
    test(`2 つのファイルを比べる (${width}, ${scheme})`, async ({ page }, info) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height });
      const { before, after } = plans();
      await compareFiles(page, before, after);
      const narrow = width === 400;

      // 表は compare と同じ結果をそのまま出す。
      const expected = compareAWSBoards(before, after);
      await expect(page.locator('.compare-item')).toHaveCount(expected.items.length);
      for (const item of expected.items) {
        const cells = row(page, item.id).locator('th, td');
        await expect(cells.nth(0)).toHaveText(`${compareStatusLabels[item.status]} ${item.label}`);
        await expect(cells.nth(1)).toHaveText(item.before);
        await expect(cells.nth(2)).toHaveText(item.after);
        await expect(cells.nth(3).locator('li')).toHaveText(item.notes);
      }
      await expect(row(page, 'az:0:b')).toContainText('修正前の図にない');
      await expect(row(page, 'az:0:a:remaining')).toBeVisible();
      await expect(page.locator('.compare-change')).toHaveCount(expected.changes.length);
      // 狭い幅でも、修正前と修正後を横に並べる。
      const [left, right] = await Promise.all(
        [0, 1].map((i) => row(page, 'placement').locator('td').nth(i).boundingBox()),
      );
      expect(Math.abs(left!.y - right!.y)).toBeLessThan(1);
      expect(right!.x).toBeGreaterThan(left!.x);

      // 図の印は文字でも付き、変わらない部品は薄くしない。
      const figure = (side: string) => page.locator(`[data-side="${side}"]`);
      const mark = (side: string, id: string) =>
        figure(side).locator(`[data-target="node:${id}"] .change-mark`);
      await expect(mark('before', 's31')).toHaveText('−削除');
      await expect(mark('after', 'ec21')).toHaveText('＋追加');
      await expect(mark('before', 'ecs1')).toHaveText('変更');
      await expect(mark('after', 'ecs1')).toHaveText('変更');
      await expect(mark('after', 'user1')).toHaveCount(0);
      await expect(figure('before').locator('[data-target="node:user1"]')).toHaveCSS(
        'opacity',
        '1',
      );
      const outline = (side: string, id: string) =>
        figure(side)
          .locator(`[data-target="node:${id}"] .change-box`)
          .evaluate((e) => getComputedStyle(e).strokeDasharray);
      expect(
        new Set([
          await outline('before', 's31'),
          await outline('after', 'ec21'),
          await outline('after', 'ecs1'),
        ]).size,
      ).toBe(3);
      const ecs = figure('before').locator('[data-target="node:ecs1"]');
      await expect(ecs).toHaveClass(/violation/);
      await expect(ecs.locator('.node-mark')).toHaveText('▲ 全体停止');

      // 矢印の定義は、隠れている編集画面の図とも分ける。
      const ids = await page.locator('marker').evaluateAll((m) => m.map((e) => e.id));
      expect(new Set(ids).size).toBe(ids.length);
      for (const side of ['before', 'after'])
        expect(
          await figure(side)
            .locator('.edge-line')
            .evaluateAll(
              (lines, prefix) =>
                lines.every((l) => l.getAttribute('marker-end')!.startsWith(`url(#${prefix}`)),
              `compare-${side}-arrow-`,
            ),
        ).toBe(true);

      // ページ全体は横にはみ出さず、図だけがそれぞれ横に動く。
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(0);
      const scrolls = () =>
        page
          .locator('.compare-scroll')
          .evaluateAll((areas) => areas.map((a) => [a.scrollLeft, a.scrollWidth - a.clientWidth]));
      for (const [, range] of await scrolls()) expect(range).toBeGreaterThan(0);

      const small = await page.locator('#board-comparison').evaluate((root) =>
        [...root.querySelectorAll('*')].flatMap((e) => {
          const text = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
          if (!text || !e.getClientRects().length || e.closest('title, option')) return [];
          const svg = (e as SVGElement).ownerSVGElement;
          const scale = svg ? svg.getBoundingClientRect().width / svg.viewBox.baseVal.width : 1;
          const size = parseFloat(getComputedStyle(e).fontSize) * scale;
          return size < 13.99 ? [`${e.textContent} ${size}`] : [];
        }),
      );
      expect(small).toEqual([]);

      // 最初から部品の名前が見える。
      for (const side of ['before', 'after'])
        expect(await visibleTexts(page, side, '.node-name')).toContain('予約の入口');
      await page.screenshot({ path: info.outputPath('table.png'), fullPage: true });
      if (narrow) {
        await page.locator('.compare-figures-area').evaluate((e) => e.scrollIntoView());
        await page.screenshot({ path: info.outputPath('first.png') });
      }

      // 変えた部品を選ぶと、左右の図が両方とも同じ部品へ動く。
      await page.getByRole('button', { name: /変更 部品：予約アプリ/ }).click();
      const inside = (side: string, id: string) =>
        figure(side).evaluate((section, target) => {
          const area = section.querySelector('.compare-scroll')!.getBoundingClientRect();
          const box = section
            .querySelector(`[data-target="node:${target}"] .node-box`)!
            .getBoundingClientRect();
          const x = box.x + box.width / 2,
            y = box.y + box.height / 2;
          return x > area.left && x < area.right && y > area.top && y < area.bottom;
        }, id);
      expect(await inside('before', 'ecs1')).toBe(true);
      expect(await inside('after', 'ecs1')).toBe(true);
      await expect(page.locator('.compare-selected')).toHaveCount(2);
      // 片方にしかない部品でも、もう片方の図を近い位置へ動かして理由を出す。
      await page.getByRole('button', { name: /−削除 部品：S3/ }).click();
      expect(await inside('before', 's31')).toBe(true);
      const [a, b] = await scrolls();
      // S3 は図の右端にある。ない方の図も右へ動かすが、部品の名前が見えるところで止める。
      expect(a[1] - a[0]).toBeLessThan(30);
      expect(b[0]).toBeGreaterThan(100);
      expect(await visibleTexts(page, 'after', '.node-name')).not.toEqual([]);
      await expect(figure('after').locator('.compare-figure-notes')).toContainText(
        '修正後の図にない',
      );

      // 狭い幅では切り替え、広い幅では並べる。
      if (narrow) {
        await expect(figure('before')).toBeVisible();
        await expect(figure('after')).toBeHidden();
        await page.locator('[data-action="compare-show:after"]').click();
        await expect(figure('before')).toBeHidden();
      }
      await expect(figure('after')).toBeVisible();

      // 1 つの選択が左右の両方に効く。
      await page.locator('#compare-scenario').selectOption('az:0:a');
      await expect(page.locator('.compare-outcome')).toContainText('止まる → 修正後');
      await expect(figure('before').locator('[data-target="node:ecs1"]')).toHaveClass(/failed/);
      await expect(figure('after').locator('[data-target="node:ecs1"]')).toHaveClass(/reduced/);
      // 前に選んだ S3 の場所ではなく、両方の図が止まる AZ へ動き、部品の名前も見える。
      await expect(page.locator('.compare-selected')).toHaveCount(0);
      for (const side of ['before', 'after']) {
        expect(await visibleTexts(page, side, '.failed-label')).toEqual(['AZ a（止まる）']);
        expect(await visibleTexts(page, side, '.node-name')).toContain('予約の入口');
      }
      await page.screenshot({ path: info.outputPath('figures.png') });
      // 図にない AZ と部品は、問題なく続くとは言わない。
      for (const [scenario, side, absent] of [
        ['az:0:b', 'before', '修正前の図にない'],
        ['part:ec21/ec2', 'before', '修正前の図にない'],
        ['part:s31/s3', 'after', '修正後の図にない'],
      ]) {
        await page.locator('#compare-scenario').selectOption(scenario);
        const notes = figure(side).locator('.compare-figure-notes');
        await expect(notes).toContainText(absent);
        await expect(notes).not.toContainText('問題なく続く');
        await expect(page.locator('.compare-outcome')).toContainText('片方の図だけ');
      }
    });

test('点検しない図、例外、判断できない項目を分けて出す', async ({ page }) => {
  const base = infra('aws-board-2az.infra');
  const single = moveBoardNode(base, 'ecs1', 'application', 'a');
  const excepted = exceptBoardIssue(single, boardIssues(single)[0], '架空の検証用の理由');
  await compareFiles(page, excepted, single);
  await expect(row(page, 'placement')).toContainText('0 件（ほかに例外 1 件）');
  await expect(row(page, 'placement')).toContainText('例外を取り消した違反');

  const moved = moveBoardNode(excepted, 'ecs1', 'application', 'c');
  await page.locator('#compare-after').setInputFiles(json('moved.json', moved));
  await expect(row(page, 'placement')).toContainText('図が変わり、例外が効かなくなった違反');

  const free = editAWSBoard(base, (d) => {
    d.mode = 'free';
    d.diagram.connections = [];
  });
  await page.locator('#compare-after').setInputFiles(json('free.json', free));
  await expect(row(page, 'placement')).toContainText('点検しない（フリー）');
  await expect(row(page, 'placement')).toContainText('判断できない');
  await expect(row(page, 'single-point')).toContainText('判断できない');
});

test('DSL は CLI の compare と同じく配置を点検し、読めないファイルは理由を出して前の図を残す', async ({
  page,
}) => {
  await page.goto(offline);
  // 要件の質問の途中から比べても、編集画面に戻れる。
  await page.getByRole('button', { name: '要件から始める' }).click();
  await page.getByRole('button', { name: '2 つの案を比べる' }).click();
  for (const [side, name] of [
    ['before', 'aws-board-2az.infra'],
    ['after', 'aws-board-3az.infra'],
  ])
    await page
      .locator(`#compare-${side}`)
      .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(source(name)) });
  await expect(row(page, 'placement').locator('td').first()).toHaveText('0 件');
  await page
    .locator('#compare-after')
    .setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await expect(page.locator('.compare-error')).toContainText('broken.json');
  await expect(page.locator('.compare-file').nth(1)).toContainText('aws-board-3az.infra');
  // 修正後の案を編集に移すと、修正前は比べる相手として残る。
  await page.getByRole('button', { name: '修正後を編集' }).click();
  await expect(page.locator('#board-requirements')).toBeHidden();
  await expect(page.locator('#board-svg')).toBeVisible();
  await expect(page.locator('#board-az-count')).toHaveValue('3');
  await expect(page.locator('#board-baseline')).toContainText('aws-board-2az.infra');
});

test('今の図を修正前にして編集し、比べてから編集に戻る', async ({ page }) => {
  await page.goto(offline);
  await page.locator('#board-open').setInputFiles(json('plan.json', plans().before));
  await expect(page.locator('#board-svg .board-node')).toHaveCount(5);
  await page.getByRole('button', { name: '今の図を修正前にする' }).click();
  await expect(page.locator('#board-baseline')).toContainText('再読み込みすると消えます');
  await page.locator('#board-svg [data-action="node:ecs1"]').click();
  await page.getByRole('button', { name: '2 つの AZ', exact: true }).click();
  await page.getByRole('button', { name: '修正前と比べる' }).click();
  await expect(row(page, 'single-point')).toContainText('良くなった');
  await expect(page.locator('.compare-change')).toHaveCount(1);
  // 見るだけの画面では、図を押しても取り消しのキーを押しても、編集中の図を変えない。
  await expect(page.locator('#board-comparison svg [data-action]')).toHaveCount(0);
  await page.locator('[data-side="after"] [data-target="node:ecs1"]').click();
  await page.getByRole('button', { name: '修正後を編集' }).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '修正後を編集' }).click();
  await expect(page.locator('#board-comparison')).toBeHidden();
  await expect(page.locator('[aria-label="AZ の変更"] [aria-pressed="true"]')).toHaveText(
    '2 つの AZ',
  );
  await page.getByRole('button', { name: '修正前と比べる' }).click();
  await expect(row(page, 'single-point')).toContainText('良くなった');
  await page.getByRole('button', { name: '編集画面に戻る' }).click();
  await page.getByRole('button', { name: '修正前を外す' }).click();
  await expect(page.locator('#board-baseline')).toBeHidden();
});

for (const width of [1280, 400])
  test(`変えた線を押すと、左右の図が線の場所へ動く (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const { before, after } = plans();
    await compareFiles(page, before, after);
    const line = (side: string) =>
      page.locator(`[data-side="${side}"] .compare-selected`).evaluateAll((edges) =>
        edges.map((edge) => {
          const area = edge.closest('.compare-scroll')!.getBoundingClientRect();
          const box = edge.querySelector('.edge-line')!.getBoundingClientRect();
          const x = box.x + box.width / 2,
            y = box.y + box.height / 2;
          return x > area.left && x < area.right && y > area.top && y < area.bottom;
        }),
      );
    const note = (side: string) => page.locator(`[data-side="${side}"] .compare-figure-notes`);
    await page.getByRole('button', { name: '＋追加 線：予約の入口 → EC2' }).click();
    expect(await line('after')).toEqual([true]);
    expect(await line('before')).toEqual([]);
    await expect(note('before')).toContainText('修正前の図にない');
    await page.getByRole('button', { name: '−削除 線：予約アプリ → S3' }).click();
    expect(await line('before')).toEqual([true]);
    expect(await line('after')).toEqual([]);
    await expect(note('after')).toContainText('修正後の図にない');
    // 狭い幅では、線がある方の図に切り替わる。
    await expect(page.locator('[data-side="before"]')).toBeVisible();
  });

for (const width of [1280, 400])
  test(`2 リージョンの図で、選んだリージョンと AZ へ左右が動く (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const base = infra('aws-board-2az.infra');
    let two = configureBoard(base, 2, 2);
    const second = boardRegions(two)[1];
    two = addBoardNode(two, 'ecs', 'application', 'a', second.id);
    const wide = moveBoardNode(two, 'ecs2', 'application', 'both');
    await compareFiles(page, two, wide);
    const tops = () =>
      page.locator('.compare-scroll').evaluateAll((areas) => areas.map((a) => a.scrollTop));
    for (const [scenario, down] of [
      [`region:1`, true],
      ['region:0', false],
      ['az:1:a', true],
      ['az:0:c', false],
    ] as const) {
      await page.locator('#compare-scenario').selectOption(scenario);
      for (const top of await tops())
        if (down) expect(top).toBeGreaterThan(100);
        else expect(top).toBeLessThan(20);
      for (const side of ['before', 'after'])
        expect(await visibleTexts(page, side, '.boundary-label')).toContain(
          scenario === 'az:0:c' ? 'AZ c（止まる）' : boardRegions(two)[down ? 1 : 0].label,
        );
    }
    // 選んだままファイルを選び直しても、選んだ場所を出し直す。
    await page.locator('#compare-scenario').selectOption('region:1');
    await page.locator('#compare-before').setInputFiles(json('one.json', base));
    const notes = page.locator('[data-side="before"] .compare-figure-notes');
    await expect(notes).toContainText('修正前の図にない');
    await expect(page.locator('#compare-scenario')).toHaveValue('region:1');
    expect(await visibleTexts(page, 'after', '.boundary-label')).toContain(
      boardRegions(two)[1].label,
    );
    // ない方の図は、もう片方と同じ割合の高さへ動き、部品の名前も見える。
    const near = () =>
      page.locator('.compare-scroll').evaluateAll((areas) => {
        const [own, other] = areas;
        const wanted = (other.scrollTop / other.scrollHeight) * own.scrollHeight;
        return own.scrollTop - Math.min(wanted, own.scrollHeight - own.clientHeight);
      });
    expect((await tops())[0]).toBeGreaterThan(20);
    expect(Math.abs(await near())).toBeLessThan(2);
    expect(await visibleTexts(page, 'before', '.node-name')).not.toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(0);
  });

const baselineBar = (page: Page) => page.locator('#board-baseline');
const undo = (page: Page) => page.getByRole('button', { name: '変更を取り消す' }).click();
/** 修正前と、書きかけの名前と例外の理由がある編集中の状態を作り、修正前の名前を返す。 */
async function startDraft(page: Page, board: AWSBoard): Promise<string> {
  await page.goto(offline);
  await page.locator('#board-open').setInputFiles(json('plan.json', board));
  await expect(page.locator('#board-svg .board-node')).toHaveCount(5);
  await page.getByRole('button', { name: '今の図を修正前にする' }).click();
  await page.locator('#board-svg [data-action="node:ecs1"]').click();
  await page.getByRole('button', { name: '理由を残して例外にする' }).first().click();
  await page.locator('#board-reason').fill('架空の書きかけの理由');
  await page.locator('#board-name').fill('書きかけの名前');
  return (await baselineBar(page).locator('strong').textContent())!;
}
/** 2 つのファイルを比べ、修正後を編集画面に開く。 */
async function editFiles(page: Page, name: string, before: AWSBoard, after: AWSBoard) {
  await page.getByRole('button', { name: '2 つの案を比べる' }).click();
  await page.locator('#compare-before').setInputFiles(json(name, before));
  await page.locator('#compare-after').setInputFiles(json('after.json', after));
  await page.getByRole('button', { name: '修正後を編集' }).click();
  await expect(baselineBar(page)).toContainText(name);
  await expect(baselineBar(page)).toContainText('元に戻せます');
}
async function expectDraft(page: Page, name: string): Promise<void> {
  await expect(page.locator('#board-svg .board-node')).toHaveCount(5);
  await expect(page.locator('#board-name')).toHaveValue('書きかけの名前');
  await expect(page.locator('#board-reason')).toHaveValue('架空の書きかけの理由');
  await expect(baselineBar(page).locator('strong')).toHaveText(name);
  await expect(baselineBar(page)).not.toContainText('元に戻せます');
}
const restore = (page: Page) => page.getByRole('button', { name: '入れ替える前に戻す' }).click();

test('入れ替えた図・修正前・書きかけを、案内からも「取り消す」からも戻せる', async ({ page }) => {
  const { before, after } = plans();
  let name = await startDraft(page, before);
  await editFiles(page, 'before.json', before, after);
  const added = page.locator('#board-svg [data-action="node:ec21"]');
  // つなぎ中に戻しても、つなぐ操作は持ち越さない。
  await added.click();
  await page.getByRole('button', { name: 'つなぐ', exact: true }).click();
  await expect(page.locator('#board-guide')).toContainText('つなぐ先を選びます');
  await restore(page);
  await expect(page.locator('#board-guide')).not.toContainText('つなぐ先を選びます');
  await expectDraft(page, name);
  // 配置中に戻しても、置く操作は持ち越さない。
  await editFiles(page, 'before.json', before, after);
  await page.locator('[data-action="pick:s3"]').click();
  await expect(page.locator('#board-guide')).toContainText('置く場所を選びます');
  await restore(page);
  await expect(page.locator('#board-guide')).not.toContainText('置く場所を選びます');
  await expectDraft(page, name);
  // 戻したことを取り消すと、図と修正前がそろって入れ替えた後に戻る。
  await undo(page);
  await expect(added).toBeVisible();
  await expect(baselineBar(page)).toContainText('before.json');
  await undo(page);
  await expectDraft(page, name);

  // 案内を閉じた後でも、「取り消す」で同じところまで戻る。
  name = await startDraft(page, before);
  await editFiles(page, 'before.json', before, after);
  await page.getByRole('button', { name: 'この案内を閉じる' }).click();
  await expect(baselineBar(page)).not.toContainText('元に戻せます');
  await undo(page);
  await expectDraft(page, name);
});

for (const [label, back] of [
  ['入れ替える前に戻す', restore],
  ['取り消す', undo],
] as const) {
  test(`続けて 2 回入れ替えても、「${label}」で最初の状態まで戻せる`, async ({ page }) => {
    const { before, after } = plans();
    const name = await startDraft(page, before);
    await editFiles(page, 'first.json', before, after);
    await editFiles(page, 'second.json', after, infra('aws-board-3az.infra'));
    await back(page);
    await expect(page.locator('#board-svg [data-action="node:ec21"]')).toBeVisible();
    await expect(baselineBar(page)).toContainText('first.json');
    await back(page);
    await expectDraft(page, name);
  });
  test(`同じ内容の図に入れ替えても、「${label}」で修正前と書きかけが戻る`, async ({ page }) => {
    const { before, after } = plans();
    const name = await startDraft(page, before);
    await editFiles(page, 'other.json', after, before);
    await back(page);
    await expectDraft(page, name);
  });
}

test('失うものがない入れ替えの後も、前の入れ替えを戻す案内が残る', async ({ page }) => {
  const { before, after } = plans();
  const name = await startDraft(page, before);
  await editFiles(page, 'first.json', before, after);
  await page.getByRole('button', { name: '修正前を外す' }).click();
  await editFiles(page, 'second.json', before, after);
  await restore(page);
  await expectDraft(page, name);
});

test('今の図と比べる相手だけを選び直したときも、元の修正前へ戻せる', async ({ page }) => {
  const { before, after } = plans();
  const name = await startDraft(page, before);
  await page.getByRole('button', { name: '修正前と比べる' }).click();
  await page.locator('#compare-before').setInputFiles(json('other.json', after));
  await expect(page.locator('.compare-file').first()).toContainText('other.json');
  await page.getByRole('button', { name: '修正後を編集' }).click();
  await expect(baselineBar(page)).toContainText('other.json');
  await expect(baselineBar(page)).toContainText('修正前だけを、選んだファイルに入れ替えました');
  await expect(baselineBar(page)).not.toContainText('編集中だった図と修正前を');
  await expect(page.locator('#board-name')).toHaveValue('書きかけの名前');
  await undo(page);
  await expectDraft(page, name);
});

test('編集中の図がなければ、入れ替えの案内を出さない', async ({ page }) => {
  const { before, after } = plans();
  await compareFiles(page, before, after);
  await page.getByRole('button', { name: '修正後を編集' }).click();
  await expect(page.locator('#board-baseline')).toContainText('before.json');
  await expect(page.locator('#board-baseline')).not.toContainText('元に戻せます');
});

test('高さの上限を超える図では、▲/△ を残して変更の印だけを外す', async ({ page }) => {
  let before = moveBoardNode(infra('aws-board-2az.infra'), 'ecs1', 'application', 'a');
  for (let i = 0; i < 85; i++) before = addBoardNode(before, 'ecs', 'application', 'c');
  const after = editAWSBoard(before, (d) => {
    for (const r of d.diagram.resources) if (/^ecs\d+$/.test(r.id)) r.label = '直した';
  });
  const changed = new Set(
    boardNodes(before)
      .filter((n) => n.kind === 'ecs')
      .map((n) => n.id),
  );
  // 前提：▲/△ だけなら入り、変更の印も足すと入らない。
  layoutAWSBoard(before, new Set(['ecs1']));
  expect(() => layoutAWSBoard(before, new Set(['ecs1']), changed)).toThrow();
  await compareFiles(page, before, after);
  for (const side of ['before', 'after']) {
    const figure = page.locator(`[data-side="${side}"]`);
    await expect(figure.locator('[data-target="node:ecs1"] .node-mark')).toHaveText('▲ 全体停止');
    await expect(figure.locator('.change-mark')).toHaveCount(0);
    await expect(figure.locator('.compare-figure-notes')).toContainText(
      '変更の印を図に付けていません',
    );
  }
});
