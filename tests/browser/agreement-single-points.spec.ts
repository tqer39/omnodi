import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

const exportHTML = (folder: string, name: string, extra: string[]) => {
  const output = join(folder, name);
  execFileSync(process.execPath, [
    'dist/cli.js',
    'html',
    'examples/agreement-order.infra',
    '--style',
    'agreement',
    '--perspective',
    'network',
    '--out',
    output,
    ...extra,
  ]);
  return output;
};
const boxes = (page: import('@playwright/test').Page) =>
  page.locator('svg .node > rect:first-of-type, svg .step-badge').evaluateAll((items) =>
    items.map((r) => {
      const b = (r as SVGGraphicsElement).getBBox();
      return [b.x, b.y, b.width, b.height];
    }),
  );

/** 印の注記の文字を、縮小後の画面上の px で返す。 */
const renderedNoteSizes = (page: import('@playwright/test').Page) =>
  page.locator('.diagram-annotation[data-point] text').evaluateAll((items) =>
    items.map((t) => {
      const text = t as SVGTextElement;
      return parseFloat(getComputedStyle(text).fontSize) * text.getScreenCTM()!.a;
    }),
  );

for (const [width, height] of [
  [1280, 720],
  [375, 812],
])
  test(`本体の画面でも印の注記は画面上で 14px 以上 (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}/agreement.html`);
    await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
    await page.getByRole('button', { name: '止まる部品の印 オフ' }).click();
    const sizes = await renderedNoteSizes(page);
    expect(sizes.length).toBeGreaterThan(0);
    for (const size of sizes) expect(size).toBeGreaterThanOrEqual(14);
  });

test('リサイズの直後とフォントの読み込みの後も、印の注記は画面上で 14px 以上', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}/agreement.html`);
  await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
  await page.getByRole('button', { name: '止まる部品の印 オフ' }).click();
  for (const [width, height] of [
    [900, 700],
    [375, 812],
    [600, 500],
    [1280, 720],
  ]) {
    await page.setViewportSize({ width, height });
    // リサイズの次の描画の直後に測る。
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
    for (const size of await renderedNoteSizes(page))
      expect(size, `${width}x${height}`).toBeGreaterThanOrEqual(14);
  }
  // 図の枠だけが変わる場合（周りの欄の高さの変化など）も測り直す。
  await page
    .locator('svg')
    .first()
    .evaluate((svg) => {
      (svg as SVGSVGElement).style.width = '60%';
    });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
  for (const size of await renderedNoteSizes(page)) expect(size).toBeGreaterThanOrEqual(14);
  await page.evaluate(() => document.fonts.ready);
  for (const size of await renderedNoteSizes(page)) expect(size).toBeGreaterThanOrEqual(14);
});

test('自由操作で縮小しても、印の注記は画面上で 14px 以上', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}/agreement.html`);
  await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
  await page.getByRole('button', { name: '止まる部品の印 オフ' }).click();
  await page.getByRole('button', { name: '自由に動かす', exact: true }).click();
  const world = page.locator('svg .world').first();
  const original = await world.getAttribute('transform');
  // キーで最小（0.5 倍）まで縮める。
  await page.locator('.canvas').focus();
  for (let i = 0; i < 8; i++) await page.keyboard.press('-');
  await expect(world).toHaveAttribute('transform', /scale\(0\.5\)/);
  let sizes = await renderedNoteSizes(page);
  expect(sizes.length).toBeGreaterThan(0);
  for (const size of sizes) expect(size).toBeGreaterThanOrEqual(14);
  // ホイールでも縮める。
  await page.keyboard.press('0');
  await expect(world).toHaveAttribute('transform', original!);
  const box = (await page.locator('.canvas').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 30);
  await expect(world).not.toHaveAttribute('transform', original!);
  sizes = await renderedNoteSizes(page);
  expect(sizes.length).toBeGreaterThan(0);
  for (const size of sizes) expect(size).toBeGreaterThanOrEqual(14);
});

test('手順の ID が point: で始まっても、くわしい表示で手順を選んで描ける', async ({ page }) => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-point-step-'));
  try {
    const html = join(folder, 'point-step.html');
    execFileSync(process.execPath, [
      'dist/cli.js',
      'html',
      'tests/fixtures/agreement-point-step.infra',
      '--style',
      'agreement',
      '--perspective',
      'network',
      '--single-points',
      'true',
      '--out',
      html,
    ]);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(pathToFileURL(html).href);
    await page.getByRole('button', { name: 'くわしく', exact: true }).click();
    // point:api の手順（2 番目）まで進めて、その手順の注記と印の注記を描く。
    await page.locator('.canvas').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.diagram-annotation[data-detail="point:api"]')).toHaveCount(1);
    await expect(page.locator('.diagram-annotation[data-detail="point:api"]')).not.toHaveAttribute(
      'data-point',
    );
    await expect(page.locator('.diagram-annotation[data-point]').first()).toBeVisible();
    await expect(page.locator('.node.single-point.stop')).toHaveCount(2);
    expect(errors).toEqual([]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

for (const { input, note, stop, count, label } of [
  {
    input: 'tests/fixtures/agreement-merge.infra',
    note: '▲止まると全体停止：注文の入口、注文データ',
    stop: 'database',
    count: 2,
    label: '▲ 止まると全体停止',
  },
  {
    // 戻り線（注文データ→注文の入口）がある形。手順の順では近道の後に終点へ進む手順がない。
    input: 'tests/fixtures/agreement-merge-return.infra',
    note: '▲止まると全体停止：注文の入口、注文 API、注文データ、注文書',
    stop: 'files',
    count: 4,
    label: '▲ 止まると全体停止',
  },
  {
    // 往復（利用者→API→データ→API→利用者）と別の流れ。流れごとに判定し、どの流れかを添える。
    input: 'tests/fixtures/agreement-two-flows.infra',
    note: '▲止まると全体停止（利用者の流れ）：注文 API、注文データ／▲止まると全体停止（本人確認の流れ）：注文書',
    stop: 'database',
    count: 3,
    label: '▲ 止まると全体停止（利用者の流れ）',
  },
  {
    // 2 つの入口が同じ部品へ着く形。別の入口からの到着を帰着とみなさず、どちらの流れも残す。
    input: 'tests/fixtures/agreement-shared-entry.infra',
    note: '▲止まると全体停止（利用者の流れ、本人確認の流れ）：注文 API、注文データ',
    stop: 'database',
    count: 2,
    label: '▲ 止まると全体停止（利用者の流れ、本人確認の流れ）',
  },
])
  test(`近道と長い経路が 1 つの終点へ合流する図では、終点が止まると全体停止（画面・CLI・書き出し）：${input}`, async ({
    page,
  }) => {
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-merge-'));
    const run = (args: string[]) =>
      execFileSync(process.execPath, ['dist/cli.js', ...args], { encoding: 'utf8' });
    try {
      // CLI：手順の順でたどった判定と、一部停止がないこと。
      let inspected = '';
      try {
        run(['inspect', input]);
      } catch (error) {
        inspected = String((error as { stdout: string }).stdout);
      }
      expect(inspected).toContain(note);
      expect(inspected).not.toContain('△');
      // 画面
      const html = join(folder, 'merge.html');
      run([
        'html',
        input,
        '--style',
        'agreement',
        '--perspective',
        'network',
        '--single-points',
        'true',
        '--out',
        html,
      ]);
      await page.goto(pathToFileURL(html).href);
      await expect(page.locator('.node.single-point.stop')).toHaveCount(count);
      await expect(page.locator(`.node[data-component="${stop}"]`)).toHaveClass(/stop/);
      await expect(page.locator(`.node[data-component="${stop}"] > title`)).toContainText(
        label.replace('▲ 止まると全体停止', ''),
      );
      await expect(page.locator(`.diagram-annotation[data-point="${stop}"]`)).toContainText(label);
      await expect(page.locator('.node.single-point.partial')).toHaveCount(0);
      // 書き出し
      const svg = join(folder, 'merge.svg');
      run([
        'svg',
        input,
        '--style',
        'agreement',
        '--perspective',
        'network',
        '--single-points',
        'true',
        '--out',
        svg,
      ]);
      const exported = readFileSync(svg, 'utf8');
      expect(exported).toContain(note);
      expect(exported).not.toContain('△止まると一部停止');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

for (const [width, height] of [
  [1280, 720],
  [375, 812],
])
  for (const scheme of ['light', 'dark'] as const)
    test(`合意用の図のネットワーク観点で止まる部品に印と文字を付ける (${width}, ${scheme})`, async ({
      page,
    }) => {
      const folder = mkdtempSync(join(tmpdir(), 'omnodi-single-points-'));
      try {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height });
        await page.goto(pathToFileURL(exportHTML(folder, 'plain.html', [])).href);
        const before = await boxes(page);
        await expect(page.locator('#inspection-scope')).toBeHidden();
        await expect(page.locator('.node.single-point')).toHaveCount(0);

        await page.getByRole('button', { name: '止まる部品の印 オフ' }).click();
        await expect(page.locator('#inspection-scope')).toHaveText(
          /^点検の範囲：合意用の図・ネットワーク／点検した項目 1 項目／点検した流れ 1 本／読まなかったもの：冗長化の欄の値/,
        );
        await expect(page.locator('.node.single-point.stop')).toHaveCount(2);
        // 全体停止は二重枠、一部停止は太枠だけにして、色に頼らず区別する。
        await expect(page.locator('.node.single-point.stop .single-point-inner')).toHaveCount(2);
        await expect(page.locator('.node.single-point.partial .single-point-inner')).toHaveCount(0);
        const notes = page.locator('.diagram-annotation[data-point]');
        expect(await notes.count()).toBeGreaterThan(0);
        // 図の縮小を含めた、画面上の実際の文字の大きさで確かめる。
        for (const size of await renderedNoteSizes(page)) expect(size).toBeGreaterThanOrEqual(14);
        // 印を付けても部品と番号札は動かさない。
        expect(await boxes(page)).toEqual(before);
        if (width === 1280) {
          // 1280×720 では、どの注記も再生の欄に隠れず、地図の枠の中に見える。
          const panel = await page.locator('.playback-panel').boundingBox();
          const canvas = await page.locator('.canvas').boundingBox();
          for (const box of await notes.evaluateAll((items) =>
            items.map((n) => n.getBoundingClientRect().toJSON()),
          )) {
            expect(box.bottom).toBeLessThanOrEqual(panel!.y);
            expect(box.top).toBeGreaterThanOrEqual(canvas!.y);
          }
          // 部品のすぐ上に置けた注記は部品名をくり返さず、読み上げ用の title には残す。
          const entry = page.locator('.diagram-annotation[data-point="entry"]');
          await expect(entry.locator('text')).toHaveText('▲ 止まると全体停止');
          await expect(entry.locator('title')).toHaveText('▲ 止まると全体停止：注文の入口');
        } else await page.locator('.canvas').scrollIntoViewIfNeeded();
        await page.screenshot({ path: `artifacts/agreement/single-points-${width}-${scheme}.png` });
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    });

test('書き出しの凡例に点検の範囲を出し、指定しなければ従来の書き出しのまま', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-single-points-svg-'));
  try {
    const svg = (name: string, extra: string[]) => {
      const output = join(folder, name);
      execFileSync(process.execPath, [
        'dist/cli.js',
        'svg',
        'examples/agreement-order.infra',
        '--style',
        'agreement',
        '--perspective',
        'network',
        '--out',
        output,
        ...extra,
      ]);
      return readFileSync(output, 'utf8');
    };
    const plain = svg('plain.svg', []);
    const off = svg('off.svg', ['--single-points', 'false']);
    expect(off).toBe(plain);
    expect(plain).not.toContain('点検の範囲');
    const marked = svg('marked.svg', ['--single-points', 'true']);
    expect(marked).toContain('点検の範囲と印');
    expect(marked).toContain('点検の範囲：合意用の図・ネットワーク');
    // SVG の凡例には、注記で省いた部品名を残す。
    expect(marked).toContain('▲止まると全体停止：注文の入口、注文 API');
    expect(() =>
      execFileSync(
        process.execPath,
        [
          'dist/cli.js',
          'html',
          'examples/agreement-order.infra',
          '--style',
          'agreement',
          '--single-points',
          'true',
          '--out',
          join(folder, 'x.html'),
        ],
        { stdio: 'pipe' },
      ),
    ).toThrow();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
