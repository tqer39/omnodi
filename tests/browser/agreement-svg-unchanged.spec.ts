import { test, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

/**
 * 印を指定しない SVG の書き出しは、リポジトリに保存したレビュー済みの SVG とバイト単位で同じにする。
 * git の履歴や前の版のビルドは使わないので、浅い clone でも同じ結果になる。
 *
 * 文字の幅と高さは環境で変わるので、ブラウザーは package.json で固定した版の Chromium、
 * 字体は検査用の fixed.woff を使う（fixed-font.mjs）。macOS と Linux で同じバイト列になる。
 *
 * 意図して SVG を変えるときと、Chromium の更新で変わったときは、mise run build の後に
 * AGREEMENT_SVG_EXPECTED=write mise run test:browser agreement-svg-unchanged で書き直し、
 * 変わった SVG を目で確かめて、変える理由とともにコミットする。
 */
const writing = process.env.AGREEMENT_SVG_EXPECTED === 'write';
const expectedDir = 'tests/fixtures/agreement-svg/expected';
const reviewDir = 'tests/fixtures/agreement-review';

const perspectives = ['process', 'network', 'authentication', 'security'] as const;
const details = ['simple', 'full', 'source'] as const;
type Perspective = (typeof perspectives)[number];
type Detail = (typeof details)[number];
const plain: Detail[] = ['simple', 'full'];

/**
 * 図ごとに書き出せる観点と詳しさ。合わせて 43 通り。
 * ここにない観点は「選べません」、ここにない source は「コードとの対応がありません」の誤りになる。
 */
const cases: Record<string, Partial<Record<Perspective, Detail[]>>> = {
  'examples/agreement-order.infra': {
    process: plain,
    network: plain,
    authentication: plain,
    security: plain,
  },
  'examples/agreement-source.infra': { process: ['simple', 'full', 'source'] },
  [`${reviewDir}/boundary-long-stops.infra`]: { network: plain },
  [`${reviewDir}/boundary-stops.infra`]: { network: plain },
  [`${reviewDir}/branch-width.infra`]: { process: plain },
  [`${reviewDir}/network-12-chain.infra`]: { network: plain },
  [`${reviewDir}/network-3-return.infra`]: { network: plain },
  [`${reviewDir}/network-9-return.infra`]: { network: plain },
  [`${reviewDir}/region-corridors.infra`]: { network: plain },
  [`${reviewDir}/search-limit.infra`]: { network: plain },
  [`${reviewDir}/self-column.infra`]: { process: plain },
  [`${reviewDir}/spacing-dense.infra`]: { process: plain },
  [`${reviewDir}/spacing-roadmap.infra`]: {
    process: plain,
    network: plain,
    authentication: plain,
    security: plain,
  },
  [`${reviewDir}/spacing-signin.infra`]: { authentication: plain },
  [`${reviewDir}/tentative-routes.infra`]: { process: plain },
};
const expectedFile = (input: string, perspective: Perspective, detail: Detail) =>
  join(expectedDir, `${basename(input, '.infra')}-${perspective}-${detail}.svg`);

test('SVG を比べる図と保存した SVG に、一覧からの漏れや余りがない', () => {
  const reviews = readdirSync(reviewDir)
    .filter((name) => name.endsWith('.infra'))
    .map((name) => `${reviewDir}/${name}`);
  const listed = Object.keys(cases);
  expect(listed.filter((input) => input.startsWith(reviewDir)).sort()).toEqual(reviews.sort());
  const files = listed.flatMap((input) =>
    perspectives.flatMap((perspective) =>
      (cases[input][perspective] ?? []).map((detail) =>
        basename(expectedFile(input, perspective, detail)),
      ),
    ),
  );
  expect(files).toHaveLength(43);
  if (!writing) expect(readdirSync(expectedDir).sort()).toEqual(files.sort());
});

for (const [input, views] of Object.entries(cases))
  test(`印を使わない SVG の書き出しは、保存した SVG と同じバイト列になる: ${basename(input)}`, () => {
    test.setTimeout(120_000);
    const changed: string[] = [];
    for (const perspective of perspectives)
      for (const detail of details) {
        const label = `${input} ${perspective} ${detail}`;
        const name = basename(expectedFile(input, perspective, detail));
        const output = test.info().outputPath(name);
        const { status, stderr } = spawnSync(
          process.execPath,
          [
            '--import',
            './tests/browser/fixed-font.mjs',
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
          ],
          { encoding: 'utf8' },
        );
        if (!views[perspective]?.includes(detail)) {
          // 書き出せない組み合わせは、決まった誤りだけを認める。ほかの失敗や、書き出せるようになった変化は落とす。
          expect(status, `${label}\n${stderr}`).toBe(1);
          expect(stderr, label).toMatch(
            views[perspective]
              ? /章「[^」]+」には、書き出しに含められるコードとの対応がありません。/
              : new RegExp(`章「[^」]+」では ${perspective} は選べません。`),
          );
          expect(existsSync(output), label).toBe(false);
          continue;
        }
        expect(status, `${label}\n${stderr}`).toBe(0);
        const actual = readFileSync(output);
        const text = actual.toString('utf8');
        // 検査用の字体にない字は環境の字体で描かれ、幅が変わる。使うときは make-font.py の範囲に足す。
        expect(
          text.replace(
            /[\n\u0020-\u007e\u00a0-\u00ff\u2010-\u2bff\u3000-\u30ff\u4e00-\u9fff\uff01-\uffef]/g,
            '',
          ),
          `${label} の検査用の字体にない字`,
        ).toBe('');
        for (const mark of ['single-point', 'data-point=', '点検の範囲'])
          expect(text.includes(mark), `${label} ${mark}`).toBe(false);
        const file = expectedFile(input, perspective, detail);
        if (writing) {
          mkdirSync(expectedDir, { recursive: true });
          writeFileSync(file, actual);
        } else if (!existsSync(file) || !readFileSync(file).equals(actual))
          changed.push(`${file}（今の書き出し: ${output}）`);
      }
    expect(
      changed,
      '保存した SVG と違います。意図した変更なら、このファイルの先頭の手順で書き直してください',
    ).toEqual([]);
  });
