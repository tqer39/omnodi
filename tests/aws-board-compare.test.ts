import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  addBoardNode,
  boardIssues,
  boardRegions,
  configureBoard,
  connectBoardNodes,
  deleteBoardNode,
  editAWSBoard,
  emptyAWSBoard,
  exceptBoardIssue,
  moveBoardNode,
  readAWSBoard,
  writeAWSBoard,
  type AWSBoard,
  type BoardAZ,
} from '../src/core/aws-board.js';
import { boardRemainingAZs } from '../src/core/aws-board-failure.js';
import { compareAWSBoards, compareScenarios } from '../src/core/aws-board-compare.js';
import { comparisonExitCode, comparisonLines } from '../src/core/comparison.js';
import { inspectAWSBoard, inspectionExitCode } from '../src/core/inspection.js';
import { generateAWSRequirements, initialAnswers } from '../src/core/aws-requirements.js';

function chain(az: BoardAZ, azCount: 2 | 3 = 2): AWSBoard {
  let b = configureBoard(emptyAWSBoard(), azCount, 1);
  for (const [kind, zone] of [
    ['user', 'external'],
    ['alb', 'public'],
    ['ecs', 'application'],
    ['rds', 'data'],
  ] as const)
    b = addBoardNode(b, kind, zone, kind === 'user' ? 'both' : az);
  for (const [from, to] of [
    ['user1', 'alb1'],
    ['alb1', 'ecs1'],
    ['ecs1', 'rds1'],
  ])
    b = connectBoardNodes(b, from, to);
  return b;
}
const item = (before: AWSBoard, after: AWSBoard, id: string) => {
  const found = compareAWSBoards(before, after).items.find((i) => i.id === id);
  assert.ok(found, id);
  return found;
};
const code = (before: AWSBoard, after: AWSBoard) =>
  comparisonExitCode(compareAWSBoards(before, after));

test('比較: 2 AZ から 3 AZ は、残る AZ の数で差が出る', () => {
  const [before, after] = [chain('both'), chain('all', 3)];
  const a = item(before, after, 'az:0:a:remaining');
  assert.deepEqual([a.status, a.before, a.after], ['better', '1 つ（c）', '2 つ（b・c）']);
  assert.equal(item(before, after, 'az:0:a').status, 'same');
  const b = item(before, after, 'az:0:b');
  assert.deepEqual([b.status, b.before], ['only', '修正前の図にない']);
  assert.equal(code(before, after), 0);
  assert.equal(code(after, before), 2, '残る AZ が減れば悪くなった');
});
test('比較: 枠だけを 3 AZ にしても、一部の部品だけを広げても、残る AZ は増えない', () => {
  const before = chain('both');
  let after = configureBoard(before, 3, 1);
  assert.equal(item(before, after, 'az:0:a:remaining').status, 'same');
  after = moveBoardNode(after, 'ecs1', 'application', 'all');
  assert.equal(item(before, after, 'az:0:a:remaining').after, '1 つ（c）');
});
test('残る AZ: AZ ごとに分けた部品、止まる図、AZ を通らない流れ、判断できない図', () => {
  let b = chain('all', 3);
  b = moveBoardNode(b, 'ecs1', 'application', 'a');
  for (const az of ['b', 'c'] as const) b = addBoardNode(b, 'ecs', 'application', az);
  for (const id of ['ecs2', 'ecs3']) {
    b = connectBoardNodes(b, 'alb1', id);
    b = connectBoardNodes(b, id, 'rds1');
  }
  assert.deepEqual(boardRemainingAZs(b, 'region', 'a'), ['b', 'c']);
  assert.deepEqual(boardRemainingAZs(chain('a'), 'region', 'a'), []);
  assert.deepEqual(boardRemainingAZs(chain('a'), 'region', 'c'), ['a']);
  assert.equal(boardRemainingAZs(emptyAWSBoard(), 'region', 'a'), undefined);
  let direct = addBoardNode(emptyAWSBoard(), 'user', 'external', 'both');
  direct = connectBoardNodes(addBoardNode(direct, 's3', 'service', 'both'), 'user1', 's31');
  assert.equal(boardRemainingAZs(direct, 'region', 'a'), undefined);
});
test('比較: 1 AZ から 2 AZ は違反・印・結果がすべて良くなり、逆は悪くなる', () => {
  const [one, two] = [chain('a'), chain('both')];
  for (const id of ['placement', 'single-point', 'az:0:a', 'az:0:a:remaining']) {
    assert.equal(item(one, two, id).status, 'better', id);
    assert.equal(item(two, one, id).status, 'worse', id);
  }
  assert.equal(item(one, two, 'placement').before, '3 件');
  assert.equal(code(one, two), 0);
  assert.equal(code(two, one), 2);
});
test('比較: 件数が同じでも、別の違反が増えれば悪くなった', () => {
  const base = chain('both');
  const before = moveBoardNode(base, 'ecs1', 'application', 'a');
  const after = moveBoardNode(base, 'rds1', 'data', 'a');
  const found = item(before, after, 'placement');
  assert.deepEqual([found.before, found.after, found.status], ['1 件', '1 件', 'worse']);
  assert.equal(found.notes.length, 2);
});
test('比較: 例外は件数から分け、取り消せば増えた違反に数える', () => {
  const before = moveBoardNode(chain('both'), 'ecs1', 'application', 'a');
  const excepted = exceptBoardIssue(before, boardIssues(before)[0], '架空の検証用の理由');
  assert.equal(item(before, excepted, 'placement').after, '0 件（ほかに例外 1 件）');
  const added = item(before, excepted, 'placement');
  assert.equal(added.status, 'excepted', '図を直していないので、良くなったとは言わない');
  assert.match(added.notes.join(), /^例外にした違反（図には残っている）：ECS/);
  assert.equal(code(before, excepted), 0);
  const revoked = item(excepted, before, 'placement');
  assert.equal(revoked.status, 'worse');
  assert.match(revoked.notes.join(), /^例外を取り消した違反：/);
  // 部品を動かして例外が外れたときは、取り消したとは言わない。
  const moved = moveBoardNode(excepted, 'ecs1', 'application', 'c');
  assert.equal(moved.exceptions.length, 0);
  const lapsed = item(excepted, moved, 'placement');
  assert.equal(lapsed.status, 'worse');
  assert.match(lapsed.notes.join(), /^図が変わり、例外が効かなくなった違反：/);
  assert.equal(item(excepted, excepted, 'placement').status, 'same');
  assert.equal(item(excepted, chain('both'), 'placement').status, 'same');
  const both = moveBoardNode(before, 'rds1', 'data', 'a');
  const mixed = item(both, excepted, 'placement');
  assert.equal(mixed.status, 'better');
  assert.equal(mixed.notes.length, 2, '直した違反と例外にした違反を分けて示す');
});
test('比較: 点検しない図と経路のない図は、問題なしにも 0 件にも数えない', () => {
  const wa = chain('both');
  const free = editAWSBoard(wa, (d) => {
    d.mode = 'free';
  });
  assert.equal(item(wa, free, 'placement').after, '点検しない（フリー）');
  assert.equal(code(wa, free), 3);
  assert.equal(code(free, free), 3);
  const empty = compareAWSBoards(wa, emptyAWSBoard());
  assert.equal(empty.items.find((i) => i.id === 'single-point')!.status, 'unknown');
  assert.equal(empty.items.find((i) => i.id === 'az:0:a')!.status, 'unknown');
  assert.equal(comparisonExitCode(empty), 3);
  assert.equal(code(free, chain('a')), 2, '悪くなった項目を、判断できない項目より先に知らせる');
});
test('比較: 要件は、両方にあって勧めた水準が同じときだけ比べる', () => {
  const low = generateAWSRequirements({ ...initialAnswers(), domestic: 1 });
  const high = generateAWSRequirements({ ...initialAnswers(), domestic: 1, failure: 2 });
  assert.equal(item(low, low, 'level').status, 'same');
  assert.equal(item(low, high, 'level').status, 'unknown');
  assert.equal(item(low, chain('both'), 'level').after, '要件がない');
  assert.ok(!compareAWSBoards(chain('a'), chain('a')).items.some((i) => i.id === 'level'));
  const kms = low.diagram.resources.find((r) => r.type === 'aws.kms')!;
  assert.equal(item(low, deleteBoardNode(low, kms.id), 'level').status, 'worse');
});
test('比較: リージョンを足しても主リージョンどうしを対応させる', () => {
  const [before, after] = [chain('both'), configureBoard(chain('both'), 2, 2)];
  assert.equal(boardRegions(after).length, 2);
  assert.equal(item(before, after, 'region:0').before, '止まる');
  assert.equal(item(before, after, 'region:1').status, 'only');
  assert.equal(item(before, after, 'az:0:a').status, 'same');
  assert.deepEqual(
    compareAWSBoards(before, after).changes.map((c) => [c.type, c.change, c.label]),
    [['frame', 'add', 'リージョン 2']],
  );
});
test('比較: 部品・線・属性の違いを示し、書いた順と線の番号は数えない', () => {
  const before = chain('both');
  const reordered = editAWSBoard(before, (d) => {
    d.diagram.connections.reverse();
    d.diagram.connections.forEach((e, i) => (e.id = `line${i}`));
    d.diagram.resources.reverse();
  });
  assert.deepEqual(compareAWSBoards(before, reordered).changes, []);
  let after = editAWSBoard(before, (d) => {
    const ecs = d.diagram.resources.find((r) => r.id === 'ecs1')!;
    ecs.label = '予約アプリ';
    ecs.attributes.securityGroups = ['sg2'];
    d.diagram.connections[0].attributes.protocol = 'HTTPS';
    d.diagram.resources.find((r) => r.id === 'data_a')!.attributes.subnetType = 'public';
  });
  after = addBoardNode(deleteBoardNode(after, 'rds1'), 's3', 'service', 'both');
  const lines = comparisonLines(compareAWSBoards(before, after)).join('\n');
  for (const text of [
    '変更：部品 予約アプリ（名前 ECS → 予約アプリ、SG （なし） → アプリ）',
    '変更：線 利用者 → ALB（属性 protocol （なし） → HTTPS）',
    '変更：枠 データ・AZ a（属性 subnetType private → public）',
    '削除：部品 RDS（所属 AZ a/c）',
    '削除：線 ECS → RDS',
    '追加：部品 S3',
  ])
    assert.ok(lines.includes(text), `${text}\n${lines}`);
});
test('残る AZ: VPC の外を通る流れだけが続くとき、部品のない AZ を数えない', () => {
  let b = addBoardNode(emptyAWSBoard(), 'user', 'external', 'both');
  b = addBoardNode(b, 'ecs', 'application', 'a');
  b = addBoardNode(b, 's3', 'service', 'both');
  b = connectBoardNodes(connectBoardNodes(b, 'user1', 'ecs1'), 'user1', 's31');
  assert.deepEqual(boardRemainingAZs(b, 'region', 'a'), []);
  const framed = configureBoard(b, 3, 1);
  assert.deepEqual(boardRemainingAZs(framed, 'region', 'a'), []);
  assert.equal(item(b, framed, 'az:0:a:remaining').status, 'same');
  assert.equal(code(framed, b), 3, '部品のない枠を減らしても悪くならない');
});
test('比較: 片方の図だけ流れが AZ を通らなければ、残る AZ は判断できない', () => {
  let outside = addBoardNode(emptyAWSBoard(), 'user', 'external', 'both');
  outside = connectBoardNodes(addBoardNode(outside, 's3', 'service', 'both'), 'user1', 's31');
  const found = item(chain('both'), outside, 'az:0:a:remaining');
  assert.deepEqual([found.status, found.after], ['unknown', '流れが AZ を通らない']);
  assert.equal(found.notes.length, 1);
  assert.equal(code(chain('both'), outside), 3);
});
test('比較: 同じ名前の SG の付け替えを ID で見分け、名前の変更は SG だけに示す', () => {
  const before = editAWSBoard(chain('both'), (d) => {
    d.diagram.resources.find((r) => r.id === 'sg2')!.label = '入口';
    d.diagram.resources.find((r) => r.id === 'ecs1')!.attributes.securityGroups = ['sg1'];
  });
  const moved = editAWSBoard(before, (d) => {
    d.diagram.resources.find((r) => r.id === 'ecs1')!.attributes.securityGroups = ['sg2'];
  });
  assert.deepEqual(
    compareAWSBoards(before, moved).changes.map((c) => c.details),
    [['SG 入口（sg1） → 入口（sg2）']],
  );
  const renamed = editAWSBoard(before, (d) => {
    d.diagram.resources.find((r) => r.id === 'sg1')!.label = '公開口';
  });
  assert.deepEqual(
    compareAWSBoards(before, renamed).changes.map((c) => [c.type, c.details]),
    [['group', ['名前 入口 → 公開口']]],
  );
});
test('比較: 勧めた水準は、保存ファイルの項目の順が違っても同じとみなす', () => {
  const board = generateAWSRequirements({ ...initialAnswers(), domestic: 1 });
  const reordered = structuredClone(board);
  reordered.requirements!.recommendation = Object.fromEntries(
    Object.entries(board.requirements!.recommendation).reverse(),
  ) as unknown as NonNullable<AWSBoard['requirements']>['recommendation'];
  assert.equal(item(board, reordered, 'level').status, 'same');
});
test('比較: 経路上の VPC の外のサービスと国内保存は、点検と同じく判断できない', () => {
  const plain = chain('both');
  const s3 = connectBoardNodes(addBoardNode(plain, 's3', 'service', 'both'), 'ecs1', 's31');
  for (const [before, after] of [
    [plain, s3],
    [s3, plain],
    [s3, s3],
  ]) {
    assert.equal(item(before, after, 'outside-services').status, 'unknown');
    assert.equal(code(before, after), 3);
  }
  assert.equal(inspectionExitCode(inspectAWSBoard(s3)), 3);
  assert.equal(item(plain, s3, 'outside-services').before, '経路上にない');
  assert.ok(!compareAWSBoards(plain, plain).items.some((i) => i.id === 'outside-services'));
  const [none, unsure] = [1, 2].map((domestic) =>
    generateAWSRequirements({ ...initialAnswers(), domestic }),
  );
  assert.ok(!compareAWSBoards(none, none).items.some((i) => i.id === 'domestic'));
  const found = item(none, unsure, 'domestic');
  assert.deepEqual([found.status, found.before], ['unknown', '決まりはない']);
  assert.deepEqual(found.notes, ['修正後：決まりがあるかが未定']);
});
test('比較: 部品の ID だけを変えると別の部品として扱い、増えた・なくなったの両方に出す', () => {
  const before = moveBoardNode(chain('both'), 'ecs1', 'application', 'a');
  const after = readAWSBoard(writeAWSBoard(before).replaceAll('ecs1', 'app1'));
  const found = item(before, after, 'placement');
  assert.deepEqual([found.before, found.after, found.status], ['1 件', '1 件', 'worse']);
  assert.match(found.notes.join('\n'), /^増えた違反：.*\nなくなった違反：/);
  assert.equal(item(before, after, 'single-point').status, 'worse');
  assert.deepEqual(
    compareAWSBoards(before, after)
      .changes.filter((c) => c.type === 'part')
      .map((c) => [c.change, c.before ?? c.after]),
    [
      ['remove', 'ecs1'],
      ['add', 'app1'],
    ],
  );
  assert.equal(code(before, after), 2);
});
test('比較: 2 リージョンでは、残る AZ をリージョンごとに数え、書いた順で主と復旧先を決める', () => {
  const recovery = (az: BoardAZ) => {
    let b = configureBoard(chain('both'), 2, 2);
    const region = boardRegions(b)[1].id;
    b = addBoardNode(b, 'alb', 'public', az, region);
    b = addBoardNode(b, 'ecs', 'application', az, region);
    return connectBoardNodes(connectBoardNodes(b, 'user1', 'alb2'), 'alb2', 'ecs2');
  };
  const [before, after] = [recovery('a'), recovery('both')];
  const second = item(before, after, 'az:1:a:remaining');
  assert.equal(second.label, 'AZ a（リージョン 2） が止まった後に残る AZ');
  assert.deepEqual([second.status, second.before, second.after], ['better', 'なし', '1 つ（c）']);
  const first = item(before, after, 'az:0:a:remaining');
  assert.deepEqual([first.status, first.before], ['same', '1 つ（c）']);
  const swapped = editAWSBoard(before, (d) => {
    const regions = d.diagram.resources.filter((r) => r.type === 'region');
    d.diagram.resources = [
      ...regions.reverse(),
      ...d.diagram.resources.filter((r) => r.type !== 'region'),
    ];
  });
  assert.equal(item(before, swapped, 'az:0:a:remaining').after, 'なし');
  assert.equal(code(before, swapped), 2);
});
test('比較: 入力の図を書き換えない', () => {
  const [before, after] = [chain('a'), chain('all', 3)];
  const saved = [writeAWSBoard(before), writeAWSBoard(after)];
  compareAWSBoards(before, after);
  assert.deepEqual([writeAWSBoard(before), writeAWSBoard(after)], saved);
});

const cli = (...args: string[]) =>
  spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'compare', ...args], {
    encoding: 'utf8',
  });
test('CLI compare: 例の出力と終了コード 0・2・3・1', () => {
  const [two, three] = ['tests/fixtures/aws-board-2az.infra', 'tests/fixtures/aws-board-3az.infra'];
  const ok = cli(two, three);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^比べた範囲：AWS 構成図・Well-Architected／/);
  assert.match(ok.stdout, /良くなった：AZ a が止まった後に残る AZ：1 つ（c） → 2 つ（b・c）/);
  assert.equal(cli(three, two).status, 2);
  const dir = mkdtempSync(join(tmpdir(), 'omnodi-compare-'));
  try {
    const free = join(dir, 'free.json');
    writeFileSync(free, writeAWSBoard(readAWSBoard(readFileSync(two, 'utf8'), true)));
    assert.equal(cli(free, two).status, 3);
    const broken = join(dir, 'broken.json');
    writeFileSync(broken, '{');
    const invalid = cli(two, broken);
    assert.equal(invalid.status, 1);
    assert.ok(invalid.stderr.includes(`${broken}：JSON が壊れています。`), invalid.stderr);
  } finally {
    rmSync(dir, { recursive: true });
  }
  for (const args of [[two], [two, three, two], [two, '--chapter'], [two, 'examples/none.infra']])
    assert.equal(cli(...args).status, 1, args.join(' '));
  const agreement = cli(two, 'examples/agreement-order.infra');
  assert.equal(agreement.status, 1);
  assert.match(agreement.stderr, /AWS 構成図と合意用の設計は比べられません/);
});
test('比較: 部品を動かさず枠を変えて水準の例外が外れたときも、取り消したとは言わない', () => {
  const board = configureBoard(generateAWSRequirements(initialAnswers()), 3, 2);
  const issue = boardIssues(board).find((i) => i.rule === 'level-regions')!;
  const excepted = exceptBoardIssue(board, issue, '架空の検証用の理由');
  const renamed = structuredClone(excepted);
  const second = boardRegions(renamed)[1].id;
  renamed.exceptions = [];
  assert.match(item(excepted, renamed, 'level').notes.join(), /例外を取り消した違反/);
  const json = JSON.stringify(renamed).replaceAll(JSON.stringify(second), '"region_other"');
  const notes = item(excepted, JSON.parse(json) as AWSBoard, 'level').notes.join();
  assert.match(notes, /図が変わり、例外が効かなくなった違反/);
});
test('比較: 1 つの障害を両方の図に当て、図にない AZ と部品は「ない」とする', () => {
  const before = chain('both');
  const after = addBoardNode(chain('all', 3), 's3', 'service', 'both');
  const scenarios = compareScenarios(before, after);
  const find = (id: string) => scenarios.find((s) => s.item.id === id)!;
  assert.deepEqual(
    scenarios.map((s) => s.item.id),
    [
      'az:0:a',
      'az:0:b',
      'az:0:c',
      'part:alb1/alb',
      'part:ecs1/ecs',
      'part:rds1/rds',
      'part:s31/s3',
    ],
  );
  for (const id of ['az:0:b', 'part:s31/s3']) {
    assert.equal(find(id).before, undefined);
    assert.deepEqual([find(id).item.before, find(id).item.status], ['修正前の図にない', 'only']);
  }
  assert.deepEqual([...find('part:ecs1/ecs').before!.failed], ['ecs1']);
  assert.equal(find('part:ecs1/ecs').item.after, '止まる');
  // 表の AZ の行は、同じ処理の結果をそのまま使う。
  const { items } = compareAWSBoards(before, after);
  for (const s of scenarios.filter((s) => s.type === 'zone'))
    assert.deepEqual(
      items.find((i) => i.id === s.item.id),
      s.item,
    );
});
