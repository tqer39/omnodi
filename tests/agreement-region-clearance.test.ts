import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDSL } from '../src/core/parser.js';
import {
  layoutAgreement,
  routeAgreement,
  agreementHeading,
  agreementSpacingViolations,
  agreementSegmentIntersects,
  agreementLineKey,
  type AgreementMap,
} from '../src/core/agreement-view.js';

const fixture = () =>
  parseDSL(readFileSync('tests/fixtures/agreement-review/region-corridors.infra', 'utf8')).diagram!
    .agreement!;

for (const compact of [false, true]) {
  test(`関係のない区画を通らず、枠からも16px以上離す ${compact}`, () => {
    const data = fixture();
    const map = layoutAgreement(data, data.flows[0].chapters[0], 'network', compact);
    for (const [i, step] of map.steps.entries()) {
      const line = routeAgreement(map, step, i);
      const source = map.nodes.find((n) => n.component.id === step.source)!;
      const target = map.nodes.find((n) => n.component.id === step.target)!;
      for (const group of map.groups.filter((g) => g.id !== source.group && g.id !== target.group))
        for (const [j, point] of line.points.slice(1).entries())
          assert.equal(agreementSegmentIntersects(line.points[j], point, group, 20), false);
    }
    assert.deepEqual(agreementSpacingViolations(map), []);
  });
  test(`区画の名前を切らずに表示する ${compact}`, () => {
    const data = fixture();
    const map = layoutAgreement(data, data.flows[0].chapters[0], 'network', compact);
    for (const group of map.groups) {
      const heading = agreementHeading(group);
      assert.equal(heading.text, group.label);
      assert.equal(heading.shortened, false);
    }
  });
  test(`区画間の線を直角にそろえる ${compact}`, () => {
    const data = fixture();
    const map = layoutAgreement(data, data.flows[0].chapters[0], 'network', compact);
    for (const [i, step] of map.steps.entries()) {
      const line = routeAgreement(map, step, i);
      for (const [j, point] of line.points.slice(1).entries())
        assert.ok(line.points[j].x === point.x || line.points[j].y === point.y);
    }
  });
  test(`区画間の番号札は自分の線に載せる ${compact}`, () => {
    const data = fixture();
    const map = layoutAgreement(data, data.flows[0].chapters[0], 'network', compact);
    for (const [i, step] of map.steps.entries())
      assert.equal(routeAgreement(map, step, i).leader, undefined);
  });
}

function frameMap(trackY: number): AgreementMap {
  const step = {
    id: 'send',
    source: 'a',
    target: 'b',
    perspective: 'network' as const,
    action: '資料を渡す',
    description: '資料を渡します。',
    intent: 'allow' as const,
    facts: [],
  };
  const points = [
    { x: 120, y: 120 },
    { x: 144, y: 120 },
    { x: 144, y: trackY },
    { x: 456, y: trackY },
    { x: 456, y: 120 },
    { x: 480, y: 120 },
  ];
  return {
    width: 600,
    height: 340,
    steps: [step],
    nodes: [40, 480].map((x, i) => ({
      component: {
        id: i ? 'b' : 'a',
        label: i ? '保存係' : '依頼係',
        role: '資料の担当',
        facts: [],
      },
      x,
      y: 100,
      width: 80,
      height: 40,
      group: 'owned',
      fontSize: 14,
      badgeSide: 'top',
    })),
    groups: [
      {
        id: 'owned',
        label: '担当の区画',
        x: 12,
        y: 12,
        width: 576,
        height: 288,
        tentative: false,
        undecided: false,
      },
    ],
    corridors: new Map([
      [
        agreementLineKey(step),
        {
          points,
          d: points.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' '),
          x: 300,
          y: trackY,
          badge: { x: 285, y: trackY - 13, width: 30, height: 26 },
          endX: 480,
          endY: 120,
        },
      ],
    ]),
  };
}
test('自分の区画でも枠に沿う線と札が近すぎれば検出する', () => {
  assert.ok(agreementSpacingViolations(frameMap(288)).some((e) => e.includes('区画枠')));
});
test('自分の区画の枠から十分に離れた線と札は残す', () => {
  assert.deepEqual(agreementSpacingViolations(frameMap(264)), []);
});
test('送り手と受け手の区画を出入りする横断は妨げない', () => {
  const map = frameMap(120);
  map.nodes[0].group = 'left';
  map.nodes[1].group = 'right';
  map.groups = [12, 408].map((x, i) => ({
    id: i ? 'right' : 'left',
    label: '担当の区画',
    x,
    y: 12,
    width: 180,
    height: 288,
    tentative: false,
    undecided: false,
  }));
  assert.deepEqual(agreementSpacingViolations(map), []);
});
