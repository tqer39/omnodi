import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compareAgreements, type AgreementSide } from '../src/core/agreement-compare.js';
import { writeAgreementDraft } from '../src/core/agreement-editor.js';
import { comparisonExitCode, comparisonLines } from '../src/core/comparison.js';
import { parseDSL } from '../src/core/parser.js';

const file = 'tests/fixtures/agreement-plans.infra';
const plans = readFileSync(file, 'utf8');
function side(source: string, id: string): AgreementSide {
  const { diagram, diagnostics } = parseDSL(source);
  assert.deepEqual(diagnostics, []);
  const agreement = diagram!.agreement!;
  return {
    agreement,
    chapter: agreement.flows.flatMap((f) => f.chapters).find((c) => c.id === id)!,
  };
}
/** ネットワークの手順だけの架空の章。「a>b」は許可、「a!b」は止める手順。 */
function chain(steps: string, parts = 'abcd', extra: Record<string, string> = {}): AgreementSide {
  return side(
    `diagram "x" { agreement {
${[...parts].map((id) => `component ${id} "部品 ${id}" role="役割" { ${extra[id] ?? ''} }`).join('\n')}
flow main "流れ" { chapter one "章" components=[${[...parts].join(', ')}] {
${steps
  .split(' ')
  .map(
    (s, i) =>
      `step s${i} ${s[0]} -> ${s[2]} perspective=network action="渡す" description="渡します。" intent=${s[1] === '!' ? 'block' : 'allow'}`,
  )
  .join('\n')}
} } } }`,
    'one',
  );
}
const stop = (c: ReturnType<typeof compareAgreements>, id: string) =>
  c.stops!.find((s) => s.id === `part:${id}`)!;

test('章どうしを、手順の ID ではなく観点・送り手・受け手・何番目かで対応させる', () => {
  const result = compareAgreements(side(plans, 'before'), side(plans, 'after'));
  const steps = result.changes.filter((c) => c.type === 'step');
  // ID がすべて違っても、同じ組の手順は中身の違いだけを出す。
  assert.deepEqual(
    steps.filter((c) => c.change === 'modify').map((c) => [c.before, c.after, c.details]),
    [['oldEnter', 'newEnter', ['ポート 443 → 8443']]],
  );
  assert.ok(!steps.some((c) => c.label.includes('セキュリティ')));
  assert.deepEqual(
    result.changes.filter((c) => c.type === 'part').map((c) => [c.change, c.label]),
    [
      ['remove', '予約 API'],
      ['add', '予約 API A'],
      ['add', '予約 API B'],
      ['add', 'お知らせ'],
    ],
  );
  assert.equal(comparisonExitCode(result), 0);
  const back = compareAgreements(side(plans, 'after'), side(plans, 'before'));
  assert.equal(comparisonExitCode(back), 2);
  assert.match(back.items[0].notes[0], /予約 API：修正前の図にない → ▲止まると全体停止/);
});

test('同じ組の 2 つ目の手順と、順番だけの入れ替えも見分ける', () => {
  const twice = compareAgreements(chain('a>b b>c'), chain('a>b a>b b>c'));
  assert.deepEqual(
    twice.changes.map((c) => [c.change, c.label]),
    [['add', 'ネットワーク・部品 a → 部品 b（2 番目）「渡す」']],
  );
  const order = compareAgreements(chain('a>b b>c c>d'), chain('b>c a>b c>d'));
  assert.deepEqual(
    order.changes.map((c) => c.details),
    [['順番 手順 1 → 手順 2']],
  );
});

test('手順が 6,000 件ある設計でも、順番の違いを固まらずに見つける', () => {
  const base = chain('a>b b>c', 'abc');
  const repeat = (move: boolean): AgreementSide => {
    const steps = Array.from({ length: 6000 }, (_, i) => ({
      ...base.chapter.steps[i % 2],
      id: `n${i}`,
    }));
    if (move) steps.push(steps.shift()!);
    return { ...base, chapter: { ...base.chapter, steps } };
  };
  const started = performance.now();
  const { changes } = compareAgreements(repeat(false), repeat(true), 'network');
  assert.ok(performance.now() - started < 5000);
  assert.ok(changes.length > 0 && changes.every((c) => /^順番 /.test(c.details[0])));
});

test('部品を足しても、変わらない部品は変更に数えない', () => {
  const result = compareAgreements(chain('a>b b>c', 'abc'), chain('a>d d>b b>c', 'adbc'));
  assert.deepEqual(
    result.changes.filter((c) => c.type === 'part').map((c) => [c.change, c.label]),
    [['add', '部品 d']],
  );
  assert.deepEqual(compareAgreements(chain('a>b'), chain('a>b')).changes, []);
});

test('ファイルどうしでは、部品の情報の違いと、分岐の元の対応も比べる', () => {
  const edited = plans
    .replace('component desk "予約の受付"', 'component desk "受付の窓口"')
    .replace('value="公開区画"', 'value="外に出す区画"');
  const result = compareAgreements(side(plans, 'before'), side(edited, 'before'));
  assert.deepEqual(
    result.changes.map((c) => [c.label, c.change, c.details]),
    [['受付の窓口', 'modify', ['名前 予約の受付 → 受付の窓口', `区画 公開区画 → 外に出す区画`]]],
  );
  const branch = readFileSync('examples/agreement-branch.infra', 'utf8');
  const chapter = parseDSL(branch).diagram!.agreement!.flows[0].chapters[0];
  const decision = chapter.steps.find((s) => s.decision)!.id;
  // 判定の手順の ID だけを変えても、分岐の元は同じ手順なので違いに数えない。
  const renamed = branch.replace(new RegExp(`\\b${decision}\\b`, 'g'), 'renamedDecision');
  assert.notEqual(renamed, branch);
  assert.deepEqual(
    compareAgreements(side(branch, chapter.id), side(renamed, chapter.id)).changes,
    [],
  );
});

test('▲/△ と止まる流れはネットワークの観点だけに出し、違反と例外の項目は出さない', () => {
  const [before, after] = [side(plans, 'before'), side(plans, 'after')];
  for (const p of ['process', 'authentication', 'security'] as const) {
    const result = compareAgreements(before, after, p);
    assert.deepEqual([result.items, result.stops], [[], undefined], p);
  }
  // お知らせは処理の流れにだけ出るので、ネットワークの違いには数えない。
  const labels = (p: 'process' | 'network') =>
    compareAgreements(before, after, p).changes.map((c) => c.label);
  assert.ok(labels('process').includes('お知らせ'));
  assert.ok(!labels('network').includes('お知らせ'));
  const text = comparisonLines(compareAgreements(before, after)).join('\n');
  assert.doesNotMatch(text, /違反|例外/);
  assert.match(text, /片方の図だけ：予約 API A が止まったら：修正前の図にない → 問題なく続く/);
});

test('直列の部品を足しても、部品ごとの表は終了コードに数えず、印の増加は数える', () => {
  const result = compareAgreements(chain('a>b b>c', 'abc'), chain('a>d d>b b>c', 'abcd'));
  assert.equal(stop(result, 'b').status, 'same');
  assert.deepEqual(
    [stop(result, 'd').status, stop(result, 'd').before],
    ['only', '修正前の図にない'],
  );
  // 新しい部品に ▲ が付いたことは、件数ではなく部品ごとの項目で悪くなったとする。
  assert.equal(result.items[0].status, 'worse');
  // 同じ「止まる」でも、影響する流れが増えれば行では悪くなったとする。項目と終了コードは変えない。
  const wider = compareAgreements(chain('a>b b>c', 'abcd'), chain('a>b b>c d>b b>c', 'abcd'));
  assert.equal(stop(wider, 'b').status, 'worse');
  assert.equal(wider.items[0].status, 'same');
  assert.equal(comparisonExitCode(wider), 0);
});

test('判断できない図を「変わらない」や「問題なく続く」にしない', () => {
  const blocked = chain('a!b', 'ab');
  const same = compareAgreements(blocked, blocked);
  assert.equal(same.items[0].status, 'unknown');
  assert.equal(stop(same, 'b').status, 'unknown');
  assert.equal(stop(same, 'b').before, '判断できない');
  assert.equal(comparisonExitCode(same), 3);
  // 悪くなった項目がなくても、終点をたどれない流れが残れば判断できない。
  const lost = chain('a>b c>d d>e e>d', 'abcde');
  const ends = compareAgreements(lost, lost);
  const item = ends.items.find((i) => i.id === 'flow-ends')!;
  assert.match(item.notes[0], /部品 c の流れ|部品 cの流れ/);
  assert.equal(comparisonExitCode(ends), 3);
  // 片方だけ入口になった部品は、良し悪しを決めない。
  const entry = compareAgreements(chain('a>b b>c', 'abc'), chain('b>c', 'abc'));
  assert.equal(stop(entry, 'b').status, 'unknown');
  assert.match(stop(entry, 'b').after, /流れの入口/);
});

test('終点をたどれない流れの部品は、▲/△ の増減に数えず判断できないとする', () => {
  const good = chain('a>b b>c d>e e>f', 'abcdef');
  const lost = chain('a>b b>c d>e e>f f>e', 'abcdef');
  for (const [before, after, counts, note] of [
    [
      good,
      lost,
      ['▲ 4 件・△ 0 件', '▲ 2 件・△ 0 件・判断できない 2 件'],
      '▲止まると全体停止 → 判断できない',
    ],
    [
      lost,
      good,
      ['▲ 2 件・△ 0 件・判断できない 2 件', '▲ 4 件・△ 0 件'],
      '判断できない → ▲止まると全体停止',
    ],
  ] as const) {
    const result = compareAgreements(before, after);
    const [points] = result.items;
    assert.equal(points.status, 'unknown');
    assert.deepEqual([points.before, points.after], counts);
    assert.deepEqual(points.notes, [`部品 e：${note}`, `部品 f：${note}`]);
    for (const id of ['e', 'f']) assert.equal(stop(result, id).status, 'unknown');
    for (const id of ['b', 'c']) assert.equal(stop(result, id).status, 'same');
    assert.equal(comparisonExitCode(result), 3);
  }
  // ほかの部品が本当に悪くなっていれば、判断できない部品があっても「悪くなった」とする。
  const worse = compareAgreements(good, chain('a>g g>b b>c d>e e>f f>e', 'abcdefg'));
  assert.equal(worse.items[0].status, 'worse');
  assert.equal(comparisonExitCode(worse), 2);
  // 良くなった部品だけがほかにあっても、「良くなった」とは言い切らない。
  const better = compareAgreements(chain('a>g g>b b>c d>e e>f f>e', 'abcdefg'), good);
  assert.equal(better.items[0].status, 'unknown');
});

test('終点をたどれない流れも通る △ の部品を、重くなった・軽くなったとしない', () => {
  // b は a の流れでは一部停止。d の流れの終点をたどれるときだけ、全体停止と分かる。
  const good = chain('a>b b>c a>g d>b b>e', 'abcdeg');
  const lost = chain('a>b b>c a>g d>b b>e e>b', 'abcdeg');
  const [ahead, back] = [compareAgreements(good, lost), compareAgreements(lost, good)];
  for (const result of [ahead, back]) {
    assert.equal(result.items[0].status, 'unknown');
    assert.equal(stop(result, 'b').status, 'unknown');
    assert.equal(comparisonExitCode(result), 3);
  }
  assert.ok(
    ahead.items[0].notes.some((n) => /部品 b：.*△.*ほかの流れは判断できない/.test(n)),
    ahead.items[0].notes.join(),
  );
});

test('自分への手順だけの部品は、印なしとして比べる', () => {
  const own = chain('a>b h>h', 'abh');
  const worse = compareAgreements(own, chain('a>h h>b h>h', 'abh'));
  assert.equal(worse.items[0].status, 'worse');
  assert.deepEqual(worse.items[0].notes, ['部品 h：印なし → ▲止まると全体停止']);
  assert.equal(comparisonExitCode(worse), 2);
  const same = compareAgreements(own, own);
  assert.deepEqual([same.items[0].status, same.items[0].notes], ['same', []]);
  assert.equal(comparisonExitCode(same), 0);
});

test('関係のない流れの終点をたどれなくても、ほかの部品の悪化を隠さない', () => {
  // b を止めても a>d>c で続く図から、その迂回を外す。e の流れは両方の図で終点をたどれない。
  const result = compareAgreements(
    chain('a>b b>c a>d d>c e>f f>g g>f', 'abcdefg'),
    chain('a>b b>c e>f f>g g>f', 'abcdefg'),
  );
  assert.equal(result.items[0].status, 'worse');
  assert.ok(result.items[0].notes.includes('部品 b：印なし → ▲止まると全体停止'));
  assert.ok(result.items[0].notes.includes('部品 f：判断できない → 判断できない'));
  assert.equal(comparisonExitCode(result), 2);
});

test('流れの入口でも、終点をたどれない別の流れの途中にあれば印なしとしない', () => {
  const result = compareAgreements(
    chain('c>d b>a c>b a>c', 'abcd'),
    chain('a>c b>a c>d c>b', 'abcd'),
  );
  assert.equal(result.items[0].status, 'unknown', result.items[0].notes.join());
  assert.equal(comparisonExitCode(result), 3);
});

test('関係のない流れの終点をたどれなくても、迂回を足して良くなった部品を判断できないとしない', () => {
  const result = compareAgreements(
    chain('a>b b>c e>f f>g g>f', 'abcdefg'),
    chain('a>b b>c a>d d>c e>f f>g g>f', 'abcdefg'),
  );
  assert.ok(result.items[0].notes.includes('部品 b：▲止まると全体停止 → 印なし'));
  // f と g は両方の図で判定できないので、項目は「良くなった」と言い切らない。
  assert.equal(result.items[0].status, 'unknown');
  assert.equal(comparisonExitCode(result), 3);
});

const cli = (...args: string[]) =>
  spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'compare', ...args], {
    encoding: 'utf8',
  });
test('CLI は章どうしとファイルどうしを比べ、終了コードで結果と入力の誤りを分ける', () => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-agreement-compare-'));
  try {
    const copy = join(folder, 'copy.infra');
    writeFileSync(copy, plans.replace('value="443"', 'value="444"'));
    const chapters = cli(file, '--chapter', 'before', '--with-chapter', 'after');
    assert.equal(chapters.status, 0, chapters.stderr);
    assert.match(chapters.stdout, /^比べた範囲：合意用の図・4 つの観点/);
    assert.equal(cli(file, '--chapter', 'after', '--with-chapter', 'before').status, 2);
    const files = cli(file, copy, '--chapter', 'before');
    assert.equal(files.status, 0, files.stderr);
    assert.match(files.stdout, /図の違い 1 件\n.*ポート 443 → 444/);
    // 章が 1 つだけなら、--chapter を省ける。
    const order = 'examples/agreement-order.infra';
    assert.equal(cli(order, order).status, 0);
    const board = 'tests/fixtures/aws-board-2az.infra';
    const saved = join(folder, 'saved.json');
    writeFileSync(saved, writeAgreementDraft(side(plans, 'before').agreement));
    for (const [args, message] of [
      [[file], /--with-chapter/],
      [[file, '--chapter', 'before'], /--with-chapter/],
      [[file, '--chapter', 'before', '--with-chapter', 'before'], /別の章/],
      [[file, '--chapter', 'before', '--with-chapter', 'none'], /存在する章の ID/],
      [[file, copy], /--chapter で指定.*before、after/],
      [[file, copy, '--chapter'], /章の ID を 1 つ/],
      [[file, copy, '--chapter', 'before', '--out', 'x'], /修正前と修正後のファイル/],
      [[board, board, '--chapter', 'before'], /合意用の設計で指定/],
      [[saved, saved], /saved\.json：合意用の設計の比較には \.infra を指定/],
      [[saved, '--chapter', 'before', '--with-chapter', 'after'], /\.infra を指定/],
      [[board, order], /AWS 構成図と合意用の設計は比べられません/],
    ] as const) {
      const result = cli(...args);
      assert.equal(result.status, 1, args.join(' '));
      assert.match(result.stderr, message, args.join(' '));
      assert.equal(result.stdout, '');
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
