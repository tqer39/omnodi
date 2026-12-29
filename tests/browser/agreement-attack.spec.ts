import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { writeAgreementDraft } from '../../src/core/agreement-editor.js';
import { parseDSL } from '../../src/core/parser.js';

const open = 'examples/agreement-attack-open.infra';
let folder: string;
test.beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'omnodi-attack-ui-'));
});
test.afterEach(() => rmSync(folder, { recursive: true, force: true }));
const exportFile = (format: 'html' | 'svg', input: string, ...extra: string[]) => {
  const output = join(folder, `diagram.${format}`);
  execFileSync(process.execPath, [
    ...['dist/cli.js', format, input, '--style', 'agreement', '--perspective', 'security'],
    ...['--out', output, ...extra],
  ]);
  return output;
};
const show = async (page: Page, input: string, ...extra: string[]) =>
  page.goto(pathToFileURL(exportFile('html', input, ...extra)).href);
const notes = (page: Page) =>
  page
    .locator('.diagram-annotation[data-point]')
    .evaluateAll((items) =>
      items
        .map((n) => [
          n.getAttribute('data-point'),
          [...n.querySelectorAll('tspan')].map((t) => t.textContent).join(''),
        ])
        .sort(),
    );
const routes = (page: Page) =>
  page
    .locator('.edge.attack-route')
    .evaluateAll((items) =>
      items.map((e) => `${e.getAttribute('data-source')}>${e.getAttribute('data-target')}`).sort(),
    );
/** 注記の文字の画面上の大きさと、部品・番号札・線・ほかの注記との、縁どうしの最小の空き。 */
const noteMetrics = (page: Page) =>
  page
    .locator('svg')
    .first()
    .evaluate((svg) => {
      const half = (e: Element) => (parseFloat(getComputedStyle(e).strokeWidth) || 0) / 2;
      const box = (e: Element) => {
        const b = (e as SVGGraphicsElement).getBBox();
        return { left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height };
      };
      const others = [
        ...svg.querySelectorAll(
          '.node > rect:first-of-type, .step-badge, .diagram-annotation > rect',
        ),
      ];
      const lines = [...svg.querySelectorAll<SVGPathElement>('.edge > path:first-of-type')];
      return [...svg.querySelectorAll('.diagram-annotation[data-point] > rect')].map((note) => {
        const a = box(note);
        const distance = (b: ReturnType<typeof box>) =>
          Math.hypot(
            Math.max(b.left - a.right, 0, a.left - b.right),
            Math.max(b.top - a.bottom, 0, a.top - b.bottom),
          );
        const text = note.parentElement!.querySelector('text')!;
        return {
          font: parseFloat(getComputedStyle(text).fontSize) * text.getScreenCTM()!.a,
          gap: Math.min(
            ...others.filter((o) => o !== note).map((o) => distance(box(o)) - half(o) - half(note)),
            ...lines.map((line) => {
              const length = line.getTotalLength();
              let min = Infinity;
              for (let at = 0; at <= length; at += 1) {
                const { x, y } = line.getPointAtLength(at);
                min = Math.min(min, distance({ left: x, right: x, top: y, bottom: y }));
              }
              return min - half(line) - half(note);
            }),
          ),
        };
      });
    });
const expectedMarks = [
  ['desk', '● 乗っ取られると機密に届く'],
  ['members', '◆ 1 台で届く'],
  ['screen', '● 乗っ取られると機密に届くとみなす'],
  ['store', '◇ 1 台で届くとみなす'],
];
const drawnRoute = ['desk>members', 'entrance>desk', 'entrance>screen', 'visitor>entrance'];

for (const [width, height, scheme] of [
  [1280, 860, 'light'],
  [390, 844, 'dark'],
] as const)
  test(`セキュリティの観点で乗っ取りの届き方をオン・オフする（${width}px・${scheme}）`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height });
    await show(page, open);
    const button = page.locator('#attack-reach');
    const svg = page.locator('.canvas svg');
    await expect(button).toHaveText('乗っ取りの届き方 オフ');
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.attack-table')).toHaveCount(0);
    const before = await svg.evaluate((s) => s.outerHTML);
    const lineCount = await page.locator('.edge').count();

    await button.click();
    await expect(button).toHaveText('乗っ取りの届き方 オン');
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(button).toBeFocused();
    await expect(page.locator('#inspection-scope')).toContainText('乗っ取りの届き方');
    for (const [id, text] of expectedMarks) {
      // 16px 空けて置けない注記は図の下に出る。どちらでも、読み上げ用の題には必ず残す。
      await expect(page.locator(`.node[data-component="${id}"] > title`)).toContainText(text);
      await expect(
        page
          .locator(`.diagram-annotation[data-point="${id}"], [data-detail-full="point ${id}"]`)
          .first(),
      ).toContainText(text);
    }
    if (width === 1280) expect(await notes(page)).toEqual(expectedMarks);
    const metrics = await noteMetrics(page);
    expect(metrics.length).toBeGreaterThan(0);
    for (const { font, gap } of metrics) {
      expect(font).toBeGreaterThanOrEqual(14 - 1e-6);
      expect(gap).toBeGreaterThanOrEqual(16 - 0.01);
    }
    // 色のほかに、帯の数と太さで 3 種類を分ける。▲/△ の二重枠は使わない。
    const bars = (id: string) =>
      page
        .locator(`.node[data-component="${id}"] .attack-bar`)
        .evaluateAll((items) => items.map((b) => getComputedStyle(b).strokeWidth));
    expect(await bars('members')).toEqual(['4px', '4px']);
    expect(await bars('store')).toEqual(['1.5px', '1.5px']);
    expect(await bars('desk')).toEqual(['4px']);
    expect(await bars('booking')).toEqual([]);
    await expect(page.locator('.single-point, .single-point-inner')).toHaveCount(0);
    // 描いた経路だけを太くし、みなした近道の線は足さない。
    expect(await routes(page)).toEqual(drawnRoute);
    await expect(page.locator('.edge')).toHaveCount(lineCount);

    const table = page.locator('.attack-table');
    expect(
      await table
        .locator('tbody tr')
        .evaluateAll((rows) => rows.map((r) => [...r.children].map((c) => c.textContent))),
    ).toEqual([
      [
        '予約データ',
        '1 台で届くとみなす',
        '利用者 → 予約の入口 → ［予約の画面］ → 予約データ',
        '予約の画面 → 予約データ、会員の窓口 → 予約データ を止めると書かれていない',
      ],
      ['会員データ', '1 台で届く', '利用者 → 予約の入口 → ［会員の窓口］ → 会員データ', 'なし'],
    ]);
    await expect(table).not.toContainText('許可済み');
    expect(
      await table.evaluate((section) =>
        [section, ...section.querySelectorAll('table, tbody :is(td, th)')].some(
          (e) => e.scrollWidth > e.clientWidth + 1,
        ),
      ),
    ).toBe(false);

    await button.click();
    await expect(table).toHaveCount(0);
    await expect(page.locator('#inspection-scope')).toBeHidden();
    expect(await svg.evaluate((s) => s.outerHTML)).toBe(before);
  });

test('狭い画面でも、ボタンを足した分で図の枠を低くしない', async ({ page }) => {
  await show(page, 'tests/fixtures/agreement-review/spacing-roadmap.infra');
  for (const width of [320, 360, 375, 400, 600, 700]) {
    await page.setViewportSize({ width, height: 860 });
    const toolbar = page.locator('.toolbar.secondary');
    const height = () => toolbar.evaluate((e) => (e as HTMLElement).offsetHeight);
    await expect(page.locator('#attack-reach')).toBeVisible();
    const added = await height();
    // ボタンを足す前の操作欄と比べる。次の描画でボタンは戻る。
    await page.locator('#attack-reach').evaluate((e) => e.remove());
    expect(added, `${width}px`).toBe(await height());
  }
});

test('止まる部品の印と乗っ取りの届き方は、片方をオンにするともう片方がオフになる', async ({
  page,
}) => {
  await show(page, open);
  const attack = page.locator('#attack-reach');
  const points = page.locator('#single-points');
  const perspective = (name: string) => page.click(`#perspectives [data-value="${name}"]`);
  await attack.click();
  await perspective('network');
  await expect(attack).toHaveCount(0);
  await expect(page.locator('.attack-table, .attack-route, .attack-bar')).toHaveCount(0);
  await points.click();
  await expect(page.locator('.node.single-point').first()).toBeVisible();
  await perspective('security');
  await expect(attack).toHaveAttribute('aria-pressed', 'false');
  await expect(points).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.attack-table, .single-point')).toHaveCount(0);
  await attack.click();
  await expect(points).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.attack-table')).toHaveCount(1);
  await perspective('network');
  await expect(page.locator('.single-point')).toHaveCount(0);
  // もう片方をオンにしなければ、戻ったときもオンのまま。
  await perspective('security');
  await expect(attack).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.attack-table')).toHaveCount(1);
});

test('手順を進めても、くわしく・詳細・描き足しでも、印と表を保つ', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await show(page, open, '--attack', 'true');
  await page.click('#next');
  await page.click('#next');
  await expect(page.locator('.edge.active.attack-route')).toHaveAttribute('data-target', 'screen');
  for (const detail of ['full', 'parameters', 'simple']) {
    await page.click(`#detail [data-value="${detail}"]`);
    await expect(page.locator('.node .attack-bar')).toHaveCount(6);
    await expect(page.locator('.attack-table tbody tr')).toHaveCount(2);
  }
  await page.click('#presentation [data-value="build"]');
  // まだ描いていない部品の注記は出さない。
  await expect(page.locator('.diagram-annotation[data-point="members"]')).toHaveCount(0);
  await expect(page.locator('.attack-table tbody tr')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('再生中は、現在の手順と止める先の枠を、▲/△ と乗っ取りの印の枠より優先する', async ({
  page,
}) => {
  const frames = () =>
    page.evaluate(() => {
      // 配色の変数を、比べられる rgb に直す。
      const probe = document.querySelector('.agreement')!.appendChild(document.createElement('i'));
      const color = (name: string) => {
        probe.style.color = `var(${name})`;
        return getComputedStyle(probe).color;
      };
      const names = new Map(['--accent', '--danger', '--ink'].map((n) => [color(n), n]));
      probe.remove();
      const strokes = (selector: string) =>
        Object.fromEntries(
          [...document.querySelectorAll(selector)].map((e) => [
            e.closest('.node')!.getAttribute('data-component'),
            names.get(getComputedStyle(e).stroke),
          ]),
        );
      return {
        outer: strokes('.node > rect:first-of-type'),
        inner: strokes('.node :is(.attack-bar, .single-point-inner)'),
      };
    });
  await show(page, open, '--attack', 'true');
  let { outer } = await frames();
  expect([outer.store, outer.members, outer.desk]).toEqual(['--ink', '--danger', '--ink']);
  // 手順 6（会員の窓口 → 会員データ）。印の付いた部品も、現在の手順の青い枠になる。
  for (let i = 0; i < 6; i++) await page.click('#next');
  let inner: Awaited<ReturnType<typeof frames>>['inner'];
  ({ outer, inner } = await frames());
  expect([outer.desk, outer.members, outer.store]).toEqual(['--accent', '--accent', '--ink']);
  expect([inner.desk, inner.members]).toEqual(['--ink', '--danger']);
  // 手順 7（利用者 → 予約データを止める）。止める先は赤い枠になる。
  await page.click('#next');
  ({ outer, inner } = await frames());
  expect([outer.store, inner.store]).toEqual(['--danger', '--ink']);

  await page.click('#perspectives [data-value="network"]');
  await page.click('#single-points');
  ({ outer } = await frames());
  expect([outer.entrance, outer.screen]).toEqual(['--danger', '--ink']);
  await page.click('#next');
  await page.click('#next');
  ({ outer, inner } = await frames());
  expect([outer.entrance, outer.screen, inner.entrance]).toEqual([
    '--accent',
    '--accent',
    '--danger',
  ]);
});

test('2 台以上の図は印を付けず、表に結果だけを出す', async ({ page }) => {
  await show(page, 'examples/agreement-attack.infra', '--attack', 'true');
  await expect(page.locator('.attack-bar, .attack-route, [data-point]')).toHaveCount(0);
  await expect(page.locator('.attack-table tbody tr')).toHaveText(
    /予約データ.*図の設計では 2 台以上.*示せる経路なし.*なし/,
  );
});

test('オンにした HTML と SVG の書き出しにも、印と表を出す', async ({ page }) => {
  await show(page, open, '--attack', 'true');
  await expect(page.locator('#attack-reach')).toHaveAttribute('aria-pressed', 'true');
  expect(await notes(page)).toEqual(expectedMarks);
  await expect(page.locator('.attack-table tbody tr')).toHaveCount(2);

  const plain = readFileSync(exportFile('svg', open), 'utf8');
  expect(plain).not.toContain('attack');
  expect(readFileSync(exportFile('svg', open, '--attack', 'false'), 'utf8')).toBe(plain);
  await page.setContent(readFileSync(exportFile('svg', open, '--attack', 'true'), 'utf8'));
  expect(await notes(page)).toEqual(expectedMarks);
  expect(await routes(page)).toEqual(drawnRoute);
  const table = page.locator('g.attack-table');
  for (const text of ['機密データ', '分からないところ', '会員データ', '1 台で届くとみなす'])
    await expect(table.getByText(text, { exact: true })).toHaveCount(1);
  // 表の文字は枠に収まり、図の外へ出ない。
  expect(
    await table.evaluate((group) => {
      const view = group.closest('svg')!.viewBox.baseVal;
      const cells = [...group.querySelectorAll('rect')].map((r) => r.getBBox());
      return [...group.querySelectorAll('text')].every((t) => {
        const b = t.getBBox();
        return cells.some(
          (c) =>
            b.x >= c.x &&
            b.x + b.width <= c.x + c.width &&
            b.y >= c.y &&
            b.y + b.height <= c.y + c.height &&
            c.x + c.width <= view.width &&
            c.y + c.height <= view.height,
        );
      });
    }),
  ).toBe(true);
});

test('流れを書く画面でも、表示中のオン・オフのまま SVG と HTML をダウンロードする', async ({
  page,
}) => {
  await page.goto(new URL('../../artifacts/agreement/entry.html', import.meta.url).href);
  await page.getByRole('button', { name: '白紙から書く', exact: true }).click();
  await page.locator('#open').setInputFiles({
    name: 'design.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      writeAgreementDraft(parseDSL(readFileSync(open, 'utf8')).diagram!.agreement!),
    ),
  });
  await page.getByRole('button', { name: 'セキュリティ', exact: true }).click();
  const download = async (name: string) => {
    const button = page.getByRole('button', { name });
    if (!(await button.isVisible())) await page.locator('.file-menu > summary').click();
    const event = page.waitForEvent('download');
    await button.click();
    return readFileSync((await (await event).path())!, 'utf8');
  };
  const svg = 'この観点・章の SVG をダウンロード';
  const html = 'HTML をダウンロード';
  expect(await download(svg)).not.toContain('attack');
  expect(await download(html)).not.toContain('"attackReach":true');
  await page.locator('#attack-reach').click();
  const marked = await download(svg);
  for (const text of ['class="attack-table"', '◆ 1 台で届く', '［会員の窓口］'])
    expect(marked).toContain(text);
  // 書き出した人の詳しさとループは引き継がず、いつもの「やさしく」で開く。
  await page.click('#detail [data-value="full"]');
  await page.click('#loop');
  const shared = join(folder, 'shared.html');
  writeFileSync(shared, await download(html));
  await page.goto(pathToFileURL(shared).href);
  await expect(page.locator('.attack-table tbody tr')).toHaveCount(2);
  await expect(page.locator('#detail [data-value="simple"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('#loop')).toHaveAttribute('aria-pressed', 'false');
});
