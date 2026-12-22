import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { serializeDSL } from '../src/core/serialize.js';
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
test('図の検証は使わないクラウドSDKを起動時に読み込まない', () => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-cli-import-'));
  try {
    const hook = join(folder, 'no-cloud.mjs');
    writeFileSync(
      hook,
      `import {registerHooks} from 'node:module';
registerHooks({resolve(specifier,context,nextResolve){
  if(specifier === '@aws-sdk/client-bedrock-runtime') throw new Error('unused-cloud-sdk');
  return nextResolve(specifier,context);
}});`,
    );
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--import',
        hook,
        'src/cli.ts',
        'validate',
        'examples/agreement-order.infra',
      ],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /DSL は有効/);
    const rejected = spawnSync(
      process.execPath,
      [
        '--import',
        hook,
        '--input-type=module',
        '-e',
        "await import('@aws-sdk/client-bedrock-runtime')",
      ],
      { encoding: 'utf8' },
    );
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /unused-cloud-sdk/);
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

test('CLIで明示された観点に手順がなければ、選べる観点を伝えて既存の出力を保つ', () => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-explicit-perspective-'));
  try {
    const diagram = parseDSL(readFileSync('examples/agreement-branch.infra', 'utf8')).diagram!;
    const first = diagram.agreement!.flows[0].chapters[0];
    diagram.agreement!.flows[0].chapters.push({
      ...first,
      id: 'networkOnly',
      label: '接続の章',
      steps: first.steps.map((s) => ({
        ...s,
        id: `net_${s.id}`,
        perspective: 'network',
        ...(s.branch ? { branch: `net_${s.branch}` } : {}),
      })),
    });
    const input = join(folder, 'fictional.infra');
    writeFileSync(input, serializeDSL(diagram));
    for (const format of ['html', 'svg'])
      for (const [chapter, perspective, available] of [
        [first.id, 'network', 'process'],
        ['networkOnly', 'process', 'network'],
        [undefined, 'network', 'process'],
      ] as const) {
        const output = join(folder, `result.${format}`);
        writeFileSync(output, '元の出力');
        const run = spawnSync(
          process.execPath,
          [
            '--import',
            'tsx',
            'src/cli.ts',
            format,
            input,
            '--style',
            'agreement',
            ...(chapter === undefined ? [] : ['--chapter', chapter]),
            '--perspective',
            perspective,
            '--out',
            output,
          ],
          { encoding: 'utf8' },
        );
        assert.equal(run.status, 1, `${format} ${chapter} ${perspective}`);
        assert.match(run.stderr, new RegExp(chapter ?? first.id));
        const choices = run.stderr.split(/\r?\n/).find((line) => line.includes('選べる観点: '));
        assert.equal(choices?.split('選べる観点: ')[1], `${available}。`);
        assert.equal(readFileSync(output, 'utf8'), '元の出力');
      }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('CLIはdescriptionを必須とし、simpleDescriptionだけを省略可能にする', () => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-attributes-'));
  try {
    for (const [attributes, status] of [
      ['description="受付が資料を受け取ります。"', 0],
      [
        'description="受付が資料を受け取ります。" simpleDescription="受付が資料を受け取ります。"',
        0,
      ],
      ['description=""', 1],
      ['simpleDescription="受付が資料を受け取ります。"', 1],
    ] as const) {
      const input = join(folder, 'fictional.infra');
      writeFileSync(
        input,
        `diagram "架空の受付" { agreement {
     component visitor "利用者" role="利用者"
     component desk "受付" role="窓口"
     flow intake "受付" { chapter first "受付" components=[visitor,desk] {
      step one visitor -> desk perspective=process action="渡す" ${attributes} intent=allow
     }}
   }}`,
      );
      const run = spawnSync(
        process.execPath,
        ['--import', 'tsx', 'src/cli.ts', 'validate', input],
        { encoding: 'utf8' },
      );
      assert.equal(run.status, status, run.stderr);
      if (status === 1) assert.match(run.stderr, /\[agreement\.step\].*説明/);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
