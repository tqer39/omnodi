import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  flowFailure,
  flowStopImpacts,
  stepFlowImpacts,
  type FlowGraph,
  type FlowLine,
} from '../src/core/flow-stops.js';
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
  agreementStepFlows,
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
  const { impacts } = flowStopImpacts(g, ['u', 'a', 'b']);
  const { paths } = flowFailure(g, new Set());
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

test('線から判定する AWS 構成図では、往復の先も終点にし、止まると届かなくなる', () => {
  const g = graph(
    ['u'],
    [
      ['u', 'api'],
      ['api', 'db'],
      ['db', 'api'],
      ['api', 'u'],
    ],
  );
  const { impacts } = flowStopImpacts(g, ['api', 'db']);
  const { paths } = flowFailure(g, new Set());
  // db→api と api→u は、先に着いた部品へ戻る応答。応答のほかに線が出ない db が終点になる。
  assert.equal(paths, 1);
  assert.equal(impacts.get('api'), 'stop');
  assert.equal(impacts.get('db'), 'stop');
  // a と b の往復は、応答とみなせばそれぞれが、みなさなければ出口のない輪として、どちらも終点になる。
  const same = graph(
    ['u'],
    [
      ['u', 'a'],
      ['u', 'b'],
      ['a', 'b'],
      ['b', 'a'],
      ['a', 'u'],
      ['b', 'u'],
    ],
  );
  const loop = flowStopImpacts(same, ['a', 'b']);
  assert.equal(flowFailure(same, new Set()).paths, 2);
  assert.deepEqual(Object.fromEntries(loop.impacts), { a: 'partial', b: 'partial' });
  // 3 部品以上で入口へ戻る輪は、入口へ戻ることを終点にする。
  const back = graph(
    ['u'],
    [
      ['u', 'a'],
      ['a', 'b'],
      ['b', 'u'],
    ],
  );
  const home = flowStopImpacts(back, ['a', 'b']);
  assert.equal(flowFailure(back, new Set()).paths, 1);
  assert.deepEqual(Object.fromEntries(home.impacts), { a: 'stop', b: 'stop' });
});

test('出口のない輪の部品と、距離が同じ往復の先も終点で、止めると影響が出る', () => {
  const impactsOf = (pairs: [string, string][]) => {
    const g = graph(['user'], pairs);
    const nodes = [...new Set(pairs.flat())].filter((id) => id !== 'user');
    const { impacts } = flowStopImpacts(g, nodes);
    // 線の書き順を逆にしても、筋書きで止めても、同じ判定になる。
    const reversed = { entries: g.entries, lines: [...g.lines].reverse() };
    assert.deepEqual([...flowStopImpacts(reversed, nodes).impacts].sort(), [...impacts].sort());
    for (const id of nodes)
      assert.equal(
        flowFailure(g, new Set([id])).outcome,
        { stop: 'stop', partial: 'degraded', none: 'ok' }[impacts.get(id) ?? 'none'],
        id,
      );
    return Object.fromEntries(impacts);
  };
  const ring: [string, string][] = [
    ['user', 'alb'],
    ['alb', 'a'],
    ['a', 'b'],
    ['b', 'c'],
    ['c', 'a'],
  ];
  assert.deepEqual(impactsOf([...ring, ['alb', 's3']]), {
    alb: 'stop',
    a: 'partial',
    b: 'partial',
    c: 'partial',
    s3: 'partial',
  });
  // 輪だけで終わる図も、終点がないとはせずに判定する。
  assert.deepEqual(impactsOf(ring), { alb: 'stop', a: 'stop', b: 'partial', c: 'partial' });
  // 輪から外へ出る線があれば、輪の部品は途中の部品で、先の終点に届くかだけで決まる。
  assert.deepEqual(impactsOf([...ring, ['a', 's3']]), { alb: 'stop', a: 'stop', s3: 'stop' });
  // 距離が同じ往復は両方の読み方で判定し、重いほうを出す。唯一の終点も中継役も全体停止のまま。
  assert.deepEqual(
    impactsOf([
      ['user', 'alb'],
      ['alb', 'a'],
      ['alb', 'b'],
      ['a', 'b'],
      ['b', 'a'],
      ['a', 'db'],
    ]),
    { alb: 'stop', a: 'stop', b: 'partial', db: 'stop' },
  );
  const peers = graph(
    ['user'],
    [
      ['user', 'a'],
      ['user', 'b'],
      ['a', 'b'],
      ['b', 'a'],
      ['a', 's'],
    ],
  );
  assert.deepEqual(impactsOf(peers.lines.map((l) => [l.source, l.target])), {
    a: 'stop',
    b: 'partial',
    s: 'stop',
  });
  // 結果が分かれた部品を示す。分かれない図では何も示さない。
  assert.deepEqual([...flowStopImpacts(peers, ['a', 'b', 's']).split], ['a', 'b', 's']);
  assert.equal(flowFailure(peers, new Set(['b'])).split, true);
  assert.equal(flowFailure(peers, new Set()).split, false);
  assert.equal(flowStopImpacts(graph(['user'], ring), ['alb', 'a', 'b', 'c']).split.size, 0);
  // 止まるときは、重いほうの読み方の経路を示し、残る線は出さない。
  const stopped = flowFailure(peers, new Set(['s']));
  assert.equal(stopped.remaining.size, 0);
  assert.deepEqual([stopped.paths, stopped.lostPaths], [1, 1]);
});

test('応答の線を描いた往復の先（データベース）は終点で、止めると機能を落として続く', () => {
  // 再現 1：user→alb→ecs→rds→ecs→s3。rds は ecs への応答のほかに線が出ないので終点。
  const one = graph(
    ['user'],
    [
      ['user', 'alb'],
      ['alb', 'ecs'],
      ['ecs', 'rds'],
      ['rds', 'ecs'],
      ['ecs', 's3'],
    ],
  );
  const first = flowStopImpacts(one, ['alb', 'ecs', 'rds', 's3']);
  assert.equal(flowFailure(one, new Set()).paths, 2);
  assert.equal(first.impacts.get('rds'), 'partial');
  assert.equal(first.impacts.get('ecs'), 'stop');
  assert.equal(flowFailure(one, new Set(['rds'])).outcome, 'degraded');
  // 再現 2：ecs→s3 を alb→s3 にした形。ecs を止めると rds に届かず、ecs も一部停止。
  const two = graph(
    ['user'],
    [
      ['user', 'alb'],
      ['alb', 'ecs'],
      ['ecs', 'rds'],
      ['rds', 'ecs'],
      ['alb', 's3'],
    ],
  );
  const second = flowStopImpacts(two, ['alb', 'ecs', 'rds', 's3']);
  assert.equal(second.impacts.get('ecs'), 'partial');
  assert.equal(second.impacts.get('rds'), 'partial');
  assert.equal(flowFailure(two, new Set(['ecs'])).outcome, 'degraded');
  // 往復だけの図：user→alb→ecs⇄rds。rds が終点で、ecs も rds も全体停止。
  const round = graph(
    ['user'],
    [
      ['user', 'alb'],
      ['alb', 'ecs'],
      ['ecs', 'rds'],
      ['rds', 'ecs'],
    ],
  );
  const only = flowStopImpacts(round, ['alb', 'ecs', 'rds']);
  assert.equal(flowFailure(round, new Set()).paths, 1);
  assert.equal(only.impacts.get('ecs'), 'stop');
  assert.equal(only.impacts.get('rds'), 'stop');
  assert.equal(flowFailure(round, new Set(['rds'])).outcome, 'stop');
  // 線の書き順を変えても同じ。
  const reversed = { entries: round.entries, lines: [...round.lines].reverse() };
  assert.deepEqual(
    [...flowStopImpacts(reversed, ['alb', 'ecs', 'rds']).impacts].sort(),
    [...only.impacts].sort(),
  );
});

test('入口が 2 つある図では、距離と終点を入口ごとに決める', () => {
  // u から見ると b は a より先に着くので a→b は呼び出しで、b→a は応答。v から見ると逆になる。
  const g = graph(
    ['u', 'v'],
    [
      ['u', 'b'],
      ['b', 'a'],
      ['a', 'b'],
      ['v', 'a'],
    ],
  );
  const { impacts } = flowStopImpacts(g, ['a', 'b']);
  const { paths } = flowFailure(g, new Set());
  // u の流れの終点は a、v の流れの終点は b。合わせて 2 つ。
  assert.equal(paths, 2);
  assert.equal(impacts.get('a'), 'stop');
  assert.equal(impacts.get('b'), 'stop');
  assert.equal(flowFailure(g, new Set(['a'])).outcome, 'stop');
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
  // 止まった部品に触れていなくても、入口から届かなくなった線は通れない線にする。
  const front = flowFailure(g, new Set(['lb']));
  assert.deepEqual([...front.blocked].sort(), ['l0', 'l1', 'l2', 'l3', 'l4']);
  assert.equal(front.remaining.size, 0);
  // 再現：利用者→ALB→ECS→RDS で ALB を止めると、ECS→RDS も通れない。
  const chain = graph(
    ['user'],
    [
      ['user', 'alb'],
      ['alb', 'ecs'],
      ['ecs', 'rds'],
    ],
  );
  assert.deepEqual([...flowFailure(chain, new Set(['alb'])).blocked].sort(), ['l0', 'l1', 'l2']);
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

test('盤面でも、応答の線を描いたデータベースは終点で、1 つの AZ の ECS に一部停止の印を付ける', () => {
  // 再現 2 の形：利用者→ALB→ECS⇄RDS、ALB→S3。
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
    ['rds1', 'ecs1'],
    ['alb1', 's31'],
  ])
    b = connectBoardNodes(b, from, to);
  assert.deepEqual([...boardSinglePoints(b).marks], [['ecs1', 'partial']]);
  assert.equal(boardFailure(b, 'node:rds1').outcome, 'degraded');
  assert.equal(boardFailure(b, 'node:ecs1').outcome, 'degraded');
});

test('点検の一覧に、距離が同じ往復の読み方で結果が分かれたことを添える', () => {
  // ALB から直接着く ECS と EC2 が往復し、唯一の RDS へは ECS だけがつながる。
  let b = emptyAWSBoard();
  for (const [kind, zone, az] of [
    ['user', 'external', 'both'],
    ['alb', 'public', 'both'],
    ['ecs', 'application', 'a'],
    ['ec2', 'application', 'a'],
    ['rds', 'data', 'both'],
  ] as const)
    b = addBoardNode(b, kind, zone, az);
  for (const [from, to] of [
    ['user1', 'alb1'],
    ['alb1', 'ecs1'],
    ['alb1', 'ec21'],
    ['ecs1', 'ec21'],
    ['ec21', 'ecs1'],
    ['ecs1', 'rds1'],
  ])
    b = connectBoardNodes(b, from, to);
  const note = inspectAWSBoard(b).results.find((r) => r.id === 'single-point')!.note!;
  assert.match(note, /^▲止まると全体停止：[^／]*ECS[^／]*／△止まると一部停止：[^／]*EC2/);
  assert.match(note, /重いほうを示しています：[^／]*ECS[^／]*EC2/);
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
  // 中継と読めば終点は end だけ、対等と読めば a も終点。重いほうを出す。
  assert.deepEqual(Object.fromEntries(first), { a: 'partial', b: 'stop', end: 'stop' });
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

test('入口のある流れと別に、往復だけの流れも点検から外さず、流れごとに判定する', () => {
  const parsed = parseDSL(readFileSync('examples/agreement-order.infra', 'utf8'));
  const agreement = structuredClone(parsed.diagram!.agreement!);
  const chapter = agreement.flows[0].chapters[0];
  const base = chapter.steps.find((s) => s.perspective === 'network')!;
  const step = (id: string, source: string, target: string) => ({ ...base, id, source, target });
  chapter.steps = [
    step('s1', 'customer', 'api'),
    step('s2', 'api', 'database'),
    step('s3', 'database', 'api'),
    step('s4', 'api', 'customer'),
    step('s5', 'identity', 'files'),
  ];
  const points = agreementSinglePoints(chapter);
  assert.equal(points.marks.get('database'), 'stop');
  assert.equal(points.marks.get('api'), 'stop');
  assert.equal(points.marks.get('files'), 'stop');
  assert.deepEqual(points.flows?.get('database'), ['customer']);
  assert.deepEqual(points.flows?.get('files'), ['identity']);
  assert.equal(
    inspectAgreement(agreement, chapter.id).results[0].note,
    '▲止まると全体停止（利用者の流れ）：注文 API、注文データ／▲止まると全体停止（本人確認の流れ）：注文書',
  );
  // 流れが 1 つの章では、どの流れかを添えない。
  chapter.steps = chapter.steps.slice(0, 4);
  assert.equal(agreementSinglePoints(chapter).flows, undefined);
  assert.equal(
    inspectAgreement(agreement, chapter.id).results[0].note,
    '▲止まると全体停止：注文 API、注文データ',
  );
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
  const { impacts } = flowStopImpacts(g, ['a', 'b', 'end']);
  const { paths } = flowFailure(g, new Set());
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
  const { impacts } = flowStopImpacts(g, ['a', 'b', 'c', 'z']);
  const { paths } = flowFailure(g, new Set());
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
  // 合意用の図は手順の順でたどる。近道 u→c の後に c→z が書かれていないため、長い経路の部品も全体停止。
  assert.equal(
    report.results[0].note,
    '▲止まると全体停止：注文の入口、注文 API、注文データ、注文書',
  );
  const cli = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'src/cli.ts', 'inspect', 'tests/fixtures/agreement-merge-return.infra'],
    { encoding: 'utf8' },
  );
  assert.equal(cli.status, 2, cli.stderr);
  assert.match(cli.stdout, /▲止まると全体停止：注文の入口、注文 API、注文データ、注文書/);
  assert.doesNotMatch(cli.stdout, /△/);
});

/**
 * docs/2d-inspection.md の定義をそのまま書いた総当たりの判定。
 * 自分へ戻る線を除き、入口から始まる単純な道をすべて列挙して、距離と終点（行き止まりと出口のない輪）を決め、
 * 止めた部品を通らずに、その入口から元の終点へ届くかを見る。
 */
function bruteReading(g: FlowGraph, nodes: string[], peer: boolean) {
  const lines = g.lines.filter((l) => l.source !== l.target);
  const walk = (starts: string[], removed?: string, along = lines) => {
    const hit = new Set<string>();
    const go = (at: string, visited: Set<string>) => {
      for (const l of along) {
        if (l.source !== at || l.target === removed) continue;
        hit.add(l.target);
        if (!visited.has(l.target)) go(l.target, new Set([...visited, l.target]));
      }
    };
    for (const e of starts) if (e !== removed) go(e, new Set([e]));
    return hit;
  };
  // 入口から線の数で測った距離は、単純な道の長さの最小値。
  const distance = (entry: string) => {
    const dist = new Map([[entry, 0]]);
    const go = (at: string, visited: string[]) => {
      for (const l of lines)
        if (l.source === at && !visited.includes(l.target)) {
          const d = visited.length;
          if (!dist.has(l.target) || dist.get(l.target)! > d) dist.set(l.target, d);
          go(l.target, [...visited, l.target]);
        }
    };
    go(entry, [entry]);
    return dist;
  };
  // 終点は入口ごとに、応答（往復のうち、距離が近い部品への線。peer なら同じ距離も）のほかに外へ出る線がない、
  // 互いに行き来できる部品の集まり（1 部品だけなら行き止まり）の部品。入口を含む集まりは除く。
  const ends = g.entries.flatMap((entry) => {
    const dist = distance(entry);
    const forward = lines.filter(
      (l) =>
        dist.has(l.source) &&
        (dist.get(l.target)! > dist.get(l.source)! ||
          (!peer && dist.get(l.target)! === dist.get(l.source)!) ||
          !lines.some((x) => x.source === l.target && x.target === l.source)),
    );
    const from = new Map(nodes.map((n) => [n, new Set([n, ...walk([n], undefined, forward)])]));
    const found = nodes.filter((n) => {
      if (!dist.has(n) || g.entries.includes(n)) return false;
      const group = nodes.filter((m) => from.get(n)!.has(m) && from.get(m)!.has(n));
      return (
        !group.includes(entry) &&
        forward.every((l) => !group.includes(l.source) || group.includes(l.target))
      );
    });
    if (found.length) return found.map((id) => [entry, id] as const);
    return walk([entry]).has(entry) ? [[entry, entry] as const] : [];
  });
  const impacts = new Map<string, string>();
  if (ends.length)
    for (const n of nodes) {
      if (g.entries.includes(n)) continue;
      const lost = ends.filter(([entry, id]) => !walk([entry], n).has(id)).length;
      if (lost === ends.length) impacts.set(n, 'stop');
      else if (lost) impacts.set(n, 'partial');
    }
  return { paths: ends.length, impacts };
}
/** 距離が同じ往復の 2 つの読み方のうち、部品ごとに重いほう。 */
function bruteForce(g: FlowGraph, nodes: string[]) {
  const both = [true, false].map((peer) => bruteReading(g, nodes, peer)).filter((x) => x.paths);
  const impacts = new Map<string, string>();
  const split: string[] = [];
  for (const n of nodes) {
    const found = both.map((x) => x.impacts.get(n));
    const heavy = found.includes('stop') ? 'stop' : found.find((x) => x);
    if (heavy) impacts.set(n, heavy);
    if (new Set(found).size > 1) split.push(n);
  }
  return { judged: both.length > 0, impacts, split };
}

test('線の判定（AWS 構成図）は、小さな図をたくさん作り、総当たりの判定と結果が一致する', () => {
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
    assert.equal(actual.judged, expected.judged, label);
    assert.deepEqual([...actual.split], expected.split, label);
    assert.deepEqual([...actual.impacts].sort(), [...expected.impacts].sort(), label);
    // 止めた部品が 1 つのときの筋書きの結果も、同じ定義に従う。
    for (const n of nodes.filter((n) => !entries.includes(n))) {
      const outcome = flowFailure(g, new Set([n])).outcome;
      const impact = expected.impacts.get(n);
      assert.equal(
        outcome,
        expected.judged ? (impact === 'stop' ? 'stop' : impact ? 'degraded' : 'ok') : undefined,
        label,
      );
    }
  }
});

const steps = (pairs: [string, string][]): FlowLine[] =>
  pairs.map(([source, target], i) => ({ id: `s${i}`, source, target }));
const stepImpacts = (entries: string[], ...routes: [string, string][][]) =>
  Object.fromEntries(
    [...stepFlowImpacts({ entries, routes: routes.map(steps) }).impacts].map(([id, v]) => [
      id,
      v.impact,
    ]),
  );

test('合意用の図は書いた手順の順でたどり、往復の途中を飛ばさない', () => {
  // u→api→db→api→u：db の答えを待って api が返すので、db が止まると流れは止まる。
  assert.deepEqual(
    stepImpacts(
      ['u'],
      [
        ['u', 'api'],
        ['api', 'db'],
        ['db', 'api'],
        ['api', 'u'],
      ],
    ),
    { api: 'stop', db: 'stop' },
  );
  // 別の流れ monitor→store は流れごとに判定し、どの流れが止まるかを返す。
  const two = stepFlowImpacts({
    entries: ['u', 'monitor'],
    routes: [
      steps([
        ['u', 'api'],
        ['api', 'db'],
        ['db', 'api'],
        ['api', 'u'],
        ['monitor', 'store'],
      ]),
    ],
  });
  assert.deepEqual(two.flows, ['u', 'monitor']);
  assert.deepEqual(two.impacts.get('db'), { impact: 'stop', flows: ['u'] });
  assert.deepEqual(two.impacts.get('store'), { impact: 'stop', flows: ['monitor'] });
  // 近道の合流：入口からの近道が残るので、長い経路の途中は止まらない。
  assert.deepEqual(
    stepImpacts(
      ['u'],
      [
        ['u', 'a'],
        ['a', 'b'],
        ['b', 'z'],
        ['u', 'z'],
      ],
    ),
    { z: 'stop' },
  );
  // 戻り線付きの合流：近道 u→c の後に c→z が書かれていないので、長い経路だけが z に届く。
  assert.deepEqual(
    stepImpacts(
      ['u'],
      [
        ['u', 'a'],
        ['a', 'b'],
        ['b', 'c'],
        ['c', 'z'],
        ['u', 'c'],
        ['c', 'a'],
      ],
    ),
    { a: 'stop', b: 'stop', c: 'stop', z: 'stop' },
  );
  // 同じ送り手から続けて送る手順は、それぞれ別の終点への経路。
  assert.deepEqual(
    stepImpacts(
      ['u'],
      [
        ['u', 'api'],
        ['api', 'db'],
        ['api', 'files'],
      ],
    ),
    { api: 'stop', db: 'partial', files: 'partial' },
  );
  // 分岐の結果ごとの列は別の経路として数える。
  assert.deepEqual(
    stepImpacts(
      ['u'],
      [
        ['u', 'api'],
        ['api', 'db'],
      ],
      [
        ['u', 'api'],
        ['api', 'u'],
      ],
    ),
    { api: 'stop', db: 'partial' },
  );
});

/**
 * docs/2d-inspection.md の合意用の図の定義をそのまま書いた総当たりの判定。
 * 手順の番号の増える並びをすべて列挙し、定義どおりの経路かを 1 つずつ確かめる。
 * 手順がその流れでたどれるかは、それより前の手順だけで決まるので、番号の順に決める。
 * 自分への手順は経路に数えないので、先に除く。
 */
function bruteSequences(route: FlowLine[], entry: string): number[][] {
  const inFlow = new Set<number>();
  const valid: number[][] = [];
  for (let k = 0; k < route.length; k++)
    for (let mask = 0; mask < 1 << k; mask++) {
      const seq = [...route.keys()].filter((i) => i < k && mask & (1 << i)).concat(k);
      if (route[seq[0]].source !== entry) continue;
      const ordered = seq.every((m, n) => {
        if (!n) return true;
        const i = seq[n - 1];
        const v = route[i].target;
        // 次の手順は受け手 v から始まり、間にこの流れでたどれる手順が v へ着いていない。
        return (
          route[m].source === v && ![...inFlow].some((j) => j > i && j < m && route[j].target === v)
        );
      });
      if (!ordered) continue;
      valid.push(seq);
      inFlow.add(k);
    }
  return valid;
}
const withoutSelf = (routes: FlowLine[][]) =>
  routes.map((route) => route.filter((l) => l.source !== l.target));
function stepBruteForce(entries: string[], input: FlowLine[][]) {
  const routes = withoutSelf(input);
  const pathEnds = (route: FlowLine[], entry: string, removed?: string) => {
    const found = new Set<string>();
    for (const seq of bruteSequences(route, entry)) {
      if (seq.some((i) => route[i].source === removed || route[i].target === removed)) continue;
      const last = route[seq.at(-1)!].target;
      // 終点は、どの手順の送り手にもならない部品か、この流れの入口へ戻った所。
      if (last === entry || !route.some((l) => l.source === last)) found.add(last);
    }
    return found;
  };
  const ends = (entry: string, removed?: string) =>
    routes.flatMap((route, r) => [...pathEnds(route, entry, removed)].map((id) => `${r}:${id}`));
  const flows = entries.filter((e) => ends(e).length);
  const unreached = entries.filter((e) => !ends(e).length);
  const impacts = new Map<string, { impact: string; flows: string[] }>();
  const nodes = [...new Set(routes.flat().flatMap((l) => [l.source, l.target]))];
  for (const entry of flows)
    for (const id of nodes) {
      // 入口を外すのは、その入口が起点の流れだけ。
      if (id === entry) continue;
      const all = ends(entry);
      const left = new Set(ends(entry, id));
      const lost = all.filter((e) => !left.has(e)).length;
      if (!lost) continue;
      const impact = lost === all.length ? 'stop' : 'partial';
      const known = impacts.get(id);
      if (!known || (known.impact === 'partial' && impact === 'stop'))
        impacts.set(id, { impact, flows: [entry] });
      else if (known.impact === impact) known.flows.push(entry);
    }
  return { flows, unreached, impacts };
}
type BruteStep = FlowLine & {
  allow: boolean;
  decision?: boolean;
  branch?: string;
  outcome?: string;
  terminal?: boolean;
};
/**
 * 分岐の定義をそのまま書いた列の作り方。すべての判定の結果の組み合わせを試し、
 * 分岐の手順は、その判定を通り、その結果を選んだときだけ入れる。終了の手順を入れたら止める。
 */
function bruteRoutes(chapter: BruteStep[]): FlowLine[][] {
  const decisions = chapter.filter((s) => s.decision);
  const routes: FlowLine[][] = [];
  for (let combo = 0; combo < 1 << decisions.length; combo++) {
    const choice = new Map(decisions.map((d, i) => [d.id, combo & (1 << i) ? 'b' : 'a']));
    const taken = new Set<string>();
    const route: BruteStep[] = [];
    for (const step of chapter) {
      if (step.branch && (!taken.has(step.branch) || choice.get(step.branch) !== step.outcome))
        continue;
      taken.add(step.id);
      route.push(step);
      if (step.terminal) break;
    }
    routes.push(route.filter((s) => s.allow));
  }
  return routes;
}
/**
 * 入口の定義をそのまま書いた判定。自分への手順を除き、どの手順の受け手にもならない送り手が入口。
 * 入口から書いた順にたどって着かない送り手が残れば、書いた順で最初のものを入口に足し、なくなるまで続ける。
 * 入口は、送り手として最初に書いた順に並べる。
 */
function bruteEntries(chapter: BruteStep[], routes: FlowLine[][]): string[] {
  const moving = chapter.filter((l) => l.allow && l.source !== l.target);
  const senders = [...new Set(moving.map((l) => l.source))];
  const result = senders.filter((id) => !moving.some((l) => l.target === id));
  const covered = () =>
    new Set([
      ...result,
      ...result.flatMap((entry) =>
        withoutSelf(routes).flatMap((route) =>
          bruteSequences(route, entry).map((seq) => route[seq.at(-1)!].target),
        ),
      ),
    ]);
  for (;;) {
    const missing = senders.find((id) => !covered().has(id));
    if (missing === undefined) break;
    result.push(missing);
  }
  return senders.filter((id) => result.includes(id));
}
const sortImpacts = (m: Map<string, { impact: string; flows: string[] }>) =>
  [...m].map(([id, v]) => [id, v.impact, [...v.flows].sort()]).sort();
const networkBase = parseDSL(
  readFileSync('examples/agreement-order.infra', 'utf8'),
).diagram!.agreement!.flows[0].chapters[0].steps.find((s) => s.perspective === 'network')!;
/** 架空の手順から合意用の章を作る。 */
const chapterOf = (list: BruteStep[]) => ({
  id: 'c',
  label: '架空の章',
  components: [],
  steps: list.map((s) => ({
    ...networkBase,
    id: s.id,
    source: s.source,
    target: s.target,
    intent: s.allow ? ('allow' as const) : ('block' as const),
    facts: [],
    decision: undefined,
    outcomes: undefined,
    branch: undefined,
    outcome: undefined,
    terminal: undefined,
    ...(s.decision ? { decision: '架空の判定', outcomes: ['a', 'b'] } : {}),
    ...(s.branch ? { branch: s.branch, outcome: s.outcome } : {}),
    ...(s.terminal ? { terminal: true } : {}),
  })),
});
/** 実装と、定義をそのまま書いた判定を、入口の一覧も含めて比べる。 */
function compareWithBrute(list: BruteStep[], label = JSON.stringify(list)) {
  const routes = bruteRoutes(list);
  const entries = bruteEntries(list, routes);
  const input = agreementStepFlows(chapterOf(list));
  assert.deepEqual(input.entries, entries, label);
  const expected = stepBruteForce(entries, routes);
  const actual = stepFlowImpacts(input);
  assert.deepEqual(actual.flows, expected.flows, label);
  assert.deepEqual(actual.unreached, expected.unreached, label);
  assert.deepEqual(sortImpacts(actual.impacts), sortImpacts(expected.impacts), label);
  return { entries, actual };
}
const plain = (pairs: [string, string][]): BruteStep[] =>
  pairs.map(([source, target], i) => ({ id: `s${i}`, source, target, allow: true }));

test('合意用の図の判定は、小さな手順の列をたくさん作り、総当たりの判定と結果が一致する', () => {
  let seed = 41;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let round = 0; round < 3000; round++) {
    const nodes = ['n0', 'n1', 'n2', 'n3', 'n4', 'n5'].slice(0, 5 + Math.floor(random() * 2));
    const pick = () => nodes[Math.floor(random() * nodes.length)];
    // 輪・近道・自己ループ・複数の入口と終点を含む、分岐の結果ごとに 1〜2 本の列。
    const routes = Array.from({ length: 1 + Math.floor(random() * 2) }, () =>
      Array.from({ length: 3 + Math.floor(random() * 6) }, (_, i) => ({
        id: `s${i}`,
        source: pick(),
        target: pick(),
      })),
    );
    const entries = nodes.filter((_, i) => i === 0 || random() < 0.2);
    const expected = stepBruteForce(entries, routes);
    const actual = stepFlowImpacts({ entries, routes });
    const label = JSON.stringify({ entries, routes });
    assert.deepEqual(actual.flows, expected.flows, label);
    assert.deepEqual(actual.unreached, expected.unreached, label);
    assert.deepEqual(sortImpacts(actual.impacts), sortImpacts(expected.impacts), label);
  }
});

test('合意用の章から入口と分岐も含めて判定し、独立の総当たりの判定と一致する', () => {
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let multi = 0;
  let merged = 0;
  let branched = 0;
  let crossing = 0;
  for (let round = 0; round < 3000; round++) {
    const nodes = ['n0', 'n1', 'n2', 'n3', 'n4', 'n5'].slice(0, 5 + Math.floor(random() * 2));
    const pick = () => nodes[Math.floor(random() * nodes.length)];
    // 複数の入口が同じ部品（n1）へ合流する形、自己ループ・輪・近道・止める手順・分岐・終了を含む。
    // 4 回に 1 回は、先に入口になる n2 を、n4 の流れが途中で必ず通る形から始める。
    const list: BruteStep[] =
      random() < 0.25
        ? plain([
            ['n2', 'n3'],
            ['n4', 'n2'],
            ['n2', 'n3'],
            ['n0', 'n4'],
            ['n4', 'n0'],
          ]).map((s) => ({ ...s, id: `p${s.id}` }))
        : [];
    const count = 3 + Math.floor(random() * 6);
    for (let i = 0; i < count; i++) {
      const decisions = list.filter((s) => s.decision);
      const step: BruteStep = {
        id: `s${i}`,
        source: pick(),
        target: random() < 0.3 ? 'n1' : pick(),
        allow: random() > 0.1,
      };
      if (decisions.length && random() < 0.4) {
        step.branch = decisions[Math.floor(random() * decisions.length)].id;
        step.outcome = random() < 0.5 ? 'a' : 'b';
      }
      if (decisions.length < 3 && random() < 0.2) step.decision = true;
      else if (random() < 0.08) step.terminal = true;
      list.push(step);
    }
    const { entries, actual } = compareWithBrute(list);
    if (entries.length > 1) multi++;
    // 別の流れの入口が、ある流れの途中で止まる部品になる形。
    if (
      [...actual.impacts].some(([id, v]) => entries.includes(id) && v.flows.some((f) => f !== id))
    )
      crossing++;
    if (entries.filter((e) => list.some((l) => l.source === e && l.target === 'n1')).length > 1)
      merged++;
    if (list.some((s) => s.branch)) branched++;
  }
  // 生成した図に、入口が複数の図、入口が同じ部品へ合流する図、分岐のある図が十分に含まれている。
  assert.ok(multi > 300, String(multi));
  assert.ok(merged > 100, String(merged));
  assert.ok(branched > 500, String(branched));
  assert.ok(crossing > 150, String(crossing));
});

test('入口は向きのある手順で補い、自分への手順は帰着にしない（総当たりとも一致）', () => {
  // u→api、api→u、api→store、monitor→store：monitor から着かない u も入口として残す。
  const two = compareWithBrute(
    plain([
      ['u', 'api'],
      ['api', 'u'],
      ['api', 'store'],
      ['monitor', 'store'],
    ]),
  );
  assert.deepEqual(two.entries, ['u', 'monitor']);
  assert.deepEqual(two.actual.impacts.get('api'), { impact: 'stop', flows: ['u'] });
  assert.deepEqual(two.actual.impacts.get('store'), { impact: 'stop', flows: ['monitor'] });
  // u→u、u→a、a→z：自分への手順で入口へ戻ったとはみなさず、a と z は全体停止。
  const self = compareWithBrute(
    plain([
      ['u', 'u'],
      ['u', 'a'],
      ['a', 'z'],
    ]),
  );
  assert.deepEqual(self.entries, ['u']);
  assert.deepEqual(sortImpacts(self.actual.impacts), [
    ['a', 'stop', ['u']],
    ['z', 'stop', ['u']],
  ]);
  // 分岐が 5 つ続く図（32 通り）も、総当たりと一致する。
  const many: BruteStep[] = [{ id: 'start', source: 'u', target: 'api', allow: true }];
  for (let k = 0; k < 5; k++)
    many.push(
      { id: `d${k}`, source: 'api', target: 'db', allow: true, decision: true },
      { id: `a${k}`, source: 'db', target: 'api', allow: true, branch: `d${k}`, outcome: 'a' },
      { id: `b${k}`, source: 'db', target: 'cache', allow: true, branch: `d${k}`, outcome: 'b' },
    );
  many.push({ id: 'end', source: 'api', target: 'u', allow: true });
  compareWithBrute(many, '分岐が 5 つ続く図');
});

test('分岐が多すぎる図は、一部の列だけで判定せず、時間をかけずに判断できないとする', () => {
  const report = (decisions: number) => {
    const list: BruteStep[] = [{ id: 'start', source: 'u', target: 'api', allow: true }];
    for (let k = 0; k < decisions; k++)
      list.push(
        { id: `d${k}`, source: 'api', target: 'db', allow: true, decision: true },
        { id: `a${k}`, source: 'db', target: 'api', allow: true, branch: `d${k}`, outcome: 'a' },
        { id: `b${k}`, source: 'db', target: 'api', allow: true, branch: `d${k}`, outcome: 'b' },
      );
    list.push({ id: 'end', source: 'api', target: 'u', allow: true });
    const started = performance.now();
    const points = agreementSinglePoints(chapterOf(list));
    return { points, time: performance.now() - started };
  };
  // 30 の判定（2^30 通り）は上限で止め、判断できないとする。
  const many = report(30);
  assert.match(many.points.unknown ?? '', /分岐が多すぎる/);
  assert.equal(many.points.marks.size, 0);
  assert.ok(many.time < 2000, `${many.time}ms`);
  // 上限以内（2^9 = 512 通り）は、すべての列で判定する。
  const within = report(9);
  assert.equal(within.points.unknown, undefined);
  assert.equal(within.points.marks.get('db'), 'stop');
  assert.ok(within.time < 2000, `${within.time}ms`);
  const over = report(10);
  assert.match(over.points.unknown ?? '', /512 通りを超える/);
});

test('長い流れ（手順 2000 程度）と分岐の多い図でも、固まらず、落ちずに判定するか判断できないとする', (t) => {
  // 判定と同じく、経路の部品を Set に集める計算を、決まった量だけ行う。
  const ids = Array.from({ length: 1000 }, (_, i) => `c${i}`);
  // 実時間は、判定の間だけ隣の処理が混むと、前後の基準が変わらないまま延びて比が跳ねる。
  // CPU の順番待ちを含まない CPU 時間で測る。
  const cpuTime = () => {
    const { user, system } = process.cpuUsage();
    return (user + system) / 1000;
  };
  const measure = () => {
    const started = cpuTime();
    for (let i = 0; i < 2000; i++) {
      const parts = new Set<string>();
      for (const id of ids) parts.add(id);
    }
    return cpuTime() - started;
  };
  // 重い判定の直後は、その後始末で 1 回目が遅くなる。中央値を使い、基準が延びて遅さを見逃すのを防ぐ。
  const reference = () => Array.from({ length: 7 }, measure).sort((a, b) => a - b)[3];
  // 初回の最適化の時間を基準に含めない。
  reference();
  let before = reference();
  let heaviest = 0;
  const timed = (list: BruteStep[]) => {
    const started = cpuTime();
    const points = agreementSinglePoints(chapterOf(list));
    const time = cpuTime() - started;
    // ミリ秒の上限は、CI の機械の遅さだけで超える。直前と直後の決まった計算と比べ、その場の速さを打ち消す。
    const after = reference();
    const ratio = time / ((before + after) / 2);
    const summary = `CPU 時間 ${time.toFixed()}ms、基準 ${before.toFixed()}・${after.toFixed()}ms、比 ${ratio.toFixed(1)}`;
    if (ratio > heaviest) {
      heaviest = ratio;
      t.diagnostic(`これまでで最も重い判定: ${summary}`);
    }
    // 最も重い判定で普段は 50 前後。たどる量や 1 手順の重さが 4 倍ほどになれば落ちる。
    assert.ok(ratio < 110, summary);
    before = after;
    return points;
  };
  // 200 部品を 10 周してから終点へ着く 2001 手順の一本道は、最後の部品と終点が全体停止。
  const chain: BruteStep[] = [{ id: 'start', source: 'u', target: 'c0', allow: true }];
  for (let i = 1; i < 2000; i++)
    chain.push({ id: `s${i}`, source: `c${(i - 1) % 200}`, target: `c${i % 200}`, allow: true });
  chain.push({ id: 'end', source: 'c199', target: 'z', allow: true });
  const long = timed(chain);
  assert.equal(long.unknown, undefined);
  assert.equal(long.marks.get('z'), 'stop');
  // 1 つの部品から 650 の終点へ分かれる 1951 手順の流れも、すべての終点で判定する。
  const hub: BruteStep[] = [{ id: 'start', source: 'u', target: 'api', allow: true }];
  for (let k = 0; k < 650; k++)
    hub.push(
      { id: `p${k}`, source: 'api', target: 'db', allow: true },
      { id: `q${k}`, source: 'db', target: 'api', allow: true },
      { id: `r${k}`, source: 'api', target: `s${k}`, allow: true },
    );
  const many = timed(hub);
  assert.equal(many.marks.get('api'), 'stop');
  assert.equal(many.marks.get('s0'), 'partial');
  // 終了の分岐が 500 続く 1501 手順の図（501 通り）は、上限以内なのですべての列で判定する。
  const deep = (count: number) => {
    const list: BruteStep[] = [{ id: 'start', source: 'u', target: 'c0', allow: true }];
    for (let k = 0; k < count; k++)
      list.push(
        { id: `d${k}`, source: `c${k}`, target: `x${k}`, allow: true, decision: true },
        {
          id: `t${k}`,
          source: `x${k}`,
          target: 'u',
          allow: true,
          branch: `d${k}`,
          outcome: 'b',
          terminal: true,
        },
        {
          id: `a${k}`,
          source: `x${k}`,
          target: `c${k + 1}`,
          allow: true,
          branch: `d${k}`,
          outcome: 'a',
        },
      );
    return list;
  };
  const within = timed(deep(500));
  assert.equal(within.unknown, undefined);
  assert.equal(within.marks.get('c0'), 'stop');
  // 判定が 2000 近く続く図も、展開を手元の一覧で行うので落ちず、上限で判断できないとする。
  assert.match(timed(deep(666)).unknown ?? '', /512 通りを超える/);
  // 512 通りの列それぞれが 2000 手順近くあり、終点も多い図は、たどる量の上限で判断できないとする。
  const wide: BruteStep[] = [{ id: 'start', source: 'u', target: 'c0', allow: true }];
  for (let k = 0; k < 9; k++)
    wide.push(
      { id: `d${k}`, source: 'c0', target: 'c0x', allow: true, decision: true },
      { id: `a${k}`, source: 'c0x', target: 'c0', allow: true, branch: `d${k}`, outcome: 'a' },
      { id: `b${k}`, source: 'c0x', target: 'c0', allow: true, branch: `d${k}`, outcome: 'b' },
    );
  for (let k = 0; k < 1000; k++)
    wide.push(
      { id: `p${k}`, source: `c${k}`, target: `c${k + 1}`, allow: true },
      { id: `r${k}`, source: `c${k + 1}`, target: `z${k}`, allow: true },
    );
  const large = timed(wide);
  assert.match(large.unknown ?? '', /図が大きすぎる/);
  assert.equal(large.marks.size, 0);
  // 判定 8 個（256 通り）と、入口から続く 500 組の往復は、入口が 1 つなら判定する。
  const decisions = Array.from({ length: 8 }, (_, k): BruteStep[] => [
    { id: `d${k}`, source: 'api', target: 'chk', allow: true, decision: true },
    { id: `a${k}`, source: 'chk', target: 'api', allow: true, branch: `d${k}`, outcome: 'a' },
    { id: `b${k}`, source: 'chk', target: 'api', allow: true, branch: `d${k}`, outcome: 'b' },
  ]).flat();
  const single = timed([
    { id: 'in', source: 'u', target: 'api', allow: true },
    ...decisions,
    ...Array.from({ length: 500 }, (_, k): BruteStep[] => [
      { id: `p${k}`, source: 'api', target: `db${k}`, allow: true },
      { id: `q${k}`, source: `db${k}`, target: 'api', allow: true },
    ]).flat(),
    { id: 'end', source: 'api', target: 'z', allow: true },
  ]);
  assert.equal(single.unknown, undefined);
  assert.equal(single.marks.get('api'), 'stop');
  // 別々の往復は 1 組ごとに入口が増える。100 組（約 208 手順の列）は判定し、500 組は上限で打ち切る。
  const roundTrips = (count: number) => [
    ...decisions,
    ...Array.from({ length: count }, (_, k): BruteStep[] => [
      { id: `p${k}`, source: `x${k}`, target: `y${k}`, allow: true },
      { id: `q${k}`, source: `y${k}`, target: `x${k}`, allow: true },
    ]).flat(),
  ];
  const practical = timed(roundTrips(100));
  assert.equal(practical.unknown, undefined);
  assert.equal(practical.checked, 101);
  assert.equal(practical.marks.get('y99'), 'stop');
  const crowded = timed(roundTrips(500));
  assert.match(crowded.unknown ?? '', /図が大きすぎる/);
  assert.equal(crowded.marks.size, 0);
  // 上限は一部の列だけで判定しないためのもので、上限を下げると同じ判断できないになる。
  assert.equal(stepFlowImpacts(agreementStepFlows(chapterOf(hub)), 10).tooLarge, true);
});

test('画面で求めた章の判定を渡すと、点検の結果は同じ判定から作り、もう一度判定しない', () => {
  const agreement = parseDSL(readFileSync('tests/fixtures/agreement-shared-entry.infra', 'utf8'))
    .diagram!.agreement!;
  const chapter = agreement.flows[0].chapters[0];
  const label = (id: string) => agreement.components.find((c) => c.id === id)?.label ?? id;
  const points = agreementSinglePoints(chapter, label);
  assert.deepEqual(
    inspectAgreement(agreement, chapter.id, points),
    inspectAgreement(agreement, chapter.id),
  );
  // 渡した判定を使うことを、目印の判定で確かめる。
  const marked = inspectAgreement(agreement, chapter.id, {
    marks: new Map(),
    checked: 0,
    unreached: [],
    unknown: '架空の理由',
  });
  assert.equal(marked.results[0].note, '架空の理由');
});

test('別の入口から同じ部品へ着く手順は、帰着とみなさず、どちらの流れも判定する', () => {
  const result = stepFlowImpacts({
    entries: ['u', 'v'],
    routes: [
      steps([
        ['u', 'api'],
        ['v', 'api'],
        ['api', 'db'],
      ]),
    ],
  });
  assert.deepEqual(result.flows, ['u', 'v']);
  assert.deepEqual(result.unreached, []);
  assert.deepEqual(result.impacts.get('api'), { impact: 'stop', flows: ['u', 'v'] });
  assert.deepEqual(result.impacts.get('db'), { impact: 'stop', flows: ['u', 'v'] });
  const input = 'tests/fixtures/agreement-shared-entry.infra';
  const note = '▲止まると全体停止（利用者の流れ、本人確認の流れ）：注文 API、注文データ';
  const report = inspectAgreement(parseDSL(readFileSync(input, 'utf8')).diagram!.agreement!);
  assert.equal(report.results[0].note, note);
  assert.equal(report.flows, 2);
  assert.match(inspectionScopeLine(report), /／点検した流れ 2 本／/);
  const cli = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'inspect', input], {
    encoding: 'utf8',
  });
  assert.equal(cli.status, 2, cli.stderr);
  assert.ok(cli.stdout.includes(note), cli.stdout);
});

test('別の流れの入口でも、ある流れの途中で通るなら、その流れでは止まる部品として数える', () => {
  // 注文 API は先に入口になるが、本人確認の流れが注文データへ届く唯一の経路の途中にもある。
  const result = stepFlowImpacts({
    entries: ['api', 'identity'],
    routes: [
      steps([
        ['api', 'database'],
        ['identity', 'api'],
        ['api', 'database'],
        ['customer', 'identity'],
        ['identity', 'customer'],
      ]),
    ],
  });
  assert.deepEqual(result.flows, ['api', 'identity']);
  assert.deepEqual(result.impacts.get('api'), { impact: 'stop', flows: ['identity'] });
  assert.deepEqual(result.impacts.get('database'), { impact: 'stop', flows: ['api', 'identity'] });
  const input = 'tests/fixtures/agreement-entry-crossing.infra';
  const note =
    '▲止まると全体停止（注文 APIの流れ、本人確認の流れ）：注文データ／▲止まると全体停止（本人確認の流れ）：注文 API';
  const report = inspectAgreement(parseDSL(readFileSync(input, 'utf8')).diagram!.agreement!);
  assert.equal(report.results[0].note, note);
  const cli = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'inspect', input], {
    encoding: 'utf8',
  });
  assert.equal(cli.status, 2, cli.stderr);
  assert.ok(cli.stdout.includes(note), cli.stdout);
});

test('終点までたどれない入口は消さず、判断できないとして理由を添える', () => {
  const parsed = parseDSL(readFileSync('examples/agreement-order.infra', 'utf8'));
  const agreement = structuredClone(parsed.diagram!.agreement!);
  const chapter = agreement.flows[0].chapters[0];
  const base = chapter.steps.find((s) => s.perspective === 'network')!;
  const step = (id: string, source: string, target: string) => ({ ...base, id, source, target });
  // 利用者の流れは API と注文データの間を行き来するだけで、終点に着かない。
  chapter.steps = [
    step('s1', 'customer', 'api'),
    step('s2', 'api', 'database'),
    step('s3', 'database', 'api'),
    step('s4', 'identity', 'files'),
  ];
  const points = agreementSinglePoints(chapter);
  assert.deepEqual(points.unreached, ['customer']);
  assert.equal(points.checked, 1);
  const report = inspectAgreement(agreement, chapter.id);
  assert.deepEqual(
    report.results.map((r) => [r.status, r.note]),
    [
      ['fail', '▲止まると全体停止（本人確認の流れ）：注文書'],
      ['unknown', '利用者の流れ：この流れの終点をたどれない'],
    ],
  );
  // どの流れも終点までたどれなければ、項目そのものを判断できないにする。
  chapter.steps = chapter.steps.slice(0, 3);
  const only = inspectAgreement(agreement, chapter.id);
  assert.deepEqual(
    only.results.map((r) => [r.status, r.note]),
    [['unknown', '利用者の流れ：この流れの終点をたどれない']],
  );
  assert.equal(inspectionExitCode(only), 3);
  // 自分への手順だけの章は入口がなく、点検した流れ 0 本の問題なし。
  chapter.steps = [step('s1', 'api', 'api')];
  const self = inspectAgreement(agreement, chapter.id);
  assert.equal(self.results[0].status, 'pass');
  assert.match(inspectionScopeLine(self), /点検した流れ 0 本/);
});
