import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDSL } from '../src/core/parser.js';
import { layoutAgreement, agreementSpacingViolations } from '../src/core/agreement-view.js';

for (const name of [
  'spacing-dense',
  'spacing-roadmap',
  'spacing-signin',
  'network-12-chain',
  'self-column',
  'network-9-return',
  'network-3-return',
])
  test(`専用通路は固定間隔を保ち短時間で配置する: ${name}`, () => {
    const agreement = parseDSL(
      readFileSync(`tests/fixtures/agreement-review/${name}.infra`, 'utf8'),
    ).diagram!.agreement!;
    const samples: number[] = [];
    for (const compact of [false, true])
      for (let run = 0; run < 7; run++) {
        // 配置結果は agreement ごとに再利用されるため、複製して毎回の計算時間を測る。
        const fresh = structuredClone(agreement);
        const chapter = fresh.flows[0].chapters[0];
        const start = performance.now();
        const map = layoutAgreement(fresh, chapter, chapter.steps[0].perspective, compact);
        samples.push(performance.now() - start);
        if (name === 'spacing-dense') assert.ok(map.corridors);
        assert.deepEqual(agreementSpacingViolations(map), []);
        assert.ok(map.nodes.every((n) => n.fontSize >= 14));
        assert.equal('allowSharedSegments' in map, false);
      }
    // 初回の JIT や CI の混雑で一部の回だけ延びても、中央値は配置の計算量を表す。
    assert.ok(samples.sort((a, b) => a - b)[7] < 100, `配置中央値が100ms未満: ${samples}`);
  });

test('単純な二部品では余分な専用通路を作らず直接つなぐ', () => {
  const a = parseDSL(readFileSync('examples/agreement-order.infra', 'utf8')).diagram!.agreement!;
  const c = a.flows[0].chapters[0];
  c.components = ['customer', 'entry'];
  c.steps = [{ ...c.steps[0], facts: [] }];
  a.components.forEach((n) => (n.facts = []));
  for (const compact of [false, true]) {
    const map = layoutAgreement(a, c, 'process', compact);
    assert.equal(map.corridors, undefined);
    assert.deepEqual(agreementSpacingViolations(map), []);
  }
});

test('巨大な表示面積でも注記配置の探索を打ち切り全文の退避を妨げない', async () => {
  const { agreementAnnotations } = await import('../src/core/agreement-details.js');
  const a = parseDSL(readFileSync('tests/fixtures/agreement-review/spacing-dense.infra', 'utf8'))
    .diagram!.agreement!;
  const map = {
    ...layoutAgreement(a, a.flows[0].chapters[0], 'process'),
    width: 1_000_000,
    height: 1_000_000,
  };
  const requests = Array.from({ length: 100 }, (_, i) => ({
    id: `note${i}`,
    text: '架空の資料の受け渡しを確かめます。'.repeat(8),
    provisional: false,
    anchor: { x: 500_000, y: 500_000 },
  }));
  const start = performance.now();
  const notes = agreementAnnotations(map, requests);
  assert.ok(performance.now() - start < 500);
  assert.ok(notes.length > 0);
  assert.ok(notes.length < requests.length);
  assert.ok(
    notes.every(
      (n) =>
        n.shortened &&
        n.x >= 0 &&
        n.y >= 0 &&
        n.x + n.width <= map.width &&
        n.y + n.height <= map.height,
    ),
  );
});

test('注記の予算を先頭だけで使い切らず後ろの要求にも割り当てる', async () => {
  const { agreementAnnotations } = await import('../src/core/agreement-details.js');
  const requests = Array.from({ length: 20 }, (_, i) => ({
    id: `note${i}`,
    text: '資料の確認',
    provisional: false,
    anchor: { x: 500, y: 100 + i * 120 },
  }));
  const notes = agreementAnnotations(
    { width: 1000, height: 2600, nodes: [], groups: [], steps: [] },
    requests,
  );
  assert.deepEqual(
    notes.map((n) => n.id),
    requests.map((n) => n.id),
  );
});
