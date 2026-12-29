import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDSL } from '../src/core/parser.js';
import { serializeDSL } from '../src/core/serialize.js';
import { agreementDiagnostics } from '../src/core/agreement.js';
import {
  agreementPlayback,
  agreementLoopStart,
  rewindAgreementChoices,
  unreachableAgreementSteps,
} from '../src/core/agreement-playback.js';
import {
  readAgreementDraft,
  writeAgreementDraft,
  addAgreementStep,
} from '../src/core/agreement-editor.js';
import { agreementSequence } from '../src/agreement/sequence.js';
import { agreementBranchLegend } from '../src/core/agreement-legend.js';

const source = readFileSync('examples/agreement-branch.infra', 'utf8');
const parsed = () => parseDSL(source).diagram!;
const steps = () => parsed().agreement!.flows[0].chapters[0].steps;

test('シーケンスの確定位置とプレビューを別々に描き、重複と未再生の経路混入を防ぐ', () => {
  const agreement = parsed().agreement!;
  const items = steps();
  const route = [1, 2];
  const before = agreementSequence(agreement, items, route, 2);
  const overlap = agreementSequence(agreement, items, route, 2, 2);
  const classes = /<g class="([^"]*)" data-step="check"[^>]*aria-current="step"/
    .exec(overlap)![1]
    .split(/\s+/);
  assert(classes.includes('active') && classes.includes('preview'));
  assert.equal((overlap.match(/data-step="check"/g) ?? []).length, 1);
  assert.match(overlap, /class="sequence-preview-line"/);
  const currentLine = (svg: string) =>
    /data-step="check"[\s\S]*?class="sequence-line" d="([^"]+)"/.exec(svg)![1];
  assert.equal(currentLine(overlap), currentLine(before));
  const future = agreementSequence(agreement, items, route, 2, 4);
  assert.match(future, /data-step="store" data-preview-only="true"/);
  assert.doesNotMatch(future, /data-step="rejected"/);
  assert.deepEqual(route, [1, 2]);
  assert.equal(agreementSequence(agreement, items, route, 2), before);
});

test('判定まで共通部分を一度だけ読み、選択した経路の終了で止まる', () => {
  assert.deepEqual(agreementPlayback(steps(), {}), [1, 2]);
  assert.deepEqual(agreementPlayback(steps(), { check: '不足している' }), [1, 2, 3]);
  assert.deepEqual(agreementPlayback(steps(), { check: 'そろっている' }), [1, 2, 4, 5]);
  assert.deepEqual(agreementPlayback(steps(), { check: '不明な結果' }), [1, 2]);
});

test('入れ子の判定は親経路を尊重し、選び直す地点以降の選択を捨てる', () => {
  const items = steps();
  items[3] = { ...items[3], decision: '保管できたか', outcomes: ['できた', 'できない'] };
  items[4] = { ...items[4], branch: 'store', outcome: 'できた' };
  items.push({ ...items[2], id: 'unavailable', branch: 'store', outcome: 'できない' });
  assert.deepEqual(agreementPlayback(items, { check: 'そろっている' }), [1, 2, 4]);
  assert.deepEqual(
    agreementPlayback(items, { check: 'そろっている', store: 'できない' }),
    [1, 2, 4, 6],
  );
  assert.deepEqual(agreementPlayback(items, { check: '不足している', store: 'できた' }), [1, 2, 3]);
  assert.deepEqual(
    rewindAgreementChoices(items, { check: 'そろっている', store: 'できた' }, 'store'),
    { check: 'そろっている' },
  );
  assert.deepEqual(
    rewindAgreementChoices(items, { check: 'そろっている', store: 'できた' }, 'check'),
    {},
  );
});

test('分岐なしの直線は記述順を保つ', () => {
  assert.deepEqual(
    agreementPlayback(
      steps().map(
        ({ decision: _d, outcomes: _o, branch: _b, outcome: _r, terminal: _t, ...s }) => s,
      ),
      {},
    ),
    [1, 2, 3, 4, 5],
  );
});

test('DSL と保存 JSON を往復しても判定・経路・終了地点を失わない', () => {
  const result = parseDSL(source);
  assert.deepEqual(result.diagnostics, []);
  const encoded = serializeDSL(result.diagram!);
  assert.equal(serializeDSL(parseDSL(encoded).diagram!), encoded);
  const agreement = result.diagram!.agreement!;
  assert.deepEqual(readAgreementDraft(writeAgreementDraft(agreement)), agreement);
});

test('不正な判定、存在しない結果、前方参照、別観点、経路の欠落を日本語で診断する', () => {
  for (const [before, after, code] of [
    [
      'outcomes=["そろっている", "不足している"]',
      'outcomes=["同じ", "同じ"]',
      'agreement.decision',
    ],
    [
      'branch=check outcome="不足している"',
      'branch=missing outcome="不足している"',
      'agreement.branch',
    ],
    ['branch=check outcome="不足している"', 'branch=check outcome="別の結果"', 'agreement.branch'],
    [
      'branch=check outcome="不足している"',
      'branch=accepted outcome="不足している"',
      'agreement.branch',
    ],
    [
      'step rejected desk -> visitor perspective=process',
      'step rejected desk -> visitor perspective=network',
      'agreement.branch',
    ],
    ['terminal=true', 'terminal="true"', 'agreement.terminal'],
  ]) {
    const result = parseDSL(source.replace(before, after));
    assert.ok(
      result.diagnostics.some((d) => d.code === code),
      `${code}: ${after}`,
    );
    assert.ok(result.diagnostics.every((d) => d.line > 0 && d.column > 0));
  }
  const agreement = parsed().agreement!;
  agreement.flows[0].chapters[0].steps.splice(2, 1);
  assert.ok(agreementDiagnostics(agreement).some((d) => d.code === 'agreement.decision.empty'));
});

test('シーケンスは選択した経路だけを表示し、現在の処理と仮を残す', () => {
  const agreement = parsed().agreement!;
  const items = steps();
  const sequence = agreementSequence(agreement, items, [1, 2, 4], 4);
  assert.match(sequence, /data-step="store"/);
  assert.doesNotMatch(sequence, /data-step="rejected"/);
  assert.match(sequence, /active tentative/);
  assert.match(sequence.replace(/<[^>]*>/g, ''), /（仮）/);
  assert.match(sequence, /data-source="desk" data-target="archive"/);
});

test('外部 JSON の不正な分岐も保存・読込・DSL 書き出しで拒否する', () => {
  const diagram = parsed();
  const agreement = diagram.agreement!;
  const draft = JSON.parse(writeAgreementDraft(agreement));
  agreement.flows[0].chapters[0].steps[2].branch = 'missing';
  draft.agreement = agreement;
  assert.throws(() => readAgreementDraft(JSON.stringify(draft)), /同じ章・観点で先に書いた判定/);
  assert.throws(() => writeAgreementDraft(agreement), /同じ章・観点で先に書いた判定/);
  assert.throws(() => serializeDSL(diagram), /同じ章・観点で先に書いた判定/);
});

test('シーケンスの遮断は正方向・逆方向・自己参照とも宛先の手前で停止する', () => {
  const agreement = parsed().agreement!;
  const base = steps()[0];
  for (const [source, target, expected] of [
    ['visitor', 'desk', /H 216/],
    ['desk', 'visitor', /H 104/],
    ['desk', 'desk', /h 46 v 25 H 104/],
  ] as const) {
    const blocked = { ...base, source, target, intent: 'block' as const };
    // 主体の列順は初出順なので、逆方向は先に通常の送信を置いて固定する。
    const items = source === 'desk' && target === 'visitor' ? [base, blocked] : [blocked];
    const index = items.length;
    const sequence = agreementSequence(agreement, items, [index], index);
    assert.match(sequence, /sequence-blocked/);
    assert.match(sequence, /class="sequence-stop"/);
    assert.match(sequence, /止める設計/);
    assert.doesNotMatch(sequence, /marker-end=/);
    assert.match(sequence, expected);
    assert.doesNotMatch(sequence, /sequence-preview-stop-casing/);
    // 確認中の帯（現在の手順と重なる場合も）は、止まる印とその縁より先に描く。
    for (const position of [index, index + 1]) {
      const preview = agreementSequence(agreement, items, [index], position, index);
      const message = preview.slice(preview.indexOf('sequence-blocked'));
      const drawn = [...message.matchAll(/<path class="(sequence-[^"]+)"/g)].map((m) => m[1]);
      assert.deepEqual(drawn.slice(-2), ['sequence-preview-stop-casing', 'sequence-stop']);
      assert.ok(drawn.includes('sequence-preview-line'));
    }
  }
  const allowed = agreementSequence(agreement, [base], [1], 1);
  assert.match(allowed, /marker-end="url\(#sequence-arrow\)"/);
  assert.doesNotMatch(allowed, /class="sequence-stop"/);
});

test('重複した不正な outcomes に結果ごとの不足診断を大量に追加しない', () => {
  const agreement = parsed().agreement!;
  agreement.flows[0].chapters[0].steps[1].outcomes = Array(20000).fill('同じ結果');
  const diagnostics = agreementDiagnostics(agreement);
  assert.ok(diagnostics.some((d) => d.code === 'agreement.decision'));
  assert.equal(diagnostics.filter((d) => d.code === 'agreement.decision.empty').length, 0);
});

test('同じ観点の共通の終了後にある分岐を拒否し、別観点と兄弟経路の終了は妨げない', () => {
  const agreement = parsed().agreement!;
  const chapter = agreement.flows[0].chapters[0];
  const stop = { ...chapter.steps[0], id: 'commonStop', terminal: true };
  chapter.steps.splice(2, 0, stop);
  assert.ok(agreementDiagnostics(agreement).some((d) => d.code === 'agreement.branch.unreachable'));
  stop.perspective = 'network';
  assert.deepEqual(agreementDiagnostics(agreement), []);
  assert.deepEqual(agreementDiagnostics(parsed().agreement!), []);
});

test('全ての結果が終了した後の共通手順を診断し、追記を元の設計へ反映しない', () => {
  const agreement = parsed().agreement!;
  const original = structuredClone(agreement);
  assert.throws(
    () =>
      addAgreementStep(agreement, {
        source: '受付',
        target: '保管先',
        action: '到達しない追記',
        perspective: 'process',
        intent: 'allow',
        tentative: false,
      }),
    /到達する経路がありません/,
  );
  assert.deepEqual(agreement, original);
  const chapter = agreement.flows[0].chapters[0];
  chapter.steps.push({ ...chapter.steps[0], id: 'unreachableTail' });
  assert.deepEqual(
    agreementDiagnostics(agreement)
      .filter((d) => d.code === 'agreement.step.unreachable')
      .map((d) => d.message.includes('unreachableTail')),
    [true],
  );
  chapter.steps.at(-1)!.perspective = 'network';
  assert.deepEqual(agreementDiagnostics(agreement), []);
});

test('入れ子と複数の判定の到達性は、各選択を再生した結果と一致する', () => {
  const items = steps();
  items[3] = { ...items[3], decision: '保管の結果', outcomes: ['できた', 'できない'] };
  items[4] = { ...items[4], branch: 'store', outcome: 'できた' };
  items.push({ ...items[2], id: 'storeFailed', branch: 'store', outcome: 'できない' });
  items.push({ ...items[0], id: 'afterAllResults' });
  for (const terminal of [true, false]) {
    items[4].terminal = terminal;
    const reached = new Set<number>();
    for (const check of items[1].outcomes!)
      for (const store of items[3].outcomes!)
        for (const index of agreementPlayback(items, { check, store })) reached.add(index);
    assert.deepEqual(
      unreachableAgreementSteps(items).map((s) => s.id),
      items.filter((_s, i) => !reached.has(i + 1)).map((s) => s.id),
    );
  }
  const sequential = [
    { ...items[1], id: 'first', outcomes: ['a', 'b'] },
    { ...items[2], id: 'firstEnd', branch: 'first', outcome: 'a' },
    { ...items[0], id: 'firstContinues', branch: 'first', outcome: 'b' },
    { ...items[1], id: 'second', outcomes: ['a', 'b'] },
    { ...items[2], id: 'secondA', branch: 'second', outcome: 'a' },
    { ...items[2], id: 'secondB', branch: 'second', outcome: 'b' },
    { ...items[0], id: 'tail' },
  ];
  assert.deepEqual(
    unreachableAgreementSteps(sequential).map((s) => s.id),
    ['tail'],
  );
});

test('シーケンスの読み上げ名に現在の経路の主体・送受信・処理順を含める', () => {
  const agreement = parsed().agreement!;
  const sequence = agreementSequence(agreement, steps(), [1, 2, 4], 4);
  assert.match(sequence, /aria-label="[^"]*やり取りする相手：利用者、受付、保管先/);
  assert.match(sequence, /1番目、利用者から受付へ/);
  assert.match(
    sequence,
    /3番目、受付から保管先へ「資料を保管する」。仮の情報があります。現在の処理です。/,
  );
  assert.doesNotMatch(sequence, /不足を知らせる/);
});

test('静的な図の凡例は判定条件・結果ごとの番号・終了応答を結び付ける', () => {
  const legend = agreementBranchLegend(steps());
  assert.ok(legend.includes('2. 内容を確認する — 判定条件：必要な内容がそろっているか'));
  assert.ok(legend.includes('結果「そろっている」 → ステップ 4・5'));
  assert.ok(legend.includes('結果「不足している」 → ステップ 3'));
  assert.ok(legend.includes('3. 不足を知らせる — この応答で経路を終了'));
  assert.deepEqual(agreementBranchLegend([steps()[0]]), []);
});

test('シーケンスの長い主体名は省略せず固定を外す', () => {
  const agreement = parsed().agreement!;
  const name = '架空の長い受付名'.repeat(20);
  agreement.components[0].label = name;
  const sequence = agreementSequence(agreement, steps(), [1], 1);
  assert.match(sequence, /data-sticky="false"/);
  assert.ok(sequence.includes(`<title>${name}</title>`));
  assert.match(agreementSequence(parsed().agreement!, steps(), [1], 1), /data-sticky="true"/);
});

test('ループは章の読み終えた選択経路だけを最初へ戻し、未選択の判定では戻さない', () => {
  const items = steps();
  const success = { check: 'そろっている' };
  const failure = { check: '不足している' };
  assert.equal(agreementLoopStart(items, success, 5), undefined);
  assert.equal(agreementLoopStart(items, success, 4, true), undefined);
  assert.equal(agreementLoopStart(items, success, 5, true), 1);
  assert.equal(agreementLoopStart(items, failure, 3, true), 1);
  assert.equal(agreementLoopStart(items, {}, 2, true), undefined);
  assert.equal(agreementLoopStart(items, { check: '不明' }, 2, true), undefined);
  assert.equal(agreementLoopStart([], {}, 0, true), undefined);
  assert.equal(agreementLoopStart([{ ...items[0], terminal: true }], {}, 1, true), 1);
  assert.deepEqual(success, { check: 'そろっている' });
  assert.deepEqual(failure, { check: '不足している' });
});
