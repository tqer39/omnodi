import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDSL } from '../src/core/parser.js';
import {
  agreementParticipants,
  agreementSpacingViolations,
  agreementLineKey,
  factText,
  layoutAgreement,
  routeAgreement,
  agreementTextLines,
  agreementHeading,
  trustLabel,
  agreementStepBadgeWidth,
  simpleFactLabels,
  agreementReachableBadgeWidth,
} from '../src/core/agreement-view.js';
import { agreementPlayback } from '../src/core/agreement-playback.js';
import { agreementPerspectives } from '../src/core/model.js';
import type { Agreement } from '../src/core/model.js';

import type { AgreementMap, AgreementLine, AgreementNode } from '../src/core/agreement-view.js';

function attached(line: AgreementLine, node: AgreementNode, start = false): void {
  const p = start ? line.points[0] : line.points.at(-1)!,
    q = start ? line.points[1] : line.points.at(-2)!;
  const side =
    (Math.abs(p.x - node.x) < 1e-6 && q.x < p.x) ||
    (Math.abs(p.x - node.x - node.width) < 1e-6 && q.x > p.x);
  const vertical =
    (Math.abs(p.y - node.y) < 1e-6 && q.y < p.y) ||
    (Math.abs(p.y - node.y - node.height) < 1e-6 && q.y > p.y);
  assert.ok(side || vertical, '枠の外側から接続する');
  if (side) assert.ok(p.y >= node.y + 7 && p.y <= node.y + node.height - 7, '丸角を避ける');
  else assert.ok(p.x >= node.x + 7 && p.x <= node.x + node.width - 7, '丸角を避ける');
}
function stoppedToward(
  map: AgreementMap,
  line: AgreementLine,
  source: string,
  target: string,
): void {
  const a = map.nodes.find((n) => n.component.id === source)!,
    b = map.nodes.find((n) => n.component.id === target)!;
  const dx = b.x + b.width / 2 - a.x - a.width / 2,
    dy = b.y + b.height / 2 - a.y - a.height / 2;
  assert.ok(
    (line.endX - a.x - a.width / 2) * dx + (line.endY - a.y - a.height / 2) * dy > 0,
    '相手がある側の境界で止める',
  );
  const group = map.groups.find((g) => g.id === a.group),
    other = map.groups.find((g) => g.id === b.group);
  if (!line.boundarySide) {
    assert.ok(
      !group || !other || group.id === other.id || group.undecided || other.undecided,
      '既知の異なる区画では境界で止める',
    );
    return;
  }
  assert.ok(line.boundary && group);
  if (line.boundarySide === 'left') assert.equal(line.endX, group.x);
  if (line.boundarySide === 'right') assert.equal(line.endX, group.x + group.width);
  if (line.boundarySide === 'top') assert.equal(line.endY, group.y);
  if (line.boundarySide === 'bottom') assert.equal(line.endY, group.y + group.height);
  const before = line.points.at(-2)!;
  if (line.boundarySide === 'left' || line.boundarySide === 'right') {
    assert.equal(before.y, line.endY);
    assert.ok(line.boundarySide === 'left' ? before.x > line.endX : before.x < line.endX);
  } else {
    assert.equal(before.x, line.endX);
    assert.ok(line.boundarySide === 'top' ? before.y > line.endY : before.y < line.endY);
  }
}

const agreement = parseDSL(readFileSync('examples/agreement-order.infra', 'utf8')).diagram!
  .agreement!;
const chapter = agreement.flows[0].chapters[0];

for (const fixture of [
  'network-12-chain',
  'self-column',
  'network-9-return',
  'network-3-return',
  'boundary-stops',
  'boundary-long-stops',
])
  for (const compact of [false, true])
    test(`異なる主線と自分の経路を逆走して重ねない: ${fixture} / ${compact}`, () => {
      const data = parseDSL(
        readFileSync(`tests/fixtures/agreement-review/${fixture}.infra`, 'utf8'),
      ).diagram!.agreement!;
      const chapter = data.flows[0].chapters[0];
      const map = layoutAgreement(data, chapter, chapter.steps[0].perspective, compact);
      assert.deepEqual(agreementSpacingViolations(map), []);
      const lines = [
        ...new Map(
          map.steps.map((step, i) => {
            const line = routeAgreement(map, step, i);
            return [agreementLineKey(step), line];
          }),
        ).values(),
      ];
      const segments = lines.flatMap((line, owner) =>
        line.points.slice(1).map((b, i) => ({ a: line.points[i], b, owner })),
      );
      for (const [i, a] of segments.entries())
        for (const b of segments.slice(i + 1)) {
          const dx = a.b.x - a.a.x,
            dy = a.b.y - a.a.y,
            length = Math.hypot(dx, dy);
          if (!length) continue;
          const cross = (p: { x: number; y: number }) =>
            Math.abs(dx * (p.y - a.a.y) - dy * (p.x - a.a.x)) / length;
          if (cross(b.a) > 1e-6 || cross(b.b) > 1e-6) continue;
          const project = (p: { x: number; y: number }) =>
            ((p.x - a.a.x) * dx + (p.y - a.a.y) * dy) / length;
          const overlap =
            Math.min(length, Math.max(project(b.a), project(b.b))) -
            Math.max(0, Math.min(project(b.a), project(b.b)));
          assert.ok(overlap <= 1e-6, `主線 ${a.owner}/${b.owner} が ${overlap}px 重複`);
        }
    });

test('自己ループの帰着を次の部品への縦の軸から分ける', () => {
  const data = structuredClone(agreement),
    c = data.flows[0].chapters[0];
  data.components = ['root', 'a', 'b'].map((id) => ({
    id,
    label: `受付${id}`,
    role: '受付',
    facts: [],
  }));
  c.components = data.components.map((n) => n.id);
  const pairs = [
    ['root', 'a'],
    ['root', 'b'],
    ['a', 'root'],
    ['a', 'a'],
    ['a', 'b'],
  ];
  c.steps = pairs.map(([source, target], i) => ({
    ...c.steps[0],
    id: `s${i}`,
    source,
    target,
    perspective: 'process',
    facts: [],
  }));
  const map = layoutAgreement(data, c, 'process');
  const self = routeAgreement(map, map.steps[3], 3),
    next = routeAgreement(map, map.steps[4], 4);
  assert.notDeepEqual([self.endX, self.endY], [next.endX, next.endY]);
  assert.deepEqual(agreementSpacingViolations(map), []);
});

test('間隔不足なら重なりを許さず専用通路に広げる', () => {
  const data = parseDSL(readFileSync('tests/fixtures/agreement-review/self-column.infra', 'utf8'))
    .diagram!.agreement!;
  const map = layoutAgreement(data, data.flows[0].chapters[0], 'process');
  assert.ok(map.corridors);
  assert.equal('allowSharedSegments' in map, false);
  assert.deepEqual(agreementSpacingViolations(map), []);
});

test('システムの区分でも権限であることを平易な項目名に残す', () => {
  assert.equal(simpleFactLabels.authenticationKind, '本人確認とシステムの操作権限の区分');
});

test('入れ子・終了・関係しない判定でも到達する番号の全接頭辞を収める', () => {
  const base = chapter.steps[0];
  const steps = [
    { ...base, id: 'unrelated', decision: '別の確認', outcomes: ['x', 'y'] },
    { ...base, id: 'root', decision: '進めるか', outcomes: ['go', 'stop'] },
    {
      ...base,
      id: 'nested',
      branch: 'root',
      outcome: 'go',
      decision: '次の確認',
      outcomes: ['x', 'y'],
    },
    { ...base, id: 'selected', branch: 'nested', outcome: 'x' },
    { ...base, id: 'end', branch: 'nested', outcome: 'y', terminal: true },
    { ...base, id: 'other', branch: 'root', outcome: 'stop' },
    { ...base, id: 'tail' },
  ];
  const indexes = [1, 3, 5, 6];
  let expected = Math.max(
    agreementStepBadgeWidth(indexes),
    ...indexes.map((i) => agreementStepBadgeWidth([i])),
  );
  for (const unrelated of ['x', 'y'])
    for (const root of ['go', 'stop'])
      for (const nested of ['x', 'y']) {
        const route = agreementPlayback(steps, { unrelated, root, nested });
        for (let end = 0; end <= route.length; end++) {
          const shown = indexes.filter((i) => route.slice(0, end).includes(i + 1));
          expected = Math.max(expected, agreementStepBadgeWidth(shown));
        }
      }
  assert.equal(agreementReachableBadgeWidth(steps, indexes), expected);
  assert.equal(agreementStepBadgeWidth([]), 22);
  assert.ok(agreementStepBadgeWidth([2, 4, 6]) > agreementStepBadgeWidth([2, 3, 4, 5, 6]));
});

for (const delayed of [false, true])
  test(`多数の判定でも選択履歴を列挙せず札幅を求める: ${delayed ? '後で参照' : '直後に参照'}`, () => {
    const base = chapter.steps[0];
    const decisions = Array.from({ length: 24 }, (_, i) => ({
      ...base,
      id: `decision${i}`,
      decision: '確認',
      outcomes: ['a', 'b'],
    }));
    const branches = decisions.map((decision, i) => [
      { ...base, id: `a${i}`, branch: decision.id, outcome: 'a' },
      { ...base, id: `b${i}`, branch: decision.id, outcome: 'b' },
    ]);
    const steps = delayed
      ? [...decisions, ...branches.flat()]
      : decisions.flatMap((decision, i) => [decision, ...branches[i]]);
    const indexes = steps.flatMap((step, i) => (step.outcome === 'a' ? [i] : []));
    const start = performance.now();
    const width = agreementReachableBadgeWidth(steps, indexes);
    assert.ok(width >= agreementStepBadgeWidth(indexes));
    assert.ok(performance.now() - start < 1000);
  });

test('五行以上の列で仮の部品へ入り複数に分岐しても、側面の仮印で接続点を塞がない', () => {
  const data = structuredClone(agreement),
    c = data.flows[0].chapters[0];
  data.components = Array.from({ length: 12 }, (_, i) => ({
    id: `c${i}`,
    label: `部品 ${i + 1}`,
    role: '受付',
    facts: [{ key: 'product', state: 'tentative', value: '架空の候補' }],
  }));
  c.components = data.components.map((n) => n.id);
  const pairs = [
    ...Array.from({ length: 7 }, (_, i) => [0, i + 1]),
    [1, 8],
    [1, 9],
    [2, 10],
    [2, 11],
    [3, 9],
  ];
  c.steps = pairs.map(([source, target], i) => ({
    ...c.steps[0],
    id: `dense${i}`,
    source: `c${source}`,
    target: `c${target}`,
    perspective: 'process',
    facts: [],
  }));
  const map = layoutAgreement(data, c, 'process');
  const middle = map.nodes.find((n) => n.component.id === 'c1')!;
  assert.equal(middle.badgeSide, map.corridors ? 'top' : 'left');
  assert.deepEqual(agreementSpacingViolations(map), []);
  assert.ok(new Set(map.nodes.map((n) => n.x)).size >= 2);
  for (const [i, step] of map.steps.entries()) {
    const line = routeAgreement(map, step, i);
    const target = map.nodes.find((n) => n.component.id === step.target)!;
    const end = line.points.at(-1)!,
      before = line.points.at(-2)!;
    if (end.x === target.x || end.x === target.x + target.width)
      assert.notEqual(before.x, end.x, `辺に沿って入る線: ${step.id}`);
  }
});

test('仮印のある部品へ三本入っても丸角を避けて矢印を十px以上離す', () => {
  const data = structuredClone(agreement),
    c = data.flows[0].chapters[0];
  const ids = ['a', 'b', 'c', 'target', 'u1', 'u2', 'u3', 'u4', 'v1', 'v2'];
  data.components = ids.map((id) => ({
    id,
    label: `受付${id}`,
    role: '受付',
    facts: id === 'target' ? [{ key: 'product', state: 'tentative', value: '架空の候補' }] : [],
  }));
  c.components = ids;
  const pairs = [
    ['a', 'target'],
    ['b', 'target'],
    ['c', 'target'],
    ...['u1', 'u2', 'u3', 'u4'].map((id) => ['a', id]),
    ['target', 'v1'],
    ['target', 'v2'],
  ];
  c.steps = pairs.map(([source, target], i) => ({
    ...c.steps[0],
    id: `s${i}`,
    source,
    target,
    perspective: 'process',
    facts: [],
  }));
  const map = layoutAgreement(data, c, 'process');
  const node = map.nodes.find((n) => n.component.id === 'target')!;
  const ends = map.steps.slice(0, 3).map((step, i) => routeAgreement(map, step, i).points.at(-1)!);
  map.steps.slice(0, 3).forEach((step, i) => attached(routeAgreement(map, step, i), node));
  for (const [i, end] of ends.entries())
    for (const other of ends.slice(i + 1))
      assert.ok(Math.hypot(end.x - other.x, end.y - other.y) >= 10);
});

test('互いに選べない分岐番号を予約せず、到達する接頭辞の最大幅を使う', () => {
  const data = parseDSL(readFileSync('tests/fixtures/agreement-review/branch-width.infra', 'utf8'))
    .diagram!.agreement!;
  const steps = data.flows[0].chapters[0].steps;
  const indexes = steps.flatMap((s, i) => (s.source === 'n0' && s.target === 'n2' ? [i] : []));
  assert.equal(agreementReachableBadgeWidth(steps, indexes), 109);
});

for (const fixture of ['branch-width', 'tentative-routes'])
  test(`狭い幅でも既存の分岐図を配置する: ${fixture}`, () => {
    const data = parseDSL(readFileSync(`tests/fixtures/agreement-review/${fixture}.infra`, 'utf8'))
      .diagram!.agreement!;
    const map = layoutAgreement(data, data.flows[0].chapters[0], 'process', true);
    assert.deepEqual(agreementSpacingViolations(map), []);
    for (const [i, step] of map.steps.entries())
      assert.doesNotThrow(() => routeAgreement(map, step, i));
  });

for (const perspective of ['network', 'security'] as const)
  test(`狭い幅の再配置でも区画見出しと部品を図内に保つ: ${perspective}`, () => {
    const data = parseDSL(
      readFileSync('tests/fixtures/agreement-review/tentative-routes.infra', 'utf8'),
    ).diagram!.agreement!;
    const chapter = data.flows[0].chapters[0];
    chapter.steps.forEach((step) => {
      step.perspective = perspective;
    });
    data.components.forEach((component, i) =>
      component.facts.push(
        { key: 'zone', state: 'confirmed', value: i < 2 ? '入口' : '保管先' },
        { key: 'trustLevel', state: 'confirmed', value: i < 2 ? 'internal' : 'external' },
      ),
    );
    const map = layoutAgreement(data, chapter, perspective, true);
    for (const [i, step] of map.steps.entries())
      assert.doesNotThrow(() => routeAgreement(map, step, i));
    for (const node of map.nodes) {
      const group = map.groups.find((g) => g.id === node.group)!;
      assert.ok(node.y > group.y + 38);
      assert.ok(node.y + node.height <= group.y + group.height);
      assert.ok(group.y + group.height <= map.height);
    }
  });

test('密な六部品の主線は必要な余白を足し、14px と固定間隔を保つ', () => {
  const data = structuredClone(agreement),
    c = data.flows[0].chapters[0];
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  data.components = ids.map((id, i) => ({
    id,
    label: `受付${i + 1}`,
    role: '窓口',
    facts: [
      { key: 'trustLevel', state: 'undecided' },
      { key: 'product', state: 'tentative', value: '架空の候補' },
    ],
  }));
  c.components = ids;
  const pairs = [
    'a b',
    'b c',
    'c d',
    'd a',
    'a b',
    'b e',
    'c a',
    'b c',
    'e f',
    'b c',
    'c a',
    'b c',
    'c a',
    'f b',
    'b c',
    'd e',
    'a b',
    'a b',
    'e f',
    'b c',
    'f a',
    'b c',
    'e f',
    'b c',
    'd a',
    'a b',
    'b c',
    'e f',
    'b c',
    'f b',
    'e f',
    'b c',
  ];
  c.steps = pairs.map((pair, i) => ({
    ...c.steps[0],
    id: `s${i}`,
    source: pair.split(' ')[0],
    target: pair.split(' ')[1],
    perspective: 'security',
    facts: [{ key: 'permissionScope', state: 'tentative', value: '資料を読む操作' }],
  }));
  const map = layoutAgreement(data, c, 'security');
  assert.deepEqual(agreementSpacingViolations(map), []);
  assert.ok(map.height > 420, '通常の余白から拡張した経路を実際に検査する');
  assert.ok(map.nodes.every((n) => n.fontSize >= 14));
  assert.deepEqual(agreementSpacingViolations(map), []);
  map.steps.forEach((step, i) => assert.doesNotThrow(() => routeAgreement(map, step, i)));
});

test('観点の部品は端点と共通部品だけで、同じ入力は同じ座標になる', () => {
  for (const perspective of agreementPerspectives) {
    const first = layoutAgreement(agreement, chapter, perspective);
    assert.deepEqual(first, layoutAgreement(agreement, chapter, perspective));
    assert.equal(first.nodes.length, agreementParticipants(agreement, chapter, perspective).length);
    assert.equal(new Set(first.nodes.map((n) => n.component.id)).size, first.nodes.length);
    for (const a of first.nodes) {
      assert.ok(
        a.x >= 0 && a.y >= 0 && a.x + a.width <= first.width && a.y + a.height <= first.height,
      );
      for (const b of first.nodes.filter((n) => n !== a))
        assert.ok(
          a.x + a.width <= b.x ||
            b.x + b.width <= a.x ||
            a.y + a.height <= b.y ||
            b.y + b.height <= a.y,
        );
    }
  }
});

test('初出の分岐先の順序を保ち、専用通路か隣へ結ぶ', () => {
  const map = layoutAgreement(agreement, chapter, 'process');
  const node = (id: string) => map.nodes.find((n) => n.component.id === id)!;
  assert.ok(
    map.nodes.findIndex((n) => n.component.id === 'database') <
      map.nodes.findIndex((n) => n.component.id === 'files'),
  );
  assert.ok(
    node('database').y < node('files').y ||
      (node('database').y === node('files').y && node('database').x < node('files').x),
  );
  if (map.corridors)
    assert.ok(
      node('files').y > node('api').y ||
        (node('files').y === node('api').y && node('files').x > node('api').x),
    );
  else assert.ok(node('files').x > node('api').x);
  assert.deepEqual(agreementSpacingViolations(map), []);
  for (const [i, step] of map.steps.slice(0, 4).entries()) {
    const line = routeAgreement(map, step, i);
    attached(line, node(step.source), true);
    attached(line, node(step.target));
    assert.deepEqual(line, routeAgreement(layoutAgreement(agreement, chapter, 'process'), step, i));
  }
});

test('仮の部品が12個ある分岐でも番号と接続点の空きを保つ', () => {
  const data = structuredClone(agreement);
  data.components = Array.from({ length: 12 }, (_, i) => ({
    id: `c${i}`,
    label: `部品 ${i + 1}`,
    role: 'API',
    facts: [{ key: 'product', state: 'tentative', value: '架空の候補' }],
  }));
  const c = data.flows[0].chapters[0];
  c.components = data.components.map((component) => component.id);
  c.steps = data.components.slice(1).map((component, i) => ({
    ...c.steps[0],
    id: `s${i}`,
    source: 'c0',
    target: component.id,
    perspective: 'process',
  }));
  const map = layoutAgreement(data, c, 'process');
  for (const [i, step] of map.steps.entries()) {
    const line = routeAgreement(map, step, i);
    attached(
      line,
      map.nodes.find((n) => n.component.id === step.source)!,
      true,
    );
    attached(
      line,
      map.nodes.find((n) => n.component.id === step.target)!,
    );
  }
  assert.deepEqual(agreementSpacingViolations(map), []);
});

test('12部品の直列でも2桁番号と通路の間隔を保つ', () => {
  const data = structuredClone(agreement),
    c = data.flows[0].chapters[0];
  data.components = Array.from({ length: 12 }, (_, i) => ({
    id: `c${i}`,
    label: `部品 ${i + 1}`,
    role: 'API',
    facts: [],
  }));
  c.components = data.components.map((component) => component.id);
  c.steps = data.components
    .slice(1)
    .map((component, i) => ({ ...c.steps[0], id: `s${i}`, source: `c${i}`, target: component.id }));
  const map = layoutAgreement(data, c, 'process');
  for (const [i, step] of map.steps.entries()) {
    const line = routeAgreement(map, step, i);
    attached(
      line,
      map.nodes.find((n) => n.component.id === step.source)!,
      true,
    );
    attached(
      line,
      map.nodes.find((n) => n.component.id === step.target)!,
    );
  }
  assert.deepEqual(agreementSpacingViolations(map), []);
});

test('12 部品の往復する分岐でも、接続点が部品の枠から外れない', () => {
  const data = structuredClone(agreement);
  data.components = Array.from({ length: 12 }, (_, i) => ({
    id: `c${i}`,
    label: `部品 ${i + 1}`,
    role: 'API',
    facts: [],
  }));
  const c = data.flows[0].chapters[0];
  c.components = data.components.map((component) => component.id);
  const forward = data.components.slice(1).map((component, i) => ({
    ...c.steps[0],
    id: `s${i}`,
    source: 'c0',
    target: component.id,
    perspective: 'process' as const,
  }));
  c.steps = [
    ...forward,
    ...forward.map((s, i) => ({ ...s, id: `return${i}`, source: s.target, target: s.source })),
  ];
  for (const compact of [false, true]) {
    const map = layoutAgreement(data, c, 'process', compact);
    for (const [i, step] of map.steps.entries()) {
      const line = routeAgreement(map, step, i);
      for (const [point, id] of [
        [line.points[0], step.source],
        [line.points.at(-1)!, step.target],
      ] as const) {
        const node = map.nodes.find((n) => n.component.id === id)!;
        assert.ok(
          point.x >= node.x &&
            point.x <= node.x + node.width &&
            point.y >= node.y &&
            point.y <= node.y + node.height,
        );
      }
    }
  }
});

test('区画内の部品と往復を、それぞれの枠と通路の中に保つ', () => {
  const map = layoutAgreement(agreement, chapter, 'network');
  for (const group of map.groups) {
    for (const node of map.nodes.filter((n) => n.group === group.id)) {
      assert.ok(node.x >= group.x && node.x + node.width <= group.x + group.width);
      assert.ok(node.y >= group.y && node.y + node.height <= group.y + group.height);
    }
  }
  for (const index of [2, 3]) {
    const step = map.steps[index],
      line = routeAgreement(map, step, index);
    attached(
      line,
      map.nodes.find((n) => n.component.id === step.source)!,
      true,
    );
    attached(
      line,
      map.nodes.find((n) => n.component.id === step.target)!,
    );
  }
  assert.deepEqual(agreementSpacingViolations(map), []);
});

test('同じ区画間の行きと戻りは別の通路で、両方の番号を保つ', () => {
  const data = structuredClone(agreement),
    c = data.flows[0].chapters[0];
  c.components = ['customer', 'entry'];
  c.steps = [
    { ...c.steps[0], perspective: 'network', source: 'customer', target: 'entry' },
    { ...c.steps[0], id: 'return', perspective: 'network', source: 'entry', target: 'customer' },
  ];
  const map = layoutAgreement(data, c, 'network');
  const forward = routeAgreement(map, map.steps[0], 0),
    backward = routeAgreement(map, map.steps[1], 1);
  assert.notEqual(forward.d, backward.d);
  assert.notDeepEqual(forward.badge, backward.badge);
  assert.deepEqual(agreementSpacingViolations(map), []);
});

test('信頼は役割から推測せず、仮と不明な信頼を区別する', () => {
  const data: Agreement = structuredClone(agreement);
  data.components.find((c) => c.id === 'customer')!.facts = [];
  data.components.find((c) => c.id === 'database')!.facts = [
    { key: 'trustLevel', state: 'confirmed', value: 'unknown-value' },
  ];
  const map = layoutAgreement(data, data.flows[0].chapters[0], 'security');
  assert.equal(
    map.groups.find((g) => g.id === map.nodes.find((n) => n.component.id === 'customer')!.group)!
      .label,
    '信頼の段階：未定',
  );
  assert.equal(
    map.groups.find((g) => g.id === map.nodes.find((n) => n.component.id === 'database')!.group)!
      .label,
    '信頼の段階：未定',
  );
  assert.equal(
    map.groups.find((g) => g.id === map.nodes.find((n) => n.component.id === 'api')!.group)!.label,
    '内部（仮）',
  );
});

test('認証は本人確認とシステム権限を分け、同じ部品を複製しない', () => {
  const data = structuredClone(agreement);
  const c = data.flows[0].chapters[0];
  c.steps.push({
    id: 'shared',
    source: 'customer',
    target: 'api',
    perspective: 'authentication',
    action: '依頼',
    description: '利用者が API に依頼します。',
    intent: 'allow',
    facts: [{ key: 'authenticationKind', state: 'confirmed', value: 'identity' }],
  });
  const map = layoutAgreement(data, c, 'authentication');
  assert.equal(
    map.groups.find((g) => g.id === map.nodes.find((n) => n.component.id === 'identity')!.group)!
      .label,
    '利用者の本人確認',
  );
  assert.equal(
    map.groups.find((g) => g.id === map.nodes.find((n) => n.component.id === 'authority')!.group)!
      .label,
    'システム自身の権限',
  );
  assert.equal(map.nodes.filter((n) => n.component.id === 'api').length, 1);
  assert.equal(
    map.groups.find((g) => g.id === map.nodes.find((n) => n.component.id === 'api')!.group)!.label,
    '共通・区分未定',
  );
});

test('止める線は送り手の境界で終わり、機密の部品に到達しない', () => {
  const map = layoutAgreement(agreement, chapter, 'security');
  const step = map.steps.find((s) => s.intent === 'block')!;
  const line = routeAgreement(map, step, map.steps.indexOf(step));
  const source = map.nodes.find((n) => n.component.id === step.source)!;
  const target = map.nodes.find((n) => n.component.id === step.target)!;
  const boundary = map.groups.find((g) => g.id === source.group)!;
  assert.ok(line.endX <= boundary.x + boundary.width && line.endX >= boundary.x);
  assert.ok(
    line.endX === boundary.x ||
      line.endX === boundary.x + boundary.width ||
      line.endY === boundary.y ||
      line.endY === boundary.y + boundary.height,
  );
  const dx = target.x - source.x,
    dy = target.y - source.y;
  assert.ok(
    Math.abs(dx) > Math.abs(dy)
      ? dx > 0
        ? line.endX < target.x
        : line.endX > target.x + target.width
      : dy > 0
        ? line.endY < target.y
        : line.endY > target.y + target.height,
  );
});

test('境界を示せる停止線は受け手がある側へ向ける', () => {
  const data = structuredClone(agreement);
  const c = data.flows[0].chapters[0];
  const template = c.steps[0];
  c.steps = [
    {
      ...template,
      id: 'left',
      source: 'api',
      target: 'customer',
      perspective: 'security',
      intent: 'block',
    },
    {
      ...template,
      id: 'right',
      source: 'api',
      target: 'database',
      perspective: 'security',
      intent: 'block',
    },
  ];
  const map = layoutAgreement(data, c, 'security');
  assert.ok(map.width <= 960, `横幅: ${map.width}`);
  // 配置で決まった受け手の位置から、横と縦の差が大きい方の辺で止まることを確かめる。
  for (const [i, step] of map.steps.entries()) {
    const source = map.nodes.find((n) => n.component.id === step.source)!,
      target = map.nodes.find((n) => n.component.id === step.target)!;
    const dx = target.x + target.width / 2 - source.x - source.width / 2,
      dy = target.y + target.height / 2 - source.y - source.height / 2;
    const expected =
      Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'top' : 'bottom';
    assert.equal(routeAgreement(map, step, i).boundarySide, expected);
  }
});

test('375px 用の停止線も送り手の区画内に収まり、隣の信頼段階へ踏み込まない', () => {
  const map = layoutAgreement(agreement, chapter, 'security', true);
  const step = map.steps.find((s) => s.intent === 'block')!;
  const line = routeAgreement(map, step, map.steps.indexOf(step));
  const source = map.nodes.find((n) => n.component.id === step.source)!;
  const group = map.groups.find((g) => g.id === source.group)!;
  assert.equal(line.boundary, true);
  for (const { x, y } of line.points) {
    assert.ok(x >= group.x && x <= group.x + group.width);
    assert.ok(y >= group.y && y <= group.y + group.height);
  }
});

test('未定は補完せず、仮の権限は肯定的な入力値でも許可済みに見せない', () => {
  assert.equal(factText(), '未定');
  assert.equal(factText({ key: 'permission', state: 'undecided' }), '未定');
  assert.equal(
    factText({ key: 'permissionScope', state: 'tentative', value: '許可済み' }),
    '許可が必要（仮）',
  );
  assert.equal(factText({ key: 'zone', state: 'tentative', value: 'アプリ' }), 'アプリ（仮）');
});

test('区画は表示文字列で状態を推測せず、確定・仮・未指定を分ける', () => {
  const data = structuredClone(agreement);
  const values = [
    { state: 'confirmed' as const, value: 'A（仮）' },
    { state: 'tentative' as const, value: 'A' },
    { state: 'confirmed' as const, value: '未定' },
    undefined,
  ];
  data.components.forEach((c, i) => {
    c.facts = values[i % 4] ? [{ key: 'zone', ...values[i % 4]! }] : [];
  });
  const map = layoutAgreement(data, data.flows[0].chapters[0], 'network');
  assert.equal(map.groups.length, 4);
  assert.equal(map.groups.filter((g) => g.tentative).length, 1);
  assert.equal(map.groups.filter((g) => g.undecided).length, 1);
});

test('未知の信頼段階と配列・オブジェクトの組み込み名を確定値にしない', () => {
  for (const value of ['constructor', 'toString', ['external'], false, 1])
    assert.equal(trustLabel(value), undefined);
  assert.equal(trustLabel('external'), '外部');
});

test('同じ区画と区画なしでは停止する境界を作らず、自己参照は部品に戻る', () => {
  const data = structuredClone(agreement);
  data.components.forEach((c) => {
    c.facts = [];
  });
  const chapter = data.flows[0].chapters[0];
  for (const perspective of ['security', 'process'] as const) {
    const step = { ...chapter.steps[0], perspective, intent: 'block' as const };
    chapter.steps = [step];
    const map = layoutAgreement(data, chapter, perspective);
    assert.equal(routeAgreement(map, step, 0).boundary, false);
  }
  const self = { ...chapter.steps[0], target: chapter.steps[0].source, intent: 'allow' as const };
  chapter.steps = [self];
  const map = layoutAgreement(data, chapter, 'process');
  const route = routeAgreement(map, self, 0);
  const node = map.nodes.find((n) => n.component.id === self.source)!;
  attached(route, node, true);
  attached(route, node);
  assert.notEqual(route.points[0].y, route.endY);
  assert.deepEqual(agreementSpacingViolations(map), []);
});

test('375px の自己参照も別の高さから部品へ戻る輪になる', () => {
  const data = structuredClone(agreement),
    c = data.flows[0].chapters[0];
  c.steps = [{ ...c.steps[0], target: c.steps[0].source }];
  const map = layoutAgreement(data, c, 'process', true),
    line = routeAgreement(map, map.steps[0], 0);
  const node = map.nodes.find((n) => n.component.id === map.steps[0].source)!;
  assert.notEqual(line.points[0].y, line.endY);
  assert.ok(
    line.points.some(
      (point) =>
        point.x < node.x ||
        point.x > node.x + node.width ||
        point.y < node.y ||
        point.y > node.y + node.height,
    ),
  );
  assert.deepEqual(agreementSpacingViolations(map), []);
});

test('多数の共有ステップは初出順の 2 本にまとまり、戻りの通路を図内に保つ', () => {
  const data = structuredClone(agreement),
    c = data.flows[0].chapters[0];
  c.components = ['customer', 'entry'];
  const template = c.steps[0];
  c.steps = Array.from({ length: 2000 }, (_, i) => ({
    ...template,
    id: `s${i}`,
    source: i < 1000 ? 'customer' : 'entry',
    target: i < 1000 ? 'entry' : 'customer',
  }));
  const map = layoutAgreement(data, c, 'process');
  const start = performance.now();
  const forward = routeAgreement(map, map.steps[0], 0),
    backward = routeAgreement(map, map.steps[1000], 1000);
  assert.ok(performance.now() - start < 1000, '共有線 2 本の経路計算は 1 秒以内に終わる');
  assert.notEqual(forward.d, backward.d);
  assert.deepEqual(forward, routeAgreement(map, map.steps[999], 999));
  assert.deepEqual(backward, routeAgreement(map, map.steps[1999], 1999));
  for (const line of [forward, backward])
    for (const point of line.points)
      assert.ok(point.x >= 0 && point.y >= 0 && point.x <= map.width && point.y <= map.height);
});

test('結合文字を途中で切らず、長い名前に部品と区画の高さを合わせる', () => {
  assert.deepEqual(agreementTextLines('👩‍💻が', 1), ['👩‍💻', 'が']);
  const data = structuredClone(agreement);
  data.components[0].label = '長い部品名を省略せずに複数行で読めることを確認するための名前';
  data.components[0].facts = [
    {
      key: 'zone',
      state: 'confirmed',
      value: '区画の名前を省略せずに複数行で読めることを確認するための長い名前',
    },
  ];
  const map = layoutAgreement(data, data.flows[0].chapters[0], 'network');
  const node = map.nodes.find((n) => n.component.id === data.components[0].id)!;
  const group = map.groups.find((g) => g.id === node.group)!;
  assert.ok(agreementTextLines(node.component.label, 8).length * 19 <= node.height);
  assert.ok(group.y + agreementTextLines(group.label, 11).length * 19 + 16 <= node.y);
});

test('4 本以上の分岐や段をまたぐ線を別の通路と接続点にする', () => {
  const data = structuredClone(agreement);
  const c = data.flows[0].chapters[0];
  c.steps = c.components.slice(1).map((target, i) => ({
    ...c.steps[0],
    id: `fan${i}`,
    source: c.components[0],
    target,
    perspective: 'process' as const,
  }));
  const map = layoutAgreement(data, c, 'process');
  const routes = map.steps.map((s, i) => routeAgreement(map, s, i));
  assert.equal(new Set(routes.map((r) => r.d)).size, routes.length);
  assert.equal(new Set(routes.map((r) => `${r.x},${r.y}`)).size, routes.length);
  assert.equal(new Set(routes.map((r) => JSON.stringify(r.points[0]))).size, routes.length);
});

test('認証の区分・受け手が未定・区画名が同じなら境界と断定しない', () => {
  for (const perspective of ['network', 'authentication', 'security'] as const) {
    const data = structuredClone(agreement);
    const c = data.flows[0].chapters[0];
    const source = data.components[0],
      target = data.components[1];
    source.facts = [
      { key: 'zone', state: 'confirmed', value: '同じ区画' },
      { key: 'trustLevel', state: 'confirmed', value: 'external' },
    ];
    target.facts =
      perspective === 'network' ? [{ key: 'zone', state: 'tentative', value: '同じ区画' }] : [];
    c.steps = [
      { ...c.steps[0], source: source.id, target: target.id, perspective, intent: 'block' },
    ];
    const map = layoutAgreement(data, c, perspective);
    assert.equal(routeAgreement(map, map.steps[0], 0).boundary, false);
  }
  assert.match(
    factText({ key: 'trustLevel', state: 'confirmed', value: 'Internal' }),
    /未定.*配置に使えない値/,
  );
});

test('認証の名前は一文字だけを残さず、語の切れ目で折り返す', () => {
  assert.deepEqual(agreementTextLines('API の権限', 5), ['API の', '権限']);
  const map = layoutAgreement(agreement, chapter, 'authentication');
  const node = map.nodes.find((n) => n.component.label === 'API の権限')!;
  assert.ok(node);
  assert.equal(
    agreementTextLines(node.component.label, (node.width - 16) / node.fontSize).length,
    1,
  );
  assert.ok(node.fontSize >= 21.6);
});

test('同じ辺への接続点は送り手と受け手を合わせて相手の高さ順に並ぶ', () => {
  for (const perspective of agreementPerspectives) {
    const map = layoutAgreement(agreement, chapter, perspective);
    for (const node of map.nodes)
      for (const side of [-1, 1]) {
        const contacts = map.steps
          .flatMap((step, i) => {
            if (
              step.intent === 'block' ||
              (step.source !== node.component.id && step.target !== node.component.id)
            )
              return [];
            const source = step.source === node.component.id;
            const other = map.nodes.find(
              (n) => n.component.id === (source ? step.target : step.source),
            )!;
            const line = routeAgreement(map, step, i);
            const point = source ? line.points[0] : line.points.at(-1)!;
            if (
              point.x !== node.x + (side > 0 ? node.width : 0) ||
              Math.sign(other.x - node.x) !== side
            )
              return [];
            return [{ height: other.y + other.height / 2, port: point.y }];
          })
          .sort((a, b) => a.height - b.height);
        for (let i = 1; i < contacts.length; i++)
          if (contacts[i].height > contacts[i - 1].height)
            assert.ok(
              contacts[i].port > contacts[i - 1].port,
              `${perspective} ${node.component.id}`,
            );
      }
  }
});

test('ネットワークの入口と出口は API の枠の別の接続点を使う', () => {
  const map = layoutAgreement(agreement, chapter, 'network');
  const inbound = routeAgreement(map, map.steps[1], 1),
    outbound = routeAgreement(map, map.steps[2], 2);
  const api = map.nodes.find((n) => n.component.id === map.steps[1].target)!;
  attached(inbound, api);
  attached(outbound, api, true);
  assert.ok(
    Math.hypot(inbound.endX - outbound.points[0].x, inbound.endY - outbound.points[0].y) >= 10,
  );
  assert.deepEqual(agreementSpacingViolations(map), []);
});

test('空白を伴う語の移動で空行を作らない', () => {
  assert.deepEqual(agreementTextLines('ああああ サービス', 4), ['ああああ', 'サービス']);
});

test('短名が混ざる一直線でも文字幅と接続を保つ', () => {
  const data = structuredClone(agreement);
  data.components = Array.from({ length: 12 }, (_, i) => ({
    id: `j${i}`,
    label: i === 0 ? 'DB' : '注文受付サービス',
    role: 'API',
    facts: [],
  }));
  const c = data.flows[0].chapters[0];
  c.components = data.components.map((n) => n.id);
  c.steps = data.components.slice(1).map((n, i) => ({
    id: `s${i}`,
    source: `j${i}`,
    target: n.id,
    perspective: 'process',
    action: '依頼する',
    description: '注文を依頼します。',
    intent: 'allow',
    facts: [],
  }));
  const map = layoutAgreement(data, c, 'process');
  if (map.corridors) assert.ok(new Set(map.nodes.map((n) => n.x)).size >= 2);
  else assert.equal(new Set(map.nodes.map((n) => n.x)).size, 6);
  assert.deepEqual(agreementSpacingViolations(map), []);
  assert.ok(map.nodes.every((n) => n.width > 120));
  const vertical = routeAgreement(map, map.steps[0], 0);
  attached(
    vertical,
    map.nodes.find((n) => n.component.id === map.steps[0].source)!,
    true,
  );
  attached(
    vertical,
    map.nodes.find((n) => n.component.id === map.steps[0].target)!,
  );
});

test('区画内で三部品が続いても途中の送り手と受け手の枠へ接続する', () => {
  const data = structuredClone(agreement);
  data.components = data.components.slice(0, 3);
  const c = data.flows[0].chapters[0];
  c.components = data.components.map((n) => n.id);
  c.steps = data.components.slice(1).map((n, i) => ({
    id: `v${i}`,
    source: data.components[i].id,
    target: n.id,
    perspective: 'network',
    action: '依頼する',
    description: '処理を依頼します。',
    intent: 'allow',
    facts: [],
  }));
  data.components.forEach(
    (n) => (n.facts = [{ key: 'zone', state: 'confirmed', value: '共通区画' }]),
  );
  const map = layoutAgreement(data, c, 'network');
  const line = routeAgreement(map, map.steps[1], 1);
  attached(
    line,
    map.nodes.find((n) => n.component.id === map.steps[1].source)!,
    true,
  );
  attached(
    line,
    map.nodes.find((n) => n.component.id === map.steps[1].target)!,
  );
  assert.deepEqual(agreementSpacingViolations(map), []);
});

test('長い見出しは全文と仮・未定の印を折り返して残す', () => {
  for (const state of [
    { tentative: true, undecided: false, suffix: '（仮）' },
    { tentative: false, undecided: true, suffix: '未定' },
    { tentative: true, undecided: true, suffix: '未定（仮）' },
  ]) {
    const heading = agreementHeading({
      label: '長'.repeat(120) + state.suffix,
      width: 68,
      ...state,
    });
    assert.equal(heading.lines.join(''), '長'.repeat(120) + state.suffix);
    assert.ok(heading.text.endsWith(state.suffix));
  }
  const data = structuredClone(agreement);
  const before = layoutAgreement(data, data.flows[0].chapters[0], 'network');
  data.components.forEach((n) =>
    n.facts
      .filter((f) => f.key === 'zone')
      .forEach((f) => (f.value = String(f.value) + '長'.repeat(120))),
  );
  const after = layoutAgreement(data, data.flows[0].chapters[0], 'network');
  assert.deepEqual(
    after.nodes.map((n) => n.component.id),
    before.nodes.map((n) => n.component.id),
  );
  assert.ok(after.nodes.every((n) => n.fontSize >= 14));
  for (const group of after.groups) {
    assert.equal(agreementHeading(group).text, group.label);
  }
  assert.deepEqual(agreementSpacingViolations(after), []);
});

test('12区画の120文字の見出しは高さを広げ、文字サイズと間隔を保つ', () => {
  const data: Agreement = {
    components: Array.from({ length: 12 }, (_, i) => ({
      id: `z${i}`,
      label: `部品${i + 1}`,
      role: 'API',
      facts: [{ key: 'zone', state: 'confirmed', value: `区画${i}` }],
    })),
    flows: [
      {
        id: 'f',
        label: '検証',
        chapters: [
          {
            id: 'c',
            label: '12区画',
            components: Array.from({ length: 12 }, (_, i) => `z${i}`),
            steps: [
              {
                id: 's',
                source: 'z0',
                target: 'z1',
                perspective: 'network',
                action: '依頼する',
                description: '依頼します。',
                intent: 'allow',
                facts: [],
              },
            ],
          },
        ],
      },
    ],
  };
  const c = data.flows[0].chapters[0];
  const before = layoutAgreement(data, c, 'network');
  data.components.forEach(
    (n, i) => (n.facts[0].value = '長'.repeat(118) + String(i).padStart(2, '０')),
  );
  const after = layoutAgreement(data, c, 'network');
  assert.ok(after.height > before.height);
  const geometry = (map: typeof before) =>
    map.nodes.map(({ x, width, height, fontSize }) => ({ x, width, height, fontSize }));
  assert.deepEqual(geometry(after), geometry(before));
  assert.ok(after.groups.every((g) => agreementHeading(g).lines.join('') === g.label));
  assert.deepEqual(agreementSpacingViolations(after), []);
});

test('狭い画面の内部から外部への停止線は枠の外側を通り上端境界へ向かう', () => {
  const data: Agreement = {
    components: [
      {
        id: 'outside',
        label: '外部',
        role: '利用者',
        facts: [{ key: 'trustLevel', state: 'confirmed', value: 'external' }],
      },
      {
        id: 'inside',
        label: '内部',
        role: 'API',
        facts: [{ key: 'trustLevel', state: 'confirmed', value: 'internal' }],
      },
    ],
    flows: [
      {
        id: 'f',
        label: '境界',
        chapters: [
          {
            id: 'c',
            label: '止める通信',
            components: ['outside', 'inside'],
            steps: [
              {
                id: 'up',
                source: 'inside',
                target: 'outside',
                perspective: 'security',
                intent: 'block',
                action: '通信を止める',
                description: '内部から外部への通信を止めます。',
                facts: [],
              },
            ],
          },
        ],
      },
    ],
  };
  const c = data.flows[0].chapters[0];
  const map = layoutAgreement(data, c, 'security', true);
  const line = routeAgreement(map, map.steps[0], 0);
  const source = map.nodes.find((n) => n.component.id === 'inside')!;
  const group = map.groups.find((g) => g.id === source.group)!;
  stoppedToward(map, line, 'inside', 'outside');
  attached(line, source, true);
  for (const point of line.points) {
    assert.ok(point.x >= group.x && point.x <= group.x + group.width);
    assert.ok(point.y >= group.y && point.y <= group.y + group.height);
  }
});

test('停止線の下向きと通常幅を保ち、同区画と自己参照では境界を作らない', () => {
  const data: Agreement = {
    components: [
      {
        id: 'outside',
        label: '外部',
        role: '利用者',
        facts: [{ key: 'trustLevel', state: 'confirmed', value: 'external' }],
      },
      {
        id: 'inside',
        label: '内部',
        role: 'API',
        facts: [{ key: 'trustLevel', state: 'confirmed', value: 'internal' }],
      },
    ],
    flows: [
      {
        id: 'f',
        label: '境界',
        chapters: [
          {
            id: 'c',
            label: '停止',
            components: ['outside', 'inside'],
            steps: [
              {
                id: 's',
                source: 'outside',
                target: 'inside',
                perspective: 'security',
                intent: 'block',
                action: '通信を止める',
                description: '通信を止めます。',
                facts: [],
              },
            ],
          },
        ],
      },
    ],
  };
  const c = data.flows[0].chapters[0];
  const route = (compact: boolean) => {
    const m = layoutAgreement(data, c, 'security', compact);
    return routeAgreement(m, m.steps[0], 0);
  };
  for (const compact of [true, false]) {
    const map = layoutAgreement(data, c, 'security', compact),
      line = routeAgreement(map, map.steps[0], 0);
    assert.equal(line.boundary, true);
    assert.deepEqual(agreementSpacingViolations(map), []);
    const source = map.nodes.find((n) => n.component.id === 'outside')!,
      target = map.nodes.find((n) => n.component.id === 'inside')!;
    assert.ok(
      (line.endX - line.points[0].x) * (target.x - source.x) +
        (line.endY - line.points[0].y) * (target.y - source.y) >
        0,
    );
  }
  c.steps[0].source = 'inside';
  c.steps[0].target = 'outside';
  for (const compact of [true, false]) {
    const map = layoutAgreement(data, c, 'security', compact),
      line = routeAgreement(map, map.steps[0], 0);
    assert.equal(line.boundary, true);
    assert.deepEqual(agreementSpacingViolations(map), []);
  }
  data.components[0].facts[0].value = 'internal';
  const up = route(true);
  assert.equal(up.boundary, false);
  assert.ok(up.endY < up.points[0].y);
  c.steps[0].source = 'outside';
  c.steps[0].target = 'inside';
  const down = route(true);
  assert.equal(down.boundary, false);
  assert.ok(down.endY > down.points[0].y);
  c.steps[0].source = 'inside';
  const self = route(true);
  assert.equal(self.boundary, false);
  const map = layoutAgreement(data, c, 'security', true),
    node = map.nodes.find((n) => n.component.id === 'inside')!;
  assert.ok(
    self.endX < node.x ||
      self.endX > node.x + node.width ||
      self.endY < node.y ||
      self.endY > node.y + node.height,
  );
});

test('同じ境界を挟む上下の停止印を重ねず、上向きは境界へ垂直に入る', () => {
  const data: Agreement = {
    components: [
      {
        id: 'outside',
        label: '外部',
        role: '利用者',
        facts: [{ key: 'trustLevel', state: 'confirmed', value: 'external' }],
      },
      {
        id: 'inside',
        label: '内部',
        role: 'API',
        facts: [{ key: 'trustLevel', state: 'confirmed', value: 'internal' }],
      },
    ],
    flows: [
      {
        id: 'f',
        label: '境界',
        chapters: [
          {
            id: 'c',
            label: '双方向の停止',
            components: ['outside', 'inside'],
            steps: [
              {
                id: 'up',
                source: 'inside',
                target: 'outside',
                perspective: 'security',
                intent: 'block',
                action: '通信を止める',
                description: '内部から外部への通信を止めます。',
                facts: [],
              },
              {
                id: 'down',
                source: 'outside',
                target: 'inside',
                perspective: 'security',
                intent: 'block',
                action: '通信を止める',
                description: '外部から内部への通信を止めます。',
                facts: [],
              },
            ],
          },
        ],
      },
    ],
  };
  const c = data.flows[0].chapters[0],
    map = layoutAgreement(data, c, 'security', true);
  const up = routeAgreement(map, map.steps[0], 0),
    down = routeAgreement(map, map.steps[1], 1);
  assert.ok(Math.abs(up.endX - down.endX) >= 20 || Math.abs(up.endY - down.endY) >= 20);
  stoppedToward(map, up, 'inside', 'outside');
  stoppedToward(map, down, 'outside', 'inside');
});

test('12文字名が縦に収まらない区画だけを二列にし、他の区画と入力順を保つ', () => {
  const components: Agreement['components'] = Array.from({ length: 12 }, (_, i) => ({
    id: `g${i}`,
    label: i < 10 ? '注文受付決済依頼処理基盤' : `部品${i}`,
    role: '処理基盤',
    facts: [
      { key: 'zone', state: 'confirmed', value: i < 10 ? '内側' : '外側' },
      { key: 'trustLevel', state: 'confirmed', value: i < 10 ? 'internal' : 'external' },
    ],
  }));
  const data: Agreement = {
    components,
    flows: [
      {
        id: 'f',
        label: '区画',
        chapters: [{ id: 'c', label: '章', components: components.map((c) => c.id), steps: [] }],
      },
    ],
  };
  const chapter = data.flows[0].chapters[0];
  for (const perspective of ['network', 'security'] as const) {
    chapter.steps = components.map((c, i) => ({
      id: `s${i}`,
      source: c.id,
      target: components[(i + 1) % 12].id,
      perspective,
      intent: 'allow',
      action: '依頼する',
      description: '部品が次の部品へ依頼します。',
      facts: [],
    }));
    const map = layoutAgreement(data, chapter, perspective);
    assert.deepEqual(map, layoutAgreement(data, chapter, perspective));
    assert.ok(
      new Set(map.nodes.filter((n) => Number(n.component.id.slice(1)) < 10).map((n) => n.x)).size >=
        2,
    );
    assert.deepEqual(agreementSpacingViolations(map), []);
    assert.equal(
      new Set(map.nodes.filter((n) => Number(n.component.id.slice(1)) >= 10).map((n) => n.x)).size,
      1,
    );
    assert.deepEqual(
      map.nodes.filter((n) => Number(n.component.id.slice(1)) < 10).map((n) => n.component.id),
      components.slice(0, 10).map((c) => c.id),
    );
    for (const [i, step] of map.steps.entries())
      assert.doesNotThrow(() => routeAgreement(map, step, i));
  }
});
