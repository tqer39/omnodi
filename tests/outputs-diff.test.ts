import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { firstDifference, outputDifferences, planRuns } from '../scripts/outputs-diff.js';

const agreement = readFileSync('tests/fixtures/agreement-plans.infra', 'utf8');
const legacy = 'diagram "架空の図" {\n  external.user visitor "利用者"\n}\n';

test('見本の種類に合わせて、点検・比較・書き出し・取り込みを並べる', () => {
  const runs = planRuns(
    [
      { path: 'examples/web.infra', source: legacy },
      { path: 'tests/fixtures/agreement-plans.infra', source: agreement },
      { path: 'tests/fixtures/aws-board-2az.infra', source: legacy },
      { path: 'tests/fixtures/aws-board-3az.infra', source: legacy },
    ],
    true,
  );
  const labels = runs.map((run) => run.label);
  assert.equal(new Set(labels).size, labels.length);
  for (const label of [
    'validate examples/web.infra',
    'inspect examples/web.infra',
    'svg examples/web.infra --out output.svg',
    'svg tests/fixtures/agreement-plans.infra --out output.svg',
    'compare tests/fixtures/aws-board-2az.infra tests/fixtures/aws-board-3az.infra',
    'compare tests/fixtures/agreement-plans.infra --chapter before --with-chapter after',
    'import examples/terraform --out model.json --dsl output.infra',
    'import examples/terraform --json fixture-plan.json --out model.json --dsl output.infra',
  ])
    assert.ok(labels.includes(label), label);
  // 合意用の図は、2 つ目の章と、どの詳しさ・観点も画面で開く。
  const screens = runs.filter((run) => run.screen);
  assert.ok(screens.every((run) => run.args.includes('--style')));
  const has = (chapter: string, perspective: string, detail: string): boolean =>
    screens.some((run) =>
      run.label.includes(`--chapter ${chapter} --perspective ${perspective} --detail ${detail}`),
    );
  for (const chapter of ['before', 'after'])
    for (const perspective of ['process', 'network', 'security'])
      for (const detail of ['simple', 'full']) assert.ok(has(chapter, perspective, detail));
  // 手順のない観点と、対応のない「アプリの処理」は、誤りの文を章ごとに 1 度だけ比べる。
  assert.ok(has('after', 'authentication', 'simple') && !has('after', 'authentication', 'full'));
  assert.ok(has('after', 'process', 'source') && !has('after', 'network', 'source'));
  assert.ok(screens.some((run) => run.label.includes('--single-points true')));
  // ない見本を比べる組には入れない。
  assert.ok(
    !planRuns([{ path: 'examples/web.infra', source: legacy }], false).some((run) =>
      ['compare', 'import'].includes(run.args[0]),
    ),
  );
});

test('出力の中身・終了コード・片方だけの出力を、違いとして数える', () => {
  const same = { 終了コード: '0', 標準出力: '問題なし\n' };
  assert.deepEqual(outputDifferences([same], [{ ...same }]), []);
  assert.deepEqual(outputDifferences([same], [{ ...same, 終了コード: '3' }]), [
    { index: 0, part: '終了コード', before: '0', after: '3' },
  ]);
  assert.deepEqual(outputDifferences([same], [{ ...same, 'output.svg': '<svg/>' }]), [
    { index: 0, part: 'output.svg', before: undefined, after: '<svg/>' },
  ]);
});

test('1 行の長い SVG でも、最初に違う所の前後だけを示す', () => {
  const long = 'あ'.repeat(5000);
  const [before, after] = firstDifference(`${long}x=1${long}`, `${long}x=2${long}`);
  assert.ok(before.includes('x=1') && after.includes('x=2'));
  assert.ok(before.length < 200 && after.length < 200);
  assert.deepEqual(firstDifference(undefined, 'a\nb'), ['（なし）', 'a⏎b']);
});

/** ビルドすると、version.txt の文を出すだけの CLI ができる架空のリポジトリ。 */
function withRepository(run: (folder: string, diff: (...args: string[]) => Result) => void): void {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-outputs-test-'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: folder,
      stdio: 'pipe',
    });
  try {
    for (const name of ['examples', 'scripts', 'node_modules']) mkdirSync(join(folder, name));
    writeFileSync(join(folder, '.gitignore'), 'node_modules\ndist\n');
    writeFileSync(join(folder, 'examples/web.infra'), legacy);
    writeFileSync(join(folder, 'version.txt'), '前の文');
    writeFileSync(
      join(folder, 'scripts/build.mjs'),
      `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const text = readFileSync('version.txt', 'utf8');
if (text === '壊れた版') throw new Error('ビルドの失敗');
mkdirSync('dist');
writeFileSync('dist/cli.js', \`console.log(\${JSON.stringify(text)}, import.meta.dirname); process.exitCode = \${text === '誤り' ? 1 : 0};\`);
writeFileSync('dist/package.json', '{"type":"module"}');
`,
    );
    git('init', '-q', '-b', 'main');
    git('add', '.gitignore', 'examples', 'scripts', 'version.txt');
    git('commit', '-q', '--no-verify', '-m', 'base');
    run(folder, (...args) => {
      const result = spawnSync(
        process.execPath,
        ['--import', import.meta.resolve('tsx'), resolve('scripts/outputs-diff.ts'), ...args],
        { cwd: folder, encoding: 'utf8' },
      );
      return { status: result.status, stdout: result.stdout, stderr: result.stderr };
    });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
interface Result {
  status: number | null;
  stdout: string;
  stderr: string;
}

test('違いがなければ 0、コミット前の違いがあれば 2 で終わり、作業ツリーを変えない', () => {
  withRepository((folder, diff) => {
    const same = diff('--base', 'HEAD');
    assert.equal(same.status, 0, same.stderr);
    assert.match(same.stdout, /違いはありません/);

    writeFileSync(join(folder, 'version.txt'), '後の文');
    const saved = join(folder, 'node_modules/saved');
    const changed = diff('--base', 'HEAD', '--out', saved);
    assert.equal(changed.status, 2, changed.stderr);
    assert.match(changed.stdout, /validate examples\/web\.infra/);
    assert.match(changed.stdout, /前の文/);
    assert.match(changed.stdout, /後の文/);
    assert.ok(!existsSync(join(folder, 'dist')));
    // 一時フォルダーの場所は版ごとに違うが、違いに数えず、出力にも残さない。
    assert.ok(!changed.stdout.replaceAll(saved, '').includes('omnodi-outputs-'));
    assert.match(changed.stdout, /前：前の文 <版>/);
    assert.ok(existsSync(join(saved, 'before')) && existsSync(join(saved, 'after')));
    // 前に書き出したものを消さない。
    assert.equal(diff('--base', 'HEAD', '--out', saved).status, 1);
    // コミットどうしも比べられる。
    assert.equal(diff('--base', 'HEAD', '--head', 'HEAD').status, 0);
  });
});

test('版や指定の誤り、ビルドの失敗、全部が失敗する版は 1 で終わり、「違いなし」としない', () => {
  withRepository((folder, diff) => {
    for (const args of [
      ['--base', 'no-such-ref'],
      ['--base'],
      ['--unknown', 'x'],
      ['--base', '--output=x'],
    ]) {
      const result = diff(...args);
      assert.equal(result.status, 1, args.join(' '));
      assert.doesNotMatch(result.stdout, /違いはありません/);
    }
    writeFileSync(join(folder, 'version.txt'), '壊れた版');
    const broken = diff('--base', 'HEAD');
    assert.equal(broken.status, 1);
    assert.match(broken.stderr, /ビルド/);
    writeFileSync(join(folder, 'version.txt'), '誤り');
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qam', 'x', '--no-verify'],
      { cwd: folder },
    );
    assert.equal(diff('--base', 'HEAD').status, 1);
  });
});
