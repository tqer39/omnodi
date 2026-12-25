import test from 'node:test';
import assert from 'node:assert/strict';
import { codeInfoNotice, withoutCodeInfo } from '../src/core/code-info.js';
import { codeLikeCandidates, codeLikeTerms } from '../src/core/code-terms.js';
import type { Diagram } from '../src/core/model.js';
import { parseDSL } from '../src/core/parser.js';
import { exportSVG } from '../src/core/static-svg.js';
import { validateDiagram } from '../src/core/validate.js';
import { importTerraformRepository } from '../src/terraform/index.js';

const load = (json?: string) =>
  importTerraformRepository({ repository: 'examples/terraform', root: '.', json });
/** 16 進数の ID は元のアドレスに戻せるので、戻した文字も一緒に探す。 */
const leaks = (text: string, diagram: Diagram): string[] => {
  const decoded = [...text.matchAll(/tf_((?:[0-9a-f]{2})+)/g)].map(([, hex]) =>
    Buffer.from(hex, 'hex').toString('utf8'),
  );
  const terms = diagram.resources.flatMap(({ id, provenance }) => [
    id,
    provenance!.address!,
    ...(provenance!.file ? [provenance!.file] : []),
    ...(provenance!.commit ? [provenance!.commit] : []),
  ]);
  return [...terms, 'terraformType', '.tf', 'aws.secondary'].filter((term) =>
    [text, ...decoded].some((value) => value.includes(term)),
  );
};

test('取り込んだ構成図から、アドレス・ファイル名・行・ID に入ったアドレスを除く', async () => {
  for (const json of [undefined, 'fixture-plan.json', 'fixture-state.json']) {
    const diagram = await load(json);
    const before = structuredClone(diagram);
    assert.ok(leaks(JSON.stringify(diagram), diagram).length > 5);
    const { diagram: shared, notice } = withoutCodeInfo(diagram);
    assert.deepEqual(diagram, before);
    assert.deepEqual(leaks(JSON.stringify(shared), diagram), []);
    assert.ok(
      !/"(?:address|file|line|root|commit|repository|location)":/.test(
        JSON.stringify({ ...shared, diagnostics: [] }),
      ),
    );
    assert.equal(notice[0].code, 'share.removed');
    assert.match(notice[0].text, new RegExp(`${diagram.resources.length} 要素から取り除きます`));
    // 図として成り立ち、部品・線・所属・読み切れていないことは変わらない。
    validateDiagram(structuredClone(shared));
    const shape = ({ resources, connections, diagnostics }: Diagram) => ({
      parents: resources.map((r) => resources.findIndex((p) => p.id === r.parentId)),
      members: resources.map((r) =>
        ((r.attributes.members ?? []) as string[]).map((id) =>
          resources.findIndex((m) => m.id === id),
        ),
      ),
      kinds: resources.map((r) => [r.type, r.provenance?.kind, r.unresolved?.length]),
      ends: connections.map((c) =>
        [c.source, c.target].map((id) => resources.findIndex((r) => r.id === id)),
      ),
      codes: diagnostics.map((d) => d.code),
    });
    assert.deepEqual(shape(shared), shape(diagram));
    assert.deepEqual(leaks(await exportSVG(shared), diagram), []);
  }
});

test('手で直した表示名や独自の属性に残るアドレスとリポジトリの名前も除く', async () => {
  const diagram = await load();
  const [first, second] = diagram.resources;
  first.label = '架空の区画';
  second.label = 'sample-infra の区画';
  Object.assign(second.provenance!, {
    repository: 'https://git.example.com/sample/sample-infra.git',
  });
  second.attributes['meta.note'] = '定義は network/custom.tf';
  second.unresolved = ['aws_vpc.main は未確認'];
  diagram.title = 'module.network の構成';
  diagram.diagnostics.push({
    code: 'TF_SOURCE',
    message: 'private_name を読めません',
    severity: 'warning',
    file: '/home/example/main.tf',
    line: 3,
    column: 1,
  });
  // 取り込み元の種類が分からない属性や、モデルにない欄も渡さない。
  Object.assign(second, { note: 'private_name' });
  const { diagram: shared } = withoutCodeInfo(diagram);
  const text = JSON.stringify(shared);
  for (const value of [
    'sample-infra',
    'custom.tf',
    'aws_vpc.main',
    'module.network',
    'private_name',
    '/home/example',
  ])
    assert.ok(!text.includes(value), value);
  assert.equal(shared.resources[0].label, '架空の区画');
  assert.equal(shared.resources[1].label, 'vpc 1');
  assert.equal(shared.diagnostics.length, diagram.diagnostics.length);
});

test('手で書いた図は、参照と表示を変えずに残す', () => {
  const { diagram } = parseDSL(`diagram "架空の図" {
  vpc net "区画" { subnet private_a "内側" private }
  sg web "受付の SG" members=[api] ingress=["tcp 443 sg:web"]
  aws.ec2 api "受付" subnets=[private_a]
  net -> api id=main label="通信"
  note memo "補足" anchorEdge=main
}`);
  const { diagram: shared, notice } = withoutCodeInfo(diagram!);
  assert.equal(notice[0].code, 'share.nothing-removed');
  assert.match(notice[0].text, /ありませんでした/);
  validateDiagram(structuredClone(shared));
  const plain = ({ id, type, label, parentId }: Diagram['resources'][number]) => [
    id,
    type,
    label,
    parentId,
  ];
  assert.deepEqual(shared.resources.map(plain), diagram!.resources.map(plain));
  assert.deepEqual(codeInfoNotice(diagram!, 'html'), []);
  // 題名だけを置き換えたときも、除いたことを知らせる。
  const titled = withoutCodeInfo({ ...diagram!, title: '/infra/main.tf の図' });
  assert.equal(titled.diagram.title, '構成図');
  assert.equal(titled.notice[0].code, 'share.removed');
  assert.match(titled.notice[0].text, /図の文から/);
});

test('除かずに書き出すときは、書き出しの種類ごとに残る情報を知らせる', async () => {
  const diagram = await load();
  assert.match(
    codeInfoNotice(diagram, 'html')[0].text,
    /アドレス・ファイル名・行など.*--exclude-code-info/,
  );
  for (const format of ['svg', 'png', 'pdf'] as const) {
    const [kept] = codeInfoNotice(diagram, format);
    assert.equal(kept.code, 'share.kept');
    assert.match(kept.text, /11 要素に残ります/);
  }
  // 表示名を直せば、画像には残らない。HTML のデータには残る。
  diagram.resources.forEach((r, i) => (r.label = `部品 ${i}`));
  assert.deepEqual(codeInfoNotice(diagram, 'png'), []);
  assert.equal(codeInfoNotice(diagram, 'svg').length, 1);
  assert.equal(codeInfoNotice(diagram, 'html').length, 1);
  const { diagram: written } = parseDSL('diagram "例" { aws.ec2 api "aws_instance.worker" }');
  const [found] = codeInfoNotice(written!, 'svg');
  assert.equal(found.code, 'share.text-code');
  assert.deepEqual(found.terms, ['aws_instance.worker']);
  assert.match(found.text, /aws_instance\.worker/);
});

test('図の文のアドレスとファイル名は、前に何が付いていても拾う', () => {
  for (const [text, ...terms] of [
    ['/infra/main.tf', '/infra/main.tf'],
    ['詳細は/srv/example/infra/main.tfを見る', '/srv/example/infra/main.tf'],
    [
      'https://git.example.com/shop/infra/blob/main/main.tf#L3',
      'https://git.example.com/shop/infra/blob/main/main.tf',
    ],
    ['C:\\infra\\main.tf', 'C:\\infra\\main.tf'],
    ['~/infra/prod.auto.tfvars.json', '~/infra/prod.auto.tfvars.json'],
    ['/構成/本番.tf', '本番.tf'],
    ['a.tf と b.tfstate.backup', 'a.tf', 'b.tfstate'],
    // 資格情報は写さない。
    ['https://user:SENTINEL@git.example.com/infra/main.tf', 'git.example.com/infra/main.tf'],
    ['https://user:SENTI!NEL@git.example.com/main.tf', 'git.example.com/main.tf'],
    ['module.py', 'module.py'],
    ['root.aws_s3_bucket.x', 'aws_s3_bucket.x'],
    ['root.module.shop.aws_s3_bucket.x', 'module.shop.aws_s3_bucket.x'],
    ['prod-aws_instance.web', 'aws_instance.web'],
    // 一覧にないプロバイダーの種別も拾う。
    ['example_thing.main', 'example_thing.main'],
    // ほかの名前と同じ形でも、プロバイダー名で始まれば知らせる。
    ['random_id.value', 'random_id.value'],
    ['aws_lambda_function.py', 'aws_lambda_function.py'],
    ['aws_lb.main.internal', 'aws_lb.main.internal'],
    // 外す形の後ろにアドレスが続くときも、隠さない。
    ['api_gateway.example.com.aws_lb.main', 'api_gateway.example.com.aws_lb.main'],
  ])
    assert.deepEqual(codeLikeTerms(text), terms, text);
});

test('アドレスではないと分かる名前は知らせず、除くときは広く扱う', () => {
  for (const text of [
    'user_id.value',
    'api_gateway.example.com',
    'config_file.yaml',
    'my_module.py',
    'type.googleapis.com/envoy.http_connection_manager.v3.HttpConnectionManager',
    'aws.lambda',
    '拡張子は .tf',
  ])
    assert.deepEqual(codeLikeTerms(text), [], text);
  assert.deepEqual(codeLikeCandidates('my_module.py'), ['my_module.py']);
});

test('アドレスらしい語の判定は、長い文でもすぐ終わる', () => {
  const start = performance.now();
  for (const part of [
    'a',
    'a_',
    'a.',
    'a/',
    'module.a.',
    'a_b.c',
    'a_b.c[',
    'a_b.v1',
    '1',
    '.tf',
    '構成.tf',
  ])
    codeLikeTerms(part.repeat(20_000));
  assert.ok(performance.now() - start < 2000);
});
