import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * 止まる部品の印を使わない書き出しは、印を足す前の main と同じバイト列にする。
 * ハッシュは、印を足す前の main（0eca456）の dist/cli.js で、例とレビュー用の図から
 * 書き出せる組み合わせ（観点・詳しさ）をすべて書き出して記録した。
 */
const expected = JSON.parse(
  readFileSync('tests/fixtures/agreement-svg-main-hashes.json', 'utf8'),
) as { input: string; perspective: string; detail: string; sha256: string }[];

test('記録した組み合わせは 39 通り', () => {
  expect(expected).toHaveLength(39);
});
for (const input of [...new Set(expected.map((e) => e.input))])
  test(`印を使わない SVG の書き出しは main とバイト単位で同じ（${input}）`, () => {
    const folder = mkdtempSync(join(tmpdir(), 'omnodi-svg-unchanged-'));
    try {
      for (const item of expected.filter((e) => e.input === input)) {
        const output = join(folder, 'diagram.svg');
        execFileSync(
          process.execPath,
          [
            'dist/cli.js',
            'svg',
            input,
            '--style',
            'agreement',
            '--perspective',
            item.perspective,
            '--detail',
            item.detail,
            '--out',
            output,
          ],
          { stdio: 'pipe' },
        );
        expect(
          createHash('sha256').update(readFileSync(output)).digest('hex'),
          `${item.perspective} ${item.detail}`,
        ).toBe(item.sha256);
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
