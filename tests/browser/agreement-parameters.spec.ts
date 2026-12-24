import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { expectAgreementGeometry } from './agreement-geometry.js';

const base = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;
const perspectives = ['process', 'network', 'authentication', 'security'] as const;
const input = 'examples/agreement-parameters.infra';
const exportFile = (format: 'html' | 'svg', output: string, detail: string, perspective: string) =>
  execFileSync(process.execPath, [
    'dist/cli.js',
    format,
    input,
    '--style',
    'agreement',
    '--detail',
    detail,
    '--perspective',
    perspective,
    '--out',
    output,
  ]);

/** 注記は区画の枠線をまたがず、区画の中か外のどちらかに収める。 */
const annotationsCrossingRegions = (target: Page) =>
  target.locator('.canvas svg').evaluate((svg) => {
    const box = (rect: Element) =>
      Object.fromEntries(
        ['x', 'y', 'width', 'height'].map((k) => [k, Number(rect.getAttribute(k))]),
      ) as { x: number; y: number; width: number; height: number };
    const regions = [...svg.querySelectorAll('.region rect')].map(box);
    return [...svg.querySelectorAll('.diagram-annotation')].flatMap((note) => {
      const a = box(note.querySelector('rect')!);
      return regions
        .filter((r) => {
          const overlap =
            a.x < r.x + r.width &&
            a.x + a.width > r.x &&
            a.y < r.y + r.height &&
            a.y + a.height > r.y;
          const inside =
            a.x >= r.x &&
            a.y >= r.y &&
            a.x + a.width <= r.x + r.width &&
            a.y + a.height <= r.y + r.height;
          return overlap && !inside;
        })
        .map(() => note.querySelector('title')!.textContent!);
    });
  });

for (const width of [375, 1280])
  for (const colorScheme of ['light', 'dark'] as const)
    test(`詳細は AWS のアイコンと設定値を間隔を保って部品の中に出す（${width}px・${colorScheme}）`, async ({
      browser,
    }) => {
      const folder = mkdtempSync(join(tmpdir(), 'omnodi-parameters-'));
      const page = await browser.newPage({ viewport: { width, height: 720 }, colorScheme });
      try {
        for (const perspective of perspectives) {
          const html = join(folder, `${perspective}.html`);
          exportFile('html', html, 'parameters', perspective);
          await page.goto(pathToFileURL(html).href);
          await expect(page.locator('#detail [data-value=parameters]')).toHaveAttribute(
            'aria-pressed',
            'true',
          );
          await expect(page.locator('#detail button')).toHaveText(['やさしく', 'くわしく', '詳細']);
          await expectAgreementGeometry(page);
          expect(await annotationsCrossingRegions(page), perspective).toEqual([]);
          const report = await page.locator('.canvas svg').evaluate((svg) => {
            const failures: string[] = [];
            const icons: Record<string, string> = {};
            for (const node of svg.querySelectorAll<SVGGElement>('.node[data-parameters]')) {
              const frame = node.querySelector('rect')!;
              const box = {
                x: Number(frame.getAttribute('x')),
                y: Number(frame.getAttribute('y')),
                width: Number(frame.getAttribute('width')),
                height: Number(frame.getAttribute('height')),
              };
              const parts = [
                ...node.querySelectorAll<SVGGraphicsElement>(
                  '.node-icon, .node-label, .node-subtitle, .node-parameter',
                ),
              ];
              const boxes = parts.map((part) => part.getBBox());
              boxes.forEach((b, i) => {
                const name = `${node.dataset.component}:${parts[i].getAttribute('class')}`;
                if (
                  b.x < box.x + 2 ||
                  b.y < box.y + 2 ||
                  b.x + b.width > box.x + box.width - 2 ||
                  b.y + b.height > box.y + box.height - 2
                )
                  failures.push(`${name} が部品の枠からはみ出す`);
                for (const other of boxes.slice(i + 1))
                  if (
                    b.y < other.y + other.height - 1 &&
                    b.y + b.height > other.y + 1 &&
                    b.x < other.x + other.width &&
                    b.x + b.width > other.x
                  )
                    failures.push(`${name} が部品の中の別の行と重なる`);
                if (parts[i].matches('text')) {
                  const size = parseFloat(getComputedStyle(parts[i]).fontSize);
                  if (size < 14) failures.push(`${name} の文字が ${size}px`);
                }
              });
              // 折り返しは語の切れ目だけで、英字の識別子や数字を途中で切らない。
              const texts = [
                ...node.querySelectorAll<SVGTextElement>('.node-subtitle, .node-parameter'),
              ];
              texts.slice(1).forEach((text, i) => {
                const full = text.querySelector('title')!.textContent!;
                const before = texts[i].lastChild!.textContent!;
                const after = text.lastChild!.textContent!;
                if (texts[i].querySelector('title')!.textContent !== full) return;
                if (
                  /[A-Za-z0-9.:_-]$/.test(before) &&
                  /^[A-Za-z0-9.:_-]/.test(after) &&
                  !full.includes(`${before} ${after}`)
                )
                  failures.push(`${node.dataset.component} の「${full}」が語の途中で切れる`);
              });
              const image = node.querySelector('image');
              if (image) icons[node.dataset.component!] = image.getAttribute('href')!;
            }
            return { failures, icons };
          });
          expect(report.failures, perspective).toEqual([]);
          for (const href of Object.values(report.icons))
            expect(href).toMatch(/^data:image\/svg\+xml/);
          // AWS 以外の部品と、アイコンを書いていない部品には出さない。
          expect(report.icons.notice).toBeUndefined();
          expect(report.icons.visitor).toBeUndefined();
          if (perspective === 'process')
            expect(Object.keys(report.icons).sort()).toEqual(
              ['edge', 'gateway', 'handler', 'store'].sort(),
            );
          await expect(page.locator('.node-parameter').first()).toBeVisible();

          // くわしくに戻すと設定値は消え、部品は元の位置に戻る。アイコンは残る。
          const full = join(folder, `${perspective}-full.html`);
          exportFile('html', full, 'full', perspective);
          const fullPage = await browser.newPage({ viewport: { width, height: 720 }, colorScheme });
          await fullPage.goto(pathToFileURL(full).href);
          expect(await annotationsCrossingRegions(fullPage), `${perspective} くわしく`).toEqual([]);
          const positions = (target: typeof page) =>
            target
              .locator('.node > rect')
              .evaluateAll((rects) =>
                rects.map((r) => ['x', 'y', 'width', 'height'].map((k) => r.getAttribute(k))),
              );
          const expected = await positions(fullPage);
          await fullPage.close();
          await page.locator('#detail [data-value=full]').click();
          await expect(page.locator('.node-icon')).toHaveCount(Object.keys(report.icons).length);
          await expect(page.locator('.node-parameter')).toHaveCount(0);
          expect(await positions(page)).toEqual(expected);
        }
      } finally {
        await page.close();
        rmSync(folder, { recursive: true, force: true });
      }
    });

test('詳細の SVG 書き出しはアイコンを埋め込み、外部を参照しない', () => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-parameters-svg-'));
  try {
    const output = join(folder, 'process.svg');
    exportFile('svg', output, 'parameters', 'process');
    const svg = readFileSync(output, 'utf8');
    expect(svg.match(/<image /g)?.length).toBe(4);
    expect(svg).not.toMatch(/href="(?!data:image\/svg\+xml)/);
    expect(svg).toContain('タイムアウト：30 秒');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

/**
 * 「詳細」の注記と周りの描画の空きを、線幅・枠の太さを含めた外側の縁どうしで測る。
 * PR 153 の間隔の検査と同じく、線は太さの半分を足した帯、枠は太さの半分だけ外へ広げた箱で比べる。
 */
const annotationClearance = (svg: Locator) =>
  svg.evaluate((root) => {
    type Box = { x: number; y: number; width: number; height: number };
    type Point = { x: number; y: number };
    const world = root.querySelector('.world')!;
    const visible = (e: Element) => getComputedStyle(e).visibility !== 'hidden';
    const half = (e: Element) => {
      const style = getComputedStyle(e);
      return style.stroke === 'none' ? 0 : parseFloat(style.strokeWidth) / 2;
    };
    const rect = (e: Element): Box =>
      e.tagName === 'rect'
        ? (Object.fromEntries(
            ['x', 'y', 'width', 'height'].map((k) => [k, Number(e.getAttribute(k))]),
          ) as Box)
        : (e as SVGGraphicsElement).getBBox();
    const outer = (e: Element): Box => {
      const b = rect(e),
        h = half(e);
      return { x: b.x - h, y: b.y - h, width: b.width + 2 * h, height: b.height + 2 * h };
    };
    const near = (a: Box, b: Box, gap: number) =>
      a.x < b.x + b.width + gap &&
      a.x + a.width + gap > b.x &&
      a.y < b.y + b.height + gap &&
      a.y + a.height + gap > b.y;
    const segmentHits = (a: Point, b: Point, r: Box, margin: number) => {
      let lo = 0,
        hi = 1;
      for (const [start, delta, min, max] of [
        [a.x, b.x - a.x, r.x - margin, r.x + r.width + margin],
        [a.y, b.y - a.y, r.y - margin, r.y + r.height + margin],
      ]) {
        if (delta === 0) {
          if (start <= min || start >= max) return false;
        } else {
          const first = (min - start) / delta,
            last = (max - start) / delta;
          lo = Math.max(lo, Math.min(first, last));
          hi = Math.min(hi, Math.max(first, last));
        }
      }
      return lo < hi && hi > 0 && lo < 1;
    };
    const points = (e: SVGPathElement) => {
      const values = e
        .getAttribute('d')!
        .match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)!
        .map(Number);
      const list: Point[] = [];
      for (let i = 0; i < values.length; i += 2) list.push({ x: values[i], y: values[i + 1] });
      return list;
    };
    const lines = [
      ...world.querySelectorAll<SVGPathElement>('.edge > path:first-of-type, .badge-leader'),
    ]
      .filter(visible)
      .map((e) => ({ name: '線', points: points(e), margin: half(e) }));
    for (const region of [...world.querySelectorAll('.region rect')].filter(visible)) {
      const r = rect(region);
      const corners = [
        { x: r.x, y: r.y },
        { x: r.x + r.width, y: r.y },
        { x: r.x + r.width, y: r.y + r.height },
        { x: r.x, y: r.y + r.height },
      ];
      lines.push({ name: '区画の枠', points: [...corners, corners[0]], margin: half(region) });
    }
    const shapes = [
      ...[...world.querySelectorAll('.node > rect')].map((e) => ({ name: '部品', e })),
      ...[...world.querySelectorAll('.step-badge')].map((e) => ({ name: '番号札', e })),
      ...[...world.querySelectorAll('.node-badge')].map((e) => ({ name: '仮の印', e })),
      ...[...world.querySelectorAll('.region-label')].map((e) => ({ name: '区画名', e })),
      ...[...world.querySelectorAll('.stop-mark')].map((e) => ({ name: '停止印', e })),
    ]
      .filter(({ e }) => visible(e))
      .map(({ name, e }) => ({ name, box: outer(e) }));
    for (const line of lines.filter((l) => l.name === '線')) {
      const tip = line.points.at(-1)!;
      shapes.push({ name: '矢印', box: { x: tip.x - 10, y: tip.y - 10, width: 20, height: 20 } });
    }
    const notes = [...world.querySelectorAll('.diagram-annotation')].filter(visible).map((g) => ({
      text: g.querySelector('title')!.textContent!,
      box: outer(g.querySelector('rect')!),
    }));
    const failures: string[] = [];
    for (const [i, note] of notes.entries()) {
      for (const other of notes.slice(i + 1))
        if (near(note.box, other.box, 16)) failures.push(`${note.text} × 注記 ${other.text}`);
      for (const shape of shapes)
        if (near(note.box, shape.box, 16)) failures.push(`${note.text} × ${shape.name}`);
      for (const line of lines)
        if (
          line.points
            .slice(1)
            .some((p, j) => segmentHits(line.points[j], p, note.box, 16 + line.margin))
        )
          failures.push(`${note.text} × ${line.name}`);
    }
    return { notes: notes.length, failures };
  });

const svgReferences = (text: string) =>
  [...text.matchAll(/(?:href|src)="([^"]*)"|url\((?!#)([^)]*)\)/g)]
    .map((m) => m[1] ?? m[2])
    .filter((ref) => !ref.startsWith('data:') && !ref.startsWith('#'));

for (const width of [375, 1280])
  test(`詳細の注記は本体・共有 HTML・SVG のどれでも周りの描画から外側の縁どうしで 16px 離す（${width}px）`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-parameters-clearance-'));
    try {
      await page.setViewportSize({ width, height: 720 });
      let notes = 0;
      for (const perspective of perspectives) {
        await page.goto(`${base}/flow-editor.html`);
        await page.locator('#open').setInputFiles(input);
        await page.locator(`#perspectives [data-value=${perspective}]`).click();
        await page.locator('#detail [data-value=parameters]').click();
        const body = await annotationClearance(page.locator('.canvas svg'));
        expect(body.failures, `本体 ${perspective}`).toEqual([]);
        notes += body.notes;

        // 画面から書き出した SVG は、アイコンを URL ではなく埋め込む。
        await page.locator('.file-menu').evaluate((menu) => {
          (menu as HTMLDetailsElement).open = true;
        });
        const download = page.waitForEvent('download');
        await page.locator('#export-svg').click();
        const svgFile = join(folder, `${perspective}.svg`);
        await (await download).saveAs(svgFile);
        const svgText = readFileSync(svgFile, 'utf8');
        expect(svgText).toContain('<image ');
        expect(svgReferences(svgText), `画面から書き出した SVG ${perspective}`).toEqual([]);

        const html = join(folder, `${perspective}.html`);
        exportFile('html', html, 'parameters', perspective);
        await page.goto(pathToFileURL(html).href);
        const shared = await annotationClearance(page.locator('.canvas svg'));
        expect(shared.failures, `共有 HTML ${perspective}`).toEqual([]);
        notes += shared.notes;

        await page.goto(pathToFileURL(svgFile).href);
        const standalone = await annotationClearance(page.locator('svg').first());
        expect(standalone.failures, `SVG ${perspective}`).toEqual([]);
        notes += standalone.notes;
      }
      // 注記が 1 つもなければ検査にならない。
      expect(notes).toBeGreaterThan(0);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

test('画面（Vite 起動）から書き出す共有 HTML と SVG はアイコンを埋め込み、外部を参照しない', async ({
  page,
}) => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-parameters-screen-'));
  try {
    await page.goto(`${base}/flow-editor.html`);
    await page.locator('#open').setInputFiles(input);
    await page.locator('#detail [data-value=parameters]').click();
    // 開発サーバーでは画面のアイコンが URL で読まれることを前提に、書き出しだけを埋め込みにする。
    await page.locator('.file-menu').evaluate((menu) => {
      (menu as HTMLDetailsElement).open = true;
    });
    const files: Record<string, string> = {};
    for (const [button, name] of [
      ['#export-html', 'shared.html'],
      ['#export-svg', 'shared.svg'],
    ]) {
      const download = page.waitForEvent('download');
      await page.locator(button).click();
      files[name] = join(folder, name);
      await (await download).saveAs(files[name]);
    }
    const svg = readFileSync(files['shared.svg'], 'utf8');
    expect(svg.match(/<image /g)?.length).toBeGreaterThan(0);
    expect(svgReferences(svg)).toEqual([]);
    const html = readFileSync(files['shared.html'], 'utf8');
    expect(html).not.toMatch(/\/src\/assets\/|\/@fs\/|https?:\/\/[^"']*\.svg/);
    // 書き出した HTML を開くと、画像の読み込み制限の下でもアイコンが出る。
    await page.goto(pathToFileURL(files['shared.html']).href);
    await page.locator('#detail [data-value=parameters]').click();
    const hrefs = await page
      .locator('.canvas svg image')
      .evaluateAll((images) => images.map((i) => i.getAttribute('href')!));
    expect(hrefs.length).toBeGreaterThan(0);
    expect(hrefs.filter((href) => !href.startsWith('data:'))).toEqual([]);
    expect(
      await page
        .locator('.canvas svg image')
        .evaluateAll((images) => images.every((i) => (i as SVGImageElement).getBBox().width > 0)),
    ).toBe(true);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('画面でアイコンを読み込めなくても、使わない図は書き出せ、読み込めるようになれば読み直す', async ({
  page,
}) => {
  let failing = true;
  // モジュールとしての読み込み（?import）は通し、画像の本体の読み込みだけを失敗させる。
  await page.route('**/src/assets/aws-*.svg*', (route) =>
    failing && !route.request().url().includes('?import')
      ? route.fulfill({ status: 503, body: '' })
      : route.continue(),
  );
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-parameters-retry-'));
  try {
    await page.goto(`${base}/flow-editor.html`);
    const openMenu = () =>
      page.locator('.file-menu').evaluate((menu) => {
        (menu as HTMLDetailsElement).open = true;
      });
    const save = async (button: string, name: string) => {
      const download = page.waitForEvent('download');
      await page.locator(button).click();
      const file = join(folder, name);
      await (await download).saveAs(file);
      return readFileSync(file, 'utf8');
    };
    // アイコンを使わない図は、読み込みの失敗に関係なく書き出せる。
    await page.locator('#open').setInputFiles('examples/agreement-order.infra');
    await openMenu();
    expect(await save('#export-html', 'order.html')).toContain('<html');
    expect(svgReferences(await save('#export-svg', 'order.svg'))).toEqual([]);

    // アイコンを使う図は、読み込めない間は書き出しを断り、失敗を覚え込まない。
    await page.goto(`${base}/flow-editor.html`);
    await page.locator('#open').setInputFiles(input);
    await page.locator('#detail [data-value=parameters]').click();
    await openMenu();
    await page.locator('#export-svg').click();
    await expect(page.locator('#editor-error')).toContainText('アイコンを読み込めません（503）');
    failing = false;
    const svg = await save('#export-svg', 'parameters.svg');
    expect(svg).toContain('<image ');
    expect(svgReferences(svg)).toEqual([]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// 単体テストはビルドの前に走るため、書き出したテンプレートを使う検査はビルド後のこちらで行う。
test('CLI は --detail parameters で詳細を初期表示にし、既存の指定は parameterView を持たない', () => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-parameters-cli-'));
  try {
    const data = (detail: string) => {
      const output = join(folder, `${detail}.html`);
      exportFile('html', output, detail, 'process');
      return JSON.parse(
        readFileSync(output, 'utf8').match(
          /<script type="application\/json" id="agreement-data">([\s\S]*?)<\/script>/,
        )![1],
      );
    };
    const parameters = data('parameters');
    expect(parameters.initial.parameterView).toBe(true);
    expect(parameters.initial.detailed).toBe(true);
    expect('parameterView' in data('full').initial).toBe(false);
    const wrong = spawnSync(
      process.execPath,
      [
        'dist/cli.js',
        'html',
        input,
        '--style',
        'agreement',
        '--detail',
        'detail',
        '--out',
        join(folder, 'wrong.html'),
      ],
      { encoding: 'utf8' },
    );
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toMatch(/simple\/full\/parameters/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('詳細の未定の設定値は、表示中の処理の両端の部品だけに出し、部品の大きさは変えない', async ({
  page,
}) => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-parameters-undecided-'));
  try {
    const source = join(folder, 'undecided.infra');
    writeFileSync(
      source,
      readFileSync(input, 'utf8').replace(
        'fact encryption state=confirmed value="保存時に暗号化"',
        'fact encryption state=confirmed value="保存時に暗号化"\n      fact memory state=undecided',
      ),
    );
    const html = join(folder, 'undecided.html');
    execFileSync(process.execPath, [
      'dist/cli.js',
      'html',
      source,
      '--style',
      'agreement',
      '--detail',
      'parameters',
      '--perspective',
      'process',
      '--out',
      html,
    ]);
    await page.goto(pathToFileURL(html).href);
    const store = page.locator('.node[data-component=store]');
    const frame = () =>
      store
        .locator('rect')
        .evaluate((r) => ['x', 'y', 'width', 'height'].map((k) => r.getAttribute(k)));
    const overview = await frame();
    // 全体像では出さない。
    await expect(store.locator('.node-parameter', { hasText: 'メモリ：未定' })).toHaveCount(0);
    // 予約データへ書き込む手順（4 番目）では、受け手の部品に出す。
    for (let i = 0; i < 4; i++) await page.locator('#next').click();
    await expect(page.locator('.edge.active')).toHaveAttribute('data-target', 'store');
    await expect(store.locator('.node-parameter', { hasText: 'メモリ：未定' })).toHaveCount(1);
    expect(await frame()).toEqual(overview);
    // 関係のない手順では、また出さない。
    await page.locator('#next').click();
    await expect(page.locator('.edge.active')).not.toHaveAttribute('data-target', 'store');
    await expect(store.locator('.node-parameter', { hasText: 'メモリ：未定' })).toHaveCount(0);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('画面の書き出しは、使わないアイコンを読み込めなくても止めない', async ({ page }) => {
  // Vite は 4KB を超える SVG だけを URL で渡す。図で使わず 4KB を超える KMS の読み込みを失敗させる。
  await page.route('**/src/assets/aws-kms.svg*', (route) =>
    route.request().url().includes('?import')
      ? route.continue()
      : route.fulfill({ status: 503, body: '' }),
  );
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-parameters-unused-'));
  try {
    await page.goto(`${base}/flow-editor.html`);
    await page.locator('#open').setInputFiles(input);
    await page.locator('#detail [data-value=parameters]').click();
    await page.locator('.file-menu').evaluate((menu) => {
      (menu as HTMLDetailsElement).open = true;
    });
    const download = page.waitForEvent('download');
    await page.locator('#export-svg').click();
    const file = join(folder, 'parameters.svg');
    await (await download).saveAs(file);
    const svg = readFileSync(file, 'utf8');
    expect(svg).toContain('<image ');
    expect(svgReferences(svg)).toEqual([]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('画面の書き出しは、アイコンを待つ間に観点を変えても、押した時点の観点で書き出す', async ({
  page,
}) => {
  // 画像の本体の読み込みを遅らせ、書き出しがアイコンを待つ間に観点を切り替える。
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/src/assets/aws-*.svg*', async (route) => {
    if (route.request().url().includes('?import')) return route.continue();
    await gate;
    return route.continue();
  });
  await page.goto(`${base}/flow-editor.html`);
  await page.locator('#open').setInputFiles(input);
  await page.locator('#perspectives [data-value=process]').click();
  await page.locator('#detail [data-value=parameters]').click();
  await page.locator('.file-menu').evaluate((menu) => {
    (menu as HTMLDetailsElement).open = true;
  });
  const download = page.waitForEvent('download');
  await page.locator('#export-svg').click();
  await page.locator('#perspectives [data-value=network]').click();
  await expect(page.locator('#perspectives [data-value=network]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  release();
  expect((await download).suggestedFilename()).toMatch(/^omnodi-process-/);
});
