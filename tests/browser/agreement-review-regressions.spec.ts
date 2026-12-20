import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expectAgreementGeometry } from './agreement-geometry.js';

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

async function shared(page: Page, components: string, steps: string, run: () => Promise<void>) {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-review-'));
  try {
    const input = join(folder, 'fictional.infra'),
      output = join(folder, 'shared.html');
    writeFileSync(
      input,
      `diagram "架空の受付" { agreement { ${components}
      flow f "受け渡し" { chapter first "受付" components=[${[...components.matchAll(/component (\w+)/g)].map((m) => m[1]).join(',')}] { ${steps} } }
    } }`,
    );
    execFileSync(process.execPath, [
      'dist/cli.js',
      'html',
      input,
      '--style',
      'agreement',
      '--out',
      output,
    ]);
    await page.goto(pathToFileURL(output).href);
    await run();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const component = (id: string, extra = '') =>
  `component ${id} "受付${id}" role="架空の役割${id}" ${extra}`;
const step = (id: string, a: string, b: string, action = '届ける', extra = '') =>
  `step ${id} ${a} -> ${b} perspective=process action="${action}" description="資料を届けます。" intent=allow ${extra}`;

test('14px の長いシーケンス文を両端のライフライン内に折り返す', async ({ page }) => {
  await shared(
    page,
    ['a', 'b', 'c', 'd', 'e'].map((id) => component(id)).join('\n'),
    [
      step('s1', 'a', 'b'),
      step('s2', 'b', 'c'),
      step('s3', 'c', 'd'),
      step('s4', 'd', 'e'),
      step('long', 'a', 'e', '架空の資料を確認して担当する受付へ順番に届ける'.repeat(5)),
    ].join('\n'),
    async () => {
      await page.locator('.step-list li').last().click();
      const lines = await page
        .locator('.sequence-message[data-step="long"] tspan')
        .evaluateAll((spans) =>
          spans.map((s) => {
            const r = (s as SVGGraphicsElement).getBBox();
            return {
              left: r.x,
              right: r.x + r.width,
              font: parseFloat(getComputedStyle(s).fontSize),
            };
          }),
        );
      expect(lines.length).toBeGreaterThan(1);
      for (const line of lines) {
        expect(line.font).toBeGreaterThanOrEqual(14);
        expect(line.left).toBeGreaterThanOrEqual(80);
        expect(line.right).toBeLessThanOrEqual(720);
      }
    },
  );
});

test('混雑のため最初から描かなかった補助行も SVG の全文に残す', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await shared(
    page,
    Array.from({ length: 12 }, (_, i) => component(`n${i}`)).join('\n'),
    Array.from({ length: 11 }, (_, i) =>
      step(
        `s${i}`,
        `n${i}`,
        `n${i + 1}`,
        '依頼する',
        `{ fact authenticationKind state=confirmed value="${i < 5 ? 'identity' : 'system'}" }`,
      ).replace('perspective=process', 'perspective=authentication'),
    ).join('\n'),
    async () => {
      await page.locator('#reading-width').click();
      await page.getByRole('button', { name: '認証', exact: true }).click();
      await page.getByRole('button', { name: 'くわしく', exact: true }).click();
      await expect(page.locator('.node-subtitle')).toHaveCount(0);
      const svg = await page.evaluate(() =>
        (window as unknown as { __agreementSVG: () => string }).__agreementSVG(),
      );
      await page.setContent(svg);
      const legend = await page.locator('.branch-legend').textContent();
      for (let i = 0; i < 12; i++) expect(legend).toMatch(new RegExp(`架空の役割n${i}(?![0-9])`));
    },
  );
});

test('空白のない注記の全文も 400px の画面に折り返す', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 720 });
  const url = 'https://example.invalid/' + 'a'.repeat(300);
  await shared(
    page,
    component('a') + '\n' + component('b'),
    step('s', 'a', 'b', '届ける', `{ fact protocol state=confirmed value="${url}" }`),
    async () => {
      await page.getByRole('button', { name: 'くわしく', exact: true }).click();
      await expect(page.locator('.annotation-details')).toContainText(url);
      const overflow = await page
        .locator('.annotation-details')
        .evaluate((e) => e.scrollWidth - e.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    },
  );
});

test('システム自身の権限を本人確認と言い換えない', async ({ page }) => {
  await shared(
    page,
    component('a', '{ fact authenticationKind state=confirmed value="system" }') +
      '\n' +
      component('b'),
    step(
      's',
      'a',
      'b',
      '届ける',
      '{ fact authenticationKind state=confirmed value="system" }',
    ).replace('perspective=process', 'perspective=authentication'),
    async () => {
      await page.getByRole('button', { name: '認証', exact: true }).click();
      await expect(page.locator('.region-label')).toContainText(['システムの操作権限']);
      await expect(page.locator('.region-label')).not.toContainText(['システムの確認']);
      await page.getByRole('button', { name: 'くわしく', exact: true }).click();
      await expect(page.locator('.region-label')).toContainText(['システム自身の権限']);
    },
  );
});

for (const surface of ['本体', '共有 HTML'])
  for (const width of [375, 700, 1280])
    for (const fixture of ['branch-width', 'tentative-routes'])
      test(`分岐を選び直しても既存図と札が収まる（${surface}、${width}px、${fixture}）`, async ({
        page,
      }) => {
        const folder = mkdtempSync(join(tmpdir(), 'omnodi-review-width-'));
        try {
          const input = join(process.cwd(), 'tests/fixtures/agreement-review', `${fixture}.infra`);
          await page.setViewportSize({ width, height: 900 });
          await page.emulateMedia({ reducedMotion: 'reduce' });
          if (surface === '本体') {
            await page.goto(
              `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}/flow-editor.html`,
            );
            await page.locator('#open').setInputFiles(input);
          } else {
            const html = join(folder, 'shared.html');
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
          }
          await expect(page.locator('.node')).toHaveCount(3);
          await expectAgreementGeometry(page);
          const positions = await page
            .locator('.node rect')
            .evaluateAll((nodes) => nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')]));
          await page.getByRole('button', { name: '描き足し', exact: true }).click();
          for (const outcome of ['ある', 'ない']) {
            await page.locator('.step-list li').first().click();
            await page.getByRole('button', { name: outcome, exact: true }).click();
            for (let i = 0; i < 28 && (await page.locator('#next').isEnabled()); i++)
              await page.locator('#next').click();
            await page.locator('.canvas').focus();
            await page.mouse.move(0, 0);
            await expectAgreementGeometry(page);
            expect(
              await page
                .locator('.node rect')
                .evaluateAll((nodes) =>
                  nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')]),
                ),
            ).toEqual(positions);
            const loose = await page.locator('.step-badge').evaluateAll(
              (badges) =>
                badges.filter((b) => {
                  if (getComputedStyle(b).visibility === 'hidden') return false;
                  const r = (b as SVGGraphicsElement).getBBox(),
                    t = (b.nextElementSibling as SVGGraphicsElement).getBBox();
                  return r.width > t.width + 24;
                }).length,
            );
            expect(loose).toBe(0);
          }
        } finally {
          rmSync(folder, { recursive: true, force: true });
        }
      });
