import { test, expect, type Page } from './fixtures.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Diagram } from '../../src/core/model.js';
import { parseDSL } from '../../src/core/parser.js';

const base = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;
const source = readFileSync('examples/agreement-source.infra', 'utf8');
const hiddenSource = source.replace(' visibility=public', '');
const values = [
  'git.example.com',
  'member-site',
  '0123456789abcdef',
  'src/auth',
  'startLogin',
  'GET /login',
  '400 expired',
  '期限を過ぎている',
];
const openEditor = async (page: Page, text: string) => {
  await page.goto(`${base}/flow-editor.html`);
  await page.locator('#open').setInputFiles({
    name: 'fictional.infra',
    mimeType: 'text/plain',
    buffer: Buffer.from(text),
  });
  await expect(page.locator('#editor-status')).toContainText('開きました');
};
const open = async (page: Page, surface: string, text: string, folder: string, args = ['']) => {
  if (surface === '本体') return openEditor(page, text);
  const input = join(folder, 'fictional.infra');
  const output = join(folder, 'shared.html');
  writeFileSync(input, text);
  execFileSync(
    process.execPath,
    [
      'dist/cli.js',
      'html',
      input,
      '--style',
      'agreement',
      ...args.filter(Boolean),
      '--out',
      output,
    ],
    { stdio: 'pipe' },
  );
  await page.goto(pathToFileURL(output).href);
};
const mode = (page: Page, name: string) =>
  page.locator('#detail').getByRole('button', { name, exact: true });
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/** 背景を順にたどり、読む文字すべての比を実際の色から求める。 */
const readability = (page: Page) =>
  page.locator('.source-panel, #current-facts, .step-list').evaluateAll((roots) => {
    const channels = (color: string) => color.match(/[\d.]+/g)!.map(Number);
    const luminance = (color: string) => {
      const [r, g, b] = channels(color).map((c) => {
        const v = c / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const background = (element: Element): string => {
      for (let at: Element | null = element; at; at = at.parentElement) {
        const color = getComputedStyle(at).backgroundColor;
        if ((channels(color)[3] ?? 1) === 1) return color;
      }
      return 'rgb(255, 255, 255)';
    };
    let contrast = Infinity,
      size = Infinity;
    for (const root of roots)
      for (const element of root.querySelectorAll<HTMLElement>('*')) {
        if (
          !element.getClientRects().length ||
          ![...element.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())
        )
          continue;
        const style = getComputedStyle(element);
        const a = luminance(style.color),
          b = luminance(background(element));
        contrast = Math.min(contrast, (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05));
        size = Math.min(size, parseFloat(style.fontSize));
      }
    return { contrast, size };
  });
/** 地図・説明・シーケンス図・一覧・対応欄が同じ手順を示すことを確かめる。 */
const expectStep = async (page: Page, id: string, action: string, status: string) => {
  await expect(page.locator('.edge.active')).toHaveAttribute('data-current-step', id);
  await expect(page.locator('.sequence-message.active')).toHaveAttribute('data-step', id);
  await expect(page.locator('.caption h2')).toContainText(action);
  await expect(page.locator('.step-list .current')).toContainText(action);
  await expect(page.locator('.source-step')).toContainText(action);
  for (const place of ['.source-heading', '#current-facts', '.step-list .current'])
    await expect(page.locator(`${place} [data-source-status]`)).toHaveAttribute(
      'data-source-status',
      status,
    );
};

for (const surface of ['本体', '共有 HTML'])
  for (const width of [400, 1280, 1440])
    for (const colorScheme of ['light', 'dark'] as const)
      test(`アプリの処理は図と同じ手順を示し、明暗と幅によらず読める（${surface}、${width}px、${colorScheme}）`, async ({
        page,
      }, info) => {
        const folder = mkdtempSync(join(tmpdir(), 'omnodi-source-view-'));
        const requests: string[] = [];
        page.on('request', (request) => requests.push(request.url()));
        try {
          await page.setViewportSize({ width, height: 900 });
          await page.emulateMedia({ colorScheme });
          await open(page, surface, source, folder);
          await expect(mode(page, 'やさしく')).toHaveAttribute('aria-pressed', 'true');
          await expect(page.locator('.source-panel')).toBeHidden();
          await mode(page, 'くわしく').click();
          await expect(page.locator('.source-panel')).toBeHidden();
          await mode(page, 'くわしく').press('Tab');
          await expect(mode(page, 'アプリの処理')).toBeFocused();
          await page.keyboard.press('Enter');
          await expect(mode(page, 'アプリの処理')).toHaveAttribute('aria-pressed', 'true');
          await expect(mode(page, 'くわしく')).toHaveAttribute('aria-pressed', 'false');
          const panel = page.locator('.source-panel');
          await expect(panel).toContainText('0123456789abcdef0123456789abcdef01234567');
          await expect(panel).toContainText('実行して動作を確かめたものではありません');
          await page.locator('.canvas').focus();
          const shoot = async (name: string) => {
            await page.mouse.move(0, 0);
            await panel.evaluate((element) =>
              element.scrollIntoView({ block: 'start', behavior: 'instant' }),
            );
            await page.screenshot({ path: info.outputPath(`${name}.png`) });
          };
          await page.keyboard.press('ArrowRight');
          await expectStep(page, 'start', 'ログインを始める', 'confirmed');
          await expect(
            panel.getByRole('link', { name: 'src/auth/login.ts:12–28' }),
          ).toHaveAttribute(
            'href',
            'https://git.example.com/sample/member-site/blob/0123456789abcdef0123456789abcdef01234567/src/auth/login.ts#L12-L28',
          );
          await page.keyboard.press('ArrowRight');
          await expectStep(page, 'prove', '本人確認を受ける', 'unavailable');
          await expect(panel).toContainText('コードがない理由');
          await expect(panel.locator('a')).toHaveCount(1);
          await shoot('unavailable');
          await page.keyboard.press('ArrowRight');
          await expectStep(page, 'verify', '戻り先で確かめる', 'confirmed');
          await expect(panel.locator('[data-outcome="正しくない"] li')).toHaveCount(2);
          expect(await overflow(page)).toBeLessThanOrEqual(0);
          let measured = await readability(page);
          expect(measured.contrast).toBeGreaterThanOrEqual(4.5);
          expect(measured.size).toBeGreaterThanOrEqual(14);
          await shoot('decision');
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.screenshot({ path: info.outputPath('overview.png') });
          await page.getByRole('button', { name: '正しくない', exact: true }).click();
          await expectStep(page, 'reject', 'やり直しを知らせる', 'confirmed');
          await page.getByRole('button', { name: '直前の分岐に戻る' }).click();
          await expectStep(page, 'verify', '戻り先で確かめる', 'confirmed');
          await page.getByRole('button', { name: '正しい', exact: true }).click();
          await expectStep(page, 'load', '会員を探す', 'tentative');
          await expect(panel).toContainText('推測の理由：呼び出しが設定で切り替わり');
          measured = await readability(page);
          expect(measured.contrast).toBeGreaterThanOrEqual(4.5);
          await shoot('tentative');
          await page.locator('#previous').click();
          await expect(panel.locator('[data-outcome="正しい"] .source-choice')).toHaveText(
            '（選択中）',
          );
          if (width >= 1240) {
            await page.locator('#reading-width').click();
            await expectStep(page, 'verify', '戻り先で確かめる', 'confirmed');
            expect(await overflow(page)).toBeLessThanOrEqual(0);
          } else await expect(page.locator('#reading-width')).toBeHidden();
          await page.locator('#source-jump').focus();
          await page.keyboard.press('Enter');
          await expect(panel).toBeFocused();
          await expect(panel).toBeInViewport();
          await page.keyboard.press('Tab');
          await expect(panel.locator('a').first()).toBeFocused();
          // 対応欄のリンクからも、矢印キーで続けて手順を進められる。
          await page.keyboard.press('ArrowRight');
          await expectStep(page, 'load', '会員を探す', 'tentative');
          await expect(panel).toBeFocused();
          await page.keyboard.press('ArrowRight');
          await expectStep(page, 'finish', '会員画面を見せる', 'missing');
          await expect(panel).toContainText('コードがないという意味ではありません');
          await page.locator('#loop').click();
          await page.locator('#next').click();
          await expectStep(page, 'start', 'ログインを始める', 'confirmed');
          // 明暗を開いたまま切り替えても、前の配色を残さない。
          await page.emulateMedia({ colorScheme: colorScheme === 'dark' ? 'light' : 'dark' });
          measured = await readability(page);
          expect(measured.contrast).toBeGreaterThanOrEqual(4.5);
          expect(
            requests.filter((url) => !url.startsWith(base) && !/^(?:file|blob|data):/.test(url)),
          ).toEqual([]);
        } finally {
          rmSync(folder, { recursive: true, force: true });
        }
      });

for (const surface of ['本体', '共有 HTML'])
  test(`対応がない章では選べず、戻ると復元する（${surface}）`, async ({ page }) => {
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-source-chapter-'));
    try {
      await open(page, surface, source, folder);
      await mode(page, 'アプリの処理').click();
      const chapters = page.getByRole('combobox', { name: '章', exact: true });
      await chapters.selectOption('1');
      await expect(mode(page, 'アプリの処理')).toBeDisabled();
      await expect(mode(page, 'くわしく')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('.source-panel')).toBeHidden();
      await expect(page.locator('[data-source-status]')).toHaveCount(0);
      await chapters.selectOption('0');
      await expect(mode(page, 'アプリの処理')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('.source-panel')).toBeVisible();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

for (const surface of ['本体', '共有 HTML'])
  test(`対応を書いていない図には、新しいボタンや文を足さない（${surface}）`, async ({ page }) => {
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-source-absent-'));
    try {
      const plain = readFileSync('examples/agreement-branch.infra', 'utf8');
      await open(page, surface, plain, folder);
      await expect(page.locator('#detail button')).toHaveText(['やさしく', 'くわしく']);
      await expect(page.locator('.source-panel, #source-jump')).toHaveCount(0);
      await expect(page.locator('.reader-help')).toHaveText(
        '「やさしく」は非エンジニア向け、「くわしく」はエンジニア向け。説明が1つなら共通表示。',
      );
      if (surface === '本体') await expect(page.locator('#source-sharing')).toBeHidden();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

test('画面の共有は非公開の対応を既定で取り除き、選んだ場合は内容を先に示す', async ({ page }) => {
  await openEditor(page, hiddenSource);
  await mode(page, 'アプリの処理').click();
  await page.locator('.file-menu summary').click();
  const summary = page.locator('#source-sharing-summary');
  await expect(summary).toContainText('取り除きます（5 手順');
  const download = async (button: string) => {
    const event = page.waitForEvent('download');
    await page.locator(button).click();
    return readFileSync((await (await event).path())!, 'utf8');
  };
  for (const button of ['#export-html', '#export-svg']) {
    const output = await download(button);
    for (const value of values) expect(output, `${button} ${value}`).not.toContain(value);
  }
  const choice = page.getByRole('checkbox', { name: '非公開のコードとの対応も含める' });
  await choice.check();
  // 含まれるものは、書いた文を写さずに手順の ID で示す。
  for (const value of [
    'member-site',
    '0123456789abcdef',
    'src/auth',
    '関数・判定の名前（4 手順）：start',
  ])
    await expect(summary).toContainText(value);
  await expect(summary).not.toContainText(/startLogin|GET \/login/);
  for (const button of ['#export-html', '#export-svg']) {
    const output = await download(button);
    for (const value of ['member-site', '0123456789abcdef', 'startLogin', 'GET /login'])
      expect(output, `${button} ${value}`).toContain(value);
  }
  // 設計が変わったら、含める指定を引き継がない。
  await page.locator('#flow-form [name=source]').fill('会員サイト');
  await page.locator('#flow-form [name=target]').fill('利用者');
  await page.locator('#flow-form [name=action]').fill('お知らせを送る');
  await page.getByRole('button', { name: '流れを追加', exact: true }).click();
  await expect(choice).not.toBeChecked();
  expect(await download('#export-html')).not.toContain('startLogin');
});

test('画面から印刷する場合も、非公開の対応を既定で紙面に出さない', async ({ page }) => {
  await openEditor(page, hiddenSource);
  await mode(page, 'アプリの処理').click();
  await page.locator('#next').click();
  const panel = page.locator('.source-panel');
  await expect(panel).toContainText('startLogin');
  const print = (name: string) =>
    page.evaluate((event) => window.dispatchEvent(new Event(event)), name);
  await print('beforeprint');
  for (const value of values) await expect(page.locator('.agreement')).not.toContainText(value);
  await print('afterprint');
  await expect(panel).toContainText('startLogin');
  await page.locator('.file-menu summary').click();
  await page.getByRole('checkbox', { name: '非公開のコードとの対応も含める' }).check();
  await print('beforeprint');
  await expect(panel).toContainText('startLogin');
});

test('CLI の HTML は非公開の対応を既定で残さず、明示した場合だけ内容を示して含める', () => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-source-html-'));
  try {
    const input = join(folder, 'fictional.infra');
    const output = join(folder, 'shared.html');
    // 部品の参照先にも非公開の値が入り得るため、一緒に取り除かれることを確かめる。
    writeFileSync(
      input,
      hiddenSource.replace('role="受付と確認"', 'role="受付と確認" code=["private/module.tf"]'),
    );
    const run = (file: string, ...args: string[]) =>
      spawnSync(process.execPath, ['dist/cli.js', 'html', file, ...args, '--out', output], {
        encoding: 'utf8',
        // Playwright の色指定と呼び出し元の NO_COLOR の衝突警告を CLI の診断と混同しない。
        env: Object.fromEntries(
          Object.entries(process.env).filter(([key]) => key !== 'FORCE_COLOR'),
        ),
      });
    // 合意用の図だけのファイルは、合意用の見た目を付けないと書き出さない。
    const bare = run(input);
    expect(bare.status).toBe(1);
    expect(bare.stderr).toContain('--style agreement を指定してください');
    expect(existsSync(output)).toBe(false);
    // 従来の見た目で書き出す HTML にも、同じ設計のデータが入る。
    const mixed = join(folder, 'mixed.infra');
    writeFileSync(
      mixed,
      readFileSync(input, 'utf8').replace(
        '  agreement {',
        '  aws.ec2 server "架空の機器"\n  agreement {',
      ),
    );
    for (const [file, ...style] of [[input, '--style', 'agreement'], [mixed]]) {
      const normal = run(file, ...style);
      expect(normal.status, normal.stderr).toBe(0);
      expect(normal.stderr).toMatch(/取り除きます/);
      const html = readFileSync(output, 'utf8');
      for (const value of [...values, 'private/module.tf']) expect(html).not.toContain(value);
      // JSON では、同じ知らせを標準エラーではなく項目に入れる。
      const json = run(file, ...style, '--format', 'json');
      expect([json.status, json.stderr]).toEqual([0, '']);
      const report = JSON.parse(json.stdout);
      expect(report.outputs).toEqual([{ format: 'html', file: 'shared.html' }]);
      const messages = report.items.map((item: { message: string }) => item.message).join('\n');
      expect(messages).toMatch(/取り除きます/);
      expect(messages).toMatch(/部品の参照先（code）を取り除きます（1 部品：web）/);
      expect(messages.includes('この書き出しでは表示されません')).toBe(file === mixed);
      expect(readFileSync(output, 'utf8')).toBe(html);
      const full = run(file, ...style, '--include-private-source', 'true');
      expect(full.status, full.stderr).toBe(0);
      expect(full.stderr).toMatch(/member-site[\s\S]*関数・判定の名前（4 手順）：start/);
      expect(readFileSync(output, 'utf8')).toContain('startLogin');
      const code = run(file, ...style, '--include-code', 'true', '--format', 'json');
      expect(code.status, code.stdout).toBe(0);
      // 残した code は、項目の message だけを読んでも分かる。
      expect(
        JSON.parse(code.stdout).items.some((item: { message: string }) =>
          item.message.includes('private/module.tf'),
        ),
      ).toBe(true);
      expect(readFileSync(output, 'utf8')).toContain('private/module.tf');
      expect(readFileSync(output, 'utf8')).not.toContain('startLogin');
    }
    // 公開の対応も含めて除く。
    writeFileSync(input, source);
    const none = run(input, '--style', 'agreement', '--exclude-code-info', 'true');
    expect(none.status, none.stderr).toBe(0);
    for (const value of values) expect(readFileSync(output, 'utf8')).not.toContain(value);
    const plain = run('examples/agreement-branch.infra', '--style', 'agreement');
    expect([plain.status, plain.stdout, plain.stderr]).toEqual([0, '', '']);
    // JSON の入力では、診断に手元のパスが入り得る。対応を持つ図の共有用の出力には残さない。
    const json = join(folder, 'model.json');
    const diagram = parseDSL(
      source.replace('  agreement {', '  aws.ec2 server "架空の機器"\n  agreement {'),
    ).diagram!;
    diagram.diagnostics = [
      {
        file: '/home/example/private/design.infra',
        line: 3,
        column: 5,
        code: 'sample',
        message: '架空の診断',
        severity: 'warning',
      },
    ];
    writeFileSync(json, JSON.stringify(diagram));
    for (const style of [['--style', 'agreement'], []]) {
      const result = run(json, ...style, '--include-private-source', 'true');
      expect(result.status, result.stderr).toBe(0);
      expect(readFileSync(output, 'utf8')).not.toContain('/home/example');
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('CLI の SVG は既定で非公開の対応を残さず、公開の対応は文字の一覧に残す', async ({ page }) => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-source-svg-'));
  try {
    const input = join(folder, 'fictional.infra');
    const output = join(folder, 'map.svg');
    const run = (text: string, ...args: string[]) => {
      writeFileSync(input, text);
      execFileSync(
        process.execPath,
        ['dist/cli.js', 'svg', input, '--style', 'agreement', ...args, '--out', output],
        { stdio: 'pipe' },
      );
      return readFileSync(output, 'utf8');
    };
    const plain = run(hiddenSource, '--detail', 'full');
    for (const value of values) expect(plain).not.toContain(value);
    for (const svg of [
      run(source, '--detail', 'source'),
      run(hiddenSource, '--detail', 'source', '--include-private-source', 'true'),
    ])
      for (const value of ['startLogin', '推測', 'コードなし', 'コードで確認'])
        expect(svg).toContain(value);
    await page.goto(pathToFileURL(output).href);
    const clipped = await page.locator('svg').evaluate((svg: SVGSVGElement) => {
      const box = svg.viewBox.baseVal;
      return [...svg.querySelectorAll<SVGTextElement>('.branch-legend text')].filter((text) => {
        const bounds = text.getBBox();
        return bounds.x + bounds.width > box.width || bounds.y + bounds.height > box.height;
      }).length;
    });
    expect(clipped).toBe(0);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('取り込んだ構成図は既定で残る情報を知らせ、除く指定ではどの書き出しにも残さない', async ({
  page,
}) => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-code-info-'));
  try {
    const cli = (...args: string[]) =>
      JSON.parse(
        execFileSync(process.execPath, ['dist/cli.js', ...args, '--format', 'json'], {
          encoding: 'utf8',
        }),
      ) as { summary: { counts: object }; items: { code: string; message: string }[] };
    const model = join(folder, 'model.json');
    const actual = join(folder, 'actual.infra');
    cli('import', 'examples/terraform', '--out', model, '--dsl', actual);
    const addresses = (JSON.parse(readFileSync(model, 'utf8')) as Diagram).resources.flatMap(
      (r) => [r.id, r.provenance!.address!],
    );
    for (const input of [model, actual])
      for (const format of ['html', 'svg', 'png', 'pdf']) {
        const output = join(folder, `shared.${format}`);
        const kept = cli(format, input, '--out', output);
        expect(kept.summary.counts).toEqual({ notice: 1 });
        expect(kept.items[0].code).toBe('share.kept');
        expect(kept.items[0].message).toMatch(/11 要素に残ります.*--exclude-code-info true/);
        const shared = cli(format, input, '--exclude-code-info', 'true', '--out', output);
        expect(shared.summary.counts).toEqual({ notice: 1 });
        expect(shared.items[0].code).toBe('share.removed');
        expect(shared.items[0].message).toMatch(/11 要素から取り除きます/);
        if (format === 'png' || format === 'pdf') continue;
        const text = readFileSync(output, 'utf8');
        for (const address of addresses)
          expect(text, `${format} ${address}`).not.toContain(address);
        expect(text).not.toContain('modules/network/main.tf');
      }
    const written = join(folder, 'written.infra');
    writeFileSync(written, 'diagram "例" { aws.ec2 api "root.aws_instance.worker" }');
    for (const format of ['svg', 'png', 'pdf'])
      expect(cli(format, written, '--out', join(folder, `written.${format}`)).items).toMatchObject([
        { code: 'share.text-code', details: { terms: ['aws_instance.worker'] } },
      ]);
    writeFileSync(
      written,
      readFileSync('examples/agreement-order.infra', 'utf8').replace(
        '{',
        '{\n  aws.ec2 api "受付"',
      ),
    );
    expect(cli('svg', written, '--out', join(folder, 'written.svg')).items).toMatchObject([
      { code: 'share.agreement-hidden' },
    ]);
    const fake = 'db_pw.SENTINEL';
    // 構成と合意用の図の両方にある語も、html では 1 件で知らせる。
    writeFileSync(
      written,
      readFileSync('examples/agreement-branch.infra', 'utf8')
        .replace('{', `{\n  aws.ec2 api "aws_instance.worker postgres://u:${fake}@h/x"`)
        .replace(/description="/, 'description="/infra/main.tf と token=SENTINEL '),
    );
    const mixed = cli('html', written, '--out', join(folder, 'written.html'));
    expect(JSON.stringify(mixed)).not.toContain('SENTINEL');
    expect(mixed.items).toMatchObject([
      { code: 'share.agreement-hidden' },
      {
        code: 'share.text-code',
        details: {
          terms: [],
          places: [expect.stringContaining('部品 api'), expect.stringContaining('手順')],
        },
      },
      {
        code: 'share.text-credential',
        details: {
          places: [expect.stringMatching(/^部品 api の label（2 行 3 列）$/), expect.any(String)],
        },
      },
    ]);
    await page.goto(pathToFileURL(join(folder, 'shared.html')).href);
    await expect(page.getByText('aws.ec2 1').first()).toBeVisible();
    await expect(page.locator('body')).not.toContainText('aws_instance');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
