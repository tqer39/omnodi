import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseDSL } from '../src/core/parser.js';
import {
  agreementOneIsEnough,
  agreementRedundancies,
  agreementRedundancyNote,
} from '../src/core/agreement-redundancy.js';
import {
  agreementEscapedSteps,
  agreementSpacingViolations,
  agreementStackBounds,
  layoutAgreement,
} from '../src/core/agreement-view.js';
import { agreementSinglePoints, inspectAgreement } from '../src/core/inspection.js';
import { agreementPerspectives } from '../src/core/model.js';

const source = readFileSync('examples/agreement-redundant.infra', 'utf8');
const parse = (text: string) => {
  const result = parseDSL(text);
  assert.deepEqual(result.diagnostics, []);
  const agreement = result.diagram!.agreement!;
  return { agreement, chapter: agreement.flows[0].chapters[0] };
};
const found = (text: string) => {
  const { agreement, chapter } = parse(text);
  return agreementRedundancies(chapter, agreement.components);
};
const fact = (value: string, state = 'confirmed') =>
  agreementOneIsEnough({ key: 'redundancy', state, value } as never);

test('冗長化の欄に 1 台あれば動くと書いた値だけを読む', () => {
  assert.deepEqual(fact('2 台のうち 1 台あれば動く'), { total: 2 });
  assert.deepEqual(fact('３台中１台あれば続く'), { total: 3 });
  assert.deepEqual(fact('どちらか 1 台あれば動く'), {});
  for (const value of [
    '二系統',
    '複数にする',
    'なし',
    '3 台のうち 2 台あれば動く',
    '1 台あれば動く。止まったら待機へ切り替える',
    '待機が 1 台あれば動く',
    '1 台あれば動くかは未確認',
    '1 台あれば動かない',
  ])
    assert.equal(fact(value), undefined, value);
  assert.equal(agreementOneIsEnough({ key: 'redundancy', state: 'undecided' }), undefined);
});

test('同じ役割・名前・つながりの組をまとめ、切り替える組はまとめない', () => {
  const groups = found(source);
  assert.deepEqual(groups, [
    { members: ['apiA', 'apiB'], label: '予約 API A・B', tentative: false },
  ]);
  assert.equal(agreementRedundancyNote(groups[0]), '2 台のうち 1 台あれば動く');
  const tentative = found(
    source.replaceAll(
      'redundancy state=confirmed value="2 台',
      'redundancy state=tentative value="2 台',
    ),
  );
  assert.equal(agreementRedundancyNote(tentative[0]), '2 台のうち 1 台あれば動く（仮）');
});

test('図に書いてあることが食い違う組はまとめない', () => {
  const change = (from: string, to: string) => {
    assert.ok(source.includes(from), from);
    return found(source.replace(from, to));
  };
  // 片方だけ別の役割・名前・情報
  assert.deepEqual(change('"予約 API B" role="API"', '"予約 API B" role="集計"'), []);
  assert.deepEqual(change('"予約 API B"', '"在庫 API B"'), []);
  assert.deepEqual(change('"予約 API B"', '"予約 API A"'), []);
  assert.deepEqual(change('"予約 API A" role', '"予約 API" role'), []);
  // 「DB」「IPv6」の末尾は番号ではない
  const named = (a: string, b: string) =>
    found(source.replaceAll('"予約 API A"', `"${a}"`).replaceAll('"予約 API B"', `"${b}"`));
  assert.deepEqual(named('予約 DA', '予約 DB'), []);
  assert.deepEqual(named('予約 IPv4', '予約 IPv6'), []);
  assert.deepEqual(named('予約 API 110', '予約 API 111'), []);
  assert.deepEqual(named('予約 API 1.1', '予約 API 1.2'), []);
  assert.deepEqual(named('予約 API 1-1', '予約 API 1-2'), []);
  assert.equal(named('予約 api-1', '予約 api-2')[0].label, '予約 api-1・2');
  // 2 桁の番号は全部を番号として読む
  assert.deepEqual(
    named('予約 API 10', '予約 API 11').map((g) => [g.members, g.label]),
    [[['apiA', 'apiB'], '予約 API 10・11']],
  );
  // 書いてある台数と図の台数が違う
  assert.deepEqual(found(source.replaceAll('2 台のうち 1 台', '3 台のうち 1 台')), []);
  // 片方だけつながりが違う
  assert.deepEqual(change('step saveB apiB -> primary', 'step saveB apiB -> standby'), []);
  assert.deepEqual(
    change(
      'apiB -> primary perspective=network action="データ区画へ接続する"',
      'apiB -> primary perspective=network action="読み取る"',
    ),
    [],
  );
  // 組の中で送り合う
  assert.deepEqual(change('step saveB apiB -> primary', 'step saveB apiB -> apiA'), []);
  // 切り替える組
  assert.deepEqual(
    found(source.replaceAll('2 台のうち 1 台あれば動く', '止まったら切り替える')),
    [],
  );
});

test('台数の指定がなければ、同じ名前の全員がそろう組だけをまとめる', () => {
  const three = (last: string) =>
    found(`diagram "x" { agreement {
${['1', '2', '3'].map((n) => `component a${n} "集計 ${n}" role="係" { fact redundancy state=confirmed value="1 台あれば動く" }`).join('\n')}
component from "受付" role="係"
component to "保存" role="係"
flow f "流れ" { chapter c "章" components=[from,a1,a2,a3,to] {
${['a1', 'a2', 'a3'].map((id) => `step in${id} from -> ${id} perspective=process action="送る" description="送ります。" intent=allow`).join('\n')}
step o1 a1 -> to perspective=process action="送る" description="送ります。" intent=allow
step o2 a2 -> to perspective=process action="送る" description="送ります。" intent=allow
step o3 a3 -> ${last} perspective=process action="送る" description="送ります。" intent=allow
} } } }`);
  assert.deepEqual(
    three('to').map((g) => g.members),
    [['a1', 'a2', 'a3']],
  );
  assert.deepEqual(three('from'), []);
});

test('まとめる箱は、展開した部品の並びをそのままおおい、線や番号札を隠さない', () => {
  for (const text of [
    source,
    source.replaceAll(
      'redundancy state=confirmed value="2 台',
      'redundancy state=tentative value="2 台',
    ),
  ]) {
    const { agreement, chapter } = parse(text);
    for (const perspective of agreementPerspectives)
      for (const compact of [false, true]) {
        const map = layoutAgreement(agreement, chapter, perspective, compact);
        const box = agreementStackBounds(map, map.redundant![0]);
        assert.ok(box, `${perspective} ${compact}`);
        const [a, b] = ['apiA', 'apiB'].map((id) => map.nodes.find((n) => n.component.id === id)!);
        assert.deepEqual(
          [box.x, box.y, box.width, box.y + box.height],
          [a.x, a.y, a.width, b.y + b.height],
        );
        assert.deepEqual(agreementSpacingViolations(map), []);
        assert.deepEqual(agreementEscapedSteps(map), []);
      }
  }
});

test('探索で収まらない密な図でも、組を縦に積んでまとめられる', () => {
  const extra = Array.from({ length: 34 }, (_, i) => {
    const parts = ['visitor', 'entrance', 'primary', 'standby', 'identity'];
    const [a, b] = [parts[i % 5], parts[(i + 1 + (Math.floor(i / 5) % 4)) % 5]];
    return `step more${i} ${a} -> ${b} perspective=network action="送る ${i}" description="送ります。" intent=allow`;
  }).join('\n');
  const { agreement, chapter } = parse(source.replace('step login', `${extra}\nstep login`));
  const map = layoutAgreement(agreement, chapter, 'network');
  assert.ok(agreementStackBounds(map, map.redundant![0]));
  assert.deepEqual(agreementSpacingViolations(map), []);
});

test('1 台あれば動く組には止まる印を付けず、読んだ欄を範囲に書く', () => {
  // 両方が書き込んだ後に続きがあると、書いた順の判定だけでは最後に着く B から続くことになる。
  const { agreement, chapter } = parse(
    source.replace(
      'step login',
      'step reply primary -> standby perspective=network action="写しを送る" description="写しを送ります。" intent=allow\nstep login',
    ),
  );
  const groups = agreementRedundancies(chapter, agreement.components);
  const points = agreementSinglePoints(chapter, (id) => id, groups);
  assert.deepEqual(Object.fromEntries(points.marks), {
    entrance: 'stop',
    primary: 'stop',
    standby: 'stop',
  });
  assert.equal(agreementSinglePoints(chapter).marks.get('apiB'), 'stop');
  assert.match(inspectAgreement(agreement).unread[0], /1 台あれば動く/);
  assert.doesNotMatch(inspectAgreement(agreement).results[0].note!, /予約 API/);
});
