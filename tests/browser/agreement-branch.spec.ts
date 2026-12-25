import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { parseDSL } from '../../src/core/parser.js';
import { writeAgreementDraft } from '../../src/core/agreement-editor.js';

const base = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;
const reference = readFileSync('skills/omnodi/references/branch.md', 'utf8');
const source = /```text\r?\n([\s\S]*?)```/.exec(reference)![1];

for (const width of [1280, 400]) {
  for (const focus of ['一覧', '図']) {
    test(`分岐ボタンはフォーカス移動後も最初のクリックで進み、操作後に図へフォーカスを戻す（${width}px、${focus}）`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${base}/flow-editor.html`);
      await page.locator('#open').setInputFiles({
        name: 'fictional.infra',
        mimeType: 'text/plain',
        buffer: Buffer.from(source),
      });
      await page.locator('#next').click();
      await page.locator('#next').click();
      await page.mouse.move(0, 0);
      await (
        focus === '一覧' ? page.locator('.step-list [data-position="2"]') : page.locator('.canvas')
      ).focus();
      await page.getByRole('button', { name: '不足している', exact: true }).click();
      await page.mouse.move(0, 0);
      await expect(page.locator('.sequence-message.active')).toHaveAttribute(
        'data-step',
        'rejected',
      );
      await expect(page.locator('.canvas')).toBeFocused();
      const back = page.getByRole('button', { name: '直前の分岐に戻る', exact: true });
      await back.focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('.canvas')).toBeFocused();
      await expect(page.locator('.sequence-message.active')).toHaveAttribute('data-step', 'check');
      await page.getByRole('button', { name: 'そろっている', exact: true }).focus();
      await page.keyboard.press('Space');
      await expect(page.locator('.canvas')).toBeFocused();
      await expect(page.locator('.sequence-message.active')).toHaveAttribute('data-step', 'store');
    });
  }
}

for (const surface of ['共有 HTML', '本体'] as const) {
  for (const width of [1280, 400]) {
    test(`シーケンスの遮断は到達矢印を出さず、地図と同じ停止を示す（${surface}、${width}px）`, async ({
      page,
    }) => {
      const agreement = parseDSL(source).diagram!.agreement!;
      const chapter = agreement.flows[0].chapters[0];
      const baseStep = chapter.steps[0];
      chapter.steps = [
        baseStep,
        ...[
          ['denyForward', 'desk', 'archive'],
          ['denyReverse', 'archive', 'desk'],
          ['denySelf', 'desk', 'desk'],
        ].map(([id, source, target]) => ({
          ...baseStep,
          id,
          source,
          target,
          intent: 'block' as const,
          action: '接続を止める',
          description: 'この接続を止める設計です。',
          facts: [{ key: 'permission', state: 'tentative' as const, value: '停止を検討中' }],
        })),
      ];
      const folder = mkdtempSync(join(tmpdir(), 'omnodi-blocked-sequence-'));
      try {
        await page.setViewportSize({ width, height: 900 });
        const draft = writeAgreementDraft(agreement);
        if (surface === '本体') {
          await page.goto(`${base}/flow-editor.html`);
          await page.locator('#open').setInputFiles({
            name: 'fictional-blocked.json',
            mimeType: 'application/json',
            buffer: Buffer.from(draft),
          });
        } else {
          const input = join(folder, 'model.json');
          const html = join(folder, 'shared.html');
          const diagram = parseDSL(source).diagram!;
          diagram.agreement = agreement;
          writeFileSync(input, JSON.stringify(diagram));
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
        await page.locator('#next').click();
        await expect(page.locator('.sequence-message.active .sequence-line')).toHaveAttribute(
          'marker-end',
          'url(#sequence-arrow)',
        );
        for (const step of chapter.steps.slice(1)) {
          await page.locator('#next').click();
          await page.mouse.move(0, 0);
          const message = page.locator('.sequence-message.active');
          await expect(message).toHaveAttribute('data-step', step.id);
          await expect(message).toHaveClass(/sequence-blocked/);
          await expect(message).toContainText('止める設計');
          await expect(message).toContainText('仮');
          await expect(message.locator('[marker-end]')).toHaveCount(0);
          await expect(message.locator('.sequence-stop')).toHaveCount(1);
          await expect(page.locator('.edge.active .stop-mark')).toHaveCount(1);
          await expect(page.locator('#explanation')).toContainText('止める設計');
          const targetLabel = agreement.components.find((c) => c.id === step.target)!.label;
          const geometry = await message.evaluate((group, label) => {
            const line = group.querySelector<SVGPathElement>('.sequence-line')!;
            const end = line.getPointAtLength(line.getTotalLength());
            const lifeline = [
              ...group.closest('svg')!.querySelectorAll<SVGPathElement>('.lifeline'),
            ].find((item) => item.parentElement!.querySelector('title')!.textContent === label)!;
            const targetX = lifeline.getPointAtLength(0).x;
            return {
              distance: Math.abs(end.x - targetX),
              stopDash: getComputedStyle(group.querySelector('.sequence-stop')!).strokeDasharray,
            };
          }, targetLabel);
          expect(geometry.distance).toBe(24);
          expect(geometry.stopDash).toBe('none');
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    });
  }
}

for (const surface of ['共有 HTML', '本体'] as const) {
  for (const width of [1280, 400, 500, 600]) {
    test(`公式スキルの分岐：停止・選び直し・シーケンス同期（${surface}、${width}px）`, async ({
      page,
    }, info) => {
      const folder = mkdtempSync(join(tmpdir(), 'omnodi-branch-browser-'));
      try {
        const input = join(folder, 'design.infra');
        const html = join(folder, 'shared.html');
        writeFileSync(input, source);
        const cli = (...args: string[]) => execFileSync(process.execPath, ['dist/cli.js', ...args]);
        cli('validate', input);
        cli('html', input, '--style', 'agreement', '--out', html);
        await page.setViewportSize({ width, height: 900 });
        await page.clock.install();
        if (surface === '共有 HTML') await page.goto(pathToFileURL(html).href);
        else {
          await page.goto(`${base}/flow-editor.html`);
          await page.locator('#open').setInputFiles(input);
        }
        const coordinates = () =>
          page
            .locator('.node rect')
            .evaluateAll((nodes) => nodes.map((n) => [n.getAttribute('x'), n.getAttribute('y')]));
        const original = await coordinates();
        const current = async (id: string, action: string, count: number) => {
          // 狭い幅でフォーカス移動によりスクロールしても、一覧のホバー予告を確定位置と混同しない。
          await page.mouse.move(0, 0);
          await expect(page.locator('.caption h2')).toContainText(action);
          await expect(page.locator('.edge.active')).toHaveCount(1);
          await expect(page.locator('.edge.active')).toHaveAttribute('data-current-step', id);
          await expect(page.locator('.sequence-message.active')).toHaveAttribute('data-step', id);
          await expect(page.locator('.step-list [aria-current="step"]')).toContainText(action);
          await expect(page.locator('.sequence-message')).toHaveCount(count);
          expect(await coordinates()).toEqual(original);
        };
        await expect(
          page.getByRole('button', { name: '説明（固定）', exact: true }),
        ).toHaveAttribute('aria-pressed', 'true');
        await page.getByRole('button', { name: '再生', exact: true }).click();
        await current('submit', '資料を送る', 1);
        await page.mouse.move(0, 0);
        await page.clock.runFor(3300);
        await current('check', '内容を確認する', 2);
        await expect(page.locator('.branch-panel')).toContainText('必要な内容がそろっているか');
        await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'false');
        await expect(page.locator('#next')).toBeDisabled();
        await page.clock.runFor(10000);
        await current('check', '内容を確認する', 2);
        await page.getByRole('button', { name: '不足している', exact: true }).click();
        await current('rejected', '不足を知らせる', 3);
        await expect(page.locator('.branch-panel')).toContainText('この応答で経路は終了');
        await expect(page.locator('#next')).toBeDisabled();
        await expect(page.locator('#play')).toBeDisabled();
        await page.clock.runFor(10000);
        await current('rejected', '不足を知らせる', 3);
        await page.locator('.canvas').focus();
        await page.keyboard.press('ArrowRight');
        await current('rejected', '不足を知らせる', 3);
        await page.getByRole('button', { name: '直前の分岐に戻る', exact: true }).click();
        await current('check', '内容を確認する', 2);
        await expect(page.locator('.sequence-message[data-step="rejected"]')).toHaveCount(0);
        await page.getByRole('button', { name: 'そろっている', exact: true }).click();
        await current('store', '資料を保管する', 3);
        await expect(page.locator('.sequence-message.active')).toHaveClass(/tentative/);
        await expect(page.locator('.sequence-message.active')).toContainText('仮');
        await page.locator('.sequence-scroll').focus();
        await page.keyboard.press('ArrowRight');
        await current('store', '資料を保管する', 3);
        await page.getByRole('button', { name: '再生', exact: true }).click();
        await page.mouse.move(0, 0);
        await page.clock.runFor(3300);
        await current('accepted', '受付を知らせる', 4);
        await expect(page.locator('.sequence-message[data-step="rejected"]')).toHaveCount(0);
        await expect(page.locator('.sequence-message[data-step="submit"]')).toHaveCount(1);
        await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'false');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.screenshot({ path: info.outputPath('selected-success.png'), fullPage: true });
        if (surface === '本体') {
          const event = page.waitForEvent('download');
          await page.locator('.file-menu > summary').click();
          await page.getByRole('button', { name: 'ファイルに保存', exact: true }).click();
          const saved = join(folder, 'saved.json');
          await (await event).saveAs(saved);
          await page.reload();
          await page.locator('#open').setInputFiles(saved);
          await page.getByRole('button', { name: '次のステップ', exact: true }).click();
          await page.getByRole('button', { name: '次のステップ', exact: true }).click();
          await expect(
            page.getByRole('button', { name: '不足している', exact: true }),
          ).toBeVisible();
        }
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    });
  }
}

test('分岐の CLI は JSON 往復・既定出力・合意用 SVG でデータと全体像を保持する', async ({
  page,
}) => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-branch-cli-'));
  try {
    const input = join(folder, 'design.infra');
    const json = join(folder, 'design.json');
    const restored = join(folder, 'restored.infra');
    const svg = join(folder, 'agreement.svg');
    writeFileSync(input, source);
    writeFileSync(json, JSON.stringify(parseDSL(source).diagram));
    const cli = (...args: string[]) =>
      execFileSync(process.execPath, ['dist/cli.js', ...args], { stdio: 'pipe' });
    cli('dsl', json, '--out', restored);
    cli('validate', restored);
    expect(readFileSync(restored, 'utf8')).toContain('terminal=true');
    cli('html', json, '--style', 'agreement', '--out', join(folder, 'restored.html'));
    cli('svg', input, '--style', 'agreement', '--out', svg);
    const staticMap = readFileSync(svg, 'utf8');
    expect(staticMap).toContain('判定条件：必要な内容がそろっているか');
    expect(staticMap).toContain('この応答で経路を終了');
    expect(staticMap).toContain('仮の情報あり');
    await page.goto(pathToFileURL(svg).href);
    await expect(page.locator('svg')).toBeVisible();
    // 見た目の指定を忘れたときに、中身のない図を書き出せたことにしない。
    for (const format of ['html', 'svg']) {
      const output = join(folder, `legacy.${format}`);
      expect(() => cli(format, input, '--out', output)).toThrow(/--style agreement/);
      expect(existsSync(output)).toBe(false);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('入れ子の判定から直前と外側の分岐へ戻り、以前の結果を混ぜずに選び直せる', async ({ page }) => {
  const agreement = parseDSL(source).diagram!.agreement!;
  const steps = agreement.flows[0].chapters[0].steps;
  steps[3] = { ...steps[3], decision: '保管できたか', outcomes: ['できた', 'できない'] };
  steps[4] = { ...steps[4], branch: 'store', outcome: 'できた' };
  steps.push({
    ...steps[2],
    id: 'unavailable',
    action: '保管の失敗を知らせる',
    branch: 'store',
    outcome: 'できない',
  });
  await page.goto(`${base}/flow-editor.html`);
  await page.locator('#open').setInputFiles({
    name: 'fictional-nested.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAgreementDraft(agreement)),
  });
  await page.locator('#next').click();
  await page.locator('#next').click();
  await page.getByRole('button', { name: 'そろっている', exact: true }).click();
  await expect(page.locator('#next')).toBeDisabled();
  await expect(page.locator('.branch-panel')).toContainText('保管できたか');
  await page.getByRole('button', { name: 'できない', exact: true }).click();
  await expect(page.locator('.sequence-message.active')).toHaveAttribute(
    'data-step',
    'unavailable',
  );
  await page.getByRole('button', { name: '直前の分岐に戻る', exact: true }).click();
  await expect(page.locator('.branch-panel')).toContainText('保管できたか');
  await expect(page.locator('.sequence-message[data-step="unavailable"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'できた', exact: true }).click();
  await expect(page.locator('.sequence-message.active')).toHaveAttribute('data-step', 'accepted');
  await page.getByRole('button', { name: '直前の分岐に戻る', exact: true }).click();
  await page.getByRole('button', { name: '直前の分岐に戻る', exact: true }).click();
  await expect(page.locator('.branch-panel')).toContainText('必要な内容がそろっているか');
  await page.getByRole('button', { name: '不足している', exact: true }).click();
  await expect(page.locator('.sequence-message.active')).toHaveAttribute('data-step', 'rejected');
  await expect(
    page.locator('.sequence-message[data-step="store"], .sequence-message[data-step="accepted"]'),
  ).toHaveCount(0);
});

test('手順のない観点は選べず、分岐の終了応答は次章へ進めない', async ({ page }) => {
  const agreement = parseDSL(source).diagram!.agreement!;
  const chapters = agreement.flows[0].chapters;
  chapters.push({
    id: 'later',
    label: '後の章',
    components: ['desk', 'archive'],
    steps: [
      {
        ...chapters[0].steps[0],
        id: 'laterNetwork',
        source: 'desk',
        target: 'archive',
        perspective: 'network',
      },
      { ...chapters[0].steps[0], id: 'laterProcess', source: 'desk', target: 'archive' },
    ],
  });
  await page.goto(`${base}/flow-editor.html`);
  await page.locator('#open').setInputFiles({
    name: 'fictional.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAgreementDraft(agreement)),
  });
  await expect(page.getByRole('button', { name: 'ネットワーク', exact: true })).toBeDisabled();
  await page.locator('.chapter-label select').selectOption('1');
  await page.getByRole('button', { name: 'ネットワーク', exact: true }).click();
  await page.getByRole('button', { name: '次のステップ', exact: true }).click();
  await expect(page.locator('#progress')).toHaveText('1 / 1');
  await page.locator('.chapter-label select').selectOption('0');
  await page.getByRole('button', { name: '処理の流れ', exact: true }).click();
  await page.getByRole('button', { name: '次のステップ', exact: true }).click();
  await page.getByRole('button', { name: '次のステップ', exact: true }).click();
  await page.getByRole('button', { name: '不足している', exact: true }).click();
  await expect(page.locator('#next')).toBeDisabled();
  await page.mouse.move(0, 0);
  await page.locator('.canvas').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.chapter-label select')).toHaveValue('0');
  await page.mouse.move(0, 0);
  await expect(page.locator('.caption h2')).toContainText('不足を知らせる');
});
