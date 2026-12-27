import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { parseDSL } from '../../src/core/parser.js';
import { serializeDSL } from '../../src/core/serialize.js';

for (const variant of ['networkOnly', 'mixed', 'selectedChapter']) {
  test(`CLIは明示観点を守り、指定なしの代替表示を保つ（${variant}）`, async ({ page }) => {
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-cli-perspective-'));
    try {
      const diagram = parseDSL(readFileSync('examples/agreement-branch.infra', 'utf8')).diagram!;
      const first = diagram.agreement!.flows[0].chapters[0];
      const network = first.steps.map((s) => ({
        ...s,
        id: `net_${s.id}`,
        perspective: 'network' as const,
        ...(s.branch ? { branch: `net_${s.branch}` } : {}),
      }));
      if (variant === 'networkOnly') first.steps = network;
      else if (variant === 'mixed') first.steps.push(...network);
      else
        diagram.agreement!.flows[0].chapters.push({
          ...first,
          id: 'networkOnly',
          label: '接続の章',
          steps: network,
        });
      const input = join(folder, 'fictional.infra');
      writeFileSync(input, serializeDSL(diagram));
      for (const format of ['html', 'svg'])
        for (const explicit of [false, true]) {
          const output = join(folder, `${format}-${explicit}.${format}`);
          execFileSync(process.execPath, [
            'dist/cli.js',
            format,
            input,
            '--style',
            'agreement',
            ...(variant === 'selectedChapter' ? ['--chapter', 'networkOnly'] : []),
            ...(explicit ? ['--perspective', 'network'] : []),
            '--out',
            output,
          ]);
          await page.goto(pathToFileURL(output).href);
          const expected = variant === 'mixed' && !explicit ? '処理の流れ' : 'ネットワーク';
          await expect(page.locator('#map-title')).toHaveText(expected);
          if (format === 'html')
            await expect(page.getByRole('button', { name: expected, exact: true })).toHaveAttribute(
              'aria-pressed',
              'true',
            );
        }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
}
