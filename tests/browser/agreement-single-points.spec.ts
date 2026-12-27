import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { parseDSL } from '../../src/core/parser.js';
import { serializeDSL } from '../../src/core/serialize.js';
import { expectAgreementGeometry } from './agreement-geometry.js';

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

/**
 * 印の注記の枠と、部品・番号札・ほかの注記・線との、図の座標での最小の空き。
 * main の間隔の検査と同じく、描かれた枠線・線の太さの半分ずつを引き、外側の縁どうしで測る。
 */
const pointNoteGaps = (page: import('@playwright/test').Page, selector = '.canvas svg') =>
  page
    .locator(selector)
    .first()
    .evaluate((svg) => {
      type Box = { x: number; y: number; width: number; height: number };
      const rect = (e: Element): Box =>
        e.tagName === 'rect'
          ? (Object.fromEntries(
              ['x', 'y', 'width', 'height'].map((k) => [k, Number(e.getAttribute(k))]),
            ) as Box)
          : (e as SVGGraphicsElement).getBBox();
      const half = (e: Element) => {
        const style = getComputedStyle(e);
        return style.stroke === 'none' ? 0 : (parseFloat(style.strokeWidth) || 0) / 2;
      };
      const gap = (a: Box, b: Box) =>
        Math.max(
          b.x - (a.x + a.width),
          a.x - (b.x + b.width),
          b.y - (a.y + a.height),
          a.y - (b.y + b.height),
        );
      const shown = (e: Element) => getComputedStyle(e).visibility !== 'hidden';
      const notes = [...svg.querySelectorAll('.diagram-annotation[data-point] > rect')];
      const others = [
        ...svg.querySelectorAll(
          '.node > rect:first-of-type, .step-badge, .diagram-annotation > rect',
        ),
      ].filter((e) => shown(e));
      const segments = [...svg.querySelectorAll<SVGPathElement>('.edge > path:first-of-type')]
        .filter(shown)
        .flatMap((path) => {
          const v = path
            .getAttribute('d')!
            .match(/-?\d+(?:\.\d+)?/g)!
            .map(Number);
          const pts: { x: number; y: number }[] = [];
          for (let i = 0; i < v.length; i += 2) pts.push({ x: v[i], y: v[i + 1] });
          return pts.slice(1).map((b, i) => ({ a: pts[i], b, margin: half(path) }));
        });
      const segmentGap = (
        s: { a: { x: number; y: number }; b: { x: number; y: number } },
        r: Box,
      ) => {
        // 線を細かく区切った点と枠との距離の最小。
        let min = Infinity;
        for (let t = 0; t <= 1; t += 0.02) {
          const x = s.a.x + (s.b.x - s.a.x) * t,
            y = s.a.y + (s.b.y - s.a.y) * t;
          const dx = Math.max(r.x - x, 0, x - (r.x + r.width)),
            dy = Math.max(r.y - y, 0, y - (r.y + r.height));
          min = Math.min(min, Math.hypot(dx, dy));
        }
        return min;
      };
      return notes.map((note) => {
        const box = rect(note);
        return Math.min(
          ...others.filter((o) => o !== note).map((o) => gap(box, rect(o)) - half(note) - half(o)),
          ...segments.map((s) => segmentGap(s, box) - half(note) - s.margin),
        );
      });
    });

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
    // 印の注記も、線・部品・番号札・ほかの注記と 16px 以上あける。
    for (const gap of await pointNoteGaps(page)) expect(gap).toBeGreaterThanOrEqual(16 - 1e-6);
  });

test('リサイズの直後とフォントの読み込みの後も、印の注記は画面上で 14px 以上', async ({ page }) => {
  // 注記が消えて測る対象がなくなった場合も通さない。
  const smallest = async () => {
    const sizes = await renderedNoteSizes(page);
    return sizes.length ? Math.min(...sizes) : 0;
  };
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
    expect(await smallest(), `${width}x${height}`).toBeGreaterThanOrEqual(14);
  }
  // 図の枠だけが変わる場合（周りの欄の高さの変化など）も測り直す。
  await page
    .locator('svg')
    .first()
    .evaluate((svg) => {
      (svg as SVGSVGElement).style.width = '60%';
    });
  await expect.poll(smallest).toBeGreaterThanOrEqual(14);
  await page.evaluate(() => document.fonts.ready);
  expect(await smallest()).toBeGreaterThanOrEqual(14);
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
      // 16px あけて置けないときは、図の下の「注記の全文」に出す。
      await expect(
        page
          .locator(`.diagram-annotation[data-point="${stop}"], [data-detail-full="point ${stop}"]`)
          .first(),
      ).toContainText(label);
      await expect(page.locator('.node.single-point.partial')).toHaveCount(0);
      for (const gap of await pointNoteGaps(page)) expect(gap).toBeGreaterThanOrEqual(16 - 1e-6);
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
      // 書き出した SVG でも、描かれた縁どうしで 16px 以上あいている。
      await page.goto(pathToFileURL(svg).href);
      for (const gap of await pointNoteGaps(page, 'svg'))
        expect(gap).toBeGreaterThanOrEqual(16 - 1e-6);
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
          // 1280×720 では、部品が再生の欄の上に見えているなら、その注記も欄に隠れず、地図の枠の中に見える。
          // 区画と線端の間隔を守る配置では、部品そのものが欄の下へ続くことがあり、その部品の注記は対象にしない。
          const panel = await page.locator('.playback-panel').boundingBox();
          const canvas = await page.locator('.canvas').boundingBox();
          const placed = await notes.evaluateAll((items) =>
            items.map((n) => {
              const id = n.getAttribute('data-point')!;
              const node = document.querySelector(
                `.node[data-component="${CSS.escape(id)}"] > rect`,
              )!;
              return {
                id,
                note: n.getBoundingClientRect().toJSON(),
                node: node.getBoundingClientRect().toJSON(),
              };
            }),
          );
          const visible = placed.filter(({ node }) => node.bottom <= panel!.y);
          expect(visible.length).toBeGreaterThan(0);
          for (const { note } of visible) {
            expect(note.bottom).toBeLessThanOrEqual(panel!.y);
            expect(note.top).toBeGreaterThanOrEqual(canvas!.y);
          }
          // 部品が欄の下へ続く注記も、ページを送れば、欄に隠れず画面の中に全体が見える。
          const below = placed.filter(({ node }) => node.bottom > panel!.y);
          expect(below.length).toBeGreaterThan(0);
          for (const { id } of below) {
            const note = page.locator(`.diagram-annotation[data-point="${id}"]`);
            const box = (await note.boundingBox())!;
            await page.mouse.move(canvas!.x + canvas!.width / 2, canvas!.y + 40);
            // 利用者と同じくホイールで、注記が画面の上から 3 分の 1 に来るまで送る。
            const scrolled = await page.evaluate(
              (delta) =>
                Math.max(
                  0,
                  Math.min(document.documentElement.scrollHeight - innerHeight, scrollY + delta),
                ),
              box.y - height / 3,
            );
            await page.mouse.wheel(0, box.y - height / 3);
            // 送る前から見えている注記もあるので、送った分が届いたことを先に確かめる。遅れて届くと、次の注記の
            // 送りに重なって行き過ぎる。
            await expect
              .poll(async () => Math.abs((await page.evaluate(() => scrollY)) - scrolled))
              .toBeLessThanOrEqual(1);
            await expect
              .poll(
                () =>
                  note.evaluate((n) => {
                    const r = n.getBoundingClientRect();
                    const panel = document
                      .querySelector('.playback-panel')!
                      .getBoundingClientRect();
                    const clear = r.bottom <= panel.top || r.top >= panel.bottom;
                    // 欄のほかに重なる物がないことも、四隅の少し内側と中央の最前面の要素で確かめる。
                    const front = [
                      [r.left + 2, r.top + 2],
                      [r.right - 2, r.top + 2],
                      [r.left + 2, r.bottom - 2],
                      [r.right - 2, r.bottom - 2],
                      [(r.left + r.right) / 2, (r.top + r.bottom) / 2],
                    ].every(([x, y]) => {
                      const top = document.elementFromPoint(x, y);
                      return !!top && !!top.closest('.canvas') && !top.closest('.playback-panel');
                    });
                    return clear && r.top >= 0 && r.bottom <= innerHeight && front;
                  }),
                { message: id },
              )
              .toBe(true);
            await page.evaluate(() => scrollTo(0, 0));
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

/** 注文の例のすべての手順へ、公開のコードとの対応を付ける。 */
function orderWithTrace(): string {
  const diagram = parseDSL(readFileSync('examples/agreement-order.infra', 'utf8')).diagram!;
  const agreement = diagram.agreement!;
  agreement.sources = [
    {
      id: 'shop',
      repository: 'https://git.example.com/sample/shop',
      commit: '0123456789abcdef0123456789abcdef01234567',
      visibility: 'public',
    },
  ];
  for (const flow of agreement.flows)
    for (const chapter of flow.chapters)
      for (const step of chapter.steps)
        step.trace = {
          source: 'shop',
          state: 'confirmed',
          endpoint: 'POST /orders',
          items: [
            {
              kind: 'call',
              id: `handle-${step.id}`,
              file: 'src/orders/handle.ts',
              lines: [10, 24],
              description: '注文を受け取って確かめる',
            },
          ],
        };
  return serializeDSL(diagram);
}
/** 図の部品・線・番号札・注記の位置。アプリの処理の表示で図が動かないことを確かめる。 */
const diagramShapes = (page: import('@playwright/test').Page) =>
  page
    .locator(
      '.canvas svg :is(.node rect, .edge > path, .step-badge, .diagram-annotation rect, .stop-mark)',
    )
    .evaluateAll((items) =>
      items.map((element) => {
        const b = (element as SVGGraphicsElement).getBBox();
        return [element.getAttribute('class'), b.x, b.y, b.width, b.height];
      }),
    );

for (const surface of ['本体', '共有 HTML'])
  for (const width of [375, 1280])
    test(`止まる部品の印とアプリの処理を同じ図で出しても、16px の空きと 14px の文字を保つ（${surface}、${width}px）`, async ({
      page,
    }) => {
      const folder = mkdtempSync(join(tmpdir(), 'omnodi-points-source-'));
      try {
        const input = join(folder, 'order.infra');
        writeFileSync(input, orderWithTrace());
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        if (surface === '本体') {
          await page.goto(
            `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}/flow-editor.html`,
          );
          await page.locator('#open').setInputFiles(input);
          await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
          await page.getByRole('button', { name: '止まる部品の印 オフ' }).click();
        } else {
          const output = join(folder, 'shared.html');
          execFileSync(
            process.execPath,
            [
              'dist/cli.js',
              'html',
              input,
              '--style',
              'agreement',
              '--perspective',
              'network',
              '--single-points',
              'true',
              '--out',
              output,
            ],
            { stdio: 'pipe' },
          );
          await page.goto(pathToFileURL(output).href);
        }
        const detail = (name: string) =>
          page.locator('#detail').getByRole('button', { name, exact: true });
        const steps = await page.locator('.step-list li').count();
        expect(steps).toBeGreaterThan(0);
        for (const index of [-1, ...Array(steps).keys()]) {
          await detail('くわしく').click();
          if (index >= 0) await page.locator('.step-list li').nth(index).click();
          await page.mouse.move(0, 0);
          const full = await diagramShapes(page);
          await detail('アプリの処理').click();
          await expect(detail('アプリの処理')).toHaveAttribute('aria-pressed', 'true');
          await expect(page.locator('.source-panel')).toBeVisible();
          await page.mouse.move(0, 0);
          // アプリの処理は図の外に出すので、印の注記を含めて図の配置は「くわしく」と同じ。
          expect(await diagramShapes(page)).toEqual(full);
          const sizes = await renderedNoteSizes(page);
          expect(sizes.length).toBeGreaterThan(0);
          for (const size of sizes) expect(size).toBeGreaterThanOrEqual(14);
          for (const gap of await pointNoteGaps(page))
            expect(gap).toBeGreaterThanOrEqual(16 - 1e-6);
          await expectAgreementGeometry(page);
        }
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    });

test('止まる部品の印とアプリの処理を同じ SVG に書き出しても、16px の空きと 14px の文字を保つ', async ({
  page,
}) => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-points-source-svg-'));
  try {
    const input = join(folder, 'order.infra');
    writeFileSync(input, orderWithTrace());
    const svg = (name: string, extra: string[]) => {
      const output = join(folder, name);
      execFileSync(
        process.execPath,
        [
          'dist/cli.js',
          'svg',
          input,
          '--style',
          'agreement',
          '--perspective',
          'network',
          '--single-points',
          'true',
          '--out',
          output,
          ...extra,
        ],
        { stdio: 'pipe' },
      );
      return output;
    };
    const both = svg('both.svg', ['--detail', 'source']);
    const exported = readFileSync(both, 'utf8');
    expect(exported).toContain('点検の範囲と印');
    expect(exported).toContain('アプリの処理');
    await page.goto(pathToFileURL(both).href);
    const shapes = (selector: string) =>
      page.locator(selector).evaluateAll((items) =>
        items.map((element) => {
          const b = (element as SVGGraphicsElement).getBBox();
          return [element.getAttribute('class'), b.x, b.y, b.width, b.height];
        }),
      );
    const diagram =
      'svg :is(.node rect, .edge > path, .step-badge, .diagram-annotation rect, .stop-mark)';
    const withSource = await shapes(diagram);
    // 注記の文字と、図の下に足した凡例の文字はどちらも 14px 以上。
    const texts = await page
      .locator('svg .diagram-annotation[data-point] text, svg > g:last-child text')
      .evaluateAll((items) =>
        items.map(
          (t) => parseFloat(getComputedStyle(t).fontSize) * (t as SVGTextElement).getScreenCTM()!.a,
        ),
      );
    expect(texts.length).toBeGreaterThan(0);
    for (const size of texts) expect(size).toBeGreaterThanOrEqual(14);
    for (const gap of await pointNoteGaps(page, 'svg'))
      expect(gap).toBeGreaterThanOrEqual(16 - 1e-6);
    // アプリの処理の一覧を足しても、図そのものは「くわしく」の書き出しと同じ位置。
    await page.goto(pathToFileURL(svg('full.svg', ['--detail', 'full'])).href);
    expect(await shapes(diagram)).toEqual(withSource);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('別の流れの入口でも、ある流れの途中で通るなら、その流れの印と説明に出す（画面・書き出し）', async ({
  page,
}) => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-entry-crossing-'));
  const input = 'tests/fixtures/agreement-entry-crossing.infra';
  const run = (format: string, output: string) =>
    execFileSync(process.execPath, [
      'dist/cli.js',
      format,
      input,
      '--style',
      'agreement',
      '--perspective',
      'network',
      '--single-points',
      'true',
      '--out',
      output,
    ]);
  try {
    const html = join(folder, 'crossing.html');
    run('html', html);
    await page.goto(pathToFileURL(html).href);
    // 注文 API は自分の流れの入口だが、本人確認の流れでは注文データへ届く唯一の経路の途中にある。
    const api = page.locator('.node[data-component="api"]');
    await expect(api).toHaveClass(/single-point stop/);
    await expect(api.locator('> title')).toContainText('（本人確認の流れ）');
    await expect(page.locator('.node[data-component="database"]')).toHaveClass(/stop/);
    await expect(
      page.locator('.diagram-annotation[data-point="api"], [data-detail-full="point api"]').first(),
    ).toContainText('▲ 止まると全体停止（本人確認の流れ）');
    for (const gap of await pointNoteGaps(page)) expect(gap).toBeGreaterThanOrEqual(16 - 1e-6);
    for (const size of await renderedNoteSizes(page)) expect(size).toBeGreaterThanOrEqual(14);
    const svg = join(folder, 'crossing.svg');
    run('svg', svg);
    expect(readFileSync(svg, 'utf8')).toContain('▲止まると全体停止（本人確認の流れ）：注文 API');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
