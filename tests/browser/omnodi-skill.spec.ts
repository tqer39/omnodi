import { test, expect } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

for (const ending of ['LF', 'CRLF']) {
  test(`公式スキルの作成・修正例を検証し、オフライン HTML の4観点を再生できる（${ending}）`, async ({
    page,
  }) => {
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-skill-browser-'));
    try {
      const raw = readFileSync('skills/omnodi/references/agreement.md', 'utf8');
      const reference =
        ending === 'CRLF' ? raw.replace(/\r?\n/g, '\r\n') : raw.replace(/\r\n/g, '\n');
      const examples = [...reference.matchAll(/```text\r?\n([\s\S]*?)```/g)].map(
        (match) => match[1],
      );
      const source = examples[0].replace(
        '        step connect',
        `${examples[1]}        step connect`,
      );
      const input = join(folder, 'design.infra');
      const html = join(folder, 'shared.html');
      writeFileSync(input, source);
      const cli = (...args: string[]) => execFileSync(process.execPath, ['dist/cli.js', ...args]);
      cli('validate', input);
      cli('html', input, '--style', 'agreement', '--out', html);
      const requests: string[] = [];
      page.on('request', (request) => {
        if (/^https?:/.test(request.url())) requests.push(request.url());
      });
      await page.goto(pathToFileURL(html).href);
      await expect(page.getByRole('heading', { name: '架空の受付サービス' })).toBeVisible();
      await expect(page.getByRole('button', { name: '説明（固定）', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      for (const [view, count] of [
        ['処理の流れ', 3],
        ['ネットワーク', 1],
        ['認証', 1],
        ['セキュリティ', 1],
      ] as const) {
        await page.getByRole('button', { name: view, exact: true }).click();
        await expect(page.locator('#progress')).toHaveText(`0 / ${count}`);
        const geometry = await page
          .locator('.node rect')
          .evaluateAll((nodes) =>
            nodes.map((node) => [node.getAttribute('x'), node.getAttribute('y')]),
          );
        await page.getByRole('button', { name: '再生', exact: true }).click();
        await expect(page.locator('#progress')).toHaveText(`${count} / ${count}`, {
          timeout: 10000,
        });
        expect(
          await page
            .locator('.node rect')
            .evaluateAll((nodes) =>
              nodes.map((node) => [node.getAttribute('x'), node.getAttribute('y')]),
            ),
        ).toEqual(geometry);
      }
      await expect(page.locator('.blocked .stop-mark')).toHaveCount(1);
      expect(requests).toEqual([]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
}

test('評価課題の手本から実際の CLI で書き出した HTML が検査を通り、図を開ける', async ({
  page,
}) => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-skill-eval-'));
  try {
    cpSync('evals/omnodi/whole-path/sample', folder, { recursive: true });
    const input = join(folder, 'design.infra');
    const output = join(folder, 'shared.html');
    const node = (...args: string[]) => execFileSync(process.execPath, args, { encoding: 'utf8' });
    const write = () =>
      node(
        'dist/cli.js',
        'html',
        input,
        '--style',
        'agreement',
        '--out',
        output,
        '--format',
        'json',
      );
    // 公開の source があっても、非公開の Terraform を指す code は元の図からの書き出しで除かれる。
    expect(write()).toContain('部品の参照先（code）を取り除きます（2 部品');
    expect(readFileSync(output, 'utf8')).not.toContain('aws_lambda_function.desk');
    // 不合格の項目があれば終了コード 2 になり、ここで落ちる。
    node('--import', 'tsx', 'scripts/skill-evals.ts', 'check', 'whole-path', folder);
    await page.goto(pathToFileURL(output).href);
    await expect(page.locator('svg .world').first()).toBeVisible();
    await expect(page.locator('.node').filter({ hasText: '知らせの送信' }).first()).toBeVisible();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('渡す前の検索は、CLI が書き出した HTML と SVG で、文字参照風の名前や折り返しの語も見つける', () => {
  const line = /^ *node -e '(.+)' \/path\/to\/work\/terms\.txt \/path\/to\/shared\.svg$/m.exec(
    readFileSync('skills/omnodi/SKILL.md', 'utf8'),
  );
  expect(line).not.toBeNull();
  // 架空の .tf の名前。&amp; と &#38; とタブは、戻し方を重ねると元の綴りと一致しなくなる。
  const names = [
    'fictional&.tf',
    'fictional<private>.tf',
    'fictional"private.tf',
    "fictional'private.tf",
    'fictional&amp;.tf',
    'fictional&#38;.tf',
    'fictional\tprivate.tf',
    // 名前の中の CR は、合意用の SVG で LF に変わる。
    'fictional\rprivate.tf',
    'fictionalガ.tf',
    `example_service.${'fictional_long_resource_name_'.repeat(9)}end`,
  ];
  const quote = (text: string) => JSON.stringify(text);
  const ids = names.map((_, index) => `c${index}`);
  const diagrams = {
    architecture: `diagram "架空の検索" {\n external.node item "架空の箱" display=list items=[${names.map(quote).join(',')}]\n}\n`,
    agreement: [
      'diagram "架空の合意検索" {',
      ' agreement {',
      '  component user "架空の利用者" role="利用者"',
      ...names.map((name, index) => `  component ${ids[index]} ${quote(name)} role="受付"`),
      '  flow flow1 "架空の流れ" {',
      `   chapter first "架空の章" components=[user,${ids.join(',')}] {`,
      ...ids.map(
        (id) =>
          `    step to_${id} user -> ${id} perspective=process action="依頼する" description="架空の依頼" simpleDescription="架空の依頼" intent=allow`,
      ),
      '   }',
      '  }',
      ' }',
      '}',
      '',
    ].join('\n'),
  };
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-skill-terms-'));
  try {
    const terms = join(folder, 'terms.txt');
    writeFileSync(terms, `${names.join('\n')}\n`);
    // CRLF で保存した一覧も、同じ実出力で同じ結果になる。
    const crlfTerms = join(folder, 'crlf-terms.txt');
    writeFileSync(crlfTerms, `${names.join('\r\n')}\r\n`);
    // BOM 付き・CR だけの改行・末尾の改行なし・NFD の語の一覧も、同じ語を見つける。
    const looseTerms = join(folder, 'loose-terms.txt');
    const nfd = (text: string) => text.normalize('NFD');
    writeFileSync(looseTerms, `\uFEFF${names.map(nfd).join('\r')}`);
    // 名前の中の CR は区切りになり、その前後を別々の語として出す。
    const words = names.flatMap((name) => name.split('\r'));
    const search = (file: string, list = terms) => {
      const run = spawnSync(process.execPath, ['-e', line![1], list, file], { encoding: 'utf8' });
      return { status: run.status, out: run.stdout.trim() };
    };
    const write = (source: string, kind: string, format: string) => {
      const out = join(folder, `${kind}.${format}`);
      const style = kind === 'agreement' ? ['--style', 'agreement'] : [];
      execFileSync(process.execPath, ['dist/cli.js', format, source, ...style, '--out', out], {
        stdio: 'pipe',
      });
      return out;
    };
    for (const [kind, text] of Object.entries(diagrams)) {
      const source = join(folder, `${kind}.infra`);
      writeFileSync(source, text);
      for (const format of ['svg', 'html']) {
        const out = write(source, kind, format);
        for (const [list, eol, expected] of [
          [terms, 'LF', words],
          [crlfTerms, 'CRLF', words],
          [looseTerms, 'BOM・CR・NFD', words.map(nfd)],
        ] as const)
          expect(search(out, list), `${kind} ${format} ${eol}`).toEqual({
            status: 1,
            out: expected.join('\n'),
          });
      }
    }
    // 語のない図は通す。
    for (const [kind, source] of [
      ['architecture', 'examples/architecture.infra'],
      ['agreement', 'examples/agreement-audience.infra'],
    ])
      for (const format of ['svg', 'html'])
        expect(search(write(source, kind, format)), `${kind} ${format} の語のない図`).toEqual({
          status: 0,
          out: 'none found',
        });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
