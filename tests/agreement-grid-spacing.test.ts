import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDSL } from '../src/core/parser.js';
import {
  layoutAgreement,
  agreementSpacingViolations,
  agreementTextLines,
  routeAgreement,
  agreementLineKey,
} from '../src/core/agreement-view.js';

for (const fixture of [
  'spacing-roadmap',
  'spacing-signin',
  'network-12-chain',
  'self-column',
  'network-9-return',
  'network-3-return',
])
  test(`横幅内の二次元配置と内容に合う箱を保つ: ${fixture}`, () => {
    const a = parseDSL(readFileSync(`tests/fixtures/agreement-review/${fixture}.infra`, 'utf8'))
      .diagram!.agreement!;
    const c = a.flows[0].chapters[0];
    for (const p of ['process', 'network', 'authentication', 'security'] as const) {
      if (!c.steps.some((s) => s.perspective === p)) continue;
      const map = layoutAgreement(a, c, p);
      assert.ok(map.width <= 960, `横幅: ${map.width}`);
      if (map.nodes.length > 2) assert.ok(new Set(map.nodes.map((n) => n.x)).size >= 2);
      for (const n of map.nodes) {
        const lines = agreementTextLines(n.component.label, (n.width - 16) / n.fontSize);
        assert.ok(
          n.height <= lines.length * (n.fontSize + 5) + 36,
          `名前と補助行以上に箱を高くしない: ${n.height}`,
        );
        assert.ok(n.fontSize >= 14);
      }
      assert.deepEqual(agreementSpacingViolations(map), []);
    }
  });

test('配置の再利用でも入力の変更を反映し、戻した図から次の図へ変更を漏らさない', () => {
  const a = parseDSL(readFileSync('tests/fixtures/agreement-review/spacing-dense.infra', 'utf8'))
      .diagram!.agreement!,
    c = a.flows[0].chapters[0];
  const first = layoutAgreement(a, c, 'process');
  assert.ok(first.corridors, '探索した配置のキャッシュ経路を確かめる');
  const x = first.nodes[0].x;
  first.nodes[0].x = -999;
  assert.equal(layoutAgreement(a, c, 'process').nodes[0].x, x);
  a.components[0].label = '変更した架空の受付';
  assert.equal(
    layoutAgreement(a, c, 'process').nodes.find((n) => n.component.id === a.components[0].id)!
      .component.label,
    '変更した架空の受付',
  );
});

test('探索を使わない割り当ても、二次元の部品と札・停止線・自己ループの間隔を保つ', async () => {
  const { assignedAgreement } = await import('../src/core/agreement-assigned.js');
  for (const name of [
    'spacing-dense',
    'spacing-roadmap',
    'spacing-signin',
    'self-column',
    'boundary-stops',
  ]) {
    const a = parseDSL(readFileSync(`tests/fixtures/agreement-review/${name}.infra`, 'utf8'))
      .diagram!.agreement!;
    const c = a.flows[0].chapters[0];
    for (const p of ['process', 'network', 'authentication', 'security'] as const) {
      if (!c.steps.some((s) => s.perspective === p)) continue;
      const initial = layoutAgreement(a, c, p);
      const start = performance.now();
      const map = assignedAgreement(initial);
      assert.ok(performance.now() - start < 100, '決まった割り当ては100ms未満');
      if (map.nodes.length > 2) assert.ok(new Set(map.nodes.map((n) => n.x)).size >= 2);
      assert.deepEqual(agreementSpacingViolations(map), []);
      for (const node of map.nodes) {
        const outgoing = [
          ...new Map(
            map.steps
              .filter((step) => step.source === node.component.id)
              .map((step) => [agreementLineKey(step), routeAgreement(map, step, 0)]),
          ).values(),
        ];
        for (const [i, line] of outgoing.entries())
          for (const other of outgoing.slice(i + 1)) {
            assert.ok(
              Math.abs(line.points[1].y - other.points[1].y) >= 24,
              '同じ端点から分かれる出口も24pxの行へ開く',
            );
          }
      }
      for (const [i, step] of map.steps.entries())
        if (step.source === step.target && step.intent !== 'block') {
          const line = routeAgreement(map, step, i);
          assert.notDeepEqual(
            line.points[0],
            line.points.at(-1),
            '自己ループの送り口と戻り口を分ける',
          );
        }
      assert.ok(map.nodes.every((n) => n.fontSize >= 14));
    }
  }
});

test('探索が重くなる密な図は、間隔を崩さず短時間で二次元へ直接割り当てる', () => {
  const a = parseDSL(readFileSync('tests/fixtures/agreement-review/spacing-dense.infra', 'utf8'))
      .diagram!.agreement!,
    c = a.flows[0].chapters[0],
    sample = c.steps[0];
  c.steps = a.components.flatMap((source, i) =>
    a.components.map((target, j) => ({
      ...sample,
      id: `dense-${i}-${j}`,
      source: source.id,
      target: target.id,
      intent: 'allow' as const,
      facts: [],
    })),
  );
  const start = performance.now(),
    map = layoutAgreement(a, c, 'process');
  assert.ok(performance.now() - start < 1000, '探索と予備割り当てを合わせ1秒未満');
  assert.ok(new Set(map.nodes.map((n) => n.x)).size >= 2);
  assert.deepEqual(agreementSpacingViolations(map), []);
});

test('高さ48pxの部品でも、予備通路の送り口・戻り口を上側の仮印から離す', async () => {
  const { assignedAgreement } = await import('../src/core/agreement-assigned.js');
  const a = parseDSL(readFileSync('tests/fixtures/agreement-review/spacing-roadmap.infra', 'utf8'))
      .diagram!.agreement!,
    c = a.flows[0].chapters[0];
  const initial = layoutAgreement(a, c, 'process');
  for (const [i, n] of initial.nodes.entries()) {
    n.height = 48;
    n.fontSize = 14;
    n.component.label = `受付${i}`;
  }
  const map = assignedAgreement(initial);
  assert.deepEqual(agreementSpacingViolations(map), []);
  assert.ok(map.nodes.every((n) => n.height === 48 && n.fontSize === 14));
});

test('32束の探索と予備割り当てを合わせても1秒未満で終わる', () => {
  const a = parseDSL(readFileSync('tests/fixtures/agreement-review/spacing-dense.infra', 'utf8'))
      .diagram!.agreement!,
    c = a.flows[0].chapters[0],
    sample = c.steps[0];
  c.steps = Array.from({ length: 32 }, (_, i) => ({
    ...sample,
    id: `bounded-${i}`,
    source: a.components[Math.floor(i / a.components.length)].id,
    target: a.components[i % a.components.length].id,
    intent: 'allow' as const,
    facts: [],
  }));
  const start = performance.now(),
    map = layoutAgreement(a, c, 'process');
  assert.ok(performance.now() - start < 1000, '32束の探索と予備割り当ては1秒未満');
  assert.deepEqual(agreementSpacingViolations(map), []);
});

test('最後が確定でも、共有束の仮の文字と自分の線の交差を検出する', () => {
  const a = parseDSL(readFileSync('tests/fixtures/agreement-review/spacing-signin.infra', 'utf8'))
      .diagram!.agreement!,
    c = a.flows[0].chapters[0],
    sample = c.steps[0];
  c.steps = [
    { ...sample, id: 'draft', facts: [{ key: 'permission', state: 'tentative', value: '確認中' }] },
    { ...sample, id: 'confirmed', facts: [] },
  ];
  const map = layoutAgreement(a, c, 'authentication'),
    line = routeAgreement(map, map.steps[0], 0);
  line.points.push({ x: line.x, y: line.y + 20 });
  assert.ok(agreementSpacingViolations(map).includes('仮の文字と自分の線の交差'));
});
