import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgreementComponent, Diagram } from '../src/core/model.js';
import { parseDSL } from '../src/core/parser.js';
import { serializeDSL } from '../src/core/serialize.js';
import { validateDiagram } from '../src/core/validate.js';
import {
  readCodeInput,
  reconcileAgreement,
  reconciliationExitCode,
  reconciliationLines,
} from '../src/core/agreement-reconcile.js';
import { importTerraformJSON, importTerraformRepository } from '../src/terraform/index.js';

type Values = Record<string, unknown>;
type Entry = [address: string, values?: Values, change?: Values];
const typeOf = (address: string) =>
  /(?:^|\.)((?:data\.)?[a-z]+_[a-z0-9_]+)\.[^.]+$/.exec(address.replace(/\[[^\]]*\]/g, ''))![1]!;
const document = (entries: Entry[]) => ({
  root_module: {
    resources: entries.map(([address, values = {}]) => ({
      address,
      type: typeOf(address).replace('data.', ''),
      values,
    })),
  },
});
const plan = (entries: Entry[], extra: Values = { complete: true }) =>
  importTerraformJSON({
    format_version: '1.2',
    planned_values: document(entries),
    resource_changes: entries.flatMap(([address, , change]) =>
      change ? [{ address, change }] : [],
    ),
    ...extra,
  });
const state = (entries: Entry[]) =>
  importTerraformJSON({ format_version: '1.0', values: document(entries) });
type Part = Partial<AgreementComponent>;
const part = (code: string[] | undefined, extra: Part = {}): Part => ({ code, ...extra });
function run(parts: Part[], codes: Diagram[], chapter?: string) {
  const components = parts.map((p, i) => ({
    id: `p${i}`,
    label: `部品 ${i}`,
    role: '役割',
    facts: [],
    ...p,
  }));
  const chapters = components.map(({ id }) => ({
    id: `c${id}`,
    label: `章 ${id}`,
    components: [id],
    steps: [],
  }));
  const result = reconcileAgreement(
    { components, flows: [{ id: 'f', label: '流れ', chapters }] },
    codes.map((code) => readCodeInput(validateDiagram(JSON.parse(JSON.stringify(code))))),
    chapter,
  );
  return {
    ...result,
    exit: reconciliationExitCode(result),
    text: reconciliationLines(result).join('\n'),
    status: result.items.map((i) => i.status),
    notes: result.items.flatMap((i) => i.notes).join('\n'),
  };
}
const fact = (key: string, state: 'confirmed' | 'tentative' | 'undecided', value?: string) => ({
  key,
  state,
  ...(value === undefined ? {} : { value }),
});

test('アドレスは番号・鍵・module の範囲で結び、番号のない参照は全部の実体を指す', () => {
  const code = plan([
    ['aws_instance.worker[0]'],
    ['aws_instance.worker[1]'],
    ['aws_sqs_queue.jobs["a.b"]'],
    ['module.net.module.inner["x"].aws_vpc.main'],
    ['module.network.aws_vpc.main'],
  ]);
  const all = run(
    [
      part(['aws_instance.worker', 'aws_sqs_queue.jobs["a.b"]']),
      part(['module.net']),
      part(['module.network.aws_vpc.main']),
    ],
    [code],
  );
  assert.deepEqual(all.status, ['present', 'present', 'present']);
  assert.deepEqual(all.unlisted, []);
  assert.equal(all.exit, 0);
  const some = run(
    [part(['aws_instance.worker[0]']), part(['module.net.module.inner["y"]'])],
    [code],
  );
  assert.deepEqual(some.status, ['present', 'missing']);
  assert.deepEqual(some.unlisted, [
    'aws_instance.worker[1]',
    'aws_sqs_queue.jobs["a.b"]',
    'module.net.module.inner["x"].aws_vpc.main',
    'module.network.aws_vpc.main',
  ]);
  // 番号のない部品と、番号付きの参照は別のもの。
  assert.deepEqual(run([part(['aws_sqs_queue.q[0]'])], [plan([['aws_sqs_queue.q']])]).status, [
    'missing',
  ]);
});

test('アドレスでない code と、書いていない code は判断できない', () => {
  const code = plan([['aws_sqs_queue.jobs']]);
  const refs = ['src/login.ts', 'app.handler', 'aws_sqs_queue.jobs.arn', 'module.net.', ''];
  const result = run(
    [part(['aws_sqs_queue.jobs']), part(undefined), ...refs.map((r) => part([r]))],
    [code],
  );
  assert.deepEqual(result.status, ['present', ...Array(6).fill('unknown')]);
  assert.equal(result.exit, 3);
  assert.match(result.notes, /対応先 code が書かれていない/);
  assert.match(result.notes, /src\/login\.ts は Terraform のアドレスではない/);
});

test('見つからない code は、既知の provider か module のときだけ「コードにない」と言う', () => {
  const code = plan([['aws_sqs_queue.jobs'], ['example_widget.a']]);
  const check = (ref: string) => run([part(['aws_sqs_queue.jobs']), part([ref])], [code]);
  for (const ref of [
    'lambda_function.lambda_handler',
    'order_service.create',
    'example_widget.b',
  ]) {
    const result = check(ref);
    assert.equal(result.status[1], 'unknown', ref);
    assert.match(result.notes, /見つからず、Terraform のアドレスか分からない/);
  }
  assert.equal(run([part(['lambda_function.lambda_handler'])], [code]).exit, 3);
  for (const ref of [
    'aws_sns_topic.a',
    'google_sql_database_instance.a',
    'module.m.example_widget.a',
  ])
    assert.equal(check(ref).status[1], 'missing', ref);
  // 知らない provider でも、コードにあれば結ぶ。
  assert.equal(check('example_widget.a').status[1], 'present');
});

test('module の中の data は、直接書いたときだけ中身を比べる相手にする', () => {
  const code = state([
    ['module.m.data.aws_db_instance.shared'],
    ['module.m.data.aws_vpc.shared', { cidr_block: '10.9.0.0/16' }],
    ['module.m.aws_vpc.main', { cidr_block: '10.0.0.0/16' }],
    ['module.m.aws_instance.app'],
    ['module.d.data.aws_db_instance.shared'],
  ]);
  const icon = (icon: string, ...refs: string[]) =>
    run([part(refs, { product: '製品', icon })], [code]);
  const mixed = icon('aws.rds', 'module.m');
  assert.equal(mixed.status[0], 'differ');
  assert.equal(mixed.notes, '図 RDS → コード aws_instance');
  assert.equal(mixed.exit, 2);
  assert.equal(icon('aws.rds', 'module.d').status[0], 'unknown');
  assert.equal(icon('aws.rds', 'module.d.data.aws_db_instance.shared').status[0], 'same');
  assert.equal(
    icon('aws.rds', 'module.m', 'module.m.data.aws_db_instance.shared').status[0],
    'same',
  );
  const cidr = (value: string) =>
    run([part(['module.m'], { facts: [fact('cidr', 'confirmed', value)] })], [code]).status[0];
  assert.equal(cidr('10.0.0.0/16'), 'same');
  assert.equal(cidr('10.9.0.0/16'), 'differ');
});

test('終了コードは、差・判断できない・照合なしを分ける', () => {
  const code = plan([['aws_sqs_queue.jobs']]);
  const drawn = part(['aws_sqs_queue.jobs']);
  const same = run([drawn, part([])], [code]);
  assert.equal(same.exit, 0);
  assert.match(same.text, /違い 0 項目・判断できない 0 項目・両方にある 1 項目・コードの外 1 項目/);
  assert.match(same.text, /手順（通信・認証・権限）は照合していません/);
  assert.doesNotMatch(same.text, /問題/);
  assert.equal(run([drawn, part(undefined)], [code]).exit, 3);
  assert.equal(run([drawn, part(undefined), part(['aws_sns_topic.gone'])], [code]).exit, 2);
  // 差に見えるものがあっても、1 つも照合していなければ 3。
  for (const parts of [[], [part([])], [part(undefined)]]) {
    const none = run(parts, [code]);
    assert.equal(none.exit, 3);
    assert.match(none.text, /コードにあって図にない：aws_sqs_queue\.jobs/);
    assert.match(none.text, /照合した部品が 1 つもない/);
  }
});

test('補助の部品と data だけを除いて数を出し、知らない種別は違いに出す', () => {
  const drawn: Entry = ['aws_sqs_queue.jobs'];
  const result = run(
    [part(['aws_sqs_queue.jobs'])],
    [
      state([
        drawn,
        ['aws_route.a'],
        ['aws_route_table.a'],
        ['aws_route_table_association.a'],
        ['aws_route_table_association.b'],
        ['data.aws_route_table.shared'],
        ['data.aws_vpc.shared'],
        ['example_widget.a'],
        ['aws_iam_role_policy_attachment.a'],
      ]),
    ],
  );
  assert.deepEqual(result.unlisted, ['example_widget.a', 'aws_iam_role_policy_attachment.a']);
  assert.match(result.text, /補助の部品：4 件（ルート 1、ルート表 1、関連付け 2）/);
  assert.match(result.text, /data：2 件/);
  const none = run([part(['aws_sqs_queue.jobs'])], [plan([drawn])]).text;
  assert.match(none, /補助の部品：0 件\n.*data：0 件/);
  // 図に描いた補助の部品は、除いた数に入れない。
  const listed = run([part(['aws_route.a'])], [plan([['aws_route.a']])]);
  assert.equal(listed.auxiliary.size, 0);
  assert.equal(listed.exit, 0);
});

test('読み切れていない入力では「ない」と言わず、見つからない data も判断できない', async () => {
  const entries: Entry[] = [['aws_sqs_queue.jobs']];
  const gone = [part(['aws_sqs_queue.jobs']), part(['aws_sns_topic.gone'])];
  assert.deepEqual(run(gone, [plan(entries)]).status, ['present', 'missing']);
  const recorded = run(gone, [state(entries)]);
  assert.deepEqual(recorded.status, ['present', 'missing']);
  assert.match(recorded.text, /state の記録と照合/);
  for (const extra of [{}, { complete: false }]) {
    const partial = run(gone, [plan(entries, extra)]);
    assert.deepEqual(partial.status, ['present', 'unknown']);
    assert.equal(partial.exit, 3);
    assert.match(partial.text, /plan を読み切れたと言えない/);
  }
  // 片方だけでも読み切れていなければ、そちらにあるかもしれない。
  assert.deepEqual(run(gone, [plan(entries), plan([], {})]).status, ['present', 'unknown']);
  const empty = run(gone, [plan([])]);
  assert.deepEqual(empty.status, ['unknown', 'unknown']);
  assert.equal(empty.exit, 3);
  assert.deepEqual(run([part(['data.aws_vpc.shared'])], [plan(entries)]).status, ['unknown']);

  const folder = mkdtempSync(join(tmpdir(), 'omnodi-reconcile-static-'));
  try {
    writeFileSync(
      join(folder, 'main.tf'),
      'resource "aws_instance" "worker" {\n  count = 2\n  instance_type = "t3.micro"\n}\nresource "aws_sqs_queue" "jobs" {\n}\n',
    );
    const code = await importTerraformRepository({ repository: folder });
    const result = run(
      [
        ...gone,
        part(['aws_instance.worker[0]']),
        part(['aws_instance.worker'], { facts: [fact('instanceType', 'confirmed', 't3.large')] }),
      ],
      [code],
    );
    assert.deepEqual(result.status, ['present', 'unknown', 'unknown', 'unknown']);
    assert.match(result.notes, /\.tf だけの読み取りでは「ない」と言えない/);
    assert.match(result.notes, /番号や鍵の実体は \.tf だけでは分からない/);
    assert.deepEqual(result.unlisted, []);
    // 「ある」ことは .tf だけでも示せる。
    assert.deepEqual(run([part(['aws_instance.worker'])], [code]).unlisted, [
      'aws_sqs_queue.jobs（main.tf:5）',
    ]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('複数の --code に同じアドレスがあれば、どちらかを選ばない', () => {
  const a = plan([['aws_sqs_queue.jobs'], ['aws_sns_topic.a']]);
  const b = plan([['aws_sqs_queue.jobs'], ['aws_s3_bucket.b']]);
  const result = run([part(['aws_sqs_queue.jobs']), part(['aws_sns_topic.a'])], [a, b]);
  assert.deepEqual(result.status, ['unknown', 'present']);
  assert.match(result.notes, /複数の --code/);
  assert.deepEqual(result.unlisted, ['aws_s3_bucket.b（2 件目の --code）']);
});

test('アイコンは種別の対応表で比べ、対応表にない種別は判断できない', () => {
  const check = (icon: string, ...entries: Entry[]) => {
    const result = run(
      [
        part(
          entries.map(([address]) => address),
          { product: '製品', icon },
        ),
      ],
      [plan(entries)],
    );
    return [result.status[0], result.notes];
  };
  assert.equal(check('aws.ecs', ['aws_ecs_service.a'], ['aws_iam_role.a'])[0], 'same');
  assert.deepEqual(check('aws.ecs', ['aws_instance.a'], ['aws_iam_role.a']), [
    'differ',
    '図 ECS → コード aws_instance',
  ]);
  assert.equal(check('aws.iam', ['aws_lambda_function.a'], ['aws_iam_role.a'])[0], 'same');
  assert.equal(check('aws.ecs', ['aws_ecs_new_kind.a'], ['aws_iam_role.a'])[0], 'unknown');
  const lb = (type?: string): Entry => ['aws_lb.a', type ? { load_balancer_type: type } : {}];
  assert.equal(check('aws.alb', lb('application'))[0], 'same');
  assert.deepEqual(check('aws.alb', lb('network'), ['aws_lb_listener.a']), [
    'differ',
    '図 ALB → コード aws_lb（NLB）',
  ]);
  assert.equal(check('aws.alb', lb())[0], 'unknown');
  assert.equal(check('aws.ec2', lb())[0], 'differ');
});

test('cidr と instanceType は、確定した値と 1 つの相手がそろうときだけ比べる', () => {
  const vpc: Entry = ['aws_vpc.main', { cidr_block: '10.0.0.0/16' }];
  const check = (entries: Entry[], ...facts: AgreementComponent['facts']) => {
    const result = run(
      [
        part(
          entries.map(([a]) => a),
          { facts },
        ),
      ],
      [plan(entries)],
    );
    return [result.status[0], result.notes];
  };
  assert.equal(check([vpc], fact('cidr', 'confirmed', '10.0.0.0/16'))[0], 'same');
  assert.deepEqual(check([vpc], fact('cidr', 'confirmed', '10.1.0.0/16')), [
    'differ',
    '図 cidr 10.1.0.0/16 → コード cidr_block 10.0.0.0/16',
  ]);
  assert.match(check([vpc], fact('cidr', 'tentative', '10.1.0.0/16'))[1]!, /図で仮/);
  assert.match(check([vpc], fact('cidr', 'undecided'))[1]!, /図で未定/);
  assert.match(
    check(
      [vpc, ['aws_subnet.a', { cidr_block: '10.0.1.0/24' }]],
      fact('cidr', 'confirmed', '10.0.0.0/16'),
    )[1]!,
    /1 つに決まらない/,
  );
  assert.match(
    check([['aws_db_instance.a']], fact('instanceType', 'confirmed', 'db.t4g.micro'))[1]!,
    /比べる相手がない/,
  );
  const secret = 'm7g.large';
  const hidden = check(
    [['aws_instance.a', { instance_type: secret }, { after_sensitive: { instance_type: true } }]],
    fact('instanceType', 'confirmed', 't3.micro'),
  );
  assert.equal(hidden[0], 'unknown');
  assert.doesNotMatch(hidden[1]!, new RegExp(secret));
  // ほかの値が分からなくても、違うと分かった値を優先し、両方を出す。
  const both = check(
    [vpc],
    fact('cidr', 'confirmed', '10.1.0.0/16'),
    fact('instanceType', 'undecided'),
  );
  assert.equal(both[0], 'differ');
  assert.match(both[1]!, /判断できない：instanceType は図で未定/);
  assert.equal(check([vpc], fact('zone', 'confirmed', '公開'))[0], 'present');
});

test('章を選んでも、コードにあって図にない部品は図全体の code で判定する', () => {
  const code = plan([['aws_sqs_queue.jobs'], ['aws_sns_topic.a'], ['aws_s3_bucket.b']]);
  const parts = [part(['aws_sqs_queue.jobs']), part(['aws_sns_topic.a'])];
  const result = run(parts, [code], 'cp0');
  assert.deepEqual(result.status, ['present']);
  assert.deepEqual(result.unlisted, ['aws_s3_bucket.b']);
  assert.match(result.text, /章「章 p0」（.*図全体の code で判定）/);
  assert.throws(() => run(parts, [code], 'none'), /存在する章の ID/);
});

test('名前の改行と制御文字で、出力の行を増やさない', () => {
  const result = run(
    [part(['aws_sqs_queue.jobs'], { label: '処理\n::error::x\u001b[31m' })],
    [plan([['aws_sqs_queue.jobs']])],
  );
  assert.doesNotMatch(result.text, /^::error/m);
  assert.ok(!result.text.includes('\u001b'));
});

const file = 'tests/fixtures/agreement-reconcile.infra';
const cli = (...args: string[]) =>
  spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { encoding: 'utf8' });
test('CLI は import --out の JSON だけを受け取り、入力の誤りを 1 で返す', () => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-reconcile-'));
  try {
    const model = join(folder, 'model.json');
    const dsl = join(folder, 'actual.infra');
    const terraform = 'examples/terraform';
    const imported = cli(
      'import',
      terraform,
      '--json',
      'fixture-plan.json',
      '--out',
      model,
      '--dsl',
      dsl,
    );
    assert.equal(imported.status, 0, imported.stderr);
    const result = cli('reconcile', file, '--code', model);
    assert.equal(result.status, 2, result.stderr);
    const [scope, summary, ...lines] = result.stdout.trimEnd().split('\n');
    assert.match(scope!, /^照合の範囲：合意用の図・全 2 章／コード：plan 1 件（コミット /);
    assert.equal(summary, '違い 4 項目・判断できない 1 項目・両方にある 2 項目・コードの外 1 項目');
    assert.deepEqual(lines, [
      'コードにあって図にない：aws_security_group.app（main.tf:13）',
      'コードにあって図にない：aws_s3_bucket.logs（main.tf:22）',
      '図にあってコードにない：予約の記録（aws_db_instance.main）',
      '両方にあるが中身が違う：予約の処理（図 ECS → コード aws_instance）',
      '判断できない：集計（対応先 code が書かれていない。コードの外の相手なら code=[] と書く）',
      '両方にある（比べた値も同じ）：予約の入口',
      '両方にある（中身は比べていない）：予約の区画',
      '数えなかった補助の部品：0 件',
      '数えなかった読み込むだけの data：0 件',
      '手順（通信・認証・権限）は照合していません。図とコードのどちらが正しいかも判断していません。',
    ]);

    const text = join(folder, 'text.json');
    writeFileSync(text, 'SENTINEL');
    const drawn = join(folder, 'drawn.json');
    const diagram = parseDSL(readFileSync(dsl, 'utf8')).diagram!;
    diagram.resources[0]!.provenance = { kind: 'design' };
    writeFileSync(drawn, JSON.stringify(diagram));
    const actual = join(folder, 'plain.infra');
    writeFileSync(actual, serializeDSL(diagram));
    for (const [args, message] of [
      [[file], /--code/],
      [[file, '--code'], /--code/],
      [[file, '--code', model, '--out', 'x'], /reconcile には/],
      [[file, '--code', model, '--chapter', 'none'], /存在する章の ID/],
      [[file, '--code', dsl], /actual\.infra：.*\.infra と Terraform の JSON は使えません/],
      [[file, '--code', `${terraform}/fixture-plan.json`], /import --out/],
      [[file, '--code', text], /import --out/],
      [[file, '--code', drawn], /import --out/],
      [[file, '--code', join(folder, 'none.json')], /読み込めません/],
      [[model, '--code', model], /合意用の設計（\.infra）/],
      [[actual, '--code', model], /合意用の設計（agreement）がありません/],
    ] as const) {
      const failed = cli('reconcile', ...args);
      assert.equal(failed.status, 1, args.join(' '));
      assert.match(failed.stderr, message, args.join(' '));
      assert.doesNotMatch(failed.stderr, /SENTINEL/);
      assert.equal(failed.stdout, '');
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
