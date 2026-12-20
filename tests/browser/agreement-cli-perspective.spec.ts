import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { parseDSL } from '../../src/core/parser.js';
import { serializeDSL } from '../../src/core/serialize.js';

test('CLIは有効な明示観点を出力し、指定なしの場合だけ既定の代替表示を保つ', async ({ page }) => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-cli-perspective-'));
  try {
    const diagram = parseDSL(readFileSync('examples/agreement-branch.infra', 'utf8')).diagram!;
    for (const step of diagram.agreement!.flows[0].chapters[0].steps) step.perspective = 'network';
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
          ...(explicit ? ['--perspective', 'network'] : []),
          '--out',
          output,
        ]);
        await page.goto(pathToFileURL(output).href);
        await expect(page.locator('#map-title')).toHaveText('ネットワーク');
        if (format === 'html')
          await expect(
            page.getByRole('button', { name: 'ネットワーク', exact: true }),
          ).toHaveAttribute('aria-pressed', 'true');
      }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
