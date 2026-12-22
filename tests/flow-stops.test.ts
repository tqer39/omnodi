import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowFailure, flowStopImpacts, type FlowGraph } from '../src/core/flow-stops.js';
import {
  addBoardNode,
  boardIssues,
  connectBoardNodes,
  editAWSBoard,
  emptyAWSBoard,
  moveBoardNode,
  writeAWSBoard,
  type AWSBoard,
} from '../src/core/aws-board.js';
import { layoutAWSBoard } from '../src/core/aws-board-layout.js';
import { boardFailure, boardScenarios, boardSinglePoints } from '../src/core/aws-board-failure.js';
import {
  agreementSinglePoints,
  inspectAWSBoard,
  inspectAgreement,
  inspectionExitCode,
  inspectionLines,
  inspectionScopeLine,
} from '../src/core/inspection.js';
import { generateAWSRequirements, initialAnswers } from '../src/core/aws-requirements.js';
import { parseDSL } from '../src/core/parser.js';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const graph = (entries: string[], pairs: [string, string][]): FlowGraph => ({
  entries,
  lines: pairs.map(([source, target], i) => ({ id: `l${i}`, source, target })),
});

test('一本道の部品は止まると全体が止まり、入口は数えない', () => {
  const g = graph(
    ['u'],
    [
      ['u', 'a'],
      ['a', 'b'],
    ],
  );
  const { impacts, paths } = flowStopImpacts(g, ['u', 'a', 'b']);
  assert.equal(paths, 1);
  assert.deepEqual(
    [...impacts],
    [
      ['a', 'stop'],
      ['b', 'stop'],
    ],
  );
});

test('別の経路が残る部品は一部停止、並列の部品は印を付けない', () => {
  const g = graph(
    ['u'],
    [
      ['u', 'lb'],
      ['lb', 'x'],
      ['lb', 'y'],
      ['x', 'db'],
      ['y', 'db'],
      ['lb', 'files'],
    ],
  );
  const { impacts } = flowStopImpacts(g, ['lb', 'x', 'y', 'db', 'files']);
  assert.equal(impacts.get('lb'), 'stop');
  assert.equal(impacts.get('db'), 'partial');
  assert.equal(impacts.get('files'), 'partial');
  assert.equal(impacts.has('x'), false);
  assert.equal(impacts.has('y'), false);
});

test('行き止まりのない往復だけの流れは、入口へ戻ることを終点にする', () => {
  const g = graph(
    ['u'],
    [
      ['u', 'api'],
      ['api', 'db'],
      ['db', 'api'],
      ['api', 'u'],
    ],
  );
  const { impacts, paths } = flowStopImpacts(g, ['api', 'db']);
  assert.equal(paths, 1);
  assert.equal(impacts.get('api'), 'stop');
  // u→api→u の経路が db を通らずに入口へ戻るので、線だけでは db を止まる部品とみなさない。
  assert.equal(impacts.has('db'), false);
});

test('止めた部品の線を通れなくし、残る経路だけを数える', () => {
  const g = graph(
    ['u'],
    [
      ['u', 'lb'],
      ['lb', 'x'],
      ['lb', 'y'],
      ['x', 'db'],
      ['y', 'db'],
    ],
  );
  const one = flowFailure(g, new Set(['x']));
  assert.equal(one.outcome, 'ok');
  assert.deepEqual([...one.blocked].sort(), ['l1', 'l3']);
  assert.deepEqual([...one.remaining].sort(), ['l0', 'l2', 'l4']);
  assert.equal(flowFailure(g, new Set(['lb'])).outcome, 'stop');
  assert.equal(flowFailure(graph(['u'], []), new Set()).outcome, undefined);
});

function board(): AWSBoard {
  let b = emptyAWSBoard();
  for (const [kind, zone, az] of [
    ['user', 'external', 'both'],
    ['alb', 'public', 'both'],
    ['ecs', 'application', 'a'],
    ['rds', 'data', 'both'],
    ['s3', 'service', 'both'],
  ] as const)
    b = addBoardNode(b, kind, zone, az);
  for (const [from, to] of [
    ['user1', 'alb1'],
    ['alb1', 'ecs1'],
    ['ecs1', 'rds1'],
    ['ecs1', 's31'],
  ])
    b = connectBoardNodes(b, from, to);
  return b;
}

test('AWS 構成図では 1 つの AZ だけの部品を線から判定する', () => {
  const b = board();
  const points = boardSinglePoints(b);
  assert.deepEqual([...points.marks], [['ecs1', 'stop']]);
  assert.deepEqual(points.outside, ['s31']);
  const wide = addBoardNode(b, 'ecs', 'application', 'c');
  const twice = connectBoardNodes(
    connectBoardNodes(connectBoardNodes(wide, 'alb1', 'ecs2'), 'ecs2', 'rds1'),
    'ecs2',
    's31',
  );
  assert.equal(boardSinglePoints(twice).marks.size, 0);
  assert.match(boardSinglePoints(emptyAWSBoard()).unknown!, /利用者/);
});

test('AZ が止まる筋書きは、1 つの AZ の部品を止め、またがる部品は続ける', () => {
  const b = board();
  const az = boardFailure(b, 'az:a:region');
  assert.deepEqual([...az.failed], ['ecs1']);
  assert.deepEqual([...az.reduced].sort(), ['alb1', 'rds1']);
  assert.equal(az.outcome, 'stop');
  assert.equal(boardFailure(b, 'az:c:region').outcome, 'ok');
  assert.equal(boardFailure(b, 'node:s31').outcome, 'degraded');
  assert.throws(() => boardFailure(b, 'node:none'), /選んで/);
});

test('要件の「耐えたい障害」を筋書きとして選べる', () => {
  const one = generateAWSRequirements({ ...initialAnswers(), failure: 1 });
  assert.deepEqual(
    boardScenarios(one)
      .filter((s) => s.required)
      .map((s) => s.id),
    ['az:a:region', 'az:c:region'],
  );
  const whole = generateAWSRequirements({ ...initialAnswers(), failure: 2 });
  const required = boardScenarios(whole).filter((s) => s.required);
  assert.equal(required.length, 1);
  assert.match(required[0].id, /^region:/);
  // 複製の線は経路に数えず、主リージョンが止まると利用者からの処理は止まる。
  assert.equal(boardFailure(whole, required[0].id).outcome, 'stop');
});

test('点検の結果は 3 つに分け、判断できないものを問題なしに数えない', () => {
  const report = inspectAWSBoard(board());
  const byId = Object.fromEntries(report.results.map((r) => [r.id, r]));
  assert.equal(byId['single-az'].status, 'fail');
  assert.equal(byId['single-point'].status, 'fail');
  assert.equal(byId['outside-services'].status, 'unknown');
  assert.equal(byId['alb-row'].status, 'pass');
  assert.equal(inspectionExitCode(report), 2);
  assert.match(
    inspectionScopeLine(report),
    /^点検の範囲：AWS 構成図・Well-Architected／点検した項目 \d+ 項目／読まなかったもの：IAM の中身、実際の設定/,
  );
  const empty = inspectAWSBoard(emptyAWSBoard());
  assert.equal(empty.results.find((r) => r.id === 'single-point')!.status, 'unknown');
  assert.equal(inspectionExitCode(empty), 3);
  const free = editAWSBoard(emptyAWSBoard(), (d) => {
    d.mode = 'free';
  });
  assert.equal(inspectAWSBoard(free).results.length, 0);
  assert.equal(
    inspectionLines(inspectAWSBoard(free))[1],
    '問題あり 0 項目・判断できない 0 項目・問題なし 0 項目',
  );
});

test('要件の国内保存が未定なら判断できないと示す', () => {
  const b = generateAWSRequirements({ ...initialAnswers(), domestic: 2 });
  const domestic = inspectAWSBoard(b).results.find((r) => r.id === 'domestic')!;
  assert.equal(domestic.status, 'unknown');
  assert.match(domestic.note!, /未定/);
});

test('合意用の図はネットワーク観点の線だけで止まる部品を数える', () => {
  const parsed = parseDSL(readFileSync('examples/agreement-branch.infra', 'utf8'));
  const report = inspectAgreement(parsed.diagram!.agreement!);
  assert.ok(report.results.length > 0);
  assert.ok(report.results.every((r) => ['pass', 'fail', 'unknown'].includes(r.status)));
  assert.match(inspectionScopeLine(report), /冗長化の欄の値/);
});

test('inspect CLI は満たさない 2、判断できない 3、問題なし 0 を返し、先頭に範囲を出す', () => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'inspect', ...args], {
      encoding: 'utf8',
    });
  const failing = run('examples/agreement-order.infra');
  assert.equal(failing.status, 2, failing.stderr);
  assert.match(failing.stdout.split('\n')[0], /^点検の範囲：合意用の図・ネットワーク／/);
  const unknown = run('examples/agreement-branch.infra');
  assert.equal(unknown.status, 3, unknown.stderr);
  assert.match(unknown.stdout, /判断できない：.*範囲の外/);
  const directory = mkdtempSync(join(tmpdir(), 'omnodi-inspect-'));
  try {
    let ok = board();
    ok = moveBoardNode(ok, 'ecs1', 'application', 'both');
    const pass = join(directory, 'pass.json');
    writeFileSync(
      pass,
      writeAWSBoard(
        editAWSBoard(ok, (d) => {
          // VPC の外のサービスを経路から外し、すべて判断できる図にする。
          d.diagram.connections = d.diagram.connections.filter((e) => e.target !== 's31');
        }),
      ),
    );
    const passed = run(pass);
    assert.equal(passed.status, 0, passed.stdout + passed.stderr);
    assert.match(passed.stdout, /問題あり 0 項目・判断できない 0 項目/);
    const free = join(directory, 'free.json');
    writeFileSync(free, writeAWSBoard(editAWSBoard(ok, (d) => void (d.mode = 'free'))));
    assert.equal(run(free).status, 3);
    assert.equal(run(pass, '--chapter', 'x').status, 1);
    // validate の終了コードは変えない。
    const validate = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'src/cli.ts', 'validate', 'examples/agreement-order.infra'],
      { encoding: 'utf8' },
    );
    assert.equal(validate.status, 0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('線の書き順を入れ替えても、止まる部品の判定は変わらない', () => {
  const pairs: [string, string][] = [
    ['u', 'a'],
    ['u', 'b'],
    ['a', 'b'],
    ['b', 'a'],
    ['b', 'end'],
  ];
  const first = flowStopImpacts(graph(['u'], pairs), ['a', 'b', 'end']).impacts;
  const swapped = flowStopImpacts(graph(['u'], [pairs[1], pairs[0], ...pairs.slice(2)]), [
    'a',
    'b',
    'end',
  ]).impacts;
  assert.deepEqual([...first].sort(), [...swapped].sort());
  assert.equal(first.get('b'), 'stop');
  assert.equal(first.has('a'), false);
});

test('ID に区切り文字を含む区画や部品も、選んだとおりに止める', () => {
  let b = board();
  b = editAWSBoard(b, (d) => {
    for (const r of d.diagram.resources) {
      if (r.id === 'ecs1') r.id = 'ecs:api';
      if (r.id === 'region') r.id = 'region:main';
      if (r.parentId === 'region') r.parentId = 'region:main';
    }
    for (const e of d.diagram.connections) {
      if (e.source === 'ecs1') e.source = 'ecs:api';
      if (e.target === 'ecs1') e.target = 'ecs:api';
    }
  });
  assert.deepEqual([...boardFailure(b, 'az:a:region:main').failed], ['ecs:api']);
  assert.deepEqual([...boardFailure(b, 'node:ecs:api').failed], ['ecs:api']);
  assert.equal(boardFailure(b, 'node:ecs:api').outcome, 'stop');
});

test('入口のある流れと別に、往復だけの流れも点検から外さない', () => {
  const parsed = parseDSL(readFileSync('examples/agreement-order.infra', 'utf8'));
  const chapter = structuredClone(parsed.diagram!.agreement!.flows[0].chapters[0]);
  const base = chapter.steps.find((s) => s.perspective === 'network')!;
  const step = (id: string, source: string, target: string) => ({ ...base, id, source, target });
  chapter.steps = [
    step('s1', 'customer', 'api'),
    step('s2', 'api', 'database'),
    step('s3', 'database', 'api'),
    step('s4', 'api', 'customer'),
    step('s5', 'entry', 'files'),
  ];
  const marks = agreementSinglePoints(chapter).marks;
  assert.equal(marks.get('files'), 'partial');
  assert.equal(marks.get('api'), 'partial');
  chapter.steps = chapter.steps.map((s) => ({ ...s, intent: 'block' as const }));
  assert.match(agreementSinglePoints(chapter).unknown!, /止める/);
});

test('印の行を足すときは部品の間隔を詰めず、収まらなければ印を付けない', () => {
  let b = addBoardNode(emptyAWSBoard(), 'user', 'external', 'both');
  let previous = 'user1';
  for (let i = 1; i <= 59; i++) {
    b = addBoardNode(b, 'ecs', 'application', 'a');
    b = connectBoardNodes(b, previous, `ecs${i}`);
    previous = `ecs${i}`;
  }
  const marks = new Set(boardSinglePoints(b).marks.keys());
  const plain = layoutAWSBoard(b);
  assert.throws(() => layoutAWSBoard(b, marks), /間隔を保ったまま/);
  const short = (count: number) => {
    let s = addBoardNode(emptyAWSBoard(), 'user', 'external', 'both');
    s = addBoardNode(s, 'ecs', 'application', 'a');
    s = addBoardNode(s, 'ecs', 'application', 'a');
    s = connectBoardNodes(connectBoardNodes(s, 'user1', 'ecs1'), 'ecs1', 'ecs2');
    return count ? new Set(boardSinglePoints(s).marks.keys()) : s;
  };
  const small = short(0) as AWSBoard;
  const before = layoutAWSBoard(small);
  const after = layoutAWSBoard(small, short(1) as Set<string>);
  const gap = (l: typeof before) =>
    l.boxes.get('ecs2')!.y - (l.boxes.get('ecs1')!.y + l.boxes.get('ecs1')!.height);
  assert.equal(gap(after), gap(before));
  assert.ok(plain.height > 0);
});

test('違反の点検の項目に書いた違反の数の合計は、違反の件数と一致する', () => {
  for (const b of [board(), generateAWSRequirements({ ...initialAnswers(), failure: 2 })]) {
    const report = inspectAWSBoard(b);
    const total = report.results
      .filter((r) => r.group === 'violation')
      .reduce((sum, r) => sum + Number(/違反 (\d+) 件/.exec(r.note ?? '')?.[1] ?? 0), 0);
    assert.equal(total, boardIssues(b).length);
    assert.ok(
      report.results
        .filter((r) => ['single-point', 'outside-services', 'domestic'].includes(r.id))
        .every((r) => r.group === 'other'),
    );
  }
});

test('近道と長い経路が 1 つの終点へ合流しても、長い経路の最後の線を外さない', () => {
  const g = graph(
    ['u'],
    [
      ['u', 'a'],
      ['a', 'b'],
      ['b', 'end'],
      ['u', 'end'],
    ],
  );
  const { impacts, paths } = flowStopImpacts(g, ['a', 'b', 'end']);
  assert.equal(paths, 1);
  assert.equal(impacts.get('end'), 'stop');
  assert.equal(impacts.has('a'), false);
  assert.equal(impacts.has('b'), false);
  const failure = flowFailure(g, new Set(['end']));
  assert.equal(failure.outcome, 'stop');
  assert.equal(failure.remaining.size, 0);
  const merged = inspectAgreement(
    parseDSL(readFileSync('tests/fixtures/agreement-merge.infra', 'utf8')).diagram!.agreement!,
  );
  assert.equal(merged.results[0].note, '▲止まると全体停止：注文の入口、注文データ');
});

test('戻り線のある近道と長い経路の合流でも、唯一の終点が止まると全体停止', () => {
  const g = graph(
    ['u'],
    [
      ['u', 'a'],
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'z'],
      ['u', 'c'],
      ['c', 'a'],
    ],
  );
  const { impacts, paths } = flowStopImpacts(g, ['a', 'b', 'c', 'z']);
  assert.equal(paths, 1);
  assert.deepEqual([...impacts].sort(), [
    ['c', 'stop'],
    ['z', 'stop'],
  ]);
  assert.equal(flowFailure(g, new Set(['z'])).outcome, 'stop');
  assert.equal(flowFailure(g, new Set(['a'])).outcome, 'ok');
  const report = inspectAgreement(
    parseDSL(readFileSync('tests/fixtures/agreement-merge-return.infra', 'utf8')).diagram!
      .agreement!,
  );
  assert.equal(report.results[0].note, '▲止まると全体停止：注文データ、注文書');
  const cli = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'src/cli.ts', 'inspect', 'tests/fixtures/agreement-merge-return.infra'],
    { encoding: 'utf8' },
  );
  assert.equal(cli.status, 2, cli.stderr);
  assert.match(cli.stdout, /▲止まると全体停止：注文データ、注文書/);
  assert.doesNotMatch(cli.stdout, /△/);
});

/**
 * docs/2d-inspection.md の定義をそのまま書いた総当たりの判定。
 * 自分へ戻る線を除き、入口から始まる単純な道をすべて列挙して、止めた部品を通らずに元の終点へ届くかを見る。
 */
function bruteForce(g: FlowGraph, nodes: string[]) {
  const lines = g.lines.filter((l) => l.source !== l.target);
  const walk = (starts: string[], removed?: string) => {
    const hit = new Set<string>();
    const go = (at: string, visited: Set<string>) => {
      for (const l of lines) {
        if (l.source !== at || l.target === removed) continue;
        hit.add(l.target);
        if (!visited.has(l.target)) go(l.target, new Set([...visited, l.target]));
      }
    };
    for (const e of starts) if (e !== removed) go(e, new Set([e]));
    return hit;
  };
  const all = walk(g.entries);
  const sinks = nodes.filter(
    (n) => all.has(n) && !g.entries.includes(n) && !lines.some((l) => l.source === n),
  );
  const returns = g.entries.filter((e) => {
    const hit = walk([e]);
    return hit.has(e) && !sinks.some((s) => hit.has(s));
  });
  const ends = [...sinks, ...returns];
  const impacts = new Map<string, string>();
  if (ends.length)
    for (const n of nodes) {
      if (g.entries.includes(n)) continue;
      const reached = walk(g.entries, n);
      const lost = ends.filter((t) => !reached.has(t)).length;
      if (lost === ends.length) impacts.set(n, 'stop');
      else if (lost) impacts.set(n, 'partial');
    }
  return { paths: ends.length, impacts };
}

test('小さな図をたくさん作り、総当たりの判定と結果が一致する', () => {
  let seed = 20261222;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let round = 0; round < 3000; round++) {
    const nodes = ['n0', 'n1', 'n2', 'n3', 'n4', 'n5'].slice(0, 5 + Math.floor(random() * 2));
    const pairs: [string, string][] = [];
    for (const a of nodes)
      for (const b of nodes) if (random() < (a === b ? 0.1 : 0.3)) pairs.push([a, b]);
    const entries = nodes.filter((_, i) => i === 0 || random() < 0.15);
    const g = graph(entries, pairs);
    const expected = bruteForce(g, nodes);
    const actual = flowStopImpacts(g, nodes);
    const label = JSON.stringify({ entries, pairs });
    assert.equal(actual.paths, expected.paths, label);
    assert.deepEqual([...actual.impacts].sort(), [...expected.impacts].sort(), label);
    // 止めた部品が 1 つのときの筋書きの結果も、同じ定義に従う。
    for (const n of nodes.filter((n) => !entries.includes(n))) {
      const outcome = flowFailure(g, new Set([n])).outcome;
      const impact = expected.impacts.get(n);
      assert.equal(
        outcome,
        expected.paths ? (impact === 'stop' ? 'stop' : impact ? 'degraded' : 'ok') : undefined,
        label,
      );
    }
  }
});
