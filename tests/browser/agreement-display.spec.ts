import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expectAgreementGeometry } from './agreement-geometry.js';
import { factLabels, simpleFactLabels } from '../../src/core/agreement-view.js';

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const base = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;
const longNote = '架空の受付で受け取った資料の内容を確かめてから、担当者が読める場所へ届ける方法';
const pairs = [
  'a b',
  'b c',
  'c d',
  'd a',
  'a b',
  'b e',
  'c a',
  'b c',
  'e f',
  'b c',
  'c a',
  'b c',
  'c a',
  'f b',
  'b c',
  'd e',
  'a b',
  'a b',
  'e f',
  'b c',
  'f a',
  'b c',
  'e f',
  'b c',
  'd a',
  'a b',
  'b c',
  'e f',
  'b c',
  'f b',
  'e f',
  'b c',
];
// 公開できる架空の入力だけで、多数の分岐・共有番号・まとめ札・長い注記を再現する。
const source = `diagram "架空の資料受付" {
  agreement {
    ${['a', 'b', 'c', 'd', 'e', 'f']
      .map(
        (id, i) => `component ${id} "受付${i + 1}" role="資料の受け渡し" {
      fact zone state=confirmed value="${i < 2 ? '入口' : i < 4 ? '確認場所' : '保管場所'}"
      fact zoneReason state=tentative value="${longNote.repeat(3)}"
      fact redundancy state=undecided
      fact trustLevel state=undecided
      ${Object.keys(factLabels)
        .filter((k) => !['zone', 'zoneReason', 'redundancy', 'trustLevel'].includes(k))
        .map((k) => `fact ${k} state=undecided`)
        .join('\n')}
    }`,
      )
      .join('\n')}
    flow reception "資料の流れ" {
      chapter first "資料の受け渡し" components=[a,b,c,d,e,f] {
        ${['process', 'network', 'authentication', 'security']
          .flatMap((p) =>
            pairs.map((pair, i) => {
              const [a, b] = pair.split(' ');
              return `step ${p}${i} ${a} -> ${b} perspective=${p} action="受け渡し${i + 1}" description="資料を届けます。" intent=allow {
            fact protocol state=confirmed value="${longNote.repeat(3)}"
            fact permissionScope state=tentative value="資料を読む操作だけ"
            fact encryption state=undecided
          }`;
            }),
          )
          .join('\n')}
      }
    }
  }
}`;

for (const surface of ['本体', '共有 HTML'])
  for (const scenario of ['側面の仮', '分岐の番号'])
    test(`${scenario}でも接続と札を読める（${surface}）`, async ({ page }) => {
      const folder = mkdtempSync(join(tmpdir(), 'omnodi-badge-branches-'));
      try {
        const dense = scenario === '側面の仮';
        const components = dense
          ? Array.from(
              { length: 12 },
              (_, i) =>
                `component n${i} "受付${i + 1}" role="窓口" { fact product state=tentative value="架空の候補" }`,
            ).join('\n')
          : 'component a "依頼元" role="依頼元"\ncomponent b "受付" role="受付"\ncomponent c "保管先" role="保管先"';
        const pairs = [
          ...Array.from({ length: 7 }, (_, i) => [0, i + 1]),
          [1, 8],
          [1, 9],
          [2, 10],
          [2, 11],
          [3, 9],
        ];
        const steps = dense
          ? pairs
              .map(
                ([a, b], i) =>
                  `step s${i} n${a} -> n${b} perspective=process action="渡す${i}" description="資料を渡します。" intent=allow`,
              )
              .join('\n')
          : `
        step choose a -> b perspective=process action="確かめる" description="資料を確かめます。" intent=allow decision="資料がそろっているか" outcomes=["進む","戻る"]
        step prepare a -> c perspective=process action="準備する" description="置き場所を用意します。" intent=allow
        ${Array.from({ length: 5 }, (_, i) => `step branch${i} b -> c perspective=process action="渡す${i}" description="資料を渡します。" intent=allow branch=choose outcome="${i % 2 === 0 ? '進む' : '戻る'}"`).join('\n')}
        step done c -> a perspective=process action="終える" description="受け渡しを終えます。" intent=allow`;
        const dsl = `diagram "架空の分岐受付" {
          agreement {
            ${components}
            flow f "受け渡し" {
              chapter first "受付の章" components=[${dense ? Array.from({ length: 12 }, (_, i) => `n${i}`).join(',') : 'a,b,c'}] {
                ${steps}
              }
            }
          }
        }`;
        const input = join(folder, 'fictional.infra');
        writeFileSync(input, dsl);
        await page.setViewportSize({ width: 1280, height: 900 });
        if (surface === '本体') {
          await page.goto(`${base}/flow-editor.html`);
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
        if (dense) await expect(page.locator('.node')).toHaveCount(12);
        else {
          await page.getByRole('button', { name: '描き足し', exact: true }).click();
          await page.locator('#next').click();
          await page.getByRole('button', { name: '進む', exact: true }).click();
          await page.locator('.step-list li').last().click();
          await page.locator('.canvas').focus();
          await page.mouse.move(0, 0);
          const edge = page.locator('.edge[data-source="b"][data-target="c"]');
          await expect(edge.locator('.step-badge + text')).toHaveText('3・5・7');
          expect(
            await edge.evaluate((e) => {
              const r = e.querySelector<SVGRectElement>('rect')!.getBBox(),
                t = e.querySelector<SVGTextElement>('.step-badge + text')!.getBBox();
              return (
                t.x >= r.x &&
                t.x + t.width <= r.x + r.width &&
                t.y >= r.y &&
                t.y + t.height <= r.y + r.height
              );
            }),
          ).toBe(true);
        }
        await expectAgreementGeometry(page);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    });

test('省略した長い注記の全文を SVG の中にも読み切れる形で残す', async ({ page }) => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-display-svg-'));
  try {
    const input = join(folder, 'fictional.infra'),
      output = join(folder, 'shared.html');
    writeFileSync(input, source);
    execFileSync(process.execPath, [
      'dist/cli.js',
      'html',
      input,
      '--style',
      'agreement',
      '--detail',
      'full',
      '--out',
      output,
    ]);
    await page.goto(pathToFileURL(output).href);
    // 小さい箱に収まらない字体でも、補助情報を HTML と SVG の全文から失わない。
    await page.addStyleTag({ content: '.node-subtitle { font-size: 80px !important; }' });
    await page.getByRole('button', { name: 'くわしく', exact: true }).click();
    await expect(page.locator('.node-subtitle')).toHaveCount(0);
    await expect(page.locator('.component-details')).toContainText('資料の受け渡し');
    const svg = await page.evaluate(() =>
      (window as unknown as { __agreementSVG: () => string }).__agreementSVG(),
    );
    await page.setContent(svg);
    expect(await page.locator('.branch-legend').textContent()).toContain(longNote.repeat(3));
    expect(await page.locator('.branch-legend').textContent()).toContain('受付1：資料の受け渡し');
    const clipped = await page.locator('svg').evaluate((svg) => {
      const bounds = (svg as SVGSVGElement).viewBox.baseVal;
      return [...svg.querySelectorAll<SVGTextElement>('.branch-legend text')].some((text) => {
        const r = text.getBBox();
        return r.x < 0 || r.y < 0 || r.x + r.width > bounds.width || r.y + r.height > bounds.height;
      });
    });
    expect(clipped).toBe(false);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

for (const surface of ['本体', '共有 HTML'])
  for (const width of [400, 800, 1280, 1440, 1920])
    for (const colorScheme of ['light', 'dark'] as const)
      test(`共有番号と長い注記を座標で検査する（${surface}、${width}px、${colorScheme}）`, async ({
        page,
      }) => {
        test.setTimeout(180_000);
        const folder = mkdtempSync(join(tmpdir(), 'omnodi-display-test-'));
        try {
          const input = join(folder, 'fictional.infra');
          writeFileSync(input, source);
          await page.setViewportSize({ width, height: 720 });
          await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
          if (surface === '本体') {
            await page.goto(`${base}/flow-editor.html`);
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
          // CI の通常スクロールバーと同じく、図の横幅からガターが引かれる条件にする。
          await page.addStyleTag({
            content:
              'html { overflow-y: scroll; scrollbar-gutter: stable; } ::-webkit-scrollbar { width: 15px; }',
          });
          await expect
            .poll(() => page.evaluate(() => innerWidth - document.documentElement.clientWidth))
            .toBe(15);
          let sawLeader = false,
            sawShortened = false;
          for (const detail of ['やさしく', 'くわしく']) {
            await page.getByRole('button', { name: detail, exact: true }).click();
            for (const perspective of ['処理の流れ', 'ネットワーク', '認証', 'セキュリティ']) {
              await page.getByRole('button', { name: perspective, exact: true }).click();
              for (const mode of ['地図のまま', '描き足し']) {
                await page.getByRole('button', { name: mode, exact: true }).click();
                if (mode === '描き足し') {
                  await page.locator('.step-list li').last().click();
                  await page.locator('.canvas').focus();
                  await page.mouse.move(0, 0);
                }
                await expectAgreementGeometry(page);
                sawLeader ||= (await page.locator('.badge-leader').count()) > 0;
                sawShortened ||=
                  (await page.locator('.diagram-annotation[data-shortened="true"]').count()) > 0;
                if (mode === '地図のまま') {
                  const labels = await page.locator('.step-badge + text').allTextContents();
                  expect(labels.some((label) => label.includes('ほか'))).toBe(true);
                  expect(labels.some((label) => label.split('・').length === 5)).toBe(true);
                }
                const failures = await page.locator('.canvas svg').evaluate((svg) => {
                  const failures: string[] = [];
                  const distance = (path: SVGPathElement, x: number, y: number) => {
                    const n = path
                      .getAttribute('d')!
                      .match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)!
                      .map(Number);
                    let result = Infinity;
                    for (let i = 2; i < n.length; i += 2) {
                      const ax = n[i - 2],
                        ay = n[i - 1],
                        dx = n[i] - ax,
                        dy = n[i + 1] - ay;
                      const t = Math.max(
                        0,
                        Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)),
                      );
                      result = Math.min(result, Math.hypot(x - ax - dx * t, y - ay - dy * t));
                    }
                    return result;
                  };
                  for (const edge of svg.querySelectorAll<SVGGElement>('.edge')) {
                    if (getComputedStyle(edge).visibility === 'hidden') continue;
                    const frame = edge.querySelector<SVGRectElement>('.step-badge')!.getBBox();
                    const text = edge
                      .querySelector<SVGTextElement>('.step-badge + text')!
                      .getBBox();
                    if (
                      text.x < frame.x ||
                      text.x + text.width > frame.x + frame.width ||
                      text.y < frame.y ||
                      text.y + text.height > frame.y + frame.height
                    )
                      failures.push('番号が枠の外');
                    const x = frame.x + frame.width / 2,
                      y = frame.y + frame.height / 2;
                    const path = edge.querySelector<SVGPathElement>('path')!;
                    if (distance(path, x, y) > 0.01) {
                      const leader = edge.querySelector<SVGPathElement>('.badge-leader');
                      if (!leader || distance(leader, x, y) > 0.01)
                        failures.push('札が線から離れている');
                      else {
                        const point = leader.getPointAtLength(0);
                        if (distance(path, point.x, point.y) > 0.01)
                          failures.push('引き出し線が元の線につながらない');
                      }
                    }
                  }
                  for (const note of svg.querySelectorAll<SVGGElement>('.diagram-annotation')) {
                    const full = note.querySelector('title')!.textContent!;
                    if (note.dataset.shortened === 'true') {
                      const list = Array.from(document.querySelectorAll('[data-detail-full]'));
                      const entry = list.find(
                        (e) => e.getAttribute('data-detail-full') === note.dataset.detail,
                      );
                      if (
                        !entry ||
                        entry.textContent !== full ||
                        entry.scrollHeight > entry.clientHeight + 1
                      )
                        failures.push('注記の全文が読めない');
                    }
                  }
                  return failures;
                });
                expect(failures).toEqual([]);
                await expect(page.locator('.design-note')).toHaveText(/図に書かれた情報/);
                if (detail === 'やさしく') {
                  const unknown = await page.locator('.undecided-information').innerText();
                  for (const [key, label] of Object.entries(simpleFactLabels)) {
                    if (['zone', 'zoneReason'].includes(key)) continue;
                    expect(unknown).toContain(label);
                  }
                  expect(unknown).not.toMatch(/冗長化|暗号化|CIDR|ポート|トークン/);
                }
              }
            }
          }
          if (width > 700) expect(sawLeader).toBe(true);
          expect(sawShortened).toBe(true);
        } finally {
          rmSync(folder, { recursive: true, force: true });
        }
      });

for (const surface of ['本体', '共有 HTML'])
  test(`余白拡張で番号や注記の表示倍率を下げない（${surface}）`, async ({ page }) => {
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-route-text-size-'));
    try {
      const input = join(folder, 'fictional.infra');
      writeFileSync(input, source);
      await page.setViewportSize({ width: 1920, height: 720 });
      if (surface === '本体') {
        await page.goto(`${base}/flow-editor.html`);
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
      await page.getByRole('button', { name: 'セキュリティ', exact: true }).click();
      const sizes = await page.locator('.canvas svg').evaluate((element) => {
        const svg = element as SVGSVGElement;
        const model = svg.viewBox.baseVal;
        const normalHeight = Math.min(500, Math.max(310, innerHeight * 0.61));
        return {
          modelHeight: model.height,
          scale: svg.querySelector<SVGTextElement>('.step-badge + text')!.getScreenCTM()!.a,
          originalScale: Math.min(
            svg.getBoundingClientRect().width / model.width,
            normalHeight / 420,
          ),
        };
      });
      expect(sizes.modelHeight).toBeGreaterThan(420);
      expect(sizes.scale).toBeGreaterThanOrEqual(sizes.originalScale - 0.0001);
      await expectAgreementGeometry(page);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
