import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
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
    const input = join(folder, 'share.infra');
    const output = join(folder, 'shared.html');
    const source = readFileSync(join(folder, 'design.infra'), 'utf8');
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
    // 公開の source があると、CLI は非公開の Terraform を指す code も除かない。
    writeFileSync(input, source);
    expect(write()).toContain('部品の参照先');
    expect(readFileSync(output, 'utf8')).toContain('aws_lambda_function.desk');
    writeFileSync(input, source.replace(/ code=\[[^\]]*\]/g, ''));
    expect(write()).not.toContain('部品の参照先');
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
