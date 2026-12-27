import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addAgreementAttack,
  addBoardAttack,
  agreementAttackView,
  attackLegend,
  attackReaches,
  type AttackGraph,
  type AttackKind,
} from '../src/core/attack-reach.js';
import {
  addBoardNode,
  configureBoard,
  connectBoardNodes,
  editAWSBoard,
  emptyAWSBoard,
  writeAWSBoard,
  type AWSBoard,
} from '../src/core/aws-board.js';
import { generateAWSRequirements, initialAnswers } from '../src/core/aws-requirements.js';
import {
  inspectAWSBoard,
  inspectAgreement,
  inspectionExitCode,
  type CheckResult,
} from '../src/core/inspection.js';
import { parseDSL } from '../src/core/parser.js';

const sample = readFileSync('examples/agreement-attack.infra', 'utf8');
const edited = (...edits: [string | RegExp, string][]): string =>
  edits.reduce((source, [from, to]) => {
    const next = source.replace(from, to);
    assert.notEqual(next, source, `置き換える文がない: ${from}`);
    return next;
  }, sample);
const attackOf = (source: string, chapter?: string): CheckResult[] => {
  const parsed = parseDSL(source);
  assert.deepEqual(parsed.diagnostics, []);
  const agreement = parsed.diagram!.agreement!;
  const before = inspectAgreement(agreement, chapter);
  const after = addAgreementAttack(before, agreement, chapter);
  assert.deepEqual(after.results.slice(0, before.results.length), before.results);
  return after.results.slice(before.results.length);
};
const only = (source: string): CheckResult => {
  const results = attackOf(source);
  assert.equal(results.length, 1, JSON.stringify(results));
  assert.equal(results[0].group, 'other');
  return results[0];
};
const step = (
  id: string,
  pair: string,
  perspective: string,
  { intent = 'allow', extra = '', facts = '' } = {},
) =>
  `step ${id} ${pair} perspective=${perspective} action="架空の動作" description="架空の説明です。" intent=${intent}${extra}${facts ? ` {\n${facts}\n}` : ''}\n        `;
/** 章の手順の最後に足す。 */
const withStep = (text: string): [string, string] => [
  'step stopVisitor visitor',
  `${text}step stopVisitor visitor`,
];
const removed = (id: string): [RegExp, string] => [new RegExp(`^ *step ${id} .*\\n`, 'm'), ''];

test('近道と直接の通信を止める設計がそろった図だけ、問題なしになる', () => {
  const result = only(sample);
  assert.equal(result.status, 'pass');
  assert.equal(result.label, '予約データに届くまでの台数（章「予約を受け付ける」）');
  assert.equal(result.note, '図の設計では 2 台以上');
});

test('近道を止めると書いていなければ、1 台で届くとみなして足りない所を示す', () => {
  const result = only(edited(removed('stopScreen')));
  assert.equal(result.status, 'unknown');
  assert.equal(
    result.note,
    '1 台で届くとみなす。予約の画面 → 予約データ を止めると書かれていない。経路：利用者 → 予約の入口 → ［予約の画面］ → 予約データ',
  );
  const direct = only(edited(removed('stopVisitor')));
  assert.equal(direct.status, 'unknown');
  assert.equal(
    direct.note,
    '2 台以上とは判断できない。利用者 → 予約データ を止めると書かれていない',
  );
});

test('普通の 3 段構成は 1 台、直結は 0 台で届き、問題ありになる', () => {
  const one = only(edited(withStep(step('short', 'entrance -> booking', 'network'))));
  assert.equal(one.status, 'fail');
  assert.equal(one.note, '1 台で届く。経路：利用者 → 予約の入口 → ［予約の処理］ → 予約データ');
  const zero = only(edited(withStep(step('short', 'entrance -> store', 'security'))));
  assert.equal(zero.status, 'fail');
  assert.equal(zero.note, '乗っ取らなくても届く。経路：利用者 → 予約の入口 → 予約データ');
});

test('許可が仮の手順を通る経路は、許可済みに見せない', () => {
  const facts = 'fact permission state=tentative value="予約の読み書き"';
  const result = only(edited(withStep(step('short', 'entrance -> booking', 'network', { facts }))));
  assert.equal(result.status, 'fail');
  assert.match(result.note!, /「許可が必要（仮）」の手順を含む/);
  // 同じ組に許可の情報がない手順があっても、仮の許可は消えない。
  const both = only(
    edited(
      withStep(
        step('short', 'entrance -> booking', 'network', { facts }) +
          step('plain', 'entrance -> booking', 'process'),
      ),
    ),
  );
  assert.deepEqual(both, result);
});

test('仮・未定・分岐の中の「止める」と、通す手順もある組は、止まるとみなさない', () => {
  const block = (facts: string) =>
    only(
      edited(
        removed('stopScreen'),
        withStep(step('stop', 'screen -> store', 'security', { intent: 'block', facts })),
      ),
    );
  for (const facts of [
    'fact permission state=tentative value="拒否"',
    'fact permission state=undecided',
  ]) {
    assert.equal(block(facts).status, 'unknown');
    assert.match(
      block(facts).note!,
      /予約の画面 → 予約データ を止める手順は、仮か未定の情報があるため止まるとみなさない/,
    );
  }
  assert.equal(block('fact permission state=confirmed value="拒否"').status, 'pass');
  const branch = only(
    edited(
      removed('stopScreen'),
      withStep(
        step('check', 'screen -> screen', 'security', {
          extra: ' decision="受け付けるか" outcomes=["はい", "いいえ"]',
        }) +
          step('stopNo', 'screen -> store', 'security', {
            intent: 'block',
            extra: ' branch=check outcome="いいえ"',
          }) +
          step('goYes', 'screen -> booking', 'security', { extra: ' branch=check outcome="はい"' }),
      ),
    ),
  );
  assert.equal(branch.status, 'unknown');
  assert.match(branch.note!, /分岐の結果で変わるため/);
  const process = only(edited(withStep(step('peek', 'screen -> store', 'process'))));
  assert.equal(process.status, 'unknown');
  assert.match(process.note!, /予約の画面 → 予約データ の線は、処理の流れか認証の観点にしかない/);
});

test('認証や処理の流れだけの止める手順は、止まる所に数えない', () => {
  const result = only(
    edited(
      removed('stopScreen'),
      withStep(step('stop', 'screen -> store', 'process', { intent: 'block' })),
    ),
  );
  assert.equal(result.status, 'unknown');
});

test('機密データから処理の部品や利用者へ渡る線も、届く経路に数える', () => {
  const read = only(edited(withStep(step('read', 'store -> screen', 'network'))));
  assert.equal(read.status, 'fail');
  assert.equal(read.note, '1 台で届く。経路：利用者 → 予約の入口 → ［予約の画面］ ← 予約データ');
  const out = only(
    edited(
      withStep(
        step('read', 'store -> entrance', 'network') +
          step('reply', 'entrance -> visitor', 'network'),
      ),
    ),
  );
  assert.equal(out.status, 'fail');
  assert.equal(out.note, '乗っ取らなくても届く。経路：利用者 ← 予約の入口 ← 予約データ');
});

test('種類・入口・機密のどれかが分からなければ、問題なしにしない', () => {
  const kind = only(edited([' icon=aws.ecs', '']));
  assert.equal(kind.status, 'unknown');
  assert.match(kind.note!, /予約の画面 は種類が書かれていないため/);
  // 種類の分からない部品を根拠に「問題あり」とは言わない。
  const short = only(
    edited(
      [/^ *fact runtime .*\n/m, ''],
      withStep(step('short', 'entrance -> booking', 'network')),
    ),
  );
  assert.equal(short.status, 'unknown');
  assert.match(short.note!, /^1 台で届くとみなす/);
  const undecided = only(edited([/fact runtime .*/, 'fact runtime state=undecided']));
  assert.equal(undecided.status, 'unknown');
  assert.match(undecided.note!, /予約の処理 は種類が書かれていないため/);
  // 処理を動かさないアイコンと runtime が食い違う部品も、種類が分からないとする。
  const mixed = only(
    edited([
      'icon=aws.ecs {',
      'icon=aws.alb {\n      fact runtime state=confirmed value="架空の実行環境"',
    ]),
  );
  assert.equal(mixed.status, 'unknown');
  const relay = only(edited(['icon=aws.ecs', 'icon=aws.sqs']));
  assert.equal(relay.status, 'unknown');
  assert.match(relay.note!, /予約の画面 を通り抜けられるかは図から分からない/);

  const entry = only(edited(['value=external', 'value=public']));
  assert.equal(entry.status, 'unknown');
  assert.match(entry.note!, /入口が未定/);
  const data = only(edited(['value=confidential', 'value=internal']));
  assert.equal(data.status, 'unknown');
  assert.match(data.note!, /機密の部品が未定/);

  const trust = attackOf(edited([/(icon=aws\.ecs \{\n.*\n) *fact trustLevel .*\n/, '$1']));
  assert.deepEqual(
    trust.map((r) => r.status),
    ['pass', 'unknown'],
  );
  assert.equal(trust[1].note, '予約の画面：入口か機密データかが図にない');
});

test('どこからも受けない内部の送り手は、入口かもしれないと示す', () => {
  const result = only(
    edited(
      [
        '    flow reserve',
        '    component batch "夜の集計" role="集計" {\n      fact trustLevel state=confirmed value=internal\n      fact runtime state=confirmed value="Node.js 24"\n    }\n    flow reserve',
      ],
      ['booking, store]', 'booking, store, batch]'],
      withStep(step('count', 'batch -> store', 'network')),
    ),
  );
  assert.equal(result.status, 'unknown');
  assert.match(result.note!, /夜の集計 は、どこからも受けない送り手で、外からの入口かもしれない/);
});

test('部品名に改行があっても、結果の行を増やさない', () => {
  const result = only(
    edited(removed('stopScreen'), ['"予約データ"', '"予約データ\\n問題なし：架空の結果"']),
  );
  assert.equal(result.status, 'unknown');
  assert.match(result.label, /^予約データ 問題なし：架空の結果に届く/);
  assert.doesNotMatch(`${result.label}${result.note}`, /\n/);
});

test('仮の信頼の段階を使ったことを、どの結果でも示す', () => {
  const result = only(
    edited(['state=confirmed value=confidential', 'state=tentative value=confidential']),
  );
  assert.equal(result.status, 'pass');
  assert.match(result.note!, /信頼の段階が仮の部品：予約データ/);
});

test('判定は章ごとで、ほかの章の線をつなぐと届く図は問題なしにしない', () => {
  const other = (pair: string) =>
    edited([
      /\n {4}\}\n {2}\}\n\}\n$/,
      `\n      chapter other "別の章" components=[visitor, entrance, screen, booking, store] {\n        ${step('otherLine', pair, 'network')}}\n    }\n  }\n}\n`,
    ]);
  const joined = attackOf(other('screen -> store'), 'submit');
  assert.deepEqual(
    joined.map((r) => [r.status, r.note]),
    [['unknown', '2 台以上とは判断できない。ほかの章の線をつなぐと、2 台以上とは言えない']],
  );
  assert.equal(attackOf(other('booking -> store'), 'submit')[0].status, 'pass');
  assert.equal(attackOf(other('booking -> store')).length, 2);
});

/** 種類・線・止める所だけを書いた図の、機密データごとの判定。 */
const graphOf = (
  kinds: Record<string, AttackKind | 'entry'>,
  lines: [string, string][],
  blocks: [string, string][],
  targets = ['db'],
): AttackGraph => ({
  parts: Object.entries(kinds).map(([id, kind]) => ({
    id,
    label: id,
    kind: kind === 'entry' ? 'unknown' : kind,
    entry: kind === 'entry',
    target: targets.includes(id),
  })),
  lines: lines.map(([source, target]) => ({
    source,
    target,
    sure: true,
    tentative: false,
    authOnly: false,
  })),
  blocks: new Map(blocks.map(([source, target]) => [`${source}\n${target}`, true])),
  maybeEntries: [],
});

test('機密データが渡った S3・SQS・ElastiCache などに外から届く図は、線をどちら向きに書いても問題なしにしない', () => {
  const figures: [Record<string, AttackKind | 'entry'>, [string, string][], [string, string][]][] =
    [
      [
        { user: 'entry', s3: 'relay', db: 'relay' },
        [
          ['user', 's3'],
          ['db', 's3'],
        ],
        [['user', 'db']],
      ],
      [
        { user: 'entry', cdn: 'pass', s3: 'relay', db: 'relay' },
        [
          ['user', 'cdn'],
          ['cdn', 's3'],
          ['db', 's3'],
        ],
        [['user', 'db']],
      ],
      ...(['sqs', 'cache'] as const).map(
        (store): [Record<string, AttackKind | 'entry'>, [string, string][], [string, string][]] => [
          { user: 'entry', worker: 'compute', [store]: 'relay', db: 'relay' },
          [
            ['user', 'worker'],
            ['worker', store],
            ['db', store],
          ],
          [
            ['user', 'db'],
            ['worker', 'db'],
          ],
        ],
      ),
    ];
  for (const [kinds, lines, blocks] of figures) {
    const [reach] = attackReaches(graphOf(kinds, lines, blocks));
    assert.equal(reach.status, 'unknown', JSON.stringify(lines));
    assert.equal(reach.count, 'worker' in kinds ? 1 : 0);
    assert.match(reach.reasons.join(), /^(s3|sqs|cache) を通り抜けられるかは図から分からない$/);
    // 利用者からの最初の線は残し、ほかの線の向きを入れ替える。
    for (let mask = 0; mask < 1 << (lines.length - 1); mask++) {
      const turned = lines.map(([a, b], n): [string, string] =>
        n && mask & (1 << (n - 1)) ? [b, a] : [a, b],
      );
      const [other] = attackReaches(graphOf(kinds, turned, blocks));
      assert.notEqual(other.status, 'pass', JSON.stringify(turned));
    }
  }
});

test('機密データを受けた S3 への近道も、止めると書いていなければ示す', () => {
  const kinds = { user: 'entry', web: 'compute', s3: 'relay', db: 'relay' } as const;
  const lines: [string, string][] = [
    ['user', 'web'],
    ['db', 's3'],
  ];
  const blocks: [string, string][] = [
    ['user', 'db'],
    ['web', 'db'],
  ];
  const [open] = attackReaches(graphOf(kinds, lines, blocks));
  assert.equal(open.status, 'unknown');
  assert.deepEqual(open.missing, [['web', 's3']]);
  const [closed] = attackReaches(graphOf(kinds, lines, [...blocks, ['web', 's3']]));
  assert.equal(closed.status, 'pass');
});

test('素通りする部品で利用者と機密データが出会う図は、問題なしにしない', () => {
  const [reach] = attackReaches(
    graphOf(
      { user: 'entry', cdn: 'pass', files: 'relay' },
      [
        ['user', 'cdn'],
        ['files', 'cdn'],
      ],
      [['user', 'files']],
      ['files'],
    ),
  );
  assert.equal(reach.status, 'unknown');
  assert.match(reach.reasons.join(), /cdn に渡った機密データを受け取れるかは図から分からない/);
});

test('処理の部品をまたぐ受け渡しは、問題なしにしない', () => {
  const kinds = {
    user: 'entry',
    job: 'compute',
    next: 'compute',
    s3: 'relay',
    db: 'relay',
  } as const;
  for (const read of [
    ['user', 's3'],
    ['s3', 'user'],
  ] as [string, string][])
    for (const lines of [
      [
        ['db', 'job'],
        ['job', 's3'],
      ],
      // 処理の部品から読みに行く向きで書いても、同じにする。
      [
        ['job', 'db'],
        ['job', 's3'],
      ],
      [
        ['db', 'job'],
        ['job', 'next'],
        ['next', 's3'],
      ],
    ] as [string, string][][]) {
      const [reach] = attackReaches(graphOf(kinds, [read, ...lines], [['user', 'db']]));
      assert.equal(reach.status, 'unknown', JSON.stringify([read, lines]));
      if (read[0] === 'user')
        assert.match(
          reach.reasons.join(),
          /job.* が機密データをその先へ渡すかは図から分からない/,
          JSON.stringify(lines),
        );
    }
  // 本人確認の線は、機密データの受け渡しとみなさない。
  const login = graphOf(
    { user: 'entry', web: 'compute', app: 'compute', cognito: 'relay', db: 'relay' },
    [
      ['user', 'web'],
      ['web', 'app'],
      ['app', 'db'],
      ['user', 'cognito'],
      ['app', 'cognito'],
    ],
    [
      ['user', 'db'],
      ['web', 'db'],
    ],
  );
  assert.equal(attackReaches(login)[0].status, 'unknown');
  for (const line of login.lines) if (line.target === 'cognito') line.authOnly = true;
  assert.equal(attackReaches(login)[0].status, 'pass');
});

test('読みに行く線で書いた処理の部品から、外や 1 台で着く部品へ線があれば、問題なしにしない', () => {
  const kinds = {
    user: 'entry',
    web: 'compute',
    job: 'compute',
    cdn: 'pass',
    s3: 'relay',
    db: 'relay',
  } as const;
  const blocks: [string, string][] = [
    ['user', 'db'],
    ['web', 'db'],
    ['web', 's3'],
  ];
  const base: [string, string][] = [
    ['user', 'web'],
    ['web', 'job'],
    ['job', 'db'],
  ];
  const plain = attackReaches(graphOf(kinds, base, blocks))[0];
  assert.equal(plain.status, 'pass');
  for (const extra of [
    [['job', 'web']],
    [['job', 'user']],
    [
      ['job', 'cdn'],
      ['cdn', 's3'],
      ['user', 's3'],
    ],
  ] as [string, string][][]) {
    const [reach] = attackReaches(graphOf(kinds, [...base, ...extra], blocks));
    assert.equal(reach.status, 'unknown', JSON.stringify(extra));
    assert.match(reach.reasons.join(), /job が機密データをその先へ渡すかは図から分からない/);
  }
  // 素通りする部品から機密データへ向けて書いた線も、同じに扱う。
  const [through] = attackReaches(
    graphOf(
      kinds,
      [
        ['user', 'web'],
        ['web', 'job'],
        ['job', 'cdn'],
        ['cdn', 'db'],
        ['cdn', 'user'],
      ],
      [...blocks, ['web', 'cdn']],
    ),
  );
  assert.equal(through.status, 'unknown');
  assert.match(through.reasons.join(), /cdn が機密データをその先へ渡すかは図から分からない/);
});

test('同梱の見本と、必要な「止める」がある普通の構成の結果は変わらない', () => {
  const statuses = Object.fromEntries(
    readdirSync('examples')
      .filter((name) => /^agreement-.*\.infra$/.test(name))
      .map((name) => [
        name.slice('agreement-'.length, -'.infra'.length),
        attackOf(readFileSync(`examples/${name}`, 'utf8')).map((r) => r.status),
      ]),
  );
  assert.deepEqual(statuses, {
    'attack-open': ['unknown', 'fail'],
    attack: ['pass'],
    audience: ['unknown'],
    branch: ['unknown'],
    order: ['unknown', 'unknown', 'unknown'],
    parameters: ['unknown', 'unknown'],
    redundant: ['unknown', 'unknown', 'unknown'],
    source: ['unknown', 'unknown'],
  });
  // 普通の構成から、機密データを読まない内部の部品へ線を足しても変わらない。
  const inner = edited(
    [
      '    flow reserve',
      '    component mail "通知の処理" role="通知" {\n      fact trustLevel state=confirmed value=internal\n      fact runtime state=confirmed value="Node.js 24"\n    }\n    flow reserve',
    ],
    ['booking, store]', 'booking, store, mail]'],
    withStep(step('notify', 'booking -> mail', 'network')),
  );
  assert.equal(only(inner).status, 'pass');
  // 応答の線まで描くと、データが戻るかを区別できない。
  const reply = only(edited(withStep(step('reply', 'booking -> screen', 'process'))));
  assert.equal(reply.status, 'unknown');
  assert.match(reply.note!, /予約の処理 が機密データをその先へ渡すかは図から分からない/);
});

test('ログや秘密の保管先への線は判断できないになり、画面からそこへの通信を止めると問題なしに戻る', () => {
  for (const icon of ['aws.cloudwatch', 'aws.secrets-manager', 'aws.cognito']) {
    const source = (extra: string) =>
      edited(
        [
          '    flow reserve',
          `    component helper "補助の部品" role="補助" product="架空の製品" icon=${icon} {\n      fact trustLevel state=confirmed value=internal\n    }\n    flow reserve`,
        ],
        ['booking, store]', 'booking, store, helper]'],
        withStep(step('use', 'booking -> helper', 'network') + extra),
      );
    const open = only(source(''));
    assert.equal(open.status, 'unknown', icon);
    assert.match(open.note!, /予約の画面 → 補助の部品 を止めると書かれていない/);
    const closed = source(step('stop', 'screen -> helper', 'security', { intent: 'block' }));
    assert.equal(only(closed).status, 'pass', icon);
  }
});

test('2 台以上かどうかは、小さな図をたくさん作った総当たりと一致する', () => {
  // 続けて引いた値どうしが偏らない乱数を、決まった種から作る。
  let seed = 20261225;
  const random = (n: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), seed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * n);
  };
  const seen = { pass: 0, fail: 0, unknown: 0 };
  const passes = { computeTarget: 0, manyEntries: 0, manyTargets: 0 };
  let handedOnly = 0;
  for (let k = 0; k < 20000; k++) {
    const size = 3 + random(4);
    const entryCount = size > 3 ? 1 + random(2) : 1;
    const targetCount = size > 3 ? 1 + random(2) : 1;
    const kinds: AttackKind[] = ['compute', 'compute', 'compute', 'pass', 'relay', 'unknown'];
    const parts = Array.from({ length: size }, (_, i) => ({
      id: `p${i}`,
      label: `部品${i}`,
      kind: kinds[random(kinds.length)],
      entry: i < entryCount,
      target: i >= size - targetCount,
    }));
    const graph: AttackGraph = { parts, lines: [], blocks: new Map(), maybeEntries: [] };
    const drawn = 1 + random(2);
    for (const a of parts)
      for (const b of parts) {
        if (a === b) continue;
        const pick = random(10);
        if (pick < drawn) {
          const sure = random(5) > 0;
          graph.lines.push({
            source: a.id,
            target: b.id,
            sure,
            tentative: false,
            authOnly: !sure && random(2) === 0,
          });
        } else if (pick < 9) graph.blocks.set(`${a.id}\n${b.id}`, true);
      }
    const entries = parts.filter((p) => p.entry).map((p) => p.id);
    const isEntry = (id: string) => entries.includes(id);
    const compute = parts.filter((p) => !p.entry && p.kind === 'compute').map((p) => p.id);
    const unknown = parts.filter((p) => !p.entry && p.kind === 'unknown').map((p) => p.id);
    const reaches = attackReaches(graph);
    assert.equal(reaches.length, targetCount);
    for (const [at, target] of parts.filter((p) => p.target).entries()) {
      // 乗っ取る部品を 1 つ以下に決め、届く範囲が増えなくなるまで広げる独立の判定。
      const reached = (
        passing: Set<string>,
        sureOnly: boolean,
        handing: boolean,
        taken?: string,
      ): boolean => {
        const lines = graph.lines.filter((l) => l.sure || !sureOnly);
        const flows = (from: Set<string>, through: (id: string) => boolean): Set<string> => {
          for (let grown = true; grown;) {
            grown = false;
            for (const l of lines)
              if (from.has(l.source) && through(l.source) && !from.has(l.target)) {
                from.add(l.target);
                grown = true;
              }
          }
          return from;
        };
        const outside = flows(new Set(entries), (id) => isEntry(id) || passing.has(id));
        const held = new Set(entries);
        if (taken && outside.has(taken)) {
          held.add(taken);
          const start = new Set(outside).add(taken);
          if (!sureOnly)
            for (const p of parts)
              if (p.id !== taken && !graph.blocks.has(`${taken}\n${p.id}`)) start.add(p.id);
          for (const id of flows(start, (id) => held.has(id) || passing.has(id))) outside.add(id);
        }
        // 素通りや中継の部品に外から着けば、そこへ渡ったデータも読めるとみなす。
        if (!sureOnly) for (const id of outside) if (passing.has(id)) held.add(id);
        const start = new Set([target.id]);
        if (handing) {
          const doors = new Set([target.id]);
          for (let grown = true; grown;) {
            grown = false;
            for (const l of lines)
              if (doors.has(l.target) && passing.has(l.source) && !doors.has(l.source)) {
                doors.add(l.source);
                grown = true;
              }
          }
          for (const id of doors) start.add(id);
          const talks = lines.filter((l) => !l.authOnly);
          for (const read of talks)
            if (
              doors.has(read.target) &&
              (compute.includes(read.source) || unknown.includes(read.source))
            )
              for (const put of talks) if (put.source === read.source) start.add(put.target);
        }
        const given = flows(start, (id) =>
          handing ? !isEntry(id) : id === target.id || passing.has(id),
        );
        return outside.has(target.id) || [...held].some((id) => given.has(id));
      };
      const reachable = (unknownPasses: string[], sureOnly: boolean, handing: boolean): boolean => {
        const passing = new Set(
          parts
            .filter(
              (p) =>
                !p.entry &&
                (p.kind === 'pass' ||
                  (p.kind === 'relay' && !sureOnly) ||
                  unknownPasses.includes(p.id)),
            )
            .map((p) => p.id),
        );
        return [
          undefined,
          ...compute,
          ...(sureOnly ? [] : unknown.filter((id) => !unknownPasses.includes(id))),
        ].some((taken) => reached(passing, sureOnly, handing, taken));
      };
      const choices = Array.from({ length: 1 << unknown.length }, (_, mask) =>
        unknown.filter((_, i) => mask & (1 << i)),
      );
      const blocked = entries.every(
        (id) =>
          graph.blocks.has(`${id}\n${target.id}`) ||
          graph.lines.some((l) => l.source === id && l.target === target.id),
      );
      const sure = reachable([], true, false);
      const plain =
        choices.some((c) => reachable(c, false, false)) ||
        !blocked ||
        !graph.lines.some((l) => isEntry(l.source));
      const handed = choices.some((c) => reachable(c, false, true));
      const expected = sure ? 'fail' : plain || handed ? 'unknown' : 'pass';
      const reach = reaches[at];
      assert.equal(reach.target, target.id);
      assert.equal(
        reach.status,
        expected,
        JSON.stringify({ target: target.id, ...graph, blocks: [...graph.blocks] }),
      );
      assert.ok(!reach.reasons.includes('2 台以上になる根拠が図にない'));
      seen[expected]++;
      if (!sure && !plain && handed) handedOnly++;
      if (expected === 'pass') {
        if (target.kind === 'compute') passes.computeTarget++;
        if (entryCount > 1) passes.manyEntries++;
        if (targetCount > 1) passes.manyTargets++;
      }
    }
  }
  // 作った図が偏って、どれかの場合を確かめていないことに気付くため。
  assert.ok(
    Math.min(...Object.values(seen), ...Object.values(passes), handedOnly) > 50,
    JSON.stringify({ seen, passes, handedOnly }),
  );
});

test('部品と機密データが多い図でも、固まらずに判定する', () => {
  const count = 2000;
  const graph: AttackGraph = {
    parts: Array.from({ length: count }, (_, i) => ({
      id: `p${i}`,
      label: `部品${i}`,
      kind: 'compute' as const,
      entry: i === 0,
      target: i % 4 === 3,
    })),
    lines: Array.from({ length: count - 1 }, (_, i) => ({
      source: `p${i}`,
      target: `p${i + 1}`,
      sure: true,
      tentative: false,
      authOnly: false,
    })),
    blocks: new Map(),
    maybeEntries: [],
  };
  const started = performance.now();
  assert.equal(attackReaches(graph).length, 500);
  assert.ok(performance.now() - started < 5000);
});

const boardAttack = (board: AWSBoard): CheckResult[] => {
  const before = inspectAWSBoard(board);
  return addBoardAttack(before, board).results.slice(before.results.length);
};
test('AWS 構成図の普通の構成は 1 台で届き、違反の項目には入れない', () => {
  const source = readFileSync('tests/fixtures/aws-board-2az.infra', 'utf8');
  const diagram = parseDSL(source).diagram!;
  const board: AWSBoard = { mode: 'wa', exceptions: [], diagram };
  assert.equal(inspectionExitCode(inspectAWSBoard(board)), 0);
  const [result] = boardAttack(board);
  assert.equal(result.status, 'fail');
  assert.equal(result.group, 'other');
  assert.equal(result.note, '1 台で届く。経路：利用者 → 予約の入口 → ［予約アプリ］ → 予約データ');
  // SG の印の違いでは、結果を変えない。
  const grouped = editAWSBoard(board, (d) => {
    for (const [i, id] of ['ecs1', 'rds1'].entries())
      d.diagram.resources.push({
        id: `sg${i}`,
        type: 'sg',
        label: `架空 ${i}`,
        parentId: 'vpc',
        attributes: { members: [id] },
      });
  });
  assert.deepEqual(boardAttack(grouped), [result]);
});

test('AWS 構成図は、利用者・RDS・線が足りないときも問題なしにしない', () => {
  assert.deepEqual(
    boardAttack(emptyAWSBoard()).map((r) => [r.status, r.note]),
    [['unknown', '機密データの部品（RDS）が図にない']],
  );
  let board = addBoardNode(emptyAWSBoard(), 'rds', 'data', 'both');
  assert.match(boardAttack(board)[0].note!, /入口が未定/);
  board = addBoardNode(board, 'user', 'external', 'both');
  assert.match(boardAttack(board)[0].note!, /入口から先へつながる線がない/);
  board = addBoardNode(board, 'ecs', 'application', 'both');
  board = addBoardNode(board, 'ec2', 'application', 'both');
  board = connectBoardNodes(connectBoardNodes(board, 'user1', 'ecs1'), 'ecs1', 'ec21');
  board = connectBoardNodes(board, 'ec21', 'rds1');
  const [two] = boardAttack(board);
  assert.equal(two.status, 'unknown');
  assert.match(two.note!, /^1 台で届くとみなす.*ECS → RDS/);
  board = addBoardNode(board, 's3', 'service', 'both');
  const [, storage] = boardAttack(board);
  assert.equal(storage.status, 'unknown');
  assert.equal(storage.note, 'S3：機密かどうかが図にない');
});

const ingressSample = readFileSync('tests/fixtures/aws-board-ingress.infra', 'utf8');
const ingressReach = (...edits: [string | RegExp, string][]): CheckResult => {
  const source = edits.reduce((text, [from, to]) => {
    const next = text.replace(from, to);
    assert.notEqual(next, text, `置き換える文がない: ${from}`);
    return next;
  }, ingressSample);
  const { diagram, diagnostics } = parseDSL(source);
  assert.deepEqual(diagnostics, []);
  return boardAttack({ mode: 'wa', exceptions: [], diagram: diagram! })[0];
};
test('RDS の SG がほかの SG だけを許可し、画面がその SG にいなければ、止まるとする', () => {
  const result = ingressReach();
  assert.equal(result.status, 'pass');
  assert.match(result.note!, /SG「DB」は tcp 5432 sg:app_sg/);
  assert.match(result.note!, /止まるとみなした通信：利用者 → 予約データ、予約の画面 → 予約データ/);
  assert.deepEqual(result.details!.securityGroups, [
    { id: 'db_sg', label: 'DB', ingress: ['tcp 5432 sg:app_sg'] },
  ]);
  assert.deepEqual(result.details!.ruleBlocks, [
    { from: 'user1', to: 'rds1' },
    { from: 'web1', to: 'rds1' },
  ]);
  // members で書いた所属も、securityGroups と同じに読む。
  assert.equal(
    ingressReach(['securityGroups=[db_sg]', ''], ['sg db_sg "DB"', 'sg db_sg "DB" members=[rds1]'])
      .status,
    'pass',
  );
});
/** 線のない部品を足し、RDS の SG がその部品の SG を許可する。 */
const admin = (rules: string): [string, string][] => [
  [
    '      aws.ecs web1',
    '      aws.ecs admin1 "予約の管理" subnets=[application_a, application_c] securityGroups=[admin_sg]\n      aws.ecs web1',
  ],
  [
    'ingress=["tcp 5432 sg:app_sg"]',
    `ingress=["tcp 5432 sg:app_sg", "tcp 5432 sg:admin_sg"]\n      sg admin_sg "管理" ${rules}`,
  ],
];
test('線のない部品があっても、画面からしか届かない規則なら問題なしのままにする', () => {
  // 画面 1 台、管理 1 台で、合わせて 2 台になる。
  assert.equal(ingressReach(...admin('ingress=["tcp 443 sg:web_sg"]')).status, 'pass');
  // RDS に届かない監視が外に開いていても、台数は減らない。
  const [part, group] = admin('ingress=["tcp 443 0.0.0.0/0"]');
  assert.equal(
    ingressReach(part, [group[0], group[1].replace(', "tcp 5432 sg:admin_sg"', '')]).status,
    'pass',
  );
});
test('SG の受信の規則から止まると言い切れない図は、問題なしにしない', () => {
  const db = 'ingress=["tcp 5432 sg:app_sg"]';
  const cases: [RegExp, ...[string | RegExp, string][]][] = [
    [
      /SG「DB」が CIDR を許可している/,
      [db, 'ingress=["tcp 5432 sg:app_sg", "tcp 5432 0.0.0.0/0"]'],
    ],
    [/SG「DB」が CIDR を許可している/, [db, 'ingress=["tcp 5432 10.0.0.0/16"]']],
    [/SG「DB」が CIDR を許可している/, [db, 'ingress=["all * ::/0"]']],
    [/SG「DB」に受信の規則が書かれていない/, [db, 'ingress=[]']],
    [/利用者 → 予約データ.* を止めると書かれていない/, [db, '']],
    // 送信の規則だけでは、止まるとしない。
    [/を止めると書かれていない/, [db, 'egress=["tcp 443 sg:app_sg"]']],
    [/を止めると書かれていない/, ['securityGroups=[db_sg]', '']],
    [
      /SG「入口」に受信の規則が書かれていない/,
      ['securityGroups=[db_sg]', 'securityGroups=[db_sg, lb_sg]'],
    ],
    [
      /許可した SG「処理」に 予約の画面 が入っている/,
      ['securityGroups=[web_sg]', 'securityGroups=[web_sg, app_sg]'],
    ],
    [
      /許可した SG「処理」に 予約の画面 が入っている/,
      ['sg app_sg "処理"', 'sg app_sg "処理" members=[web1]'],
    ],
    // ポートが違う規則も、許可があれば届くとみなす。
    [
      /許可した SG「画面」に 予約の画面 が入っている/,
      [db, 'ingress=["tcp 5432 sg:app_sg", "icmp * sg:web_sg"]'],
    ],
    [/予約の画面 の SG が図にない/, ['securityGroups=[web_sg]', '']],
    [
      /素通りする 予約の入口 の SG を許可している/,
      [db, 'ingress=["tcp 5432 sg:app_sg", "tcp 5432 sg:lb_sg"]'],
    ],
    [
      /予約の処理 からの線が図にあるのに、許可した SG に入っていない/,
      [db, 'ingress=["tcp 5432 sg:db_sg"]'],
    ],
    [/許可した SG「処理」に 利用者 が入っている/, ['"利用者"', '"利用者" securityGroups=[app_sg]']],
    [/SG「DB」に読めていない情報か推測がある/, [db, `${db} unresolved=["読めない規則"]`]],
    [/SG「DB」に読めていない情報か推測がある/, [db, `${db} evidence=inferred`]],
    [
      /予約の画面 に読めていない情報か推測がある/,
      ['securityGroups=[web_sg]', 'securityGroups=[web_sg] unresolved=["SG"]'],
    ],
    // 処理の SG が外を許可していれば、線がなくても処理から乗っ取られるかもしれない。
    [
      /予約の処理 は、SG「処理」が CIDR を許可しているため、外からの入口かもしれない/,
      ['["tcp 443 sg:web_sg"]', '["tcp 443 0.0.0.0/0"]'],
    ],
    // 複製の線の先にも、同じ機密データがある。
    [
      /複製の線の先にも機密データがあり/,
      ['  app1 -> rds1', '  app1 -> rds1\n  rds1 -> web1 purpose=replication'],
    ],
    // 入口が書かれていない ALB から始まる流れは、WAF の線があっても入口かもしれない。
    [
      /予約の入口 2 は、どこからも受けない送り手/,
      [
        '      aws.ecs web1',
        '      aws.alb alb2 "予約の入口 2" subnets=[public_a, public_c]\n      aws.ecs web1',
      ],
      ['    vpc vpc', '    aws.waf waf1 "WAF"\n    vpc vpc'],
      ['  app1 -> rds1', '  app1 -> rds1\n  waf1 -> alb2\n  alb2 -> app1'],
    ],
    // 許可した SG の使い手が図になければ、外に開いた踏み台かもしれない。
    ...['ingress=["tcp 22 0.0.0.0/0"]', ''].map((rules): [RegExp, ...[string, string][]] => [
      /許可した SG「別」を使う部品が図にない/,
      [
        db,
        `ingress=["tcp 5432 sg:app_sg", "tcp 5432 sg:other_sg"]\n      sg other_sg "別" ${rules}`,
      ],
    ]),
    [
      /予約の処理 は、許可した SG「別」を使う部品が図にないため、外からの入口かもしれない/,
      [
        '["tcp 443 sg:web_sg"]',
        '["tcp 443 sg:web_sg", "tcp 22 sg:other_sg"]\n      sg other_sg "別"',
      ],
    ],
    // 線がなくても、規則がつなぐ経路で 1 台になる。
    [
      /予約の入口 → 予約の処理 は、線がないのに SG が許可していて/,
      ['["tcp 443 sg:web_sg"]', '["tcp 443 sg:web_sg", "tcp 443 sg:lb_sg"]'],
    ],
    [
      /予約の入口 → 予約の管理 は、線がないのに SG が許可していて/,
      ...admin('ingress=["tcp 443 sg:lb_sg"]'),
    ],
    [
      /予約の管理 は、SG「管理」に受信の規則が書かれていないため、外からの入口かもしれない/,
      ...admin(''),
    ],
    // 線があっても、処理の SG の規則が書かれていなければ、外から届かないとは言えない。
    [
      /予約の処理 は、SG「処理」に受信の規則が書かれていないため、外からの入口かもしれない/,
      [' ingress=["tcp 443 sg:web_sg"]', ''],
    ],
    // 入口の ALB から別の ALB を経る規則の経路も、つないで確かめる。
    [
      /予約の入口 → 内部の入口 は、線がない.*。内部の入口 → 予約の処理 は、線がない/,
      [
        '["tcp 443 sg:web_sg"]',
        '["tcp 443 sg:web_sg", "tcp 443 sg:in_sg"]\n      sg in_sg "内部" ingress=["tcp 443 sg:lb_sg"]',
      ],
      [
        '      aws.ecs web1',
        '      aws.alb alb2 "内部の入口" subnets=[public_a, public_c] securityGroups=[in_sg]\n      aws.ecs web1',
      ],
    ],
  ];
  for (const [reason, ...edits] of cases) {
    const result = ingressReach(...edits);
    assert.equal(result.status, 'unknown', `${reason}: ${result.note}`);
    assert.match(result.note!, reason);
  }
});
test('SG の規則が止めていても、図の線で届けば問題ありにする', () => {
  const direct = ingressReach(['  app1 -> rds1', '  app1 -> rds1\n  web1 -> rds1']);
  assert.equal(direct.status, 'fail');
  assert.match(
    direct.note!,
    /^1 台で届く。.*読んだ SG の受信の規則：SG「DB」は tcp 5432 sg:app_sg$/,
  );
  assert.equal(ingressReach(['  app1 -> rds1', '  app1 -> rds1\n  user1 -> rds1']).status, 'fail');
});
test('別の VPC にある SG の規則は、止まる根拠にしない', () => {
  const source = readFileSync('tests/fixtures/aws-board-ingress.infra', 'utf8');
  const board = configureBoard(
    { mode: 'wa', exceptions: [], diagram: parseDSL(source).diagram! },
    2,
    2,
  );
  const [second] = board.diagram.resources.filter((r) => r.type === 'vpc' && r.id !== 'vpc');
  const moved = editAWSBoard(board, (d) => {
    d.diagram.resources.find((r) => r.id === 'db_sg')!.parentId = second.id;
  });
  assert.equal(boardAttack(board)[0].status, 'pass');
  const [result] = boardAttack(moved);
  assert.equal(result.status, 'unknown');
  assert.match(result.note!, /SG「DB」が別の VPC にある/);
});
test('複製先の RDS が外に開いていれば、元の RDS も問題なしにしない', () => {
  const copy = (rules: string) =>
    boardAttack({
      mode: 'wa',
      exceptions: [],
      diagram: parseDSL(
        ingressSample
          .replace(
            '      sg lb_sg',
            `      aws.rds rds2 "予約の控え" subnets=[data_a, data_c] securityGroups=[copy_sg]\n      sg copy_sg "控え" ${rules}\n      sg lb_sg`,
          )
          .replace('  app1 -> rds1', '  app1 -> rds1\n  rds1 -> rds2 purpose=replication'),
      ).diagram!,
    }).find((r) => r.id === 'attack:rds1')!;
  assert.equal(copy('ingress=["tcp 5432 sg:app_sg"]').status, 'pass');
  for (const rules of ['ingress=["tcp 5432 10.0.0.0/16"]', 'ingress=["tcp 5432 0.0.0.0/0"]', '']) {
    const result = copy(rules);
    assert.equal(result.status, 'unknown', rules);
    assert.match(result.note ?? '', /予約の控え は、.*外からの入口かもしれない/);
  }
});
test('図の線が規則より優先された組を、止まるとみなした組に入れない', () => {
  const result = ingressReach(['  app1 -> rds1', '  app1 -> rds1\n  user1 -> rds1']);
  assert.equal(result.status, 'fail');
  assert.deepEqual(result.details!.ruleBlocks, [{ from: 'web1', to: 'rds1' }]);
});
test('SG の付け方と規則をたくさん変えても、設計の条件を満たす図だけが問題なしになる', () => {
  // 続きが決まった擬似乱数。落ちたときに同じ図を作り直せる。
  let seed = 7;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  // bastion_sg を使う部品はなく、admin1 には線がない。
  const ids = ['lb_sg', 'web_sg', 'app_sg', 'admin_sg', 'db_sg', 'bastion_sg'];
  const parts = ['alb1', 'web1', 'app1', 'admin1', 'rds1'];
  const { diagram } = parseDSL(
    ingressSample
      .replace(...admin('ingress=["tcp 443 sg:web_sg"]')[0])
      .replace(
        'sg lb_sg "入口"',
        'sg lb_sg "入口"\n      sg admin_sg "管理"\n      sg bastion_sg "踏み台"',
      ),
  );
  const drawn = [
    ['alb1', 'web1'],
    ['web1', 'app1'],
    ['app1', 'rds1'],
  ];
  const seen = { pass: 0, unused: 0, undrawn: 0 };
  for (let i = 0; i < 12000; i++) {
    const board: AWSBoard = { mode: 'wa', exceptions: [], diagram: structuredClone(diagram!) };
    const of = (id: string) => board.diagram.resources.find((r) => r.id === id)!.attributes;
    of('admin_sg').ingress = ['tcp 443 sg:web_sg'];
    of('bastion_sg').ingress = ['tcp 22 0.0.0.0/0'];
    for (const id of parts) if (!next(8)) of(id).securityGroups = ids.filter(() => !next(3));
    for (const id of ids)
      if (!next(4)) {
        const peers = [...ids.map((peer) => `sg:${peer}`), '10.0.0.0/16'].filter(() => !next(5));
        if (next(8)) of(id).ingress = peers.map((p) => `tcp 443 ${p}`);
        else delete of(id).ingress;
      }
    const groups = (id: string) => of(id).securityGroups as string[];
    const peersOf = (id: string) =>
      groups(id).flatMap((g) => ((of(g).ingress ?? []) as string[]).map((r) => r.split(' ')[2]));
    const used = (peer: string) => parts.some((p) => groups(p).includes(peer.slice(3)));
    /** 受信の規則だけで、送り手を言い切れる部品。 */
    const known = (id: string) =>
      groups(id).length > 0 &&
      groups(id).every((g) => (of(g).ingress as string[] | undefined)?.length) &&
      peersOf(id).every((p) => p.startsWith('sg:') && used(p));
    const permits = (from: string, to: string) =>
      from !== to && groups(from).some((g) => peersOf(to).includes(`sg:${g}`));
    const sends = (from: string, to: string) =>
      permits(from, to) || drawn.some(([a, b]) => a === from && b === to);
    // 乗っ取らずに着く部品：入口の ALB と、そこから届くか、送り手を言い切れない部品。
    const computes = ['web1', 'app1', 'admin1'];
    const outside = (id: string) => id === 'alb1' || !known(id) || sends('alb1', id);
    // 機密データを読む部品と、そこから先へ渡る部品。
    const holders = new Set(computes.filter((id) => sends(id, 'rds1') || sends('rds1', id)));
    for (const id of holders)
      for (const to of ['alb1', ...computes]) if (sends(id, to)) holders.add(to);
    if (sends('rds1', 'alb1')) holders.add('alb1');
    const expected =
      known('rds1') &&
      permits('app1', 'rds1') &&
      !permits('alb1', 'rds1') &&
      computes.every((id) => groups(id).length > 0 || !outside(id)) &&
      ![...holders].some(outside);
    const [result] = boardAttack(board);
    assert.equal(result.status, expected ? 'pass' : 'unknown', JSON.stringify([i, result]));
    if (expected) seen.pass++;
    if (peersOf('rds1').includes('sg:bastion_sg') && !used('sg:bastion_sg')) seen.unused++;
    if (known('rds1') && permits('admin1', 'rds1') && permits('alb1', 'admin1')) seen.undrawn++;
  }
  for (const [shape, count] of Object.entries(seen)) assert.ok(count > 100, `${shape} ${count}`);
});

test('要件から作る構成図は、利用者からの経路がある RDS を 1 台で届くと出す', () => {
  const results = boardAttack(generateAWSRequirements(initialAnswers()));
  assert.equal(results[0].status, 'fail');
  assert.ok(results.every((r) => r.status !== 'pass'));
});

test('inspect --attack は選んだときだけ点検を足し、終了コードは今の決まりに合わせる', () => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { encoding: 'utf8' });
  const board = 'tests/fixtures/aws-board-2az.infra';
  const plain = run('inspect', board);
  assert.equal(plain.status, 0);
  assert.doesNotMatch(plain.stdout, /乗っ取り/);
  const off = run('inspect', board, '--attack', 'false');
  assert.deepEqual([off.status, off.stdout], [0, plain.stdout]);
  const on = run('inspect', board, '--attack', 'true');
  assert.equal(on.status, 2);
  assert.match(
    on.stdout.split('\n')[0],
    /・乗っ取りの届き方／.*SG の送信の規則（egress）とポート、図にない入口/,
  );
  const directory = mkdtempSync(join(tmpdir(), 'omnodi-attack-'));
  try {
    // 止まる部品の点検を外し、乗っ取りの届き方だけで終了コードが決まる図にする。
    const alone = (source: string) =>
      source
        .replace(/perspective=network/g, 'perspective=security')
        .replace(
          'step netEntrance',
          `${step('self', 'visitor -> visitor', 'network')}step netEntrance`,
        );
    const file = join(directory, 'design.infra');
    writeFileSync(file, alone(sample));
    assert.equal(run('inspect', file).status, 0);
    const pass = run('inspect', file, '--attack', 'true', '--chapter', 'submit');
    assert.equal(pass.status, 0, pass.stdout + pass.stderr);
    writeFileSync(file, alone(edited(removed('stopScreen'))));
    assert.equal(run('inspect', file, '--attack', 'true').status, 3);
    const free = join(directory, 'free.json');
    writeFileSync(free, writeAWSBoard({ ...emptyAWSBoard(), mode: 'free' }));
    assert.equal(run('inspect', free, '--attack', 'true').status, 3);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  for (const args of [
    ['inspect', board, '--attack', 'yes'],
    ['inspect', board, '--attack'],
    ['validate', board, '--attack', 'true'],
    ['svg', board, '--attack', 'true', '--out', 'unused.svg'],
    ...[
      ['network', 'true'],
      ['security', 'yes'],
    ].map(([perspective, attack]) => [
      ...['html', 'examples/agreement-attack.infra', '--style', 'agreement'],
      ...['--perspective', perspective, '--attack', attack, '--out', 'unused.html'],
    ]),
  ])
    assert.equal(run(...args).status, 1, args.join(' '));
});

test('図の印・太線・表は、CLI と同じ判定から作る', () => {
  const viewOf = (source: string) => {
    const agreement = parseDSL(source).diagram!.agreement!;
    const chapter = agreement.flows[0].chapters[0];
    const view = agreementAttackView(agreement, chapter);
    const label = (id: string) => agreement.components.find((c) => c.id === id)!.label;
    const steps = chapter.steps.filter((s) => s.perspective === 'security');
    const legend = attackLegend(
      view,
      label,
      (id) => steps.some((s) => s.source === id || s.target === id),
      (p) => steps.some((s) => s.source === p.source && s.target === p.target),
    ).join('\n');
    const marks = Object.fromEntries([...view.marks].map(([id, m]) => [id, m.map((x) => x.text)]));
    return { view, legend, marks };
  };
  const open = viewOf(readFileSync('examples/agreement-attack-open.infra', 'utf8'));
  assert.deepEqual(open.marks, {
    store: ['◇ 1 台で届くとみなす'],
    members: ['◆ 1 台で届く'],
    screen: ['● 乗っ取られると機密に届くとみなす'],
    desk: ['● 乗っ取られると機密に届く'],
  });
  // みなした近道（予約の画面 → 予約データ）は、太線にする線に入れない。
  assert.deepEqual(
    open.view.segments.map((s) => `${s.source}>${s.target}`),
    ['visitor>entrance', 'entrance>screen', 'entrance>desk', 'desk>members'],
  );

  const pass = viewOf(sample);
  assert.deepEqual(pass.marks, {});
  assert.deepEqual(
    pass.view.rows.map((r) => [r.result, r.route, r.unclear]),
    [['図の設計では 2 台以上', '', []]],
  );

  // セキュリティの観点の図に出ない部品の印と線は、文で残す。
  const assumed = viewOf(edited(removed('stopScreen')));
  assert.match(
    assumed.legend,
    /図に出ていない部品の印：予約の画面（● 乗っ取られると機密に届くとみなす）/,
  );
  assert.match(assumed.legend, /図に線がない経路：利用者 → 予約の入口、予約の入口 → 予約の画面/);
  assert.doesNotMatch(assumed.legend, /太線と大きい矢じり/);

  assert.deepEqual(viewOf(edited(removed('stopVisitor'))).marks, {
    store: ['◇ 2 台以上とは判断できない'],
  });
  assert.deepEqual(viewOf(edited(withStep(step('direct', 'visitor -> store', 'network')))).marks, {
    store: ['◆ 乗っ取らなくても届く'],
  });
  const none = viewOf(edited(['value=confidential', 'value=internal']));
  assert.deepEqual([none.view.rows, none.marks], [[], {}]);
  assert.match(none.legend, /機密の部品が未定/);
});
