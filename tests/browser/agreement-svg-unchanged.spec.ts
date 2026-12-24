import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * 印を指定しない SVG の書き出しは、main と分かれた所の版とバイト単位で同じにする。
 * 文字の幅などは環境で変わり、記録した SVG やハッシュは CI と合わないので、比べる版を同じ環境でビルドする。
 * 比べる図は、比べる版にある例とレビュー用の図を使う。この変更で図を足したり直したりしても落ちない。
 *
 * 意図して SVG を変えるときは、revisionFile の先頭の番号を 1 つ増やし、変える理由を書く。
 * 番号が比べる版より 1 つ大きい間はバイト列の違いを許し、変わった組み合わせを検査のログに出す。
 * マージした後は新しい番号の版が比べる相手になるので、戻す作業は要らない。
 *
 * 比べる版は、HEAD と origin/main の分かれた所のコミット。HEAD が origin/main と同じなら 1 つ前のコミットにする。
 * main の先頭でコミットしていない変更を試すときも 1 つ前と比べるので、違いには main の最後の変更も含まれる。
 *
 * 比べる版も今の node_modules でビルドする。依存の更新だけで変わる SVG は見つけられない。
 * 依存を削除・差し替えて比べる版をビルドできないときは、検査を落とす。番号を 1 つ増やし、比べられない理由を
 * 書くと、比較を飛ばして今の版の印の検査だけを行う。そのときの SVG は、変更の前後で書き出して目で比べる。
 */
const revisionFile = 'tests/fixtures/agreement-svg-revision.txt';
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
/** main と分かれた所。main そのものでの実行では、1 つ前の版と比べる。 */
function baseCommit() {
  const base = git('merge-base', 'HEAD', 'origin/main');
  return base === git('rev-parse', 'HEAD') ? git('rev-parse', 'HEAD^1') : base;
}

test('印を使わない SVG の書き出しは、意図した変更の記録がなければ main と同じバイト列になる', () => {
  test.setTimeout(600_000);
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-svg-unchanged-'));
  const baseDir = join(folder, 'base');
  const exportSVG = (cwd: string, input: string, perspective: string, detail: string) => {
    const output = join(folder, 'diagram.svg');
    try {
      execFileSync(
        process.execPath,
        [
          'dist/cli.js',
          'svg',
          join(baseDir, input),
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
    const base = baseCommit();
    mkdirSync(baseDir);
    const archive = join(folder, 'base.tar');
    git('archive', '--output', archive, base);
    execFileSync('tar', ['-xf', archive, '-C', baseDir]);
    symlinkSync(resolve('node_modules'), join(baseDir, 'node_modules'));
    const revision = (root: string) => {
      const file = join(root, revisionFile);
      if (!existsSync(file)) return undefined;
      const found = /^([1-9]\d*) \S/.exec(readFileSync(file, 'utf8'));
      if (!found) throw new Error(`${file} の 1 行目に「番号 理由」を書いてください`);
      return Number(found[1]);
    };
    const before = revision(baseDir);
    const now = revision('.');
    expect(now, `${revisionFile} がありません`).toBeDefined();
    if (before !== undefined && now !== before)
      expect(now, `${revisionFile} の番号は 1 つだけ増やしてください`).toBe(before + 1);
    // この検査を足した変更では、比べる版に番号がまだない。そのときも変更は許さない。
    const intended = before !== undefined && now !== before;

    let buildError: string | undefined;
    try {
      execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: baseDir, stdio: 'pipe' });
    } catch (error) {
      buildError = String((error as { stderr?: Buffer }).stderr ?? error).slice(-2000);
      const reason = `比べる版 ${base.slice(0, 7)} を今の node_modules でビルドできません。依存を削除・差し替えたときに起こります。`;
      if (!intended)
        throw new Error(
          `${reason}依存の変更が理由なら、${revisionFile} の番号を 1 つ増やし、比べられない理由を書いてください。\n${buildError}`,
          { cause: error },
        );
      console.log(`${reason}番号が増えているので、main との比較を飛ばします。\n${buildError}`);
    }

    const inputs = [
      'examples/agreement-order.infra',
      'examples/agreement-source.infra',
      ...readdirSync(join(baseDir, 'tests/fixtures/agreement-review'))
        .filter((name) => name.endsWith('.infra'))
        .sort()
        .map((name) => `tests/fixtures/agreement-review/${name}`),
    ];
    const changed: string[] = [];
    let compared = 0;
    for (const input of inputs)
      for (const perspective of ['process', 'network', 'authentication', 'security'])
        for (const detail of ['simple', 'full', 'source']) {
          const label = `${input} ${perspective} ${detail}`;
          const expected = buildError ? undefined : exportSVG(baseDir, input, perspective, detail);
          const actual = exportSVG('.', input, perspective, detail);
          if (actual) {
            const text = actual.toString('utf8');
            for (const mark of ['single-point', 'data-point=', '点検の範囲'])
              expect(text.includes(mark), `${label} ${mark}`).toBe(false);
          }
          if (!expected && !actual) continue;
          if (buildError) {
            compared++;
            continue;
          }
          if (!expected || !actual || !actual.equals(expected)) changed.push(label);
          compared++;
        }
    // 例とレビュー用の図には、書き出せる組み合わせが十分にある。
    expect(compared).toBeGreaterThan(30);
    if (buildError) return;
    if (intended) console.log(`意図した SVG の変更 ${changed.length} 件\n${changed.join('\n')}`);
    else
      expect(
        changed,
        `${base.slice(0, 7)} から SVG が変わりました。意図した変更なら ${revisionFile} の番号を増やし、理由を書いてください`,
      ).toEqual([]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
