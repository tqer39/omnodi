import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

// コード解析用の TypeScript 6 も tsc を持ち、素の tsc は 6 を指すことがある。
test('lint・型検査・ビルドは TypeScript 7 の tsc をパスで呼ぶ', async () => {
  const tsc = 'node_modules/typescript/bin/tsc';
  const { scripts } = JSON.parse(await readFile('package.json', 'utf8'));
  assert.ok(scripts.lint.startsWith(`node ${tsc} --noEmit && `));
  assert.ok((await readFile('mise.toml', 'utf8')).includes(`run = "node ${tsc} --noEmit"`));
  assert.ok((await readFile('scripts/build.mjs', 'utf8')).includes(`'${tsc}'`));
  assert.match(
    execFileSync(process.execPath, [tsc, '--version'], { encoding: 'utf8' }),
    /^Version 7\./,
  );
});
