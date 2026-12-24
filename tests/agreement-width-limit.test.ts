import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parseDSL } from '../src/core/parser.js';
import { layoutAgreement, agreementSpacingViolations } from '../src/core/agreement-view.js';

const directory = 'tests/fixtures/agreement-review';
// 密な図は幅を広げて読む決まりのため、幅の上限から外す。
const dense = new Set(['spacing-dense.infra']);

test('境界で止める線が多い固定例も、退避配置へ落ちず 960px に収める', () => {
  for (const name of ['boundary-stops.infra', 'boundary-long-stops.infra']) {
    const agreement = parseDSL(readFileSync(`${directory}/${name}`, 'utf8')).diagram!.agreement!;
    const map = layoutAgreement(agreement, agreement.flows[0].chapters[0], 'network');
    assert.ok(map.width <= 960, `${name}: ${map.width}`);
    assert.deepEqual(agreementSpacingViolations(map), []);
  }
});

test('密な図を除く固定例は、全観点で幅 1280px を超えない', () => {
  for (const name of readdirSync(directory).filter((f) => f.endsWith('.infra') && !dense.has(f))) {
    const agreement = parseDSL(readFileSync(`${directory}/${name}`, 'utf8')).diagram?.agreement;
    if (!agreement) continue;
    for (const chapter of agreement.flows.flatMap((f) => f.chapters))
      for (const perspective of ['process', 'network', 'authentication', 'security'] as const) {
        if (!chapter.steps.some((s) => s.perspective === perspective)) continue;
        const map = layoutAgreement(agreement, chapter, perspective);
        assert.ok(map.width <= 1280, `${name} ${perspective}: ${map.width}`);
      }
  }
});

test('手順 10 以下の架空の図は、区画や停止線があっても幅 1280px を超えない', () => {
  // 決まった種から作るため、失敗した図を同じ形で再現できる。
  let seed = 20261224;
  const random = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * n);
  };
  for (let k = 0; k < 40; k++) {
    const count = 3 + random(10),
      zones = 1 + random(4),
      steps = 3 + random(8);
    const components = Array.from(
      { length: count },
      (_, i) =>
        `component c${i} "部品${i}" role="係" {\n fact zone state=confirmed value="区画${random(zones)}"\n fact trustLevel state=confirmed value="${['external', 'public', 'internal', 'confidential'][random(zones)]}"\n}`,
    );
    for (const perspective of ['network', 'security'] as const) {
      const lines = Array.from({ length: steps }, (_, i) => {
        const source = random(count);
        let target = random(count);
        if (target === source && random(5)) target = (source + 1) % count;
        const intent = random(5) ? 'allow' : 'block';
        return `step s${i} c${source} -> c${target} perspective=${perspective} action="送る" description="送ります。" intent=${intent}`;
      });
      const source = `diagram "架空${k}" { agreement {\n${components.join('\n')}\nflow f "流れ" { chapter c "章" components=[${components.map((_, i) => `c${i}`).join(',')}] {\n${lines.join('\n')}\n} } } }`;
      const agreement = parseDSL(source).diagram!.agreement!;
      const map = layoutAgreement(agreement, agreement.flows[0].chapters[0], perspective);
      assert.ok(map.width <= 1280, `${k} ${perspective}: ${map.width}\n${source}`);
      assert.deepEqual(agreementSpacingViolations(map), []);
    }
  }
});
