import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parseDSL } from '../src/core/parser.ts';

test('Playwright または Chromium がない実行環境では配布上の制約と代替手段を案内する', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'omnodi-svg-runtime-'));
  try {
    const output = join(directory, 'dist/export-agreement.mjs');
    await build({
      entryPoints: ['src/export-agreement.ts'],
      outfile: output,
      bundle: true,
      packages: 'external',
      platform: 'node',
      format: 'esm',
    });
    writeFileSync(join(directory, 'dist/agreement-template.html'), '__AGREEMENT_DATA__');
    const diagram = parseDSL(readFileSync('examples/agreement-order.infra', 'utf8')).diagram;
    const runner = `import { exportAgreementFile } from ${JSON.stringify(pathToFileURL(output).href)}; await exportAgreementFile(${JSON.stringify(diagram)}, 'svg', 'result.svg').catch((error) => { console.error(error.message); process.exitCode = 1; });`;
    const run = () =>
      spawnSync(process.execPath, ['--input-type=module', '-e', runner], {
        cwd: directory,
        encoding: 'utf8',
        env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(directory, 'empty-browsers') },
      });
    const verify = (result, missingBrowser = false) => {
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.equal(
        result.stderr,
        `新しい見た目の SVG には Playwright と Chromium が必要です。通常の配布と現在の Docker では使えません。代わりに画面のメニューから SVG を書き出してください。${missingBrowser ? ' 開発環境では mise run browser:install を実行してください。' : ''}\n`,
      );
      assert.doesNotMatch(
        result.stderr,
        /ERR_MODULE_NOT_FOUND|Cannot find package|Executable doesn't exist|\n\s+at /,
      );
    };
    const availability = () =>
      spawnSync(
        process.execPath,
        ['--input-type=module', '-e', "await import('@playwright/test');"],
        { cwd: directory, encoding: 'utf8' },
      );
    const absent = availability();
    assert.equal(absent.status, 1);
    assert.match(absent.stderr, /ERR_MODULE_NOT_FOUND/);
    // 作業リポジトリの node_modules を参照できない場所で、実際の依存欠落を再現する。
    verify(run());
    mkdirSync(join(directory, 'node_modules/@playwright'), { recursive: true });
    symlinkSync(
      resolve('node_modules/@playwright/test'),
      join(directory, 'node_modules/@playwright/test'),
      'junction',
    );
    const available = availability();
    assert.equal(available.status, 0, available.stderr);
    // 次は実ライブラリを読み込み、空のブラウザー保存先で Chromium の欠落を再現する。
    verify(run(), true);
    rmSync(join(directory, 'node_modules/@playwright/test'));
    mkdirSync(join(directory, 'node_modules/@playwright/test'));
    writeFileSync(
      join(directory, 'node_modules/@playwright/test/package.json'),
      JSON.stringify({ type: 'module', exports: './index.js' }),
    );
    writeFileSync(
      join(directory, 'node_modules/@playwright/test/index.js'),
      "export const chromium = { launch() { throw new Error('検証用の別の起動失敗'); } };\n",
    );
    const otherFailure = run();
    assert.equal(otherFailure.status, 1);
    assert.equal(otherFailure.stderr, '検証用の別の起動失敗\n');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('共有 HTML のスクリプトに、書き方の表と直し方の処理を入れない', async () => {
  const { metafile } = await build({
    entryPoints: ['src/agreement/share-main.ts'],
    bundle: true,
    minify: true,
    platform: 'browser',
    format: 'iife',
    write: false,
    metafile: true,
    outfile: 'player.js',
  });
  const { inputs } = metafile.outputs['player.js'];
  assert.ok(inputs['src/core/agreement-view.ts'].bytesInOutput > 0);
  for (const name of ['attribute-schema', 'agreement-names', 'diagnostic-fix'])
    assert.equal(inputs[`src/core/${name}.ts`]?.bytesInOutput ?? 0, 0, name);
});
