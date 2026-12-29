import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { addBoardNode, connectBoardNodes, emptyAWSBoard } from '../src/core/aws-board.js';
import { boardFailure } from '../src/core/aws-board-failure.js';
import { agreementRedundancies } from '../src/core/agreement-redundancy.js';
import { agreementSinglePoints } from '../src/core/inspection.js';
import { parseDSL } from '../src/core/parser.js';
import {
  agreementStopTable,
  boardStopTable,
  stopTableHTML,
  stopTableSummary,
  type StopTable,
} from '../src/core/stop-table.js';

const board = (
  nodes: Parameters<typeof addBoardNode> extends [unknown, ...infer R] ? R[] : never,
  lines: [string, string][],
) => {
  let b = emptyAWSBoard();
  for (const node of nodes) b = addBoardNode(b, ...node);
  for (const [from, to] of lines) b = connectBoardNodes(b, from, to);
  return b;
};
const brief = (table: StopTable) =>
  table.rows.map((r) => [r.ids.join('+'), r.outcome ?? 'unknown', r.flows.length]);

test('AWS 構成図の部品を、止まったときの影響の大きい順に並べる', () => {
  const b = board(
    [
      ['user', 'external', 'both'],
      ['alb', 'public', 'both'],
      ['ecs', 'application', 'a'],
      ['ecs', 'application', 'c'],
      ['rds', 'data', 'both'],
      ['s3', 'service', 'both'],
      ['s3', 'service', 'both'],
    ],
    [
      ['user1', 'alb1'],
      ['alb1', 'ecs1'],
      ['alb1', 'ecs2'],
      ['ecs1', 'rds1'],
      ['ecs2', 'rds1'],
      ['ecs1', 's31'],
    ],
  );
  const table = boardStopTable(b);
  assert.deepEqual(brief(table), [
    ['alb1', 'stop', 2],
    ['ecs1', 'degraded', 1],
    ['rds1', 'degraded', 1],
    ['s31', 'degraded', 1],
    ['ecs2', 'ok', 0],
    ['s32', 'unknown', 0],
  ]);
  // 「止まったら」で部品を選んだ結果と同じにする。
  for (const row of table.rows)
    if (row.outcome) assert.equal(boardFailure(b, `node:${row.ids[0]}`).outcome, row.outcome);
  assert.match(table.rows[1].flows[0], /→ S3$/);
  assert.match(table.rows[0].note!, /残りの AZ で続く/);
  assert.match(table.rows.at(-1)!.note!, /出てこない/);
  assert.equal(
    stopTableSummary(table),
    '止まる 1・機能を落として続く 3・問題なく続く 1・判断できない 1',
  );
  assert.equal(table.entries.length, 1);
});

test('利用者がない構成図では、どの部品も判断できないとする', () => {
  const table = boardStopTable(
    board(
      [
        ['alb', 'public', 'both'],
        ['ecs', 'application', 'a'],
      ],
      [['alb1', 'ecs1']],
    ),
  );
  assert.deepEqual(brief(table), [
    ['alb1', 'unknown', 0],
    ['ecs1', 'unknown', 0],
  ]);
  assert.match(
    stopTableHTML(table, (t) => t),
    /利用者が図にない/,
  );
  assert.equal(
    stopTableHTML(boardStopTable(emptyAWSBoard()), (t) => t),
    '',
  );
});

const agreementTable = (steps: [string, string, string?][], extra: string[] = []) => {
  const ids = [...new Set([...steps.flatMap(([a, b]) => [a, b]), ...extra])];
  const { diagram, diagnostics } = parseDSL(`diagram "試し" {
  agreement {
${ids.map((id) => `component ${id} "${id}" role="役割"`).join('\n')}
flow f "流れ" {
chapter c "章" components=[${ids.join(',')}] {
${steps.map(([a, b, intent = 'allow'], i) => `step s${i} ${a} -> ${b} perspective=network action="送る" description="送ります。" intent=${intent}`).join('\n')}
}}}}`);
  assert.deepEqual(diagnostics, []);
  const chapter = diagram!.agreement!.flows[0].chapters[0];
  return agreementStopTable(
    chapter,
    diagram!.agreement!.components,
    agreementSinglePoints(chapter),
  );
};

test('合意用の図では、流れごとの結果を合わせ、いちばん重い結果で並べる', () => {
  const table = agreementTable(
    [
      ['admin', 'console'],
      ['console', 'store'],
      ['user', 'api'],
      ['api', 'store'],
      ['api', 'mail'],
      ['user', 'secret', 'block'],
    ],
    ['spare'],
  );
  assert.deepEqual(brief(table), [
    ['store', 'stop', 2],
    ['console', 'stop', 1],
    ['api', 'stop', 1],
    ['mail', 'degraded', 1],
    ['secret', 'unknown', 0],
    ['spare', 'unknown', 0],
  ]);
  assert.deepEqual(table.rows[0].flows, [
    'adminの流れ（止まる）',
    'userの流れ（機能を落として続く）',
  ]);
  assert.deepEqual(table.entries, ['admin', 'user']);
});

test('終点をたどれない流れの部品は、問題なしに数えない', () => {
  // a と b だけで回り続ける流れには終点がない。
  const table = agreementTable([
    ['x', 'a'],
    ['a', 'b'],
    ['b', 'a'],
  ]);
  assert.ok(table.rows.length > 0);
  assert.ok(table.rows.every((r) => r.outcome !== 'ok'));
  assert.ok(table.rows.filter((r) => !r.outcome).every((r) => r.note));
});

test('1 台あれば動く組は問題なく続くとし、まとめた図では 1 行にする', () => {
  const { agreement } = parseDSL(
    readFileSync('examples/agreement-redundant.infra', 'utf8'),
  ).diagram!;
  const chapter = agreement!.flows[0].chapters[0];
  const groups = agreementRedundancies(chapter, agreement!.components);
  const points = agreementSinglePoints(chapter, (id) => id, groups);
  const table = (merged: typeof groups) =>
    agreementStopTable(chapter, agreement!.components, points, groups, merged);
  const rows = (merged: typeof groups) =>
    table(merged)
      .rows.filter((r) => r.outcome === 'ok')
      .map((r) => r.label);
  assert.deepEqual(rows([]), ['予約 API A', '予約 API B']);
  assert.deepEqual(rows(groups), ['予約 API A・B']);
  assert.match(
    table(groups).rows.find((r) => r.outcome === 'ok')!.note!,
    /^2 台のうち 1 台あれば動く$/,
  );
});
