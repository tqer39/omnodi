import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { parse } from 'yaml';
import { parseDSL } from '../src/core/parser.js';
import { serializeDSL } from '../src/core/serialize.js';
import { agreementPerspectives } from '../src/core/model.js';

const root = 'skills/omnodi';
const reference = readFileSync(`${root}/references/agreement.md`, 'utf8');
const extractExamples = (source: string) =>
  [...source.matchAll(/```text\r?\n([\s\S]*?)```/g)].map((match) => match[1]);
const metadataFrom = (source: string) => {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(source);
  assert.ok(frontmatter);
  return parse(frontmatter[1]);
};
const examples = extractExamples(reference);

test('新規作成向けの配布例は読み手別の両文を持ち、旧例は従来どおり開ける', () => {
  for (const source of [
    examples[0],
    examples[0].replace('        step connect', `${examples[1]}        step connect`),
    extractExamples(readFileSync(`${root}/references/branch.md`, 'utf8'))[0],
    readFileSync('examples/agreement-audience.infra', 'utf8'),
  ]) {
    const parsed = parseDSL(source);
    assert.deepEqual(parsed.diagnostics, []);
    for (const step of parsed.diagram!.agreement!.flows.flatMap((flow) =>
      flow.chapters.flatMap((chapter) => chapter.steps),
    )) {
      assert.ok(step.description.trim() && step.simpleDescription?.trim());
      assert.notEqual(step.description, step.simpleDescription);
    }
  }
  for (const file of ['examples/agreement-order.infra', 'examples/agreement-branch.infra']) {
    const parsed = parseDSL(readFileSync(file, 'utf8'));
    assert.deepEqual(parsed.diagnostics, []);
    assert(
      parsed.diagram!.agreement!.flows[0].chapters[0].steps.some(
        (step) => step.simpleDescription === undefined,
      ),
    );
  }
});

test('同梱スキルを仕様のメタデータで発見し、必要な参照を読み込める', () => {
  const discovered = readdirSync('skills', { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const source = readFileSync(`skills/${entry.name}/SKILL.md`, 'utf8');
      const metadata = metadataFrom(source);
      assert.equal(metadata.name, entry.name);
      assert.match(metadata.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      assert.ok(metadata.name.length <= 64);
      assert.equal(typeof metadata.description, 'string');
      assert.ok(metadata.description.trim().length > 0 && metadata.description.length <= 1024);
      for (const link of source.matchAll(/\]\((references\/[^)#]+)(?:#[^)]+)?\)/g)) {
        assert.ok(readFileSync(`skills/${entry.name}/${link[1]}`, 'utf8').trim());
      }
      return metadata.name;
    });
  assert.deepEqual(discovered, ['omnodi']);
});

test('スキルの中のリンクは見出しまで届き、どの参照も SKILL.md からたどれる', () => {
  const read = (name: string) => readFileSync(join(root, name), 'utf8');
  // GitHub の見出しの ID と同じ作り方。
  const anchors = (source: string) =>
    [...source.matchAll(/^#+ (.+)$/gm)].map(([, title]) =>
      title
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
        .replace(/ /g, '-'),
    );
  const reached = new Set<string>(['SKILL.md']);
  for (const name of reached)
    for (const [, path, anchor] of read(name).matchAll(/\]\((?!https?:)([^)#]*)(?:#([^)]+))?\)/g)) {
      const target = path ? join(dirname(name), path) : name;
      if (anchor) assert.ok(anchors(read(target)).includes(anchor), `${name}: ${target}#${anchor}`);
      reached.add(target);
    }
  assert.deepEqual(
    [...reached].filter((name) => name !== 'SKILL.md').sort(),
    readdirSync(join(root, 'references'))
      .map((name) => join('references', name))
      .sort(),
  );
  const cli = readFileSync('docs/dsl.md', 'utf8').match(
    /skills\/omnodi\/references\/cli\.md#([^)]+)/,
  );
  assert.ok(cli && anchors(read('references/cli.md')).includes(cli[1]));
});

test('SKILL.md は短く、手順は 0 から 7 まで順に並び、書いた指定は CLI にある', () => {
  const skill = readFileSync(`${root}/SKILL.md`, 'utf8');
  assert.ok(skill.split('\n').length <= 220, '詳しい説明は references/ に移してください');
  assert.deepEqual(
    [...skill.matchAll(/^## (\d)\. /gm)].map(([, step]) => Number(step)),
    [0, 1, 2, 3, 4, 5, 6, 7],
  );
  const commands = [...skill.matchAll(/^\s*node dist\/cli\.js (.+)$/gm)].map(([, line]) => line);
  assert.deepEqual(
    [...new Set(commands.map((line) => line.split(' ')[0]))],
    ['schema', 'import', 'validate', 'inspect', 'reconcile', 'trace-check', 'compare', 'html'],
  );
  const help = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'help'], {
    encoding: 'utf8',
  }).stdout;
  for (const [option] of skill.matchAll(/--[a-z][a-z-]+/g))
    assert.ok(help.includes(option), option);
  // schema は指定なしでも JSON。ほかは、日本語の文を読み解かせないよう必ず付ける。
  for (const line of commands.filter((l) => !l.startsWith('schema')))
    assert.match(line, / --format json$/);
  // 付け忘れると、書き出せずに終わる。
  assert.match(
    commands.find((l) => l.startsWith('html'))!,
    /--style agreement/,
  );
});

test('渡す前の検索は、取り込んだすべてのアドレスを部品の名前まで拾う', () => {
  const skill = readFileSync(`${root}/SKILL.md`, 'utf8');
  const pattern = /grep -ohE '([^']+)' \/path\/to\/work\/model\.json/.exec(skill);
  assert.ok(pattern);
  const found = (address: string) => address.match(new RegExp(pattern[1], 'g')) ?? [];
  for (const [address, terms] of [
    ['aws_instance.worker[0]', ['aws_instance.worker']],
    ['module.shop["a"].aws_s3_bucket.logs', ['module.shop', 'aws_s3_bucket.logs']],
    ['data.google_compute_network.main', ['google_compute_network.main']],
  ] as const)
    assert.deepEqual(found(JSON.stringify(address)), terms);
  // 図の種別と読み取りの状態を、アドレスとして拾わない。
  assert.deepEqual(found('"type": "aws.ec2", "instance_type": "t3.micro"'), []);
});

test('渡す前の検索は、CLI が書き出した HTML と SVG で、文字参照風の名前や折り返しの語も見つける', () => {
  const skill = readFileSync(`${root}/SKILL.md`, 'utf8');
  const line = /^ *node -e '(.+)' \/path\/to\/work\/terms\.txt \/path\/to\/shared\.svg$/m.exec(
    skill,
  );
  assert.ok(line);
  // 架空の .tf の名前。&amp; と &#38; とタブは、戻し方を重ねると元の綴りと一致しなくなる。
  const names = [
    'fictional&.tf',
    'fictional<private>.tf',
    'fictional"private.tf',
    "fictional'private.tf",
    'fictional&amp;.tf',
    'fictional&#38;.tf',
    'fictional\tprivate.tf',
    `example_service.${'fictional_long_resource_name_'.repeat(9)}end`,
  ];
  const quote = (text: string) => JSON.stringify(text);
  const ids = names.map((_, index) => `c${index}`);
  const diagrams = {
    architecture: `diagram "架空の検索" {\n external.node item "架空の箱" display=list items=[${names.map(quote).join(',')}]\n}\n`,
    agreement: [
      'diagram "架空の合意検索" {',
      ' agreement {',
      '  component user "架空の利用者" role="利用者"',
      ...names.map((name, index) => `  component ${ids[index]} ${quote(name)} role="受付"`),
      '  flow flow1 "架空の流れ" {',
      `   chapter first "架空の章" components=[user,${ids.join(',')}] {`,
      ...ids.map(
        (id) =>
          `    step to_${id} user -> ${id} perspective=process action="依頼する" description="架空の依頼" simpleDescription="架空の依頼" intent=allow`,
      ),
      '   }',
      '  }',
      ' }',
      '}',
      '',
    ].join('\n'),
  };
  const dir = mkdtempSync(join(tmpdir(), 'omnodi-terms-'));
  try {
    const terms = join(dir, 'terms.txt');
    writeFileSync(terms, `${names.join('\n')}\n`);
    const search = (...args: string[]) => {
      const run = spawnSync(process.execPath, ['-e', line[1], ...args], { encoding: 'utf8' });
      return { status: run.status, out: run.stdout.trim() };
    };
    const write = (source: string, kind: string, format: string) => {
      const out = join(dir, `${kind}.${format}`);
      const style = kind === 'agreement' ? ['--style', 'agreement'] : [];
      const run = spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          'src/cli.ts',
          format,
          source,
          ...style,
          '--out',
          out,
          '--format',
          'json',
        ],
        { encoding: 'utf8' },
      );
      assert.equal(run.status, 0, run.stderr);
      return out;
    };
    for (const [kind, text] of Object.entries(diagrams)) {
      const source = join(dir, `${kind}.infra`);
      writeFileSync(source, text);
      for (const format of ['svg', 'html'])
        assert.deepEqual(
          search(terms, write(source, kind, format)),
          {
            status: 1,
            out: names.join('\n'),
          },
          `${kind} ${format}`,
        );
    }
    // 語のない図は通す。
    for (const [kind, source] of [
      ['architecture', 'examples/architecture.infra'],
      ['agreement', 'examples/agreement-audience.infra'],
    ])
      for (const format of ['svg', 'html'])
        assert.deepEqual(
          search(terms, write(source, kind, format)),
          {
            status: 0,
            out: 'none found',
          },
          `${kind} ${format} の語のない図`,
        );
    // 読めない、語の一覧が空、渡すファイルが 2 つ以上のときは、none found を出さない。
    const empty = join(dir, 'empty.txt');
    writeFileSync(empty, '');
    const clean = join(dir, 'architecture.svg');
    for (const args of [
      [terms, join(dir, 'missing.svg')],
      [empty, clean],
      [terms, clean, join(dir, 'agreement.html')],
      [terms],
    ]) {
      const result = search(...args);
      assert.notEqual(result.status, 0, args.join(' '));
      assert.notEqual(result.out, 'none found', args.join(' '));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CRLF の checkout でもスキルのメタデータと実行可能な DSL 例を読める', () => {
  const crlf = (source: string) => source.replace(/\r?\n/g, '\r\n');
  const skill = readFileSync(`${root}/SKILL.md`, 'utf8');
  assert.deepEqual(metadataFrom(crlf(skill)), metadataFrom(skill));
  const windowsExamples = extractExamples(crlf(reference));
  assert.equal(windowsExamples.length, 3);
  const revised = windowsExamples[0].replace(
    '        step connect',
    `${windowsExamples[1]}        step connect`,
  );
  const parsed = parseDSL(revised);
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    parsed
      .diagram!.agreement!.flows[0].chapters[0].steps.filter(
        (step) => step.perspective === 'process',
      )
      .map((step) => step.id),
    ['submit', 'save', 'reply'],
  );
});

test('スキルの架空例は4観点・仮・未定・遮断を保ち、戻りの処理を追加できる', () => {
  assert.equal(examples.length, 3);
  const original = parseDSL(examples[0]);
  assert.deepEqual(original.diagnostics, []);
  const agreement = original.diagram!.agreement!;
  const chapter = agreement.flows[0].chapters[0];
  for (const step of chapter.steps) {
    assert.ok(step.simpleDescription?.trim());
    assert.ok(step.description.trim());
    assert.notEqual(step.simpleDescription, step.description);
  }
  assert.deepEqual(
    new Set(chapter.steps.map((step) => step.perspective)),
    new Set(agreementPerspectives),
  );
  assert.equal(chapter.steps.find((step) => step.perspective === 'security')!.intent, 'block');
  const updated = examples[0].replace('        step connect', `${examples[1]}        step connect`);
  const revised = parseDSL(updated);
  assert.deepEqual(revised.diagnostics, []);
  const steps = revised.diagram!.agreement!.flows[0].chapters[0].steps;
  assert.deepEqual(
    steps.filter((step) => step.perspective === 'process').map((step) => step.id),
    ['submit', 'save', 'reply'],
  );
  const restored = parseDSL(serializeDSL(revised.diagram!));
  assert.deepEqual(restored.diagnostics, []);
  const facts = (value: typeof agreement) =>
    value.components.map((component) =>
      component.facts.map(({ key, state, value }) => ({ key, state, value })),
    );
  assert.deepEqual(facts(restored.diagram!.agreement!), facts(agreement));
});

test('スキルの平易な説明の例は既存ステップへ置き換え、LF と CRLF で往復できる', () => {
  for (const newline of ['\n', '\r\n']) {
    const source = examples[0].replace(/^.*step save api -> store.*$/m, examples[2].trim());
    const parsed = parseDSL(source.replace(/\r?\n/g, newline));
    assert.deepEqual(parsed.diagnostics, []);
    const step = parsed.diagram!.agreement!.flows[0].chapters[0].steps.find(
      (s) => s.id === 'save',
    )!;
    assert.equal(
      step.simpleDescription,
      '受付が依頼の内容を保管し、あとで確認できるようにします。',
    );
    assert.notEqual(step.description, step.simpleDescription);
    const restored = parseDSL(serializeDSL(parsed.diagram!));
    assert.deepEqual(restored.diagnostics, []);
    assert.equal(
      restored.diagram!.agreement!.flows[0].chapters[0].steps[1].simpleDescription,
      step.simpleDescription,
    );
  }
});

test('架空例の参照エラーを CLI で検出し、修正後だけ正常終了する', () => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-skill-'));
  try {
    const input = join(folder, 'design.infra');
    const run = () =>
      spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'validate', input], {
        encoding: 'utf8',
      });
    writeFileSync(input, examples[0].replace('step save api -> store', 'step save api -> missing'));
    const invalid = run();
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /\[agreement\.step\.reference\]/);
    writeFileSync(input, examples[0]);
    assert.equal(run().status, 0);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('コードとの対応の参照例は検証と往復を通り、確認・推測・コードなしを示す', () => {
  const [example] = extractExamples(readFileSync(`${root}/references/source-trace.md`, 'utf8'));
  const parsed = parseDSL(example);
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    parsed.diagram!.agreement!.flows[0].chapters[0].steps.map((step) => step.trace?.state),
    ['confirmed', undefined, 'tentative', 'unavailable'],
  );
  assert.deepEqual(parseDSL(serializeDSL(parsed.diagram!)).diagnostics, []);
});
