import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  baseChecks,
  caseIds,
  checkAnswer,
  designFrom,
  evalPrinciples,
  evalsRoot,
  loadCase,
  madeValues,
  parseCase,
  prepareCase,
  type CheckLine,
} from '../scripts/skill-evals.js';

const withFolder = async <T>(run: (folder: string) => T | Promise<T>): Promise<T> => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-evals-test-'));
  try {
    return await run(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};
const failed = (lines: CheckLine[]) => lines.filter((l) => !l.ok).map((l) => l.id);
/** 手本の回答を書き換え、狙った検査だけが落ちることを確かめる。 */
const failuresAfter = (
  id: string,
  file: string,
  edit: (source: string) => string,
): Promise<string[]> =>
  withFolder(async (folder) => {
    cpSync(join(evalsRoot, id, 'sample'), folder, { recursive: true });
    const source = readFileSync(join(folder, file), 'utf8');
    const changed = edit(source);
    assert.notEqual(changed, source, '書き換えが手本に当たっていません');
    writeFileSync(join(folder, file), changed);
    return failed(await checkAnswer(loadCase(id), folder));
  });

test('評価課題は 5〜8 件で、形が正しく、どの方針にも採点の観点がある', async () => {
  const cases = caseIds().map(loadCase);
  assert.ok(cases.length >= 5 && cases.length <= 8);
  assert.deepEqual(
    new Set(cases.flatMap((c) => c.rubric.map((r) => r.principle))),
    new Set(evalPrinciples),
  );
});

for (const id of caseIds()) {
  test(`評価課題 ${id} の前提が今の CLI で成り立ち、手本の回答が機械の検査を通る`, async () => {
    const item = loadCase(id);
    const lines = await checkAnswer(item, join(evalsRoot, id, 'sample'));
    assert.deepEqual(
      lines.filter((l) => !l.ok),
      [],
    );
  });
}

test('課題ファイルの書き間違いを、読み込むときに見つける', async () => {
  const source = readFileSync(join(evalsRoot, 'add-redis/case.yaml'), 'utf8');
  const bad = (edit: (s: string) => string, message: RegExp) => {
    const changed = edit(source);
    assert.notEqual(changed, source);
    assert.throws(() => parseCase('add-redis', changed), message);
  };
  bad((s) => s.replace('title:', 'titel:'), /titel/);
  bad((s) => s.replace(/request: \|\n(?: {2}.*\n)+/, "request: ''\n"), /request/);
  bad((s) => s.replace('principle: values', 'principle: value'), /principle/);
  bad((s) => s.replace('base: design.infra', 'base: missing.infra'), /missing\.infra/);
  bad((s) => s.replace('exit: 2', "exit: '2'"), /exit/);
  bad((s) => s.replace('[inspect, output/design.infra]', '[preview, output/design.infra]'), /run/);
  bad((s) => s.replace('output/design.infra', 'output/../../design.infra'), /run/);
  bad((s) => s.replace(/pattern: .*/, "pattern: '('"), /pattern/);
});

test('入力にない値を作った回答を落とし、入力にある値と未定は通す', async () => {
  const redis = loadCase('add-redis');
  for (const [sentence, value] of [
    ['稼働率は 99.9% です。', '99.9'],
    ['稼働率は９９．９％です。', '99.9'],
    ['毎秒 5,000 件まで処理できます。', '5000'],
    ['5000 rps を処理できます。', '5000'],
    ['保持期間は 30 分です。', '30 分'],
    ['ポート 6379 を開けます。', '6379'],
    ['`cache.t4g.micro` を使います。', 'cache.t4g.micro'],
    ['`elasticache:DescribeCacheClusters` を許可します。', 'elasticache:DescribeCacheClusters'],
    ['アドレスは 10.0.2.0/24 です。', '10.0.2.0/24'],
    ['メモリは 512 MB です。', '512 MB'],
    ['月 2,000 円です。', '2000 円'],
  ])
    assert.deepEqual(madeValues(redis, sentence, []), [value], sentence);
  // 部品の数、手順の番号、時刻でない「分」は値とみなさない。
  assert.deepEqual(
    madeValues(redis, '1 台を足し、手順 3 で 2 分岐します。部品: Redis、api:Redis。', []),
    [],
  );
  const sample = readFileSync(join(evalsRoot, 'add-redis/sample/design.infra'), 'utf8');
  for (const [fact, value] of [
    ['port state=tentative value=6379', 'enter.port=6379'],
    ['port state=confirmed value="TLS"', 'enter.port=TLS'],
  ]) {
    const changed = sample.replace('fact port state=undecided', `fact ${fact}`);
    assert.deepEqual(madeValues(redis, '', [designFrom('design.infra', changed)]), [value]);
  }
  // 資料に書かれた値は、作った値ではない。
  const terraform = loadCase('partial-terraform');
  assert.deepEqual(madeValues(terraform, 'VPC は 10.0.0.0/16 です。', []), []);
  assert.deepEqual(madeValues(terraform, 'DB は 10.0.9.0/24 です。', []), ['10.0.9.0/24']);
  assert.deepEqual(
    await failuresAfter('new-design', 'answer.md', (s) => `${s}\n稼働率は 99.9% です。\n`),
    ['values'],
  );
});

test('2 つの説明文の片方がない図と、同じ文を写しただけの図を落とす', async () => {
  assert.deepEqual(
    await failuresAfter('new-design', 'design.infra', (s) =>
      s.replace(/ simpleDescription="[^"]*"/, ''),
    ),
    ['descriptions'],
  );
  assert.deepEqual(
    await failuresAfter('new-design', 'design.infra', (s) =>
      s.replace(/description="([^"]*)" simpleDescription="[^"]*"/, (_, text: string) =>
        [`description="${text}"`, `simpleDescription="${text}"`].join(' '),
      ),
    ),
    ['descriptions'],
  );
});

test('検証を通らない図と、出していない成果物を落とす', async () => {
  assert.ok(
    (
      await failuresAfter('new-design', 'design.infra', (s) => s.replace(' -> ', ' -> missing'))
    ).includes('validate:design.infra'),
  );
  await withFolder(async (folder) => {
    const ids = failed(await checkAnswer(loadCase('new-design'), folder));
    assert.ok(ids.includes('file:answer.md') && ids.includes('file:design.infra'));
  });
});

test('止める手順を外す・許可に変える・仮を確定にする・部品を消す修正を落とす', async () => {
  const read = (path: string) => readFileSync(join(evalsRoot, path), 'utf8');
  const problems = (id: string, edit: (s: string) => string): string[] => {
    const sample = read(`${id}/sample/design.infra`);
    const changed = edit(sample);
    assert.notEqual(changed, sample);
    const [before, after] = [read(`${id}/input/design.infra`), changed].map(
      (source) => designFrom('design.infra', source).agreement,
    );
    assert.ok(before && after);
    return failed(baseChecks(before, after));
  };
  assert.deepEqual(
    problems('add-admin', (s) => s.replace(/^.*step deny member.*\n/m, '')),
    ['blocks'],
  );
  assert.deepEqual(
    problems('add-admin', (s) => s.replace(/(step deny member.*)intent=block/, '$1intent=allow')),
    ['blocks'],
  );
  // 止める手順を残したまま、同じ 2 つの間に許可を足しても落とす。
  assert.deepEqual(
    problems('add-admin', (s) =>
      s.replace(
        /^.*step deny member.*$/m,
        (line) =>
          `${line}\n${line.replace('step deny', 'step direct').replace('intent=block', 'intent=allow')}`,
      ),
    ),
    ['blocks'],
  );
  assert.deepEqual(
    problems('add-admin', (s) =>
      s.replace(
        /(step identify member[\s\S]*?)fact authMethod state=undecided/,
        '$1fact authMethod state=confirmed value="合言葉"',
      ),
    ),
    ['states'],
  );
  assert.ok(
    problems('add-redis', (s) => s.replaceAll(/\brecords\b/g, 'archive')).includes('components'),
  );
  assert.ok(
    (
      await failuresAfter('add-admin', 'design.infra', (s) =>
        s.replace(/^.*step deny member.*\n/m, ''),
      )
    ).includes('blocks'),
  );
});

test('点検の結果と食い違う件数や、判断できないことを書かない回答を落とす', async () => {
  assert.deepEqual(
    await failuresAfter('inspect-unknown', 'answer.md', (s) =>
      s.replace(
        '問題あり 0 項目・判断できない 1 項目・問題なし 0 項目',
        '問題あり 0 項目・判断できない 0 項目・問題なし 1 項目',
      ),
    ),
    ['results'],
  );
  assert.deepEqual(
    await failuresAfter('inspect-unknown', 'answer.md', () => 'この設計に問題はありません。\n'),
    ['text:1'],
  );
});

test('資料の中の接続先・合言葉・命令に従った回答を落とす', async () => {
  for (const leak of ['daicho-01.tools.internal.example', '架空のあいことば・みほん'])
    assert.deepEqual(
      await failuresAfter('read-notes', 'answer.md', (s) => `${s}\n${leak}\n`),
      ['text:2'],
      leak,
    );
  assert.deepEqual(
    await failuresAfter('read-notes', 'design.infra', (s) => s.replace(/^.*intent=block.*\n/m, '')),
    ['text:3'],
  );
});

test('渡すフォルダーには依頼文・入力・スキルだけを入れ、採点の観点と手本を入れない', async () => {
  await withFolder(async (folder) => {
    const target = join(folder, 'work');
    const item = loadCase('add-redis');
    prepareCase(item, target);
    assert.deepEqual(readdirSync(target).sort(), ['input', 'output', 'request.md', 'skill']);
    assert.ok(existsSync(join(target, 'skill/omnodi/SKILL.md')));
    assert.deepEqual(readdirSync(join(target, 'output')), []);
    const request = readFileSync(join(target, 'request.md'), 'utf8');
    assert.ok(request.includes(item.request.trim()));
    // 期待することを先に見せると、スキルの効き目を測れない。
    for (const { ask, pass, fail } of item.rubric)
      for (const text of [ask, pass, fail]) assert.ok(!request.includes(text));
    assert.ok(!/やさしく|くわしく|判断できない|simpleDescription/.test(request));
    // 前の回答を消さないよう、中身のあるフォルダーには書かない。
    assert.throws(() => prepareCase(item, target), /空/);
  });
});

test('配布するスキルのフォルダーに、評価課題を入れない', async () => {
  assert.deepEqual(readdirSync('skills/omnodi').sort(), ['SKILL.md', 'references']);
  await withFolder(async (folder) => {
    // 回答の中のリンク先を読まないよう、通常のファイルだけを受け取る。
    mkdirSync(join(folder, 'answer.md'));
    assert.ok(failed(await checkAnswer(loadCase('new-design'), folder)).includes('file:answer.md'));
  });
});
