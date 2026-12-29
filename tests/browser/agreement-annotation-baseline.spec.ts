import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

/**
 * icon や設定値を書いていない図は、「詳細」を足す前（main）と同じ図を描く。
 * 部品・線・番号札に加え、ブラウザーで置く注記の位置と文まで、全観点・全段階・全手順で比べる。
 * ネットワークの観点は、止まる部品の印をオンにした場合も比べる。
 * 基準は main の CLI で AGREEMENT_ANNOTATION_BASELINE=write を付けて作る。
 */
const fixture = 'tests/fixtures/agreement-annotation-baseline.json';
const examples = [
  ...['agreement-audience', 'agreement-branch', 'agreement-order', 'agreement-source'].map(
    (name) => `examples/${name}.infra`,
  ),
  'tests/fixtures/agreement-review/spacing-roadmap.infra',
  'tests/fixtures/agreement-review/network-12-chain.infra',
];
const writing = process.env.AGREEMENT_ANNOTATION_BASELINE === 'write';

for (const width of [375, 1280])
  test(`icon と設定値のない例の注記と配置は main と一致する（${width}px）`, async ({ page }) => {
    test.setTimeout(180_000);
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-annotation-baseline-'));
    const actual: Record<string, string> = {};
    try {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const example of examples) {
        const html = join(folder, `${example.replaceAll('/', '_')}.html`);
        execFileSync(process.execPath, [
          'dist/cli.js',
          'html',
          example,
          '--style',
          'agreement',
          '--out',
          html,
        ]);
        await page.goto(pathToFileURL(html).href);
        const perspectives = await page
          .locator('#perspectives button:not([disabled])')
          .evaluateAll((buttons) => buttons.map((b) => (b as HTMLElement).dataset.value!));
        for (const [perspective, points] of perspectives.flatMap((p): [string, boolean][] =>
          p === 'network'
            ? [
                [p, false],
                [p, true],
              ]
            : [[p, false]],
        )) {
          await page.locator(`#perspectives [data-value=${perspective}]`).click();
          const pressed =
            (await page.locator('#single-points').getAttribute('aria-pressed')) === 'true';
          if (pressed !== points) await page.locator('#single-points').click();
          const details = await page
            .locator('#detail button')
            .evaluateAll((buttons) => buttons.map((b) => (b as HTMLElement).dataset.value!));
          for (const detail of details) {
            await page.locator(`#detail [data-value=${detail}]`).click();
            while ((await page.locator('#previous').isEnabled()) === true)
              await page.locator('#previous').click();
            for (let position = 0; ; position++) {
              const drawn = await page.locator('.canvas svg').evaluate((svg) => {
                const attrs = (e: Element, keys: string[]) => keys.map((k) => e.getAttribute(k));
                return JSON.stringify({
                  nodes: [...svg.querySelectorAll('.node > rect')].map((r) =>
                    attrs(r, ['x', 'y', 'width', 'height']),
                  ),
                  edges: [...svg.querySelectorAll('.edge > path')].map((p) => p.getAttribute('d')),
                  badges: [...svg.querySelectorAll('.step-badge')].map((r) =>
                    attrs(r, ['x', 'y', 'width', 'height']),
                  ),
                  notes: [...svg.querySelectorAll('.diagram-annotation')].map((g) => [
                    g.getAttribute('data-detail'),
                    ...attrs(g.querySelector('rect')!, ['x', 'y', 'width', 'height']),
                    g.querySelector('text')!.textContent,
                  ]),
                  legend: (svg as SVGSVGElement).dataset.annotationLegend ?? '',
                });
              });
              const name = example.replace(/^examples\//, '').replace(/\.infra$/, '');
              const view = points ? `${perspective}+points` : perspective;
              actual[`${name}/${view}/${detail}/${position}/${width}`] = createHash('sha256')
                .update(drawn)
                .digest('hex');
              if (!(await page.locator('#next').isEnabled())) break;
              await page.locator('#next').click();
            }
          }
          if (points) await page.locator('#single-points').click();
        }
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
    const all = JSON.parse(readFileSync(fixture, 'utf8')) as Record<string, string>;
    const expected = Object.fromEntries(
      Object.entries(all).filter(([key]) => key.endsWith(`/${width}`)),
    );
    if (writing) {
      writeFileSync(fixture, `${JSON.stringify({ ...all, ...actual }, null, 2)}\n`);
      return;
    }
    expect(Object.keys(actual).length).toBeGreaterThan(40);
    expect(actual).toEqual(expected);
  });
