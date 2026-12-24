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

test('1 台あれば動く組を含む図も、手順 10 以下で幅 1280px を超えず、組がないときより広げない', () => {
  type Edge = [string, string];
  const build = (zones: Record<string, number>, edges: Edge[], view: string, grouped: boolean) => {
    const ids = Object.keys(zones);
    const components = ids.map((id) => {
      const number = /\d$/.exec(id)?.[0];
      return `component ${id} "部品${id[0]}役${number ? ` ${number}` : ''}" role="係" {\n fact zone state=confirmed value="区画${zones[id]}"\n${number && grouped ? ' fact redundancy state=confirmed value="1 台あれば動く"\n' : ''}}`;
    });
    const steps = edges.map(
      ([a, b], i) =>
        `step s${i} ${a} -> ${b} perspective=${view} action="送る" description="送ります。" intent=allow`,
    );
    return `diagram "架空" { agreement {\n${components.join('\n')}\nflow f "流れ" { chapter c "章" components=[${ids.join(',')}] {\n${steps.join('\n')}\n} } } }`;
  };
  const cases: [Record<string, number>, Edge[]][] = [
    // 組を縦に積むと通路が足りず、横へ広がっていた図
    [
      { A: 0, B: 1, C1: 1, C2: 1, D1: 0, D2: 0 },
      [
        ['D1', 'B'],
        ['D2', 'B'],
        ['B', 'C1'],
        ['B', 'C2'],
        ['B', 'C1'],
        ['B', 'C2'],
        ['D1', 'B'],
        ['D2', 'B'],
        ['A', 'D1'],
        ['A', 'D2'],
      ],
    ],
  ];
  // 決まった種から作るため、失敗した図を同じ形で再現できる。
  let seed = 20261225;
  const random = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * n);
  };
  while (cases.length < 30) {
    const units = ['A', 'B', 'C', 'D', 'E'].slice(0, 3 + random(3)).map((name, i) => {
      const count = i === 1 || random(2) ? 2 : 1;
      return count === 1 ? [name] : [`${name}1`, `${name}2`];
    });
    const zones = Object.fromEntries(
      units.flatMap((unit) => {
        const zone = random(3);
        return unit.map((id) => [id, zone]);
      }),
    );
    const edges: Edge[] = [];
    for (let i = 0; i < 12; i++) {
      const from = random(units.length);
      const to = (from + 1 + random(units.length - 1)) % units.length;
      const next = units[from].flatMap((a) => units[to].map((b): Edge => [a, b]));
      if (edges.length + next.length <= 10) edges.push(...next);
    }
    cases.push([zones, edges]);
  }
  let checked = 0;
  for (const [i, [zones, edges]] of cases.entries())
    for (const view of ['process', 'network', 'authentication', 'security'] as const) {
      const [map, plain] = [true, false].map((grouped) => {
        const agreement = parseDSL(build(zones, edges, view, grouped)).diagram!.agreement!;
        return layoutAgreement(agreement, agreement.flows[0].chapters[0], view);
      });
      if (!map.redundant) continue;
      checked++;
      const source = `${i} ${view}\n${build(zones, edges, view, true)}`;
      assert.ok(map.width <= 1280, `${map.width} ${source}`);
      assert.ok(map.width <= plain.width, `${plain.width} → ${map.width} ${source}`);
      assert.deepEqual(agreementSpacingViolations(map), [], source);
      // 斜めの線で描ける図を、組のために直角の通路へ変えない。
      if (view === 'process' || view === 'authentication')
        assert.ok(plain.corridors || !map.corridors, source);
    }
  assert.ok(checked >= 60, String(checked));
});
