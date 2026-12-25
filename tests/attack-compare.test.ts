import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareAgreements } from '../src/core/agreement-compare.js';
import { compareAgreementAttack, compareBoardAttack } from '../src/core/attack-compare.js';
import { compareAWSBoards } from '../src/core/aws-board-compare.js';
import { attackReaches, type AttackGraph } from '../src/core/attack-reach.js';
import type { AWSBoard } from '../src/core/aws-board.js';
import { comparisonExitCode, type CompareItem } from '../src/core/comparison.js';
import { parseDSL } from '../src/core/parser.js';

type Edit = [string | RegExp, string];
const edit = (source: string, edits: Edit[]) =>
  edits.reduce((text, [from, to]) => {
    const next = text.replace(from, to);
    assert.notEqual(next, text, `置き換える文がない: ${from}`);
    return next;
  }, source);
const two = readFileSync('tests/fixtures/aws-board-ingress.infra', 'utf8');
const board = (source: string): AWSBoard => {
  const { diagram, diagnostics } = parseDSL(source);
  assert.deepEqual(diagnostics, []);
  return { mode: 'wa', exceptions: [], diagram: diagram! };
};
const boards = (before: string, after: string): CompareItem[] => {
  const [a, b] = [board(before), board(after)];
  const plain = compareAWSBoards(a, b);
  const attack = compareBoardAttack(plain, a, b);
  // 今までの項目と図の違いは、そのまま残す。
  assert.deepEqual(attack.items.slice(0, plain.items.length), plain.items);
  assert.deepEqual(attack.changes, plain.changes);
  assert.match(
    attack.scope,
    /、機密データに届くまでに乗っ取る台数／読まなかったもの：.*図にない入口/,
  );
  return attack.items.slice(plain.items.length);
};
const line = '  app1 -> rds1';
const one = edit(two, [[line, `${line}\n  web1 -> rds1`]]);
const zero = edit(two, [[line, `${line}\n  user1 -> rds1`]]);
const unknown = readFileSync('tests/fixtures/aws-board-ingress-open.infra', 'utf8');

test('AWS 構成図の台数は、減れば悪くなった、増えれば良くなった、同じなら変わらない', () => {
  const plans = [zero, one, two];
  for (const [i, before] of plans.entries())
    for (const [j, after] of plans.entries()) {
      const [item, ...rest] = boards(before, after);
      assert.deepEqual(rest, []);
      assert.equal(item.id, 'attack:rds1');
      assert.equal(item.status, j < i ? 'worse' : j > i ? 'better' : 'same', `${i} → ${j}`);
    }
  const [item] = boards(two, one);
  assert.deepEqual([item.before, item.after], ['図の設計では 2 台以上', '1 台で届く']);
  assert.deepEqual(item.details, {
    beforeReach: { status: 'pass', atLeast: 2 },
    afterReach: { status: 'fail', count: 1 },
  });
});
test('どちらも 1 台で届く図でも、増えた届き方を注意と details に出す', () => {
  const opened = edit(one, [['["tcp 443 sg:web_sg"]', '["tcp 443 0.0.0.0/0"]']]);
  const [item] = boards(one, opened);
  assert.equal(item.status, 'same');
  const opening = '予約の処理 は、SG「処理」が CIDR を許可しているため、外からの入口かもしれない';
  assert.equal(item.notes[0], `修正後の図で増えた、線のない届き方：${opening}`);
  assert.deepEqual(item.details!.addedOpenings, [opening]);
  const more = edit(one, [['  alb1 -> web1', '  alb1 -> web1\n  alb1 -> app1']]);
  const [foothold] = boards(one, more);
  assert.equal(foothold.status, 'same');
  assert.match(foothold.notes[0], /1 台で届くとみなす足がかり：予約の処理$/);
  assert.deepEqual(foothold.details!.addedFootholds, ['app1']);
  for (const [before, after] of [
    [one, one],
    [more, one],
    [opened, one],
  ]) {
    const { details } = boards(before, after)[0];
    assert.deepEqual([details!.addedFootholds, details!.addedOpenings], [undefined, undefined]);
  }
});
test('名前を変えただけの部品や SG を、届き方が増えたとしない', () => {
  const opened = edit(one, [['["tcp 443 sg:web_sg"]', '["tcp 443 0.0.0.0/0"]']]);
  const renamed = edit(opened, [
    [/app1 "予約の処理"/, 'app1 "受付の処理"'],
    [/app_sg "[^"]*"/, 'app_sg "受付"'],
  ]);
  assert.equal(boards(opened, renamed)[0].details!.addedOpenings, undefined);
});
test('使い手のいない SG や線のない規則の経路を足した図を、変わらないとしない', () => {
  for (const after of [
    edit(two, [
      [
        '["tcp 5432 sg:app_sg"]',
        '["tcp 5432 sg:app_sg", "tcp 5432 sg:bastion_sg"]\n      sg bastion_sg "踏み台"',
      ],
    ]),
    edit(two, [['["tcp 443 sg:web_sg"]', '["tcp 443 sg:web_sg", "tcp 443 sg:lb_sg"]']]),
  ])
    assert.equal(boards(two, after)[0].status, 'unknown');
});
test('どちらか片方でも判断できなければ、増減に数えない', () => {
  for (const [before, after] of [
    [unknown, unknown],
    ...[zero, one, two].flatMap((plan) => [
      [plan, unknown],
      [unknown, plan],
    ]),
  ]) {
    const [item] = boards(before, after);
    assert.equal(item.status, 'unknown');
    assert.match(item.notes.join(), /予約の画面 が入っている/);
  }
});
test('足した機密データは、1 台以下で届けば悪くなったとし、消した機密データは数えない', () => {
  const store = '      aws.rds rds2 "予約の控え" subnets=[data_a, data_c] securityGroups=[db_sg]\n';
  const added = (extra = '') =>
    edit(two, [
      ['      sg lb_sg', `${store}      sg lb_sg`],
      ...(extra ? [[line, `${line}${extra}`] satisfies Edit] : []),
    ]);
  const status = (before: string, after: string) =>
    boards(before, after).map((i) => [i.id, i.status]);
  const same = ['attack:rds1', 'same'];
  assert.deepEqual(status(two, added()), [same, ['attack:rds2', 'only']]);
  assert.deepEqual(status(two, added('\n  web1 -> rds2')), [
    // 処理が控えへ写せば、画面 1 台で届くかもしれない。
    ['attack:rds1', 'unknown'],
    ['attack:rds2', 'worse'],
  ]);
  assert.deepEqual(status(added('\n  web1 -> rds2'), two), [
    ['attack:rds1', 'unknown'],
    ['attack:rds2', 'only'],
  ]);
});
test('機密かどうかが分からない部品や、機密データのない図は、判断できないにする', () => {
  const bucket = edit(two, [['    vpc vpc', '    aws.s3 s31 "写真"\n    vpc vpc']]);
  assert.deepEqual(
    boards(bucket, bucket).map((i) => [i.id, i.status]),
    [
      ['attack:rds1', 'same'],
      ['attack-data', 'unknown'],
    ],
  );
  const none = edit(two, [
    [/ {6}aws\.rds .*\n/, ''],
    [`${line}\n`, ''],
  ]);
  assert.deepEqual(
    boards(two, none).map((i) => [i.id, i.status]),
    [
      ['attack:rds1', 'only'],
      ['attack', 'unknown'],
    ],
  );
});

const sample = readFileSync('examples/agreement-attack.infra', 'utf8');
const agreements = (before: string, after: string) => {
  const [a, b] = [before, after].map((source) => {
    const { diagram, diagnostics } = parseDSL(source);
    assert.deepEqual(diagnostics, []);
    const agreement = diagram!.agreement!;
    return { agreement, chapter: agreement.flows[0].chapters[0] };
  });
  const plain = compareAgreements(a, b);
  const result = compareAgreementAttack(plain, a, b);
  return { items: result.items.slice(plain.items.length), exit: comparisonExitCode(result) };
};
test('合意用の図も、止める手順がなくなれば判断できない、直接の線が増えれば悪くなったとする', () => {
  const step = (id: string, pair: string, intent: string) =>
    `step ${id} ${pair} perspective=network action="${id}" description="架空の説明" simpleDescription="架空" intent=${intent}\n        step request `;
  assert.deepEqual(
    agreements(sample, sample).items.map((i) => [i.id, i.status]),
    [['attack:store', 'same']],
  );
  const { items, exit } = agreements(
    sample,
    edit(sample, [['step request ', step('direct', 'screen -> store', 'allow')]]),
  );
  assert.equal(items[0].status, 'worse');
  assert.equal(exit, 2);
  const open = agreements(sample, edit(sample, [[/ *step stopScreen .*\n/, '']]));
  assert.equal(open.items[0].status, 'unknown');
});
test('機密の印を外しただけの図を、良くなったにも片方だけにもしない', () => {
  const unmarked = edit(sample, [['value=confidential', 'value=internal']]);
  for (const [before, after] of [
    [sample, unmarked],
    [unmarked, sample],
  ]) {
    const [item] = agreements(before, after).items;
    assert.equal(item.id, 'attack:store');
    assert.equal(item.status, 'unknown');
    assert.match(item.notes[0], /片方の図でだけ機密データ/);
  }
});

test('素通りする部品を経て 1 台で届く足がかりも、増えたら出す', () => {
  const graph = (extra: boolean): AttackGraph => ({
    parts: [
      { id: 'user', label: 'user', kind: 'relay', entry: true, target: false },
      { id: 'web', label: 'web', kind: 'compute', entry: false, target: false },
      { id: 'extra', label: 'extra', kind: 'compute', entry: false, target: false },
      { id: 'alb', label: 'alb', kind: 'pass', entry: false, target: false },
      { id: 'db', label: 'db', kind: 'relay', entry: false, target: true },
    ],
    lines: [
      ['user', 'web'],
      ['web', 'alb'],
      ['alb', 'db'],
      ...(extra ? [['user', 'extra']] : []),
    ].map(([source, target]) => ({
      source,
      target,
      sure: true,
      authOnly: false,
      tentative: false,
    })),
    blocks: new Map([
      ['user\ndb', true],
      ['extra\ndb', true],
    ]),
    maybeEntries: [],
  });
  const footholds = (extra: boolean) => attackReaches(graph(extra))[0].footholds;
  assert.deepEqual([footholds(false), footholds(true)], [['web'], ['web', 'extra']]);
});
