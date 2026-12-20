import { test, expect, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseDSL } from '../../src/core/parser.js';
import type { Agreement } from '../../src/core/model.js';
import { writeAgreementDraft } from '../../src/core/agreement-editor.js';

const base = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;
const source = readFileSync('examples/agreement-branch.infra', 'utf8');
const original = () => parseDSL(source).diagram!.agreement!;
function continuing(): Agreement {
  const agreement = original();
  const chapter = agreement.flows[0].chapters[0];
  const [submit, check, , store] = chapter.steps;
  chapter.steps = [
    submit,
    { ...check, outcomes: ['第一案', '第二案'] },
    { ...store, id: 'firstPath', action: '第一案を進める', outcome: '第一案', facts: [] },
    { ...store, id: 'secondPath', action: '第二案を進める', outcome: '第二案' },
    { ...submit, id: 'finish', source: 'archive', target: 'visitor', action: '共通の結果を返す' },
  ];
  return agreement;
}
async function open(page: Page, agreement: Agreement, surface: string, folder: string) {
  mkdirSync(folder, { recursive: true });
  if (surface === '本体') {
    await page.goto(`${base}/flow-editor.html`);
    await page.locator('#open').setInputFiles({
      name: 'fictional.json',
      mimeType: 'application/json',
      buffer: Buffer.from(writeAgreementDraft(agreement)),
    });
  } else {
    const model = parseDSL(source).diagram!;
    model.agreement = agreement;
    const input = join(folder, 'model.json');
    const html = join(folder, 'shared.html');
    writeFileSync(input, JSON.stringify(model));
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
}
const settle = async (page: Page) => {
  await page.mouse.move(0, 0);
};

for (const width of [1280, 400]) {
  test(`保存先が未選択なら移動元の選択を混ぜず、旧形式の選択は維持する（${width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const bundle = await build({
      stdin: {
        contents: `import {mountAgreement} from './src/agreement/view.ts';
          const legacy = {chapterIndex:0,perspective:'process',position:0,detailed:false,build:false,free:false,camera:{x:0,y:0,scale:1},choices:{check:'そろっている'}};
          for (const [id, state] of [['saved', {...legacy,choicesByContext:{}}], ['legacy',legacy]]) {
            const root = document.createElement('main'); document.body.append(root);
            const view = mountAgreement(root,${JSON.stringify(original())},'架空の保存状態',state);
            const output = document.createElement('pre'); output.id=id; output.textContent=JSON.stringify(view.getState().choices); document.body.append(output);
          }`,
        resolveDir: process.cwd(),
      },
      bundle: true,
      write: false,
      format: 'iife',
    });
    await page.setContent('<!doctype html><html lang="ja"><body></body></html>');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await expect(page.locator('#saved')).toHaveText('{}');
    await expect(page.locator('#legacy')).toHaveText('{"check":"そろっている"}');
  });

  test(`追記による観点の再表示でも、保存済みの選択経路を復元する（${width}px）`, async ({
    page,
  }, info) => {
    const agreement = continuing();
    const chapter = agreement.flows[0].chapters[0];
    chapter.steps.push(
      ...chapter.steps.map((s) => ({
        ...s,
        id: `network_${s.id}`,
        perspective: 'network' as const,
        ...(s.branch ? { branch: `network_${s.branch}` } : {}),
      })),
    );
    await page.setViewportSize({ width, height: 900 });
    await open(page, agreement, '本体', info.outputPath('fixture'));
    await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
    await page.locator('#next').click();
    await page.locator('#next').click();
    await page.getByRole('button', { name: '第一案', exact: true }).click();
    await page.getByRole('button', { name: '処理の流れ', exact: true }).click();
    await page.getByRole('combobox', { name: '誰が', exact: true }).fill('受付');
    await page.getByRole('combobox', { name: '誰に', exact: true }).fill('保管先');
    await page
      .getByRole('textbox', { name: '何をする', exact: true })
      .fill('追記したネットワークの処理');
    await page.locator('#flow-form select[name="perspective"]').selectOption('network');
    await page.getByRole('button', { name: '流れを追加', exact: true }).click();
    await expect(page.locator('#editor-error')).toBeEmpty();
    await expect(page.locator('.step-list')).toContainText('第一案を進める');
    await expect(page.locator('.step-list')).toContainText('追記したネットワークの処理');
    await page.getByRole('button', { name: '処理の流れ', exact: true }).click();
    await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
    await page.locator('.step-list li').last().click();
    await settle(page);
    await expect(page.locator('.sequence')).toHaveAttribute('aria-label', /第一案を進める/);
    await expect(page.locator('.sequence')).not.toHaveAttribute('aria-label', /第二案/);
  });

  test(`描画失敗で前の判定ボタンとシーケンスを残さず、正常な観点へ復帰できる（${width}px）`, async ({
    page,
  }) => {
    const agreement = original();
    const chapter = agreement.flows[0].chapters[0];
    // 既存の配置エラーテストと同じ不正参照を、描画層へ直接渡して失敗を起こす。
    chapter.steps.push({
      ...chapter.steps[0],
      id: 'invalidRoute',
      source: 'missing',
      perspective: 'network',
    });
    const html = execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        `import { agreementHTML } from './scripts/build-agreement.mjs'; process.stdout.write((await agreementHTML(${JSON.stringify(agreement)}, '架空の配置エラー検証')).html);`,
      ],
      { encoding: 'utf8' },
    );
    await page.setViewportSize({ width, height: 900 });
    await page.setContent(html);
    await page.locator('#next').click();
    await page.locator('#next').click();
    await page.getByRole('button', { name: 'そろっている', exact: true }).click();
    await expect(page.locator('.sequence-message')).toHaveCount(3);
    await expect(page.getByRole('button', { name: '直前の分岐に戻る', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
    await expect(page.locator('.caption h2')).toHaveText('図を配置できませんでした');
    await expect(page.locator('.branch-panel button')).toHaveCount(0);
    await expect(page.locator('.sequence-message')).toHaveCount(0);
    await expect(page.locator('#play')).toBeDisabled();
    await page.getByRole('button', { name: '処理の流れ', exact: true }).click();
    await expect(page.locator('.world')).toHaveCount(1);
    await expect(page.locator('.step-list')).toContainText('資料を保管する');
  });

  for (const surface of ['本体', '共有 HTML']) {
    test(`一覧の一時表示を終えたら次の判定より前に読み上げ通知を復帰する（${surface}、${width}px）`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, original(), surface, info.outputPath('fixture'));
      await page.locator('#next').click();
      await page.locator('#next').click();
      await page.locator('.step-list li').first().focus();
      await page.keyboard.press('ArrowDown');
      await settle(page);
      await expect(page.locator('.branch-panel')).toHaveAttribute('aria-live', 'off');
      await page.locator('.canvas').focus();
      await expect(page.locator('.caption')).toHaveAttribute('aria-live', 'polite');
      await expect(page.locator('.branch-panel')).toHaveAttribute('aria-live', 'polite');
      await page.getByRole('button', { name: '不足している', exact: true }).click();
      await expect(page.locator('.branch-panel')).toContainText('この応答で経路は終了です。');
      await expect(page.locator('.branch-panel')).toHaveAttribute('aria-live', 'polite');
    });

    test(`分岐のない描き足しは従来の共有番号と仮状態を維持する（${surface}、${width}px）`, async ({
      page,
    }, info) => {
      const agreement = continuing();
      const chapter = agreement.flows[0].chapters[0];
      const first = chapter.steps[0];
      chapter.steps = [
        first,
        { ...first, id: 'middle', source: 'desk', target: 'archive' },
        {
          ...first,
          id: 'repeated',
          facts: [{ key: 'flowStatus', state: 'tentative', value: '検討中' }],
        },
      ];
      await page.setViewportSize({ width, height: 900 });
      await open(page, agreement, surface, info.outputPath('fixture'));
      await page.getByRole('button', { name: '描き足し', exact: true }).click();
      await expect(page.locator('.edge:visible')).toHaveCount(0);
      await page.locator('#next').click();
      await page.locator('#next').click();
      await settle(page);
      const edge = page.locator('.edge[data-source="visitor"][data-target="desk"]');
      await expect(edge.locator('title')).toHaveText('ステップ 1・3、仮の情報あり');
      await expect(edge.locator('.provisional')).toHaveText('仮');
      await expect(page.locator('#progress')).toHaveText('2 / 3');
    });

    test(`描き足しの共有線には再生済みの選択経路の番号と状態だけを表示する（${surface}、${width}px）`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, continuing(), surface, info.outputPath('fixture'));
      const coordinates = () =>
        page
          .locator('.node rect')
          .evaluateAll((nodes) => nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')]));
      const before = await coordinates();
      await page.getByRole('button', { name: '描き足し', exact: true }).click();
      await page.locator('#next').click();
      await page.locator('#next').click();
      await page.getByRole('button', { name: '第一案', exact: true }).click();
      await page.locator('#next').click();
      await settle(page);
      const edge = page.locator('.edge[data-source="desk"][data-target="archive"]');
      await expect(edge.locator('title')).toHaveText('ステップ 3');
      await expect(edge).not.toHaveClass(/tentative/);
      await expect(edge.locator('.provisional')).toHaveCount(0);
      await expect(
        page.getByRole('img', {
          name: /やり取りする相手：利用者、受付、保管先。1番目、利用者から受付へ/,
        }),
      ).toBeVisible();
      await expect(page.locator('.sequence')).toHaveAttribute(
        'aria-label',
        /3番目、受付から保管先へ「第一案を進める」。.*4番目、保管先から利用者へ「共通の結果を返す」。現在の処理/,
      );
      await expect(page.locator('.sequence')).not.toHaveAttribute('aria-label', /第二案/);
      await page.getByRole('button', { name: '直前の分岐に戻る', exact: true }).click();
      await page.getByRole('button', { name: '第二案', exact: true }).click();
      await page.locator('#next').click();
      await settle(page);
      await expect(edge.locator('title')).toHaveText('ステップ 4、仮の情報あり');
      await expect(edge.locator('.provisional')).toHaveText('仮');
      await expect(page.locator('.sequence')).not.toHaveAttribute('aria-label', /第一案/);
      expect(await coordinates()).toEqual(before);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({ path: info.outputPath('selected-second-path.png'), fullPage: true });
    });

    test(`章と観点を行き来しても、それぞれの選択経路を復元する（${surface}、${width}px）`, async ({
      page,
    }, info) => {
      const agreement = continuing();
      const chapter = agreement.flows[0].chapters[0];
      chapter.steps.push(
        ...chapter.steps.map((s) => ({
          ...s,
          id: `network_${s.id}`,
          perspective: 'network' as const,
          ...(s.branch ? { branch: `network_${s.branch}` } : {}),
        })),
      );
      agreement.flows[0].chapters.push({
        id: 'nextChapter',
        label: '次の章',
        components: ['visitor', 'desk'],
        steps: ['process', 'network'].map((perspective) => ({
          ...chapter.steps[0],
          id: `later_${perspective}`,
          perspective: perspective as 'process' | 'network',
          action: '次の章で受ける',
        })),
      });
      await page.setViewportSize({ width, height: 900 });
      await open(page, agreement, surface, info.outputPath('fixture'));
      await page.locator('#next').click();
      await page.locator('#next').click();
      await page.getByRole('button', { name: '第一案', exact: true }).click();
      await page.locator('#next').click();
      await page.locator('#next').click();
      await expect(page.locator('.chapter-label select')).toHaveValue('1');
      await page.locator('#previous').click();
      await page.locator('#previous').click();
      await settle(page);
      await expect(page.locator('.chapter-label select')).toHaveValue('0');
      await expect(page.locator('.sequence-message.active')).toHaveAttribute('data-step', 'finish');
      await expect(page.locator('.sequence')).toHaveAttribute('aria-label', /第一案を進める/);
      await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
      await page.locator('#next').click();
      await page.locator('#next').click();
      await page.getByRole('button', { name: '第二案', exact: true }).click();
      await page.locator('#next').click();
      await page.getByRole('button', { name: '処理の流れ', exact: true }).click();
      await page.locator('.step-list li').last().click();
      await settle(page);
      await expect(page.locator('.sequence')).toHaveAttribute('aria-label', /第一案を進める/);
      await expect(page.locator('.sequence')).not.toHaveAttribute('aria-label', /第二案/);
      await page.getByRole('button', { name: '直前の分岐に戻る', exact: true }).click();
      await page.getByRole('button', { name: '第二案', exact: true }).click();
      await page.locator('#next').click();
      await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
      await page.locator('.step-list li').last().click();
      await settle(page);
      await expect(page.locator('.sequence-message.active')).toHaveAttribute(
        'data-step',
        'network_finish',
      );
      await expect(page.locator('.sequence')).toHaveAttribute('aria-label', /第二案を進める/);
      await expect(page.locator('.sequence')).not.toHaveAttribute('aria-label', /第一案/);
    });
  }

  test(`全経路終了後の追記は図と保存内容を変えずエラーにする（${width}px）`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, original(), '本体', info.outputPath('fixture'));
    const before = await page.locator('.step-list').textContent();
    await page.getByRole('combobox', { name: '誰が', exact: true }).fill('受付');
    await page.getByRole('combobox', { name: '誰に', exact: true }).fill('保管先');
    await page.getByRole('textbox', { name: '何をする', exact: true }).fill('到達しない追記');
    await page.getByRole('button', { name: '流れを追加', exact: true }).click();
    await expect(page.locator('#editor-error')).toContainText('到達する経路がありません');
    expect(await page.locator('.step-list').textContent()).toEqual(before);
    const event = page.waitForEvent('download');
    await page.locator('.file-menu > summary').click();
    await page.locator('#save').click();
    const path = info.outputPath('saved.json');
    await (await event).saveAs(path);
    expect(readFileSync(path, 'utf8')).not.toContain('到達しない追記');
  });

  test(`一覧のキーボード一時表示の後も結果と戻るを一度で選べる（${width}px）`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, original(), '本体', info.outputPath('fixture'));
    await page.locator('#next').click();
    await page.locator('#next').click();
    await page.locator('.step-list li').first().focus();
    await page.keyboard.press('ArrowDown');
    await settle(page);
    await expect(page.locator('.branch-panel')).toHaveAttribute('aria-live', 'off');
    await page.getByRole('button', { name: '不足している', exact: true }).click();
    await settle(page);
    await expect(page.locator('.sequence-message.active')).toHaveAttribute('data-step', 'rejected');
    await expect(page.locator('.canvas')).toBeFocused();
    await page.locator('.step-list li').first().focus();
    await page.keyboard.press('ArrowDown');
    await settle(page);
    await expect(page.locator('.branch-panel')).toHaveAttribute('aria-live', 'off');
    await page.getByRole('button', { name: '直前の分岐に戻る', exact: true }).click();
    await settle(page);
    await expect(page.locator('.sequence-message.active')).toHaveAttribute('data-step', 'check');
    await expect(page.locator('.canvas')).toBeFocused();
    await page.getByRole('button', { name: 'そろっている', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.canvas')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await settle(page);
    await expect(page.locator('.sequence-message.active')).toHaveAttribute('data-step', 'accepted');
  });

  for (const exporter of ['画面', 'CLI']) {
    test(`静的 SVG の可視の凡例から条件・結果の経路・終了応答を読める（${exporter}、${width}px）`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 });
      const path = info.outputPath('branch.svg');
      if (exporter === '画面') {
        await open(page, original(), '本体', info.outputPath('fixture'));
        const event = page.waitForEvent('download');
        await page.locator('.file-menu > summary').click();
        await page.locator('#export-svg').click();
        await (await event).saveAs(path);
      } else
        execFileSync(process.execPath, [
          'dist/cli.js',
          'svg',
          'examples/agreement-branch.infra',
          '--style',
          'agreement',
          '--out',
          path,
        ]);
      await page.goto(pathToFileURL(path).href);
      const legend = page.locator('.branch-legend');
      await expect(legend).toBeVisible();
      await expect(legend).toContainText('判定条件：必要な内容がそろっているか');
      await expect(legend).toContainText('結果「そろっている」 → ステップ 4・5');
      await expect(legend).toContainText('結果「不足している」 → ステップ 3');
      await expect(legend).toContainText('不足を知らせる — この応答で経路を終了');
      const fits = await legend.evaluate((group) => {
        const svg = group.closest('svg')!;
        return [...group.querySelectorAll<SVGTextElement>('text')].every((text) => {
          const b = text.getBBox();
          return (
            b.x >= 0 &&
            b.y >= 0 &&
            b.x + b.width <= svg.viewBox.baseVal.width &&
            b.y + b.height <= svg.viewBox.baseVal.height
          );
        });
      });
      expect(fits).toBe(true);
      await page.goto('about:blank');
      await page.setContent(
        `<!doctype html><html lang="ja"><body style="margin:0">${readFileSync(path, 'utf8')}</body></html>`,
      );
      await page.screenshot({ path: info.outputPath('static-branch-legend.png'), fullPage: true });
    });
  }
}
