import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addAgreementStep,
  emptyAgreement,
  readAgreementDraft,
  remainingAgreementFacts,
  writeAgreementDraft,
  agreementDraftMaxBytes,
  defaultEditorOptions,
  readAgreementSession,
  placeAgreementComponent,
  agreementFromAnswers,
  AgreementHistory,
} from '../src/core/agreement-editor.js';
import { agreementDiagnostics } from '../src/core/agreement.js';
import { parseDSL } from '../src/core/parser.js';
import { readFileSync } from 'node:fs';

test('保存するUTF-8の大きさで上限を検証し、境界のファイルは再読込できる', () => {
  const agreement = addAgreementStep(emptyAgreement(), {
    source: 'API',
    target: '記録',
    action: '保存する',
    perspective: 'process',
    intent: 'allow',
    tentative: true,
  });
  const note = { key: 'notes', state: 'confirmed' as const, value: '' };
  agreement.components[0].facts.push(note);
  const overhead = Buffer.byteLength(writeAgreementDraft(agreement));
  note.value = 'あ'.repeat(Math.floor((agreementDraftMaxBytes - overhead) / 3));
  const content = writeAgreementDraft(agreement);
  assert(Buffer.byteLength(content) <= agreementDraftMaxBytes);
  assert.deepEqual(readAgreementDraft(content), agreement);
  note.value += 'あ';
  assert.throws(() => writeAgreementDraft(agreement), /2 MB 以下/);
  const compact = JSON.stringify({ format: 'omnodi-agreement-1', agreement });
  assert(Buffer.byteLength(compact) < agreementDraftMaxBytes);
  assert.throws(() => readAgreementDraft(compact), /2 MB 以下/);
});

test('白紙から分岐と戻りを記述順に保存し、同じ役割を共有する', () => {
  let agreement = emptyAgreement();
  const rows = [
    ['利用者', '受付 API', '申し込む'],
    ['受付 API', '記録', '保存する'],
    ['受付 API', '通知', '通知する'],
    ['通知', '利用者', '知らせる'],
    ['受付 API', '利用者', '結果を返す'],
  ];
  for (const [source, target, action] of rows)
    agreement = addAgreementStep(agreement, {
      source,
      target,
      action,
      perspective: 'process',
      intent: 'allow',
      tentative: true,
    });
  assert.equal(agreement.components.length, 4);
  assert.deepEqual(
    agreement.flows[0].chapters[0].steps.map((s) => s.action),
    rows.map((r) => r[2]),
  );
  assert.deepEqual(agreementDiagnostics(agreement), []);
  assert.deepEqual(readAgreementDraft(writeAgreementDraft(agreement)), agreement);
  assert.equal(remainingAgreementFacts(agreement).tentative, 9);
  assert(
    agreement.components.every((c) => c.facts.find((f) => f.key === 'cidr')?.state === 'undecided'),
  );
  assert(
    agreement.flows[0].chapters[0].steps.every((s) =>
      s.facts
        .filter((f) => ['port', 'permission', 'permissionScope'].includes(f.key))
        .every((f) => f.state === 'undecided' && f.value === undefined),
    ),
  );
});

test('区画だけを仮置きし、役割名から認証や通信を作らない', () => {
  const agreement = addAgreementStep(emptyAgreement(), {
    source: ' データベース ',
    target: 'データベース',
    action: '確認する',
    perspective: 'security',
    intent: 'block',
    tentative: false,
  });
  assert.equal(agreement.components.length, 1);
  assert.deepEqual(
    agreement.components[0].facts.find((f) => f.key === 'zone'),
    { key: 'zone', state: 'tentative', value: '検討中の区画' },
  );
  const step = agreement.flows[0].chapters[0].steps[0];
  assert.equal(step.intent, 'block');
  assert.equal(step.perspective, 'security');
  assert.equal(step.facts.find((f) => f.key === 'flowStatus')?.state, 'confirmed');
  assert.equal(step.facts.find((f) => f.key === 'permission')?.state, 'undecided');
});

test('13 部品になる直前に章を分け、空白の入力は元の設計を変えず拒否する', () => {
  let agreement = emptyAgreement();
  for (let i = 1; i < 12; i++)
    agreement = addAgreementStep(agreement, {
      source: `役割${i}`,
      target: `役割${i + 1}`,
      action: '渡す',
      perspective: 'process',
      intent: 'allow',
      tentative: true,
    });
  const original = structuredClone(agreement);
  const divided = addAgreementStep(agreement, {
    source: '役割12',
    target: '役割13',
    action: '渡す',
    perspective: 'process',
    intent: 'allow',
    tentative: true,
  });
  assert.equal(divided.flows[0].chapters.length, 2);
  assert.equal(divided.flows[0].chapters[0].components.length, 12);
  assert.equal(divided.flows[0].chapters[1].steps[0].source, agreement.components[11].id);
  assert.deepEqual(agreementDiagnostics(divided), []);
  assert.deepEqual(readAgreementDraft(writeAgreementDraft(divided)), divided);
  assert.throws(
    () =>
      addAgreementStep(agreement, {
        source: ' ',
        target: '役割1',
        action: '渡す',
        perspective: 'process',
        intent: 'allow',
        tentative: true,
      }),
    /入力/,
  );
  assert.deepEqual(agreement, original);
});

test('保存データは既存のモデル検証を通し、不正な状態や参照を拒否する', () => {
  const agreement = parseDSL(readFileSync('examples/agreement-order.infra', 'utf8')).diagram!
    .agreement!;
  assert.deepEqual(readAgreementDraft(writeAgreementDraft(agreement)), agreement);
  assert.throws(() => readAgreementDraft('{"format":"other"}'), /設計ファイル/);
  const invalid = structuredClone(agreement);
  invalid.components[0].facts.push({ key: 'cidr', state: 'undecided', value: '10.0.0.0/8' });
  assert.throws(() => readAgreementDraft(writeAgreementDraft(invalid)), /未定/);
  assert.deepEqual(readAgreementDraft(writeAgreementDraft(emptyAgreement())), emptyAgreement());
});

test('認証の区分はステップに持ち、部品名から本人確認とシステム権限を推測しない', () => {
  const agreement = addAgreementStep(emptyAgreement(), {
    source: '利用者',
    target: '本人確認',
    action: '確認を求める',
    perspective: 'authentication',
    intent: 'allow',
    tentative: true,
  });
  assert(agreement.components.every((c) => !c.facts.some((f) => f.key === 'authenticationKind')));
  assert.deepEqual(
    agreement.flows[0].chapters[0].steps[0].facts.find((f) => f.key === 'authenticationKind'),
    { key: 'authenticationKind', state: 'undecided' },
  );
  assert.throws(() => readAgreementDraft('{'), /JSON が壊れています/);
});

test('外部モデルの同名部品は黙って片方へ接続せず拒否する', () => {
  const agreement = addAgreementStep(emptyAgreement(), {
    source: 'API',
    target: '記録',
    action: '保存する',
    perspective: 'process',
    intent: 'allow',
    tentative: true,
  });
  agreement.components.push({ ...agreement.components[0], id: 'anotherApi', label: ' API ' });
  assert.throws(() => readAgreementDraft(writeAgreementDraft(agreement)), /同じ名前の部品/);
  assert.throws(
    () =>
      addAgreementStep(agreement, {
        source: 'API',
        target: '記録',
        action: '保存する',
        perspective: 'process',
        intent: 'allow',
        tentative: true,
      }),
    /同じ名前の部品/,
  );
});

test('3つの作り方が役割を共有し、方法・未定・章を第2版に保存する', () => {
  let agreement = placeAgreementComponent(emptyAgreement(), '利用者', '利用者', 'manual');
  agreement = placeAgreementComponent(agreement, '受付', 'API', 'manual');
  const original = structuredClone(agreement);
  const input = {
    source: '利用者',
    target: '受付',
    action: '処理を依頼する',
    perspective: 'process' as const,
    intent: 'allow' as const,
    tentative: true,
    placement: 'manual' as const,
  };
  const flow = addAgreementStep(agreement, input);
  const questions = agreementFromAnswers(
    agreement,
    { source: '利用者', service: '受付', storage: false, authentication: false },
    'manual',
  );
  assert.deepEqual(flow, questions);
  assert.deepEqual(agreement, original);
  assert.equal(flow.components.length, 2);
  assert.equal(flow.components[1].role, 'API');
  assert(flow.components.every((c) => c.facts.every((f) => f.state === 'undecided')));
  assert.equal(remainingAgreementFacts(flow).undecided, 19);
  for (const method of ['flow', 'components', 'questions'] as const) {
    const options = { method, placement: 'manual' as const };
    assert.deepEqual(readAgreementSession(writeAgreementDraft(flow, options)), {
      agreement: flow,
      options,
    });
  }
  assert.deepEqual(readAgreementSession(writeAgreementDraft(flow)).options, defaultEditorOptions());
  assert.throws(
    () =>
      readAgreementSession(
        JSON.stringify({
          format: 'omnodi-agreement-2',
          agreement: flow,
          options: { method: 'unknown', placement: 'manual' },
        }),
      ),
    /設計方法/,
  );
  for (const options of [undefined, { method: 'flow', placement: 'unknown' }])
    assert.throws(
      () =>
        readAgreementSession(
          JSON.stringify({ format: 'omnodi-agreement-2', agreement: flow, options }),
        ),
      /設計方法/,
    );
  assert.throws(
    () =>
      readAgreementSession(
        JSON.stringify({
          format: ['omnodi-agreement-2'],
          agreement: flow,
          options: { method: 'unknown' },
        }),
      ),
    /設計ファイル/,
  );
});

test('方法切替と質問の追加を取り消し、以降の変更から履歴を保護する', () => {
  const history = new AgreementHistory<{
    agreement: ReturnType<typeof emptyAgreement>;
    options: ReturnType<typeof defaultEditorOptions>;
  }>();
  let state = { agreement: emptyAgreement(), options: defaultEditorOptions() };
  const before = structuredClone(state);
  for (const method of ['components', 'questions', 'flow'] as const) {
    history.push(state);
    state = {
      agreement: agreementFromAnswers(
        state.agreement,
        { source: '利用者', service: '受付', storage: true, authentication: true },
        'manual',
      ),
      options: { method, placement: 'manual' },
    };
  }
  state.agreement.components[0].label = '変更後';
  for (let i = 0; i < 3; i++) state = history.pop()!;
  assert.deepEqual(state, before);
  assert.equal(history.pop(), undefined);
});

test('観点別に12部品を数え、既存章・分岐・戻り・共有IDを維持する', () => {
  let agreement = emptyAgreement();
  for (const perspective of ['process', 'network', 'authentication', 'security'] as const)
    for (let i = 0; i < 11; i++)
      agreement = addAgreementStep(agreement, {
        source: `${perspective}${i}`,
        target: `${perspective}${i + 1}`,
        action: '渡す',
        perspective,
        intent: 'allow',
        tentative: true,
      });
  assert.equal(agreement.flows[0].chapters.length, 1);
  assert.equal(agreement.flows[0].chapters[0].components.length, 48);
  agreement = addAgreementStep(agreement, {
    source: 'process11',
    target: '追加',
    action: '分岐する',
    perspective: 'process',
    intent: 'allow',
    tentative: true,
  });
  agreement = addAgreementStep(agreement, {
    source: '追加',
    target: 'process0',
    action: '戻る',
    perspective: 'process',
    intent: 'allow',
    tentative: true,
  });
  const chapters = agreement.flows[0].chapters;
  assert.equal(chapters.length, 2);
  assert.equal(chapters[0].steps.length, 44);
  assert.deepEqual(
    chapters[1].steps.map((s) => s.action),
    ['分岐する', '戻る'],
  );
  assert(chapters[0].components.includes(chapters[1].steps[1].target));
  assert.deepEqual(agreementDiagnostics(agreement), []);
});
