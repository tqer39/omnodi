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

test('構成図の書き方の例は、誤りも注意もなく読め、表の書き方を使っている', () => {
  const [source] = extractExamples(readFileSync(`${root}/references/architecture.md`, 'utf8'));
  const parsed = parseDSL(source);
  assert.deepEqual(parsed.diagnostics, []);
  const diagram = parsed.diagram!;
  assert.equal(
    diagram.resources.find((resource) => resource.id === 'stock')?.attributes.stereotype,
    '処理',
  );
  assert.equal(diagram.views.find((view) => view.id === 'tall')?.direction, 'DOWN');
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

test('渡す前の検索は、読めないファイルや 2 つ以上のファイルを不検出にしない', () => {
  // CLI の実出力での検索は、組み立て済みの雛形と Chromium が要るので tests/browser/omnodi-skill.spec.ts で確かめる。
  const skill = readFileSync(`${root}/SKILL.md`, 'utf8');
  const line = /^ *node -e '(.+)' \/path\/to\/work\/terms\.txt \/path\/to\/shared\.svg$/m.exec(
    skill,
  );
  assert.ok(line);
  const dir = mkdtempSync(join(tmpdir(), 'omnodi-terms-'));
  try {
    const terms = join(dir, 'terms.txt');
    const empty = join(dir, 'empty.txt');
    const clean = join(dir, 'clean.svg');
    const found = join(dir, 'found.svg');
    writeFileSync(terms, 'fictional&.tf\n');
    writeFileSync(empty, '');
    const blank = join(dir, 'blank.txt');
    writeFileSync(blank, ' \r\n\t\n');
    writeFileSync(clean, '<svg><text>web &lt;a&gt;</text></svg>');
    writeFileSync(found, '<svg><text>fictional&amp;.tf</text></svg>');
    const search = (...args: string[]) => {
      const run = spawnSync(process.execPath, ['-e', line[1], ...args], { encoding: 'utf8' });
      return { status: run.status, out: run.stdout.trim() };
    };
    assert.deepEqual(search(terms, clean), { status: 0, out: 'none found' });
    assert.deepEqual(search(terms, found), { status: 1, out: 'fictional&.tf' });
    // CRLF で保存した一覧でも、行末の CR を語に含めずに見つける。空白だけの行は語にしない。
    const crlf = join(dir, 'crlf.txt');
    writeFileSync(crlf, 'fictional&.tf\r\n \t\r\n\r\n');
    assert.deepEqual(search(crlf, found), { status: 1, out: 'fictional&.tf' });
    assert.deepEqual(search(crlf, clean), { status: 0, out: 'none found' });
    // 先頭の BOM、CR だけの改行、末尾の改行なしでも、最初と最後の語を見つける。
    const bom = join(dir, 'bom.txt');
    writeFileSync(bom, '\uFEFFfictional&.tf\rother.tf\rlast.tf');
    const both = join(dir, 'both.svg');
    writeFileSync(both, '<svg><text>fictional&amp;.tf last.tf</text></svg>');
    assert.deepEqual(search(bom, both), { status: 1, out: 'fictional&.tf\nlast.tf' });
    assert.deepEqual(search(bom, clean), { status: 0, out: 'none found' });
    // NFC と NFD の違いでは見落とさない。
    const kana = 'fictionalガ.tf';
    const nfdTerms = join(dir, 'nfd.txt');
    const nfcTerms = join(dir, 'nfc.txt');
    const nfcFile = join(dir, 'nfc.svg');
    const nfdFile = join(dir, 'nfd.svg');
    writeFileSync(nfdTerms, `${kana.normalize('NFD')}\n`);
    writeFileSync(nfcTerms, `${kana.normalize('NFC')}\n`);
    writeFileSync(nfcFile, `<svg><text>${kana.normalize('NFC')}</text></svg>`);
    writeFileSync(nfdFile, `<svg><text>${kana.normalize('NFD')}</text></svg>`);
    assert.equal(search(nfdTerms, nfcFile).status, 1);
    assert.equal(search(nfcTerms, nfdFile).status, 1);
    // 名前の中の CR は、描画で LF に変わっても、前後を別々に探して見つける。
    const crName = join(dir, 'cr-name.txt');
    const lfFile = join(dir, 'lf.svg');
    writeFileSync(crName, 'fictional\rprivate.tf\n');
    writeFileSync(lfFile, '<svg><text>fictional\nprivate.tf</text></svg>');
    assert.equal(search(crName, lfFile).status, 1);
    // UTF-8 でない一覧（UTF-16）は、読めた語がなくても通さない。
    const utf16 = join(dir, 'utf16.txt');
    writeFileSync(utf16, Buffer.from('\uFEFFfictional&.tf\r\n', 'utf16le'));
    for (const args of [
      [terms, join(dir, 'missing.svg')],
      [empty, clean],
      [blank, clean],
      [utf16, clean],
      [terms, clean, found],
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
