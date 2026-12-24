import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * 止まる部品の印を使わない書き出しは、印の処理を通しても変わらない。
 * 印を指定しない書き出しと、--single-points false を指定した書き出しを、同じ木の中でバイト単位で比べ、
 * 印の class・注記・凡例が入らないことも確かめる。比べる相手を固定の版にしないので、
 * 今後 SVG を意図して変える変更でも、印の処理が書き出しを変えない限り落ちない。
 */
const inputs = [
  'examples/agreement-order.infra',
  'examples/agreement-source.infra',
  ...readdirSync('tests/fixtures/agreement-review')
    .filter((name) => name.endsWith('.infra'))
    .sort()
    .map((name) => `tests/fixtures/agreement-review/${name}`),
];

test('印を使わない SVG の書き出しは、印の処理を通しても同じバイト列になる', () => {
  test.setTimeout(600_000);
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-svg-unchanged-'));
  const exportSVG = (input: string, perspective: string, detail: string, extra: string[]) => {
    const output = join(folder, 'diagram.svg');
    try {
      execFileSync(
        process.execPath,
        [
          'dist/cli.js',
          'svg',
          input,
          '--style',
          'agreement',
          '--perspective',
          perspective,
          '--detail',
          detail,
          '--out',
          output,
          ...extra,
        ],
        { stdio: 'pipe' },
      );
      return readFileSync(output);
    } catch (error) {
      // 章に手順のない観点と、コードとの対応がない章の「アプリの処理」だけを、書き出せない組み合わせとして飛ばす。
      // それ以外の失敗は、比べる組み合わせを減らさず、そのまま落とす。
      const stderr = String((error as { stderr?: Buffer }).stderr ?? '');
      if (/は選べません。|書き出しに含められるコードとの対応がありません。/.test(stderr))
        return undefined;
      throw error;
    }
  };
  try {
    let compared = 0;
    for (const input of inputs)
      for (const perspective of ['process', 'network', 'authentication', 'security'])
        for (const detail of ['simple', 'full', 'source']) {
          const label = `${input} ${perspective} ${detail}`;
          const plain = exportSVG(input, perspective, detail, []);
          const off = exportSVG(input, perspective, detail, ['--single-points', 'false']);
          expect(off === undefined, label).toBe(plain === undefined);
          if (!plain) continue;
          expect(off!.equals(plain), label).toBe(true);
          const text = plain.toString('utf8');
          for (const mark of ['single-point', 'data-point=', '点検の範囲'])
            expect(text.includes(mark), `${label} ${mark}`).toBe(false);
          compared++;
        }
    // 例とレビュー用の図には、書き出せる組み合わせが十分にある。
    expect(compared).toBeGreaterThan(30);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
