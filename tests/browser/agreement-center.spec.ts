import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseDSL } from '../../src/core/parser.js';
import { serializeDSL } from '../../src/core/serialize.js';
import { expectAgreementGeometry } from './agreement-geometry.js';

/** 製品名が 1 行に入らない部品と、仮の製品・権限を持つ架空の図。 */
const longProducts = `diagram "架空の長い製品名" {
  agreement {
    component reader "読む人" role="利用者"
    component stream "流れの受け口" role="配信" product="Amazon Managed Streaming for Apache Kafka"
    component search "探す係" role="検索" product="Amazon OpenSearch Serverless" { fact timeout state=confirmed value="10 秒" }
    component keep "記録" role="保管" { fact product state=tentative value="Amazon DynamoDB Accelerator" }
    flow main "調べる" {
      chapter first "調べる流れ" components=[reader, stream, search, keep] {
${['process', 'network', 'authentication', 'security']
  .map(
    (p) => `
        step ${p}1 reader -> stream perspective=${p} action="頼む" description="受け口に頼みます。" intent=allow { fact permissionScope state=tentative value="予約の表だけ" }
        step ${p}2 stream -> search perspective=${p} action="渡す" description="探す係に渡します。" intent=allow
        step ${p}3 search -> keep perspective=${p} action="残す" description="記録に残します。" intent=allow { fact permissionScope state=tentative value="予約の表だけ" }`,
  )
  .join('')}
      }
    }
  }
}`;

/** 部品ごとに、中身のまとまりの中心と枠の中心のずれ、行ごとの横のずれ、枠からのはみ出しを測る。 */
const contents = (page: Page) =>
  page.locator('.canvas svg').evaluate((svg) =>
    [...svg.querySelectorAll<SVGGElement>('.node')].map((node) => {
      const frame = node.querySelector('rect')!.getBBox();
      const parts = [
        ...node.querySelectorAll<SVGGraphicsElement>(
          '.node-icon, .node-label, .node-subtitle, .node-parameter',
        ),
      ];
      const boxes = parts.map((part) => part.getBBox());
      const top = Math.min(...boxes.map((b) => b.y));
      const bottom = Math.max(...boxes.map((b) => b.y + b.height));
      const middle = frame.x + frame.width / 2;
      // 折り返した名前は、行ごとに中央にあるかを文字の位置で確かめる。
      const lines = [...node.querySelectorAll<SVGTSpanElement>('.node-label tspan')].map((line) => {
        const count = line.getNumberOfChars();
        const label = line.closest('text')!;
        const before = [...label.querySelectorAll('tspan')]
          .slice(0, [...label.querySelectorAll('tspan')].indexOf(line))
          .reduce((sum, l) => sum + l.getNumberOfChars(), 0);
        const first = label.getExtentOfChar(before);
        const last = label.getExtentOfChar(before + count - 1);
        return (first.x + last.x + last.width) / 2 - middle;
      });
      return {
        id: node.dataset.component!,
        icon: !!node.querySelector('.node-icon'),
        subtitle: [...node.querySelectorAll('.node-subtitle')].map(
          (line) => line.lastChild!.textContent!,
        ),
        product: node.querySelector('.node-subtitle > title')?.textContent ?? '',
        wide: boxes.some((b) => b.x < frame.x + 2 || b.x + b.width > frame.x + frame.width - 2),
        vertical: Math.abs((top + bottom) / 2 - frame.y - frame.height / 2),
        horizontal: Math.max(
          ...boxes.map((b) => Math.abs(b.x + b.width / 2 - middle)),
          ...lines.map(Math.abs),
        ),
        outside: top < frame.y || bottom > frame.y + frame.height,
        font: Math.min(
          ...parts
            .filter((part) => part.matches('text'))
            .map((part) => parseFloat(getComputedStyle(part).fontSize)),
        ),
      };
    }),
  );

for (const width of [1280, 400])
  for (const colorScheme of ['light', 'dark'] as const)
    test(`部品の中身を全観点・全段階で中央に揃え、icon のある部品は常にアイコンを出す（${width}px・${colorScheme}）`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      page.setDefaultTimeout(10_000);
      const folder = mkdtempSync(join(tmpdir(), 'omnodi-center-'));
      const long = join(folder, 'long.infra');
      writeFileSync(long, longProducts);
      try {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        for (const [input, icons] of [
          [
            'examples/agreement-parameters.infra',
            ['edge', 'gateway', 'handler', 'signin', 'store'],
          ],
          ['examples/agreement-source.infra', []],
          [long, []],
        ] as const) {
          const html = join(folder, 'diagram.html');
          execFileSync(process.execPath, [
            'dist/cli.js',
            'html',
            input,
            '--style',
            'agreement',
            '--out',
            html,
          ]);
          await page.goto(pathToFileURL(html).href);
          const values = (group: string) =>
            page
              .locator(`${group} button:not([disabled])`)
              .evaluateAll((buttons) => buttons.map((b) => (b as HTMLElement).dataset.value!));
          for (const perspective of await values('#perspectives')) {
            await page.locator(`#perspectives [data-value=${perspective}]`).click();
            for (const detail of await values('#detail')) {
              await page.locator(`#detail [data-value=${detail}]`).click();
              for (const marked of perspective === 'network' ? [false, true] : [false]) {
                const points = page.locator('#single-points');
                // 印のボタンはネットワークの観点でだけ押せる。
                if (
                  perspective === 'network' &&
                  ((await points.getAttribute('aria-pressed')) === 'true') !== marked
                )
                  await points.click();
                for (const step of [0, 1]) {
                  if (step) await page.locator('#next').click();
                  const label = `${input} ${perspective} ${detail} 印=${marked} 手順=${step}`;
                  for (const n of await contents(page)) {
                    // 字面の位置は画素に丸められるため、1px までの差を許す。
                    expect(n.vertical, `${label} ${n.id} 縦`).toBeLessThanOrEqual(1);
                    expect(n.horizontal, `${label} ${n.id} 横`).toBeLessThanOrEqual(1);
                    expect(n.wide, `${label} ${n.id} 左右のはみ出し`).toBe(false);
                    // 製品名は「…」で切らず、折り返しても英単語を分けない。
                    expect(n.subtitle.length > 0, `${label} ${n.id} 製品名`).toBe(
                      detail !== 'simple',
                    );
                    expect(n.subtitle.join(''), `${label} ${n.id} 製品名`).not.toContain('…');
                    const compact = (text: string) => text.replaceAll(' ', '');
                    expect(compact(n.subtitle.join(''))).toBe(compact(n.product));
                    for (const word of n.subtitle.flatMap((line) => line.match(/[A-Za-z]+/g) ?? []))
                      expect(n.product.match(/[A-Za-z]+/g), `${label} ${n.id}`).toContain(word);
                    expect(n.outside, `${label} ${n.id} はみ出し`).toBe(false);
                    expect(n.font, `${label} ${n.id} 文字`).toBeGreaterThanOrEqual(14);
                    expect(n.icon, `${label} ${n.id} アイコン`).toBe(
                      (icons as readonly string[]).includes(n.id),
                    );
                  }
                }
                // 注記の行は、閉じ括弧や読点で始めず、開き括弧で終えない。
                const notes = await page.locator('.diagram-detail-label tspan').allTextContents();
                for (const line of notes)
                  expect(line, `${input} ${perspective} ${detail}`).not.toMatch(
                    /^[）」』、。：／]|[（「『]$/,
                  );
                await expectAgreementGeometry(page);
                await page.locator('#previous').click();
              }
            }
          }
        }
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    });

for (const width of [375, 1280])
  test(`長い製品名があっても、やさしくとくわしくで図を動かさない（${width}px）`, async ({
    page,
  }) => {
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-same-layout-'));
    try {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const [file, product, only] of [
        ['examples/agreement-order.infra', 'AWS Application Load Balancer', '注文の入口'],
        ['examples/agreement-order.infra', 'Amazon RDS for PostgreSQL', '注文の入口'],
        [
          'tests/fixtures/agreement-review/network-12-chain.infra',
          'Amazon Managed Streaming for Apache Kafka',
          undefined,
        ],
        ['examples/agreement-source.infra', 'Amazon Managed Streaming for Apache Kafka', undefined],
      ] as const) {
        const diagram = parseDSL(readFileSync(file, 'utf8')).diagram!;
        for (const c of diagram.agreement!.components)
          if (!only || c.label === only) {
            c.product = product;
            c.facts = c.facts.filter((f) => f.key !== 'product');
          }
        const input = join(folder, 'long.infra');
        const html = join(folder, 'diagram.html');
        writeFileSync(input, serializeDSL(diagram));
        execFileSync(process.execPath, [
          'dist/cli.js',
          'html',
          input,
          '--style',
          'agreement',
          '--out',
          html,
        ]);
        await page.goto(pathToFileURL(html).href);
        const geometry = () =>
          page.locator('.canvas svg').evaluate((svg) => {
            const of = (selector: string, names: string[]) =>
              [...svg.querySelectorAll(selector)].map((e) => names.map((n) => e.getAttribute(n)));
            const box = ['x', 'y', 'width', 'height'];
            return {
              view: svg.getAttribute('viewBox'),
              nodes: of('.node > rect', box),
              regions: of('.region rect', box),
              lines: of('.edge > path', ['d']),
              badges: of('.step-badge', box),
            };
          });
        for (const perspective of await page
          .locator('#perspectives button:not([disabled])')
          .evaluateAll((buttons) => buttons.map((b) => (b as HTMLElement).dataset.value!))) {
          await page.locator(`#perspectives [data-value=${perspective}]`).click();
          await page.locator('#detail [data-value=simple]').click();
          const simple = await geometry();
          await page.locator('#detail [data-value=full]').click();
          expect(await geometry(), `${product} ${perspective}`).toEqual(simple);
          const source = page.locator('#detail [data-value=source]:not([disabled])');
          if (await source.count()) {
            await source.click();
            expect(await geometry(), `${file} ${perspective} アプリの処理`).toEqual(simple);
          }
          expect(simple.nodes.length).toBeGreaterThan(0);
          expect(simple.lines.length).toBeGreaterThan(0);
          await expectAgreementGeometry(page);
        }
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

for (const width of [375, 1280])
  test(`注記は語を途中で割らず、全文を短縮せずに出す（${width}px）`, async ({ page }) => {
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-note-words-'));
    try {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const input of [
        'examples/agreement-audience.infra',
        'tests/fixtures/agreement-review/spacing-signin.infra',
        'examples/agreement-order.infra',
      ]) {
        const html = join(folder, 'diagram.html');
        execFileSync(process.execPath, [
          'dist/cli.js',
          'html',
          input,
          '--style',
          'agreement',
          '--out',
          html,
        ]);
        await page.goto(pathToFileURL(html).href);
        await page.locator('#perspectives [data-value=authentication]').click();
        await page.locator('#detail [data-value=full]').click();
        const count = await page.locator('.step-list li').count();
        for (let i = 1; i <= count; i++) {
          await page.locator('#next').click();
          const notes = await page
            .locator('.diagram-detail-label')
            .evaluateAll((labels) =>
              labels.map((l) => [...l.querySelectorAll('tspan')].map((t) => t.textContent ?? '')),
            );
          const label = `${input} 手順${i} ${JSON.stringify(notes)}`;
          // 表示中の手順の注記は、図の中に全文がある。
          expect(
            notes.some((lines) => /トークン/.test(lines.join(''))),
            label,
          ).toBe(true);
          for (const lines of notes) {
            expect(lines.join(''), label).not.toContain('…');
            for (const word of ['トークン', '認証', '範囲', '未定'])
              expect(lines.join('｜').split(word).length, `${label} ${word}`).toBe(
                lines.join('').split(word).length,
              );
          }
        }
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

for (const colorScheme of ['light', 'dark'] as const)
  test(`指した手順は、いまの手順を残して太い帯・外枠・番号で示す（${colorScheme}）`, async ({
    page,
  }) => {
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-hover-'));
    try {
      const html = join(folder, 'diagram.html');
      execFileSync(process.execPath, [
        'dist/cli.js',
        'html',
        'examples/agreement-parameters.infra',
        '--style',
        'agreement',
        '--out',
        html,
      ]);
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await page.goto(pathToFileURL(html).href);
      for (const perspective of ['process', 'network', 'authentication', 'security']) {
        await page.locator(`#perspectives [data-value=${perspective}]`).click();
        await page.locator('#next').click();
        // 手順が 1 つだけの観点では、いまの手順そのものを指す。
        const last = await page.locator('.step-list li').count();
        await page.locator(`.step-list [data-position="${last}"]`).hover();
        const look = await page.locator('.canvas svg').evaluate((svg) => {
          const style = (selector: string) => getComputedStyle(svg.querySelector(selector)!);
          const luminance = (color: string) => {
            const [r, g, b] = color.match(/[\d.]+/g)!.map((v) => {
              const c = Number(v) / 255;
              return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const contrast = (a: string, b: string) => {
            const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
            return (high + 0.05) / (low + 0.05);
          };
          const edge = style('.preview-edge');
          const row = getComputedStyle(document.querySelector('.step-list li.preview')!, '::after');
          return {
            dash: [edge.strokeDasharray, style('.preview-node').strokeDasharray, row.borderStyle],
            edge: parseFloat(edge.strokeWidth),
            current: parseFloat(style('.edge.active > path').strokeWidth),
            colors: [edge.stroke, style('.edge.active > path').stroke],
            contrast: contrast(edge.stroke, style('.node rect').fill),
            number: (
              svg.querySelector('.preview-number-label') ??
              svg.querySelector('.edge.active .step-badge + text')
            )?.textContent,
          };
        });
        expect(look.dash, perspective).toEqual(['none', 'none', 'solid']);
        expect(look.edge).toBeGreaterThanOrEqual(look.current * 2);
        expect(look.colors[0]).not.toBe(look.colors[1]);
        expect(look.contrast).toBeGreaterThanOrEqual(4.5);
        expect(look.number).toBe(String(last));
        await page.mouse.move(0, 0);
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
