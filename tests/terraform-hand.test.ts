import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, link, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Diagram } from '../src/core/model.js';
import { parseDSL } from '../src/core/parser.js';
import { serializeDSL } from '../src/core/serialize.js';
import { importTerraformRepository, TerraformInputError } from '../src/terraform/index.js';

const repository = new URL('../examples/terraform', import.meta.url).pathname;
const worker = 'address="aws_instance.worker[0]"';
const vpc = 'address="module.network.aws_vpc.main"';
const privateSubnet = 'address="module.network.aws_subnet.private"';

function hand(...lines: string[]): Diagram {
  const result = parseDSL(`diagram "架空の手書き" {\n${lines.join('\n')}\n}\n`);
  assert.deepEqual(result.diagnostics, []);
  return result.diagram!;
}
async function withFolder(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(path.join(tmpdir(), 'omnodi-hand-'));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true });
  }
}
const merge = (json: string | undefined, ...lines: string[]) =>
  importTerraformRepository({ repository, json, hand: hand(...lines) });
const mergePlan = (...lines: string[]) => merge('fixture-plan.json', ...lines);
/** 見本の plan に、名前が変わった記録を足して重ねる。 */
async function mergeMoved(moved: Record<string, string>, ...lines: string[]): Promise<Diagram> {
  let result: Diagram | undefined;
  await withFolder(async (directory) => {
    const plan = JSON.parse(await readFile(`${repository}/fixture-plan.json`, 'utf8'));
    for (const [address, previous_address] of Object.entries(moved))
      plan.resource_changes.push({ address, previous_address, change: {} });
    const json = path.join(directory, 'plan.json');
    await writeFile(json, JSON.stringify(plan));
    result = await importTerraformRepository({ repository, json, hand: hand(...lines) });
  });
  return result!;
}
const at = (d: Diagram, address: string) =>
  d.resources.find((r) => r.provenance?.address === address)!;
const byId = (d: Diagram, id: string) => d.resources.find((r) => r.id === id)!;
const notes = (d: Diagram, code: string) =>
  d.diagnostics.filter((n) => n.code === code).map((n) => n.message);
const rejects = (promise: Promise<unknown>, message: RegExp) =>
  assert.rejects(promise, (error: Error) => {
    assert.ok(error instanceof TerraformInputError);
    assert.match(error.message, message);
    assert.doesNotMatch(error.message, /tf_[0-9a-f]{8}/);
    return true;
  });

test('address の部品を重ね、手書きだけの部品と線を足し、線の両端を読み替える', async () => {
  const plain = await importTerraformRepository({ repository, json: 'fixture-plan.json' });
  const d = await mergePlan(
    `aws.ec2 worker "予約の処理" ${worker} description="予約を順に処理する" instance_type="t3.micro"`,
    'external.service partner "外部の決済" dependsOn=[worker]',
    'worker -> partner protocol=https label="決済を依頼する"',
  );
  const merged = at(d, 'aws_instance.worker[0]');
  const before = at(plain, 'aws_instance.worker[0]');
  assert.equal(merged.id, before.id);
  assert.equal(merged.label, '予約の処理');
  assert.deepEqual(merged.attributes, {
    ...before.attributes,
    description: '予約を順に処理する',
    'meta.handWritten': 'description',
  });
  assert.deepEqual(merged.provenance, before.provenance);
  assert.deepEqual(byId(d, 'partner').provenance, { kind: 'design' });
  assert.deepEqual(byId(d, 'partner').attributes.dependsOn, [merged.id]);
  const edge = d.connections.at(-1)!;
  assert.deepEqual([edge.source, edge.target], [merged.id, 'partner']);
  assert.equal(d.title, '架空の手書き');
  assert.deepEqual(
    d.diagnostics.map((n) => n.code),
    ['HAND_MERGED'],
  );
  // 重ねていない部品と線は変えない。
  const untouched = (diagram: Diagram) =>
    diagram.resources.filter((r) => ![merged.id, 'partner'].includes(r.id));
  assert.deepEqual(untouched(d), untouched(plain));
  assert.deepEqual(d.connections.slice(0, -1), plain.connections);
  // DSL に書き出して読み直しても同じ部品と線になる。
  const again = parseDSL(serializeDSL(d));
  assert.deepEqual(again.diagnostics, []);
  assert.deepEqual(
    again.diagram!.resources.map((r) => [r.id, r.label, r.parentId]).sort(),
    d.resources.map((r) => [r.id, r.label, r.parentId]).sort(),
  );
});

test('取り込んだ値と違う手書きは、別名の属性も含めて取り込んだ値を残して知らせる', async () => {
  const d = await mergePlan(
    `aws.ecs worker "予約の処理" ${worker} instance_type="t3.large"`,
    `vpc main "区画" ${vpc} cidr="10.9.0.0/16"`,
    `subnet open "公開" private address="module.network.aws_subnet.public[\\"a\\"]" az="ap-northeast-1a"`,
    `sg app "許可" address="aws_security_group.app" members=[worker]`,
  );
  assert.equal(at(d, 'aws_instance.worker[0]').type, 'aws.ec2');
  assert.equal(at(d, 'aws_instance.worker[0]').attributes.instance_type, 't3.micro');
  assert.equal(at(d, 'module.network.aws_vpc.main').attributes.cidr, undefined);
  const subnet = at(d, 'module.network.aws_subnet.public["a"]');
  assert.equal(subnet.attributes.subnetType, undefined);
  assert.equal(subnet.attributes.az, undefined);
  assert.equal((at(d, 'aws_security_group.app').attributes.members as string[]).length, 3);
  const conflicts = notes(d, 'HAND_CONFLICT');
  assert.equal(conflicts.length, 5);
  assert.match(conflicts[0], /「予約の処理」（worker、手書き 2 行目）の種別.*aws\.ec2.*aws\.ecs/);
  assert.match(conflicts[1], /instance_type.*t3\.micro.*t3\.large/);
  assert.match(conflicts[2], /cidr は.*10\.0\.0\.0\/16.*10\.9\.0\.0\/16/);
  assert.match(conflicts[3], /subnetType.*public.*private/);
  assert.match(conflicts[4], /members は.*予約の処理、aws_instance\.worker\[1\]、aws_lb\.web/);
  assert.ok(conflicts.every((message) => !/tf_[0-9a-f]{8}/.test(message)));
});

test('見つからない address の部品は、中の部品と線ごと印を付けて残す', async () => {
  const d = await mergePlan(
    'vpc old "前の区画" address="aws_vpc.old" file="old.tf" line=3 commit="abc" {',
    '  external.service monitor "監視"',
    '}',
    'aws.ec2 all "予約の処理" address="aws_instance.worker"',
    'monitor -> all',
  );
  assert.deepEqual(byId(d, 'old').provenance, { kind: 'design', address: 'aws_vpc.old' });
  assert.deepEqual(byId(d, 'old').unresolved, [
    '取り込み結果に見つからない（address: aws_vpc.old）',
  ]);
  assert.equal(byId(d, 'monitor').parentId, 'old');
  assert.equal(d.connections.at(-1)!.source, 'monitor');
  const missing = notes(d, 'HAND_NOT_FOUND');
  assert.match(missing[0], /「前の区画」（old、手書き 2 行目）は取り込み結果に見つからない/);
  assert.match(missing[1], /「aws_instance\.worker\[0\]」「aws_instance\.worker\[1\]」があります/);
  // 印の付いた部品を手書き側へ写しても、印は 1 つのままにする。
  const [line] = serializeDSL(d)
    .split('\n')
    .filter((text) => text.includes('aws_instance.worker"'));
  const again = await mergePlan(line);
  assert.equal(byId(again, 'all').unresolved!.length, 1);
});

test('.tf だけの取り込みにも重ね、実体の番号は宣言と結ばずに知らせる', async () => {
  const d = await merge(
    undefined,
    'aws.ec2 worker "予約の処理" address="aws_instance.worker"',
    `aws.ec2 first "1 台目" ${worker}`,
  );
  assert.equal(at(d, 'aws_instance.worker').label, '予約の処理');
  assert.equal(at(d, 'aws_instance.worker').provenance?.kind, 'static');
  assert.match(notes(d, 'HAND_NOT_FOUND')[0], /同じ宣言の部品として「aws_instance\.worker」/);
  assert.deepEqual(
    d.diagnostics.map((n) => n.code),
    ['TF_STATIC', 'HAND_MERGED', 'HAND_NOT_FOUND'],
  );
});

test('previous_address から、名前が変わった可能性を部品と module で知らせ、手書きは直さない', async () => {
  const d = await mergeMoved(
    {
      'aws_instance.worker[0]': 'aws_instance.batch',
      'module.network.aws_vpc.main': 'module.old.aws_vpc.main',
      'module.network.aws_subnet.private': 'module.old.aws_subnet.private',
      'aws_instance.gone': 'aws_s3_bucket.gone',
    },
    'aws.ec2 batch "予約の処理" address="aws_instance.batch"',
    'module net "区画" address="module.old"',
    'aws.s3 gone "控え" address="aws_s3_bucket.gone"',
  );
  const renamed = notes(d, 'HAND_RENAMED');
  assert.equal(renamed.length, 2);
  assert.match(
    renamed[0],
    /aws_instance\.batch は、「aws_instance\.worker\[0\]」の名前に変わった可能性/,
  );
  assert.match(renamed[1], /module\.old は、「module\.network」の名前に変わった可能性/);
  assert.equal(notes(d, 'HAND_NOT_FOUND').length, 3);
  assert.equal(at(d, 'aws_instance.worker[0]').label, 'aws_instance.worker[0]');
  assert.equal(byId(d, 'batch').provenance?.address, 'aws_instance.batch');
});

test('同じ address を別の部品が使い始めたときも知らせ、直した後は知らせない', async () => {
  const moved = { 'aws_instance.worker[1]': 'aws_instance.worker[0]' };
  const stale = await mergeMoved(moved, `aws.ec2 worker "予約の処理" ${worker}`);
  assert.match(notes(stale, 'HAND_RENAMED')[0], /前に別の部品.*「aws_instance\.worker\[1\]」/);
  const both = await mergeMoved(
    moved,
    `aws.ec2 worker "新しい処理" ${worker}`,
    'aws.ec2 second "予約の処理" address="aws_instance.worker[1]"',
  );
  assert.deepEqual(notes(both, 'HAND_RENAMED'), []);
});

test('境界の中に置いた手書きの部品は、取り込んだ境界の中に入る', async () => {
  const d = await mergePlan(
    `vpc main "予約の区画" ${vpc} {`,
    '  external.service monitor "監視"',
    '  group tools "道具" {',
    '    aws.ec2 jump "踏み台"',
    '  }',
    `  subnet inner "内側" ${privateSubnet} {`,
    '    aws.ec2 cache "控え"',
    '  }',
    `  aws.ec2 worker "予約の処理" ${worker}`,
    '}',
    'region tokyo "東京" {',
    '  aws.s3 logs "記録" address="aws_s3_bucket.logs"',
    '}',
  );
  const main = at(d, 'module.network.aws_vpc.main').id;
  const inner = at(d, 'module.network.aws_subnet.private').id;
  assert.equal(byId(d, 'monitor').parentId, main);
  assert.equal(byId(d, 'tools').parentId, main);
  assert.equal(byId(d, 'jump').parentId, 'tools');
  assert.equal(byId(d, 'cache').parentId, inner);
  // 手書きの外側が広いだけなら、取り込んだ所属を残して知らせない。
  assert.equal(at(d, 'aws_instance.worker[0]').parentId, inner);
  // 取り込み側に所属がなければ、手書きの所属を使う。
  assert.equal(at(d, 'aws_s3_bucket.logs').parentId, 'tokyo');
  assert.deepEqual(notes(d, 'HAND_CONFLICT'), []);
});

test('取り込んだ所属と食い違う入れ子は、循環する形も含めて取り込んだ所属を残して知らせる', async () => {
  const d = await mergePlan(
    `region tokyo "東京" {`,
    `  vpc main "区画" ${vpc}`,
    '}',
    `subnet inner "内側" ${privateSubnet} {`,
    '  module net "通信網" address="module.network"',
    '}',
  );
  assert.equal(at(d, 'module.network.aws_vpc.main').parentId, at(d, 'module.network').id);
  assert.equal(at(d, 'module.network').parentId, undefined);
  const conflicts = notes(d, 'HAND_CONFLICT');
  assert.match(
    conflicts[0],
    /「区画」.*所属は、取り込んだ「通信網」を残しました（手書きは「東京」の中）/,
  );
  assert.match(conflicts[1], /「通信網」.*取り込んだ所属なしを残しました（手書きは「内側」の中）/);
});

test('重ねられない手書きは、部品の名前を添えて入力の誤りにする', async () => {
  await rejects(
    mergePlan(`group box "箱" ${worker} {`, '  external.service inside "中"', '}'),
    /「中」（inside、手書き 3 行目）を「箱」の中に置けません。取り込んだ種別 aws\.ec2/,
  );
  await rejects(
    mergePlan(`aws.ec2 a "1" ${worker}`, `aws.ec2 b "2" ${worker}`),
    /「1」（a.*「2」（b.*address が同じ/,
  );
  await rejects(mergePlan('aws.ec2 a "1" address=" "'), /address が空/);
  await rejects(mergePlan('external.service network "通信網"'), /別の ID/);
  await rejects(
    mergePlan(`aws.ec2 worker "予約の処理" ${worker} x=1 y=1 fixed=true`),
    /図として成り立ちません。worker/,
  );
  const plain = await importTerraformRepository({ repository, json: 'fixture-plan.json' });
  // 線の id は手書きに書いた文字なので、そのまま伝える。
  const id = plain.connections[0].id;
  await assert.rejects(
    mergePlan('external.service a', 'external.service b', `a -> b id="${id}"`),
    (error: Error) => error instanceof TerraformInputError && error.message.includes(id),
  );
  await rejects(
    importTerraformRepository({
      repository,
      hand: parseDSL(await readFile('examples/agreement-order.infra', 'utf8')).diagram,
    }),
    /agreement.*reconcile/,
  );
});

test('解決済みの記録を引き継ぎ、SG の相手とビューも読み替える', async () => {
  const text = 'リージョン';
  const plain = await importTerraformRepository({ repository, json: 'fixture-plan.json' });
  const known = at(plain, 'aws_instance.worker[0]').unresolved!.find((v) => v.includes(text))!;
  const d = await mergePlan(
    `aws.ec2 worker "予約の処理" ${worker} resolved=[${JSON.stringify(known)}] unresolved=["担当は未定"]`,
    'sg app "許可" address="aws_security_group.app"',
    'sg outer "外側" ingress=["tcp 443 sg:app"]',
    'view network label="通信" level=subnet',
    'view mine level=resource',
  );
  const merged = at(d, 'aws_instance.worker[0]');
  assert.deepEqual(merged.resolved, [known]);
  assert.ok(!merged.unresolved!.includes(known));
  assert.ok(merged.unresolved!.includes('担当は未定'));
  assert.deepEqual(byId(d, 'outer').attributes.ingress, [
    `tcp 443 sg:${at(d, 'aws_security_group.app').id}`,
  ]);
  assert.deepEqual(
    d.views.map((v) => v.id),
    ['overview', 'service', 'network', 'security', 'mine'],
  );
  assert.equal(d.views[2].label, '通信');
});

test('手書き側に残った手元の絶対パスを、結果に残さない', async () => {
  const d = await mergePlan(
    `aws.ec2 worker "予約の処理" ${worker} sourceKind="design" repository="/home/example/infra"`,
    'external.service partner "外部" sourceKind="plan" repository="/home/example/infra" root="C:\\\\example" file="docs/partner.md"',
    'aws.ec2 old "前の処理" address="aws_instance.old" file="/home/example/old.tf"',
  );
  assert.doesNotMatch(JSON.stringify(d) + serializeDSL(d), /example/);
  assert.deepEqual(byId(d, 'partner').provenance, { kind: 'design', file: 'docs/partner.md' });
  assert.equal(at(d, 'aws_instance.worker[0]').provenance?.kind, 'plan');
});

test('CLI の --hand は知らせを 3 か所に出して 0 で終わり、手書きのファイルを上書きしない', async () => {
  await withFolder(async (directory) => {
    const file = (name: string) => path.join(directory, name);
    const source = await readFile(`${repository}/hand.infra`, 'utf8');
    await writeFile(
      file('hand.infra'),
      source.replace(/\}\s*$/, '  aws.ec2 old "前の処理" address="aws_instance.old"\n}\n'),
    );
    await copyFile(file('hand.infra'), file('keep.infra'));
    await link(file('hand.infra'), file('same.infra'));
    await writeFile(file('broken.infra'), 'diagram "壊れた図" {');
    const cli = (...args: string[]) =>
      spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { encoding: 'utf8' });
    const run = (handFile: string, dsl: string) =>
      cli(
        ...['import', repository, '--json', 'fixture-plan.json', '--hand', file(handFile)],
        ...['--out', file('model.json'), '--dsl', file(dsl)],
      );
    for (const [handFile, dsl, message] of [
      ['hand.infra', 'same.infra', /同じファイルには書き出せません/],
      ['missing.infra', 'merged.infra', /手書きの \.infra ファイル/],
      ['broken.infra', 'merged.infra', /syntax/],
    ] as const) {
      const failed = run(handFile, dsl);
      assert.equal(failed.status, 1);
      assert.match(failed.stderr, message);
      await assert.rejects(readFile(file('model.json')));
    }
    assert.equal(
      await readFile(file('hand.infra'), 'utf8'),
      await readFile(file('keep.infra'), 'utf8'),
    );

    const done = run('hand.infra', 'merged.infra');
    assert.equal(done.status, 0);
    assert.match(done.stdout, /^13 要素を取り込みました。手書きだけの部品: 3 件/);
    const model = await readFile(file('model.json'), 'utf8');
    const merged = await readFile(file('merged.infra'), 'utf8');
    for (const text of [done.stderr, model, merged])
      assert.match(text, /「前の処理」（old、手書き \d+ 行目）は取り込み結果に見つからない/);
    assert.match(merged, /^# 取り込みの診断 \[HAND_MERGED\]/);
    assert.deepEqual(parseDSL(merged).diagnostics, []);
    for (const text of [done.stderr, done.stdout, model, merged])
      assert.ok(!text.includes(directory) && !text.includes(repository));

    const reconciled = cli(
      ...['reconcile', 'tests/fixtures/agreement-reconcile.infra', '--code', file('model.json')],
    );
    assert.equal(reconciled.status, 1);
    assert.match(reconciled.stderr, /手書きを重ねた結果とは照合できません/);
    const misplaced = cli('validate', file('hand.infra'), '--hand', file('hand.infra'));
    assert.equal(misplaced.status, 1);
    assert.match(misplaced.stderr, /--hand は import/);
  });
});
