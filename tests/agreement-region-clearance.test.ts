import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignedAgreement } from '../src/core/agreement-assigned.js';
import { agreementAnnotations } from '../src/core/agreement-details.js';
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
      assert.equal(heading.lines.join(''), group.label);
      assert.ok(heading.lines.length * 19 + 24 < group.height);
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

for (const perspective of ['network', 'security'] as const)
  for (const assigned of [false, true])
    test(`複数区画の仮と停止でも枠・札・線の間隔を保つ ${perspective}/${assigned}`, () => {
      const data = fixture(),
        chapter = data.flows[0].chapters[0];
      for (const component of data.components) {
        const zone = component.facts.find((f) => f.key === 'zone')!;
        component.facts.push({
          ...zone,
          key: 'trustLevel',
          value: ['external', 'public', 'internal'][
            ['外側の担当', '中間の連絡と確認を受け持つ担当の区画', '内側の担当'].indexOf(
              String(zone.value),
            )
          ],
        });
      }
      chapter.steps.forEach((step, i) => {
        step.perspective = perspective;
        if (i === 1) step.intent = 'block';
        if (i === 2)
          step.facts.push({ key: 'permission', state: 'tentative', value: '資料の受け渡し' });
      });
      const initial = layoutAgreement(data, chapter, perspective, true);
      const map = assigned ? assignedAgreement(initial) : initial;
      assert.equal(map.groups.length, 3);
      assert.deepEqual(agreementSpacingViolations(map), []);
      for (const [i, step] of map.steps.entries()) {
        const line = routeAgreement(map, step, i);
        if (line.leader) {
          const anchor = line.leader[0];
          assert.ok(
            line.points
              .slice(1)
              .some((p, j) =>
                agreementSegmentIntersects(
                  line.points[j],
                  p,
                  { ...anchor, width: 0, height: 0 },
                  0.01,
                ),
              ),
            '引き出し線の始点を自分の主線に載せる',
          );
        }
        if (!step.facts.length) assert.equal(line.leader, undefined);
        if (step.intent === 'block') {
          const target = map.nodes.find((n) => n.component.id === step.target)!;
          assert.ok(
            line.endX < target.x ||
              line.endX > target.x + target.width ||
              line.endY < target.y ||
              line.endY > target.y + target.height,
          );
        }
      }
    });

test('くわしい注記は区画の枠を覆わない', () => {
  const data = fixture(),
    map = layoutAgreement(data, data.flows[0].chapters[0], 'network');
  const notes = agreementAnnotations(
    map,
    map.steps.map((s, i) => ({
      id: s.id,
      text: '通信の条件を確認します',
      provisional: false,
      anchor: routeAgreement(map, s, i),
    })),
  );
  assert.ok(notes.length > 0);
  for (const box of notes)
    for (const g of map.groups) {
      const corners = [
        { x: g.x, y: g.y },
        { x: g.x + g.width, y: g.y },
        { x: g.x + g.width, y: g.y + g.height },
        { x: g.x, y: g.y + g.height },
      ];
      for (const [i, p] of corners.entries())
        assert.equal(agreementSegmentIntersects(p, corners[(i + 1) % 4], box, 3), false);
    }
});

test('退避配置は再配置後の区画幅で長い見出しの高さを確保する', () => {
  const data = fixture(),
    chapter = data.flows[0].chapters[0];
  const base = layoutAgreement(data, chapter, 'network');
  const disconnected = base.groups[1];
  base.steps = base.steps.filter((s) => s.source !== 'c' && s.target !== 'c');
  disconnected.label = '長い区画の名前'.repeat(180);
  disconnected.headingWidth = 4000;
  const map = assignedAgreement(base);
  assert.deepEqual(agreementSpacingViolations(map), []);
  assert.equal(agreementHeading(map.groups[1]).lines.join(''), disconnected.label);
});

test('複数区画の退避でも同区画の停止は送り手の枠内で止まる', () => {
  const data = fixture(),
    chapter = data.flows[0].chapters[0];
  chapter.steps[0].target = 'b';
  chapter.steps[0].intent = 'block';
  const map = assignedAgreement(layoutAgreement(data, chapter, 'network'));
  const line = routeAgreement(map, map.steps[0], 0);
  const source = map.nodes.find((n) => n.component.id === 'a')!;
  const group = map.groups.find((g) => g.id === source.group)!;
  assert.equal(line.boundary, false);
  assert.ok(line.endX > group.x && line.endX < group.x + group.width);
  assert.ok(line.endY > group.y && line.endY < group.y + group.height);
  assert.deepEqual(agreementSpacingViolations(map), []);
});

test('退避配置でも飛び番をまとめた幅広い札と区画の枠を離す', () => {
  const data = fixture(),
    chapter = data.flows[0].chapters[0];
  const [first, second] = chapter.steps;
  chapter.steps = Array.from({ length: 5 }, (_, i) => [
    { ...first, id: `send${i}` },
    { ...second, id: `verify${i}` },
  ]).flat();
  const map = assignedAgreement(layoutAgreement(data, chapter, 'network'));
  assert.ok(routeAgreement(map, map.steps[0], 0).badge.width > 104);
  assert.deepEqual(agreementSpacingViolations(map), []);
});

test('区画見出しの仮の印を行末の括弧で分断しない', () => {
  const heading = agreementHeading({
    label: '確認担当（仮）',
    width: 100,
    tentative: true,
    undecided: false,
  });
  assert.ok(heading.lines.includes('（仮）'));
  assert.equal(heading.lines.join(''), '確認担当（仮）');
});
