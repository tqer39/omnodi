import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { parseDSL } from '../src/core/parser.js';
import { exportSVG } from '../src/core/static-svg.js';
import { embedAgreement } from '../src/agreement/share.js';
import { entryPages } from '../src/entry/view.js';

test('用途の入口は合意・AWS・実際の構成・そのほかを分ける', () => {
  assert.equal(entryPages.actual, './viewer.html');
  assert.equal(entryPages.other, entryPages.actual);
  assert.equal(entryPages.aws, './aws-board.html');
  assert.equal(readFileSync(entryPages.actual, 'utf8').includes('/src/viewer/main.tsx'), true);
});
test('validate の正常・異常時の終了コードを維持する', () => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-validate-'));
  try {
    const invalid = join(folder, 'invalid.infra');
    writeFileSync(invalid, 'diagram { invalid');
    const run = (file: string) =>
      spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'validate', file], {
        encoding: 'utf8',
      }).status;
    assert.equal(run('examples/expressions.infra'), 0);
    assert.equal(run('examples/agreement-order.infra'), 0);
    assert.equal(run(invalid), 1);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
test('共有データは仮と未定、自由操作の禁止を保持し script の外へ出ない', () => {
  const agreement = parseDSL(readFileSync('examples/agreement-order.infra', 'utf8')).diagram!
    .agreement!;
  const data = { agreement, title: '</script><script>alert(1)</script>$&', allowFree: false };
  const output = embedAgreement(
    '<script type="application/json">__AGREEMENT_DATA__</script>',
    data,
  );
  assert.equal((output.match(/<script/g) ?? []).length, 1);
  const restored = JSON.parse(
    output.slice(output.indexOf('>') + 1, output.lastIndexOf('</script>')),
  );
  assert.deepEqual(restored, data);
  assert.throws(() => embedAgreement('<html></html>', data), /テンプレート/);
  assert.ok(
    restored.agreement.components.some((c: { facts: { state: string }[] }) =>
      c.facts.some((f) => f.state === 'tentative'),
    ),
  );
});
test('合意用 CLI は誤った指定を正常終了として受け入れない', () => {
  for (const args of [
    ['html', '--style', 'agreement', '--chapter', 'missing'],
    ['svg', '--style', 'agreement', '--perspective', 'invalid'],
    ['html', '--style', 'agreement', '--detail', 'invalid'],
    ['svg', '--perspective', 'network'],
    ['svg', '--style', 'agreement', '--view', 'network'],
    ['svg', '--style', 'agreement', '--allow-free', 'true'],
    ['import', '--style', 'agreement'],
  ]) {
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'src/cli.ts',
        args[0],
        'examples/agreement-order.infra',
        ...args.slice(1),
        '--out',
        '/dev/null',
      ],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 1, args.join(' '));
    const expected =
      args[0] === 'import'
        ? /書き出し指定/
        : !args.includes('--style')
          ? /新しい図/
          : args.includes('--chapter')
            ? /章/
            : args.includes('--detail')
              ? /詳しさ/
              : args.includes('--allow-free')
                ? /allow-free/
                : /観点|perspective/;
    assert.match(result.stderr, expected, args.join(' '));
  }
});
test('指定なし SVG は既存サンプルの基準と一致する', async () => {
  const diagram = parseDSL(readFileSync('examples/expressions.infra', 'utf8')).diagram!;
  const svg = await exportSVG(diagram);
  assert.equal(
    createHash('sha256').update(svg).digest('hex'),
    '102fc807f64b1a5f4d9b72787201105ad547525e9dc9f8da710756dca361e2c9',
  );
});
