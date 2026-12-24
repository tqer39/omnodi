import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDSL } from '../src/core/parser.js';
import {
  agreementEscapedSteps,
  agreementSpacingViolations,
  layoutAgreement,
} from '../src/core/agreement-view.js';

/**
 * 区画の中の線を枠の外へ出さない決まりを入れる前（main の cc7d3be）に、線がすでに枠の中だった架空の図の大きさ。
 * 種から図を作り直せる。先頭の 3 件は、探索の予算が尽きて幅が 6 倍以上の退避配置に落ちた例。
 */
const sizes: { seed: number; big: boolean; width: number; height: number }[] = JSON.parse(
  readFileSync('tests/fixtures/agreement-region-size.json', 'utf8'),
);

/**
 * 同じ区画の線を枠内に収める配置が予算内に見つからない図。
 * 大きさと、枠の外へ出る線の本数（escaped）は main の cc7d3be の値で、main はどれも退避配置にしない。
 */
const escapes: { seed: number; big: boolean; width: number; height: number; escaped: number }[] =
  JSON.parse(readFileSync('tests/fixtures/agreement-region-escapes.json', 'utf8'));

function diagram(seed: number, big: boolean) {
  let state = seed * 7919 + 13;
  const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const between = (a: number, b: number) => a + Math.floor(random() * (b - a + 1));
  const regions = between(1, big ? 3 : 4);
  const members = Array.from({ length: regions }, () => between(1, big ? 7 : 4))
    .flatMap((size, region) => Array<number>(size).fill(region))
    .slice(0, 12);
  if (members.length < 2) members.push(0);
  const components = members.map(
    (region, i) =>
      `component n${i} "窓口${i}" role="架空の窓口" { fact trustLevel state=confirmed value="z${region}"\n fact zone state=${random() < 0.1 ? 'tentative' : 'confirmed'} value="z${region}" }`,
  );
  const perspective = (['process', 'network', 'authentication', 'security'] as const)[seed % 4];
  const count = big ? between(20, 48) : between(2, 14);
  const steps = Array.from({ length: count }, (_, i) => {
    const source = between(0, members.length - 1);
    let target = between(0, members.length - 1);
    if (source === target && random() < 0.8) target = (source + 1) % members.length;
    const intent = random() < 0.12 ? 'block' : 'allow';
    return `step s${i} n${source} -> n${target} perspective=${perspective} action="確認${i}" description="資料を確認します。" intent=${intent}`;
  });
  const compact = random() < 0.5,
    parameters = random() < 0.5;
  const agreement = parseDSL(
    `diagram "架空の窓口" { agreement {\n${components.join('\n')}\nflow f "確認" { chapter ch "確認の章" components=[${members.map((_, i) => `n${i}`).join(',')}] {\n${steps.join('\n')}\n} } } }`,
  ).diagram!.agreement!;
  return { agreement, perspective, compact, parameters };
}

test('線がもともと枠の中だった図は、退避配置に落ちず、大きさも前の版から大きく悪くならない', () => {
  assert.ok(sizes.length >= 60);
  for (const { seed, big, width, height } of sizes) {
    const { agreement, perspective, compact, parameters } = diagram(seed, big);
    const map = layoutAgreement(
      agreement,
      agreement.flows[0].chapters[0],
      perspective,
      compact,
      parameters,
    );
    const label = `種 ${seed}（${perspective}）: ${width}x${height} → ${map.width}x${map.height}`;
    assert.ok(map.width <= width * 1.1, label);
    assert.ok(map.height <= height * 1.25, label);
    assert.deepEqual(agreementSpacingViolations(map), [], label);
    assert.deepEqual(agreementEscapedSteps(map), [], label);
  }
});

test('線を枠内に収められない図は、横長の退避配置にせず前の版と同じ配置に戻す', () => {
  assert.equal(escapes.length, 21);
  const fallen: string[] = [];
  for (const { seed, big, width, height, escaped } of escapes) {
    const { agreement, perspective, compact, parameters } = diagram(seed, big);
    const map = layoutAgreement(
      agreement,
      agreement.flows[0].chapters[0],
      perspective,
      compact,
      parameters,
    );
    const label = `種 ${seed}（${perspective}）: ${width}x${height} → ${map.width}x${map.height}`;
    if (!map.escapes) {
      // 探索がよくなって枠内に収まるのはよい。前の版より横長になれば、退避配置に落ちている。
      if (map.width > width * 1.1) fallen.push(label);
      assert.deepEqual(agreementEscapedSteps(map), [], label);
      continue;
    }
    assert.deepEqual([map.width, map.height], [width, height], label);
    assert.ok(agreementEscapedSteps(map).length > 0, label);
    assert.ok(agreementEscapedSteps(map).length <= escaped, label);
    assert.deepEqual(agreementSpacingViolations(map), [], label);
  }
  // main で退避配置に落ちた件数は 0。
  assert.deepEqual(fallen, []);
});
