import { test, expect } from '@playwright/test';
import { execFileSync, execSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * 止まる部品の印を使わない書き出しは、印を足す前の main と同じバイト列にする。
 * 書き出しの文字の幅などは環境で変わるので、記録した値ではなく、取り込んだ main（de48956）を
 * 同じ環境でビルドし、例とレビュー用の図から書き出せる組み合わせをすべて比べる。
 */
const base = 'de48956';
const inputs = [
  'examples/agreement-order.infra',
  'examples/agreement-source.infra',
  ...[
    'boundary-long-stops',
    'boundary-stops',
    'branch-width',
    'network-12-chain',
    'network-3-return',
    'network-9-return',
    'region-corridors',
    'self-column',
    'spacing-dense',
    'spacing-roadmap',
    'spacing-signin',
    'tentative-routes',
  ].map((name) => `tests/fixtures/agreement-review/${name}.infra`),
];
let folder = '';
let mainDir = '';
test.beforeAll(async () => {
  test.setTimeout(300_000);
  folder = mkdtempSync(join(tmpdir(), 'omnodi-svg-unchanged-'));
  mainDir = join(folder, 'main');
  mkdirSync(mainDir);
  execSync(`git archive ${base} | tar -x -C ${JSON.stringify(mainDir)}`);
  symlinkSync(resolve('node_modules'), join(mainDir, 'node_modules'));
  execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: mainDir, stdio: 'pipe' });
});
test.afterAll(() => rmSync(folder, { recursive: true, force: true }));

test('印を使わない SVG の書き出しは、書き出せる 39 通りすべてで main とバイト単位で同じ', async () => {
  test.setTimeout(600_000);
  const exportSVG = (cwd: string, input: string, perspective: string, detail: string) => {
    const output = join(folder, `${cwd === mainDir ? 'main' : 'current'}.svg`);
    try {
      execFileSync(
        process.execPath,
        [
          'dist/cli.js',
          'svg',
          resolve(input),
          '--style',
          'agreement',
          '--perspective',
          perspective,
          '--detail',
          detail,
          '--out',
          output,
        ],
        { cwd, stdio: 'pipe' },
      );
      return readFileSync(output);
    } catch {
      return undefined;
    }
  };
  let compared = 0;
  for (const input of inputs)
    for (const perspective of ['process', 'network', 'authentication', 'security'])
      for (const detail of ['simple', 'full', 'source']) {
        const label = `${input} ${perspective} ${detail}`;
        const expected = exportSVG(mainDir, input, perspective, detail);
        const actual = exportSVG(process.cwd(), input, perspective, detail);
        // main で書き出せない組み合わせは、この PR でも書き出せない。
        expect(actual === undefined, label).toBe(expected === undefined);
        if (!expected) continue;
        expect(actual!.equals(expected), label).toBe(true);
        compared++;
      }
  expect(compared).toBe(39);
});
