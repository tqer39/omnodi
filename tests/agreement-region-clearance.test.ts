import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignedAgreement } from '../src/core/agreement-assigned.js';
import { corridorAgreement } from '../src/core/agreement-corridors.js';
import { agreementAnnotations } from '../src/core/agreement-details.js';
import { parseDSL } from '../src/core/parser.js';
import {
  layoutAgreement,
  routeAgreement,
  agreementHeading,
  agreementSpacingViolations,
  agreementSegmentIntersects,
  agreementLineKey,
  agreementVerticesSeparated,
  agreementRegionPassageAllowed,
  agreementHeadingBounds,
  agreementTextWidth,
  type AgreementMap,
} from '../src/core/agreement-view.js';

const fixture = () =>
  parseDSL(readFileSync('tests/fixtures/agreement-review/region-corridors.infra', 'utf8')).diagram!
    .agreement!;

test('区画名は通路の余白に狭められず区画幅を使って1行で表示する', () => {
  for (const label of ['場所：依頼者の手元', '場所：依頼者が選んだ道具']) {
    const group = {
      id: 'fictional',
      label,
      x: 80,
      y: 100,
      width: 228,
      height: 300,
      tentative: false,
      undecided: false,
      headingInset: 76,
      headingWidth: 228,
    };
    assert.deepEqual(agreementHeading(group).lines, [label]);
    const bounds = agreementHeadingBounds(group);
    assert.equal(bounds.x, group.x + 8);
    assert.equal(bounds.y, group.y + 6);
  }
});

test('入らない区画名は区切りと助詞の後で折り返す', () => {
  assert.deepEqual(
    agreementHeading({
      label: '場所：依頼者が選んだ作業場所',
      width: 160,
      tentative: false,
      undecided: false,
    }).lines,
    ['場所：依頼者が', '選んだ作業場所'],
  );
});

test('長い区画名の英単語を途中で切らずに折り返す', () => {
  const heading = agreementHeading({
    label: '場所：Archive Worker Storage',
    width: 160,
    tentative: false,
    undecided: false,
  });
  assert.equal(heading.lines.join(''), heading.text);
  for (const word of ['Archive', 'Worker', 'Storage'])
    assert.ok(heading.lines.some((line) => line.includes(word)));
});

test('上の区画からの線は左上の区画名をよけて最上段の部品の上の口へ入る', () => {
  const data = fixture(),
    chapter = data.flows[0].chapters[0];
  const map = layoutAgreement(data, chapter, 'network');
  assert.ok(map.corridors, '格子の通路で配置する');
  assert.deepEqual(agreementSpacingViolations(map), []);
  const reception = map.nodes.find((n) => n.component.id === 'd')!;
  const group = map.groups.find((g) => g.id === reception.group)!;
  assert.equal(agreementHeadingBounds(group).x, group.x + 8);
  const fromTop = map.steps.filter((step, i) => {
    if (step.target !== 'd') return false;
    const line = routeAgreement(map, step, i);
    return line.endY === reception.y && line.points.some((p) => p.y < group.y);
  });
  assert.ok(fromTop.length >= 2, `上から入る線: ${fromTop.length}`);
});

test('上向きの停止が複数あっても左上の区画名を守って配置する', () => {
  const data = fixture(),
    chapter = data.flows[0].chapters[0];
  chapter.steps = ['d', 'e', 'f'].map((source, i) => ({
    ...chapter.steps[0],
    id: `stop${i}`,
    source,
    target: 'a',
    intent: 'block' as const,
  }));
  for (const compact of [false, true]) {
    const map = layoutAgreement(data, chapter, 'network', compact);
    for (const [i, step] of map.steps.entries()) assert.ok(routeAgreement(map, step, i));
    assert.deepEqual(agreementSpacingViolations(map), []);
    for (const group of map.groups) assert.equal(agreementHeadingBounds(group).x, group.x + 8);
  }
});

test('左上の区画名を保ったまま複数の外部接続を960px以内に収める', () => {
  const data = fixture(),
    chapter = data.flows[0].chapters[0];
  for (const id of ['g', 'h']) {
    data.components.push({ ...structuredClone(data.components[3]), id, label: `補助係${id}` });
    chapter.components.push(id);
  }
  chapter.steps = [
    ['a', 'd'],
    ['b', 'd'],
    ['c', 'd'],
    ['d', 'f'],
    ['d', 'e'],
    ['e', 'f'],
    ['d', 'g'],
    ['e', 'g'],
    ['d', 'h'],
    ['e', 'a'],
  ].map(([source, target], i) => ({ ...chapter.steps[0], id: `send${i}`, source, target }));
  const map = layoutAgreement(data, chapter, 'network');
  assert.ok(map.width <= 960);
  assert.deepEqual(agreementSpacingViolations(map), []);
  assert.equal(routeAgreement(map, map.steps[4], 4).points.length, 2);
  for (const group of map.groups) {
    assert.equal(agreementHeading(group).lines.join(''), group.label);
    assert.equal(agreementHeadingBounds(group).x, group.x + 8);
  }
});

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

test('長さのある重なりがなくても6pxで向き合う端と曲がり角を検出する', () => {
  const map = frameMap(264);
  const original = map.nodes[0];
  map.nodes = [
    [40, 100],
    [240, 190],
    [132, 300],
    [40, 196],
  ].map(([x, y], i) => ({
    ...original,
    x,
    y,
    width: 80,
    height: 40,
    component: { ...original.component, id: 'abcd'[i] },
  }));
  map.height = 400;
  map.groups[0].height = 360;
  map.steps = [
    { ...map.steps[0], source: 'a', target: 'b' },
    { ...map.steps[0], id: 'other', source: 'c', target: 'd' },
  ];
  const paths = [
    [
      { x: 120, y: 120 },
      { x: 144, y: 120 },
      { x: 144, y: 210 },
      { x: 240, y: 210 },
    ],
    [
      { x: 144, y: 300 },
      { x: 144, y: 216 },
      { x: 120, y: 216 },
    ],
  ];
  map.corridors = new Map(
    map.steps.map((s, i) => [
      agreementLineKey(s),
      {
        points: paths[i],
        d: '',
        x: i ? 144 : 195,
        y: i ? 270 : 210,
        badge: { x: (i ? 144 : 195) - 15, y: (i ? 270 : 210) - 13, width: 30, height: 26 },
        endX: paths[i].at(-1)!.x,
        endY: paths[i].at(-1)!.y,
      },
    ]),
  );
  assert.deepEqual([...new Set(agreementSpacingViolations(map))], ['別の線の端と曲がり角の間隔']);
});

test('送り手の区画を一度出た線が途中の通路として再進入すれば検出する', () => {
  const map = frameMap(264),
    step = map.steps[0];
  map.nodes[0].group = 'left';
  map.nodes[1].group = 'right';
  map.groups = [
    { ...map.groups[0], id: 'left', width: 288, height: 288 },
    { ...map.groups[0], id: 'right', x: 408, width: 180, height: 360 },
  ];
  const line = map.corridors!.get(agreementLineKey(step))!;
  line.points = [
    { x: 120, y: 120 },
    { x: 0, y: 120 },
    { x: 0, y: 260 },
    { x: 180, y: 260 },
    { x: 180, y: 320 },
    { x: 0, y: 320 },
    { x: 0, y: 360 },
    { x: 456, y: 360 },
    { x: 456, y: 120 },
    { x: 480, y: 120 },
  ];
  assert.ok(agreementSpacingViolations(map).includes('区画への再進入'));
});

test('区画の縦の間は、横切る四本に通路幅を割り当てる', () => {
  const data = fixture(),
    map = layoutAgreement(data, data.flows[0].chapters[0], 'network');
  const bottom = map.groups.find(
    (g) => g.id === map.nodes.find((n) => n.component.id === 'd')!.group,
  )!;
  const above = map.groups.filter((g) => g.y + g.height < bottom.y);
  const aboveIds = new Set(above.map((g) => g.id));
  const crossings = new Set(
    map.steps
      .filter((s) => {
        const a = map.nodes.find((n) => n.component.id === s.source)!.group;
        const b = map.nodes.find((n) => n.component.id === s.target)!.group;
        return aboveIds.has(a) !== aboveIds.has(b);
      })
      .map(agreementLineKey),
  );
  assert.equal(crossings.size, 4);
  const previous = Math.max(...above.map((g) => g.y + g.height));
  assert.ok(bottom.y - previous >= 72 + (crossings.size - 1) * 24);
  assert.deepEqual(agreementSpacingViolations(map), []);
});

test('端と曲がり角は24pxを境に判定し、同じ部品の接続口だけを除く', () => {
  const a = [{ x: 10, y: 10 }];
  assert.equal(agreementVerticesSeparated([], a, [{ x: 33.99, y: 10 }]), false);
  assert.equal(agreementVerticesSeparated([], a, [{ x: 34, y: 10 }]), true);
  const node = { ...frameMap(264).nodes[0], x: 10, y: 10, width: 80, height: 40 };
  assert.equal(agreementVerticesSeparated([node], a, [{ x: 20, y: 10 }]), true);
  assert.equal(agreementVerticesSeparated([node], a, [{ x: 20, y: 9 }]), false);
});

test('送り手と受け手の区画は出入口だけを許し、同区画と停止も区別する', () => {
  const map = frameMap(264),
    step = map.steps[0];
  map.nodes[0].group = 'left';
  map.nodes[1].group = 'right';
  map.groups = [
    { ...map.groups[0], id: 'left', x: 40, y: 40, width: 200, height: 200 },
    { ...map.groups[0], id: 'right', x: 400, y: 40, width: 160, height: 200 },
  ];
  const points = (xs: number[]) => xs.map((x) => ({ x, y: 120 }));
  assert.equal(agreementRegionPassageAllowed(map, step, points([120, 300, 480])), true);
  assert.equal(agreementRegionPassageAllowed(map, step, points([120, 300, 180, 300, 480])), false);
  assert.equal(agreementRegionPassageAllowed(map, step, points([120, 480, 300, 480])), false);
  assert.equal(
    agreementRegionPassageAllowed(map, { ...step, intent: 'block' }, points([120, 300, 410, 300])),
    true,
  );
  map.nodes[1].group = 'left';
  assert.equal(agreementRegionPassageAllowed(map, step, points([120, 180, 200])), true);
  assert.equal(agreementRegionPassageAllowed(map, step, points([120, 300, 180])), false);
  assert.equal(agreementRegionPassageAllowed(map, step, points([120, 300, 180, 300, 180])), false);
});

test('絵文字を含む区画名も保護する幅が描画の文字幅を下回らない', () => {
  const group = { ...frameMap(264).groups[0], label: '📁📁📁📁', width: 300 };
  assert.ok(agreementHeadingBounds(group).width >= agreementTextWidth(group.label) * 14);
});

test('外へ接続する八部品の区画でも中央の部品を囲い込まず配置する', () => {
  const data = fixture(),
    chapter = data.flows[0].chapters[0];
  const original = data.components.find((c) => c.id === 'd')!;
  for (let i = 0; i < 5; i++) {
    const id = `extra${i}`;
    data.components.push({ ...original, id, label: `資料係${i}` });
    chapter.components.push(id);
  }
  chapter.steps.push({ ...chapter.steps[0], id: 'middleExit', source: 'extra2', target: 'a' });
  const map = layoutAgreement(data, chapter, 'network');
  assert.ok(map.width <= 960);
  assert.deepEqual(agreementSpacingViolations(map), []);
  const group = map.nodes.find((n) => n.component.id === 'extra2')!.group;
  assert.ok(new Set(map.nodes.filter((n) => n.group === group).map((n) => n.x)).size <= 2);
});

test('空いている隣接部品は曲がらず直接つなぐ', () => {
  const data = fixture(),
    map = layoutAgreement(data, data.flows[0].chapters[0], 'network');
  const i = map.steps.findIndex((s) => s.source === 'd' && s.target === 'e');
  assert.ok(map.corridors, '区画の通路配置で直接接続を確かめる');
  const line = routeAgreement(map, map.steps[i], i);
  assert.equal(line.points.length, 2);
  assert.equal(line.points[0].y, line.points[1].y);
});

for (const perspective of ['process', 'authentication'] as const)
  test(`斜め経路の観点でも区画の出入口までは直進する ${perspective}`, () => {
    const data = fixture(),
      chapter = data.flows[0].chapters[0];
    const base = layoutAgreement(data, chapter, 'network');
    base.steps = base.steps.map((s) => ({ ...s, perspective }));
    const map = corridorAgreement(base);
    for (const [i, s] of map.steps.entries()) {
      const source = map.nodes.find((n) => n.component.id === s.source)!;
      const target = map.nodes.find((n) => n.component.id === s.target)!;
      if (source.group === target.group) continue;
      const p = routeAgreement(map, s, i).points;
      for (const [a, b] of [
        [p[0], p[1]],
        [p.at(-2)!, p.at(-1)!],
      ])
        assert.ok(a.x === b.x || a.y === b.y);
    }
    assert.ok(map.width <= 960);
    assert.deepEqual(agreementSpacingViolations(map), []);
  });

for (const count of [5, 6])
  test(`長い見出しの${count}部品の区画でも中央から外へ接続できる`, () => {
    const data = fixture(),
      chapter = data.flows[0].chapters[0];
    for (const c of data.components.filter((c) => ['d', 'e', 'f'].includes(c.id)))
      c.facts.find((f) => f.key === 'zone')!.value = '資料を整理する担当の区画'.repeat(6);
    const original = data.components.find((c) => c.id === 'd')!;
    for (let i = 3; i < count; i++) {
      const id = `aux${i}`;
      data.components.push({ ...structuredClone(original), id, label: `資料係${i}` });
      chapter.components.push(id);
    }
    chapter.steps.push({ ...chapter.steps[0], id: 'middleExit', source: 'e', target: 'a' });
    const map = layoutAgreement(data, chapter, 'network');
    const group = map.nodes.find((n) => n.component.id === 'e')!.group;
    assert.equal(map.nodes.filter((n) => n.group === group).length, count);
    assert.ok(map.width <= 960);
    assert.deepEqual(agreementSpacingViolations(map), []);
    for (const g of map.groups) assert.equal(agreementHeading(g).lines.join(''), g.label);
  });

const insideRegions = (map: AgreementMap): number => {
  let count = 0;
  if (!map.groups.length) return count;
  map.steps.forEach((step, i) => {
    const group = (id: string) => map.nodes.find((n) => n.component.id === id)!.group;
    if (step.intent === 'block' || group(step.source) !== group(step.target)) return;
    const region = map.groups.find((g) => g.id === group(step.source))!,
      line = routeAgreement(map, step, i),
      { badge } = line;
    count++;
    for (const p of [
      ...line.points,
      ...(line.leader ?? []),
      { x: badge.x, y: badge.y },
      { x: badge.x + badge.width, y: badge.y + badge.height },
    ])
      assert.ok(
        p.x >= region.x + 16 &&
          p.y >= region.y + 16 &&
          p.x <= region.x + region.width - 16 &&
          p.y <= region.y + region.height - 16,
        `手順${i + 1}（${step.perspective}）が区画の枠の外か縁に出る: ${JSON.stringify(p)}`,
      );
  });
  return count;
};
const crowdedRegions = (sizes: number[], pairs: number[][], perspective = 'authentication') => {
  const names = sizes.flatMap((size, g) => Array.from({ length: size }, () => g));
  const components = names.map(
    (g, i) =>
      `component n${i} "窓口${i}" role="架空の窓口" { fact trustLevel state=confirmed value="${['internal', 'external'][g]}" }`,
  );
  const steps = pairs.map(
    ([a, b], i) =>
      `step s${i} n${a} -> n${b} perspective=${perspective} action="確認${i}" description="資料を確認します。" intent=allow`,
  );
  return parseDSL(
    `diagram "架空の窓口" { agreement {\n${components.join('\n')}\nflow f "確認" { chapter ch "確認の章" components=[${names.map((_, i) => `n${i}`).join(',')}] {\n${steps.join('\n')}\n} } } }`,
  ).diagram!.agreement!;
};

test('同じ区画の部品どうしの線と番号札は、全観点・幅・詳しさで枠の外へ回らない', () => {
  const data = parseDSL(
    readFileSync('tests/fixtures/agreement-review/spacing-roadmap.infra', 'utf8'),
  ).diagram!.agreement!;
  let count = 0;
  for (const perspective of ['process', 'network', 'authentication', 'security'] as const)
    for (const compact of [false, true])
      for (const parameters of [false, true]) {
        const map = layoutAgreement(
          data,
          data.flows[0].chapters[0],
          perspective,
          compact,
          parameters,
        );
        assert.deepEqual(agreementSpacingViolations(map), []);
        count += insideRegions(map);
      }
  assert.ok(count > 0);
});

test('一つの窓口へ往復が集まる区画でも、線を枠の外へ回さない', () => {
  const pairs = [1, 2, 3, 4, 5, 6].flatMap((i) => [
    [0, i],
    [i, 0],
  ]);
  const data = crowdedRegions([7], [...pairs, [1, 6]]);
  for (const parameters of [false, true]) {
    const map = layoutAgreement(
      data,
      data.flows[0].chapters[0],
      'authentication',
      false,
      parameters,
    );
    assert.deepEqual(agreementSpacingViolations(map), []);
    assert.equal(insideRegions(map), 13);
  }
});

test('線が多く通路を割り当てる配置でも、同じ区画の線を枠の下の共通通路へ出さない', () => {
  const pairs: number[][] = [];
  for (const start of [0, 5])
    for (let a = 0; a < 5; a++)
      for (let b = 0; b < 5; b++) if (a !== b) pairs.push([start + a, start + b]);
  pairs.push([0, 5]);
  const data = crowdedRegions([5, 5], pairs, 'security');
  const map = layoutAgreement(data, data.flows[0].chapters[0], 'security');
  assert.equal(map.groups.length, 2);
  assert.deepEqual(agreementSpacingViolations(map), []);
  assert.equal(insideRegions(map), 40);
});
