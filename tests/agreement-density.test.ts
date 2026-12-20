import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutAgreement, routeAgreement } from '../src/core/agreement-view.js';
import { densityFixture } from './fixtures/agreement-density.js';

for (const count of [3, 5, 8, 12])
  for (const uneven of [false, true])
    for (const perspective of ['process', 'network', 'authentication', 'security'] as const)
      for (const fanout of [false, true])
        test(`密な区画でも部品間に線と札の余白を保つ ${count}/${uneven}/${perspective}/${fanout}`, () => {
          const data = densityFixture(count, uneven, fanout),
            chapter = data.flows[0].chapters[0];
          const map = layoutAgreement(data, chapter, perspective);
          assert.deepEqual(map, layoutAgreement(data, chapter, perspective));
          for (const group of map.groups) {
            const nodes = map.nodes.filter((n) => n.group === group.id);
            if (nodes.length >= 5 && ['network', 'security'].includes(perspective))
              assert.ok(new Set(nodes.map((n) => n.x)).size >= 2);
          }
          for (const [i, a] of map.nodes.entries())
            for (const b of map.nodes.slice(i + 1)) {
              const dx = Math.max(a.x - b.x - b.width, b.x - a.x - a.width);
              const dy = Math.max(a.y - b.y - b.height, b.y - a.y - a.height);
              assert.ok(dx >= 48 || dy >= 48, `部品間の余白: ${dx}, ${dy}`);
            }
          for (const [i, step] of map.steps.entries()) {
            const line = routeAgreement(map, step, i);
            const onSegment = (
              a: { x: number; y: number },
              b: { x: number; y: number },
              p: { x: number; y: number },
            ) =>
              Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) < 0.001 &&
              p.x >= Math.min(a.x, b.x) - 0.001 &&
              p.x <= Math.max(a.x, b.x) + 0.001 &&
              p.y >= Math.min(a.y, b.y) - 0.001 &&
              p.y <= Math.max(a.y, b.y) + 0.001;
            const anchors = line.leader ?? [{ x: line.x, y: line.y }];
            assert.ok(
              anchors.some((anchor) =>
                line.points.slice(1).some((p, j) => onSegment(line.points[j], p, anchor)),
              ),
              '札を自分の線へつなぐ',
            );
          }
        });

test('密な区画の判定と終了経路でも再生の接頭辞で配置を変えない', () => {
  const data = densityFixture(12, true, true),
    chapter = data.flows[0].chapters[0];
  const steps = chapter.steps.filter((s) => s.perspective === 'network');
  steps[0].decision = '続けますか';
  steps[0].outcomes = ['続ける', '止める'];
  steps[1].branch = steps[0].id;
  steps[1].outcome = '続ける';
  steps[2].branch = steps[0].id;
  steps[2].outcome = '止める';
  steps[2].terminal = true;
  for (const compact of [false, true]) {
    const map = layoutAgreement(data, chapter, 'network', compact);
    const positions = map.nodes.map((n) => [n.x, n.y, n.width, n.height]);
    for (const [i, step] of map.steps.entries())
      assert.doesNotThrow(() => routeAgreement(map, step, i));
    assert.deepEqual(
      map.nodes.map((n) => [n.x, n.y, n.width, n.height]),
      positions,
    );
  }
});

test('広い分岐の後に長い直列があっても列を図幅の外へ押し出さない', () => {
  const data = densityFixture(12),
    chapter = data.flows[0].chapters[0];
  const steps = chapter.steps.filter((s) => s.perspective === 'process');
  steps.slice(0, 5).forEach((s) => {
    s.source = 'part0';
  });
  const map = layoutAgreement(data, chapter, 'process');
  for (const a of map.nodes) {
    assert.ok(a.x >= 0 && a.x + a.width <= map.width && a.y + a.height <= map.height);
    for (const b of map.nodes.filter((n) => n !== a))
      assert.ok(
        Math.max(a.x - b.x - b.width, b.x - a.x - a.width) >= 48 ||
          Math.max(a.y - b.y - b.height, b.y - a.y - a.height) >= 48,
      );
  }
  for (const [i, s] of map.steps.entries()) assert.doesNotThrow(() => routeAgreement(map, s, i));
});
