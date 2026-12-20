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

test('初出が早い保存先より、そこへ送る処理を先に並べる', () => {
  const data = densityFixture(5),
    chapter = data.flows[0].chapters[0];
  const original = chapter.steps.find((s) => s.perspective === 'network')!;
  chapter.steps = [
    [0, 2],
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 4],
    [4, 0],
  ].map(([source, target], i) => ({
    ...original,
    id: `route${i}`,
    source: `part${source}`,
    target: `part${target}`,
  }));
  const map = layoutAgreement(data, chapter, 'network');
  const order = [...map.nodes].sort((a, b) => a.x - b.x || a.y - b.y).map((n) => n.component.id);
  assert.ok(order.indexOf('part1') < order.indexOf('part2'));
});

test('同じ部品間を行き来する番号札が増えたら縦の通路を広げる', () => {
  const data = densityFixture(3),
    chapter = data.flows[0].chapters[0];
  const original = chapter.steps.find((s) => s.perspective === 'authentication')!;
  chapter.steps = [
    [0, 1],
    [0, 2],
    [1, 2],
    [2, 1],
    [1, 1],
    [2, 2],
  ].map(([source, target], i) => ({
    ...original,
    id: `route${i}`,
    action: `資料の処理${i}`,
    source: `part${source}`,
    target: `part${target}`,
  }));
  const map = layoutAgreement(data, chapter, 'authentication');
  const a = map.nodes.find((n) => n.component.id === 'part1')!,
    b = map.nodes.find((n) => n.component.id === 'part2')!;
  assert.equal(a.x, b.x);
  assert.ok(Math.abs(a.y - b.y) - Math.min(a.height, b.height) >= 150);
});

for (const width of [750, 900, 1080])
  test(`文字を縮小せず列を下段へ回せる幅 ${width}`, () => {
    for (const count of [3, 5, 8, 12])
      for (const perspective of ['process', 'network', 'authentication', 'security'] as const) {
        const data = densityFixture(count, true, true),
          chapter = data.flows[0].chapters[0];
        const map = layoutAgreement(data, chapter, perspective, false, width);
        assert.equal(map.width, width);
        for (const node of map.nodes)
          assert.ok(
            node.x >= 0 && node.x + node.width <= width && node.y + node.height <= map.height,
          );
        for (const [i, step] of map.steps.entries())
          assert.doesNotThrow(() => routeAgreement(map, step, i));
      }
  });

for (const width of [320, 338, 363, 392])
  test(`狭い画面でも図を横にはみ出さず文字の幅を残す ${width}`, () => {
    const data = densityFixture(12, true, true),
      chapter = data.flows[0].chapters[0];
    for (const perspective of ['process', 'network', 'authentication', 'security'] as const) {
      const map = layoutAgreement(data, chapter, perspective, true, width);
      assert.equal(map.width, width);
      for (const node of map.nodes) assert.ok(node.x >= 0 && node.x + node.width <= width);
      for (const [i, step] of map.steps.entries())
        assert.doesNotThrow(() => routeAgreement(map, step, i));
    }
  });

test('部品名は語の途中を避けて折り返す', async () => {
  const { agreementComponentLines } = await import('../src/core/agreement-view.js');
  assert.deepEqual(agreementComponentLines('架空の操作ツール', 6.6), ['架空の操作', 'ツール']);
});
test('7文字の部品名を一行で読める幅を残す', async () => {
  const { agreementComponentLines } = await import('../src/core/agreement-view.js');
  const data = densityFixture(8, true),
    chapter = data.flows[0].chapters[0];
  data.components.forEach((c) => {
    c.label = 'ブラウザの入口';
  });
  for (const perspective of ['process', 'network', 'authentication', 'security'] as const) {
    const map = layoutAgreement(data, chapter, perspective, false, 1040);
    for (const node of map.nodes)
      assert.equal(
        agreementComponentLines(node.component.label, (node.width - 16) / node.fontSize).length,
        1,
      );
  }
});

test('語の区切りを取得できない環境でも文字単位で部品名を読める', async () => {
  const { execFileSync } = await import('node:child_process');
  const moduleURL = new URL('../src/core/agreement-view.ts', import.meta.url).href;
  const result = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type',
      'module',
      '-e',
      `
 Reflect.set(Intl,'Segmenter',undefined);
 const {agreementComponentLines}=await import(${JSON.stringify(moduleURL)});
 process.stdout.write(JSON.stringify(agreementComponentLines('架空の操作ツール',6.6)));
 `,
    ],
    { encoding: 'utf8' },
  );
  assert.deepEqual(JSON.parse(result), ['架空の操作ツ', 'ール']);
});

test('仮の印を持つ長い直列も折り返した列で配置できる', async () => {
  const { emptyAgreement, addAgreementStep } = await import('../src/core/agreement-editor.js');
  let data = emptyAgreement();
  for (let i = 1; i < 13; i++)
    data = addAgreementStep(data, {
      source: `役割${i}`,
      target: `役割${i + 1}`,
      action: '渡す',
      perspective: 'process',
      intent: 'allow',
      tentative: true,
    });
  for (const width of [750, 843, 1040, 1160]) {
    const map = layoutAgreement(data, data.flows[0].chapters[0], 'process', false, width);
    for (const [i, step] of map.steps.entries())
      assert.doesNotThrow(() => routeAgreement(map, step, i));
  }
});
