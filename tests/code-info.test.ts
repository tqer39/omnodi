import test from 'node:test';
import assert from 'node:assert/strict';
import { codeInfoNotice, credentialNotice, withoutCodeInfo } from '../src/core/code-info.js';
import { codeLikeCandidates, codeLikeTerms } from '../src/core/code-terms.js';
import {
  maskCredentials,
  namedTexts,
  scanCredentials,
  scanNamed,
} from '../src/core/credentials.js';
import {
  mergeNotices,
  placeTexts,
  textCodeNotice,
  textCredentialNotice,
} from '../src/core/share-notice.js';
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

/** 秘密の検査が本物と間違えないよう、URL などには組み立てて入れる。 */
const fake = 'db_pw.SENTINEL';
const writtenTerms = (texts: string[]) => {
  const placed = placeTexts([{ kind: '題名', value: texts }]);
  return textCodeNotice(placed.texts, placed).flatMap((n) => n.terms!);
};
test('資格情報は、語の形や書き方によらず、知らせに写さず、あることだけを伝える', () => {
  for (const [text] of [
    [`postgres://admin:${fake}@db_host.example.com/x`],
    [`接続先はpostgres://admin:${fake}@db/xです`],
    [`admin:${fake}@db:5432`],
    // パスワードに / ? , @ をそのまま書いたもの。
    [`https://u:p/${fake}@h/main.tf`],
    [`https://u:p?${fake}@h/x`],
    [`https://u:p,${fake}@h/x`],
    [`https://u:p@${fake}@h/x`],
    [`https://a.example/x,https://u:${fake}@h/x`],
    ['https://SENTINEL@git.example.com/infra/main.tf'],
    [`https://h.example/x?token=${fake}`],
    [`jdbc:sqlserver://h;user=a;password=${fake}`],
    [`password=${fake}`],
    [`https://u:it's${fake}@h/x`],
    [`https://u:say"${fake}@h/x`],
    [`password=\${PASS};token=${fake}`],
    // ? より後ろの @ を、ホストの区切りとみなさない。
    [`https://u:p@h/x?payload=a@${fake}/private#infra/main.tf`],
    [`https://u:${fake}@[::1]/x`],
    [`パスワード：${fake}`],
    [`Authorization: Bearer ${fake}0123456789`],
    ['AKIASENTINEL00000000'],
  ]) {
    const { masked, found } = scanCredentials(text);
    assert.equal(found, true, text);
    assert.doesNotMatch(masked, /SENTINEL/, text);
    // 同じ文のアドレスも写さない。
    assert.deepEqual(writtenTerms([`${text} aws_lb.main`]), [], text);
  }
  // クエリは、資格情報らしくなくても写さない。語があることは場所で伝える。
  const query = placeTexts([
    { kind: '題名', value: 'aws_lb.main https://h.example/x?file=infra/main.tf' },
  ]);
  const [notice] = textCodeNotice(query.texts, query);
  assert.deepEqual([notice.terms, notice.places], [[], ['題名']]);
});

test('資格情報ではない書き方は、知らせない', () => {
  for (const text of [
    'https://git.example.com:8080/@scope/aws_lb.main',
    'git@git.example.com:shop/infra.git',
    'github.com:shop/infra@v1',
    'nginx:1.2@sha256:0123456789abcdef',
    'mailto:ops@example.com',
    'https://[::1]/image@sha256:0123456789abcdef',
    'password=${PASS}',
    'arn:aws:secretsmanager:ap-northeast-1:123456789012:secret:db-AbCdEf',
    'secret=aws_secretsmanager_secret.db.arn',
    'token=${TOKEN}',
    'https://user:${DB_PASSWORD}@db.example.com/x',
    'secretsmanager:GetSecretValue',
    'tokenType=JWT',
    'password: 未定',
  ]) {
    assert.equal(scanCredentials(text).found, false, text);
    // 属性の名前が付いても変わらない。
    assert.equal(scanNamed({ name: 'label', text }).found, false, text);
  }
  assert.equal(
    maskCredentials('root.aws_s3_bucket.x と /infra/main.tf'),
    'root.aws_s3_bucket.x と /infra/main.tf',
  );
});

/** 本物の形の文字列をファイルに残さないよう、接頭辞と本体を分けて書く。 */
const body = 'SENTINEL'.repeat(4);
const pem = (kind: string) => `-----${kind} ${'PRIVATE'} KEY-----`;
test('接続文字列・コマンド・トークンの接頭辞・鍵の本体を、書き方によらず見つける', () => {
  for (const text of [
    `Server=h;Uid=app;Pwd={${fake}};`,
    'Server=h;Pwd={SENTINEL a;b}',
    'password={SENTINEL/main.tf token}',
    `db_pass=${fake}`,
    `DB_PASS: ${fake}`,
    `userpass=${fake}`,
    `dbPass=${fake}`,
    `pw=${fake}`,
    `authorization: bearer ${fake}`,
    `AUTHORIZATION: BEARER ${fake}`,
    `Authorization: Basic ${body}`,
    `Authorization: token ${fake}`,
    `{"Authorization": "Bearer ${fake}"}`,
    `bearer ${body}`,
    `app --password ${fake}`,
    `app --db-password '${fake}'`,
    `app --api-key ${fake}`,
    `mysql -uapp -p${fake} shop`,
    `app -p${fake}`,
    `sshpass -p ${fake} ssh h`,
    `redis-cli -a ${fake}`,
    `curl ${'-u'} user:${fake} https://h.example/x`,
    `curl ${'-u'} user:sentinel https://h.example/x`,
    `curl ${'--user'} "user:${fake}" https://h.example/x`,
    'password=$ecretSENTINEL',
    'password=$ECRET!SENTINEL',
    'postgres://app:$ecretSENTINEL@db/x',
    `${'sk'}_live_${body}`,
    `${'rk'}_test_${body}`,
    `${'npm'}_${body}SENT`,
    `${'eyJ'}${body}.${body}.${body}`,
    `${'SG'}.${body}.${body}`,
    `https://${'discord'}.com/api/webhooks/1234/${body}`,
    `https://${'hooks.slack'}.com/workflows/${body}`,
    `"private_key": "${pem('BEGIN')}\\n${body}\\n${pem('END')}\\n"`,
    `"private_key": "${pem('BEGIN')}\n${body}"`,
    `private_key: |\n  ${body}`,
    `鍵は ${pem('BEGIN')}\nProc-Type: 4,ENCRYPTED\n\n${body}`,
    `鍵は ${'MII'}${body}${body}\n${body}`,
    'password=var.db_password;token=SENTINEL',
  ]) {
    const { masked, found } = scanCredentials(text);
    assert.equal(found, true, text);
    assert.deepEqual(writtenTerms([`${text}\naws_lb.main`]), [], text);
    if (!text.includes('{SENTINEL a')) assert.doesNotMatch(masked, /SENTINEL|sentinel/, text);
  }
});

test('参照や方式の名前で始まっても、後ろに直書きした値を見つける', () => {
  for (const text of [
    'token: process.env.API_TOKEN || "SENTINEL"',
    "token: process.env.API_TOKEN ?? 'SENTINEL a'",
    'token: process.env.API_TOKEN || SENTINEL9',
    'password = var.db != "" ? var.db : "SENTINEL"',
    'password = var.db != null\n  ? var.db\n  : "SENTINEL"',
    'password = var.a ? var.b : var.c ? local.d : "SENTINEL"',
    'password = os.environ["DB"] or "SENTINEL"',
    'password=$DB_PASSWORD || "SENTINEL"',
    'Authorization: process.env.API_TOKEN || "SENTINEL"',
    'token: refresh SENTINEL',
    'token: refresh db_pw.SENTINEL',
    'token: refresh "SENTINEL"',
  ]) {
    const { masked, found } = scanCredentials(text);
    assert.equal(found, true, text);
    assert.doesNotMatch(masked, /SENTINEL/, text);
  }
});

test('参照・方式の名前・ポートなどは、資格情報とみなさない', () => {
  for (const text of [
    'password = var.db_password',
    'password = local.db.password',
    'password = data.vault.db["password"]',
    'password = module.db.password',
    'token: process.env.API_TOKEN',
    'token: process.env["API_TOKEN"],',
    'token: ${{ secrets.API_TOKEN }}',
    'token: {{ token }}',
    'パスワード：bcrypt で保存',
    'signature: HMAC-SHA256',
    'credentials: include',
    'credential: OIDC',
    'token: refresh',
    'password=$DB_PASSWORD',
    'password="$db_password"',
    'Pwd={password};',
    'Authorization: Bearer ${TOKEN}',
    'Authorization: Bearer <token>',
    'authorization: AWS_IAM',
    'Bearer トークンを付ける',
    'app --password "$DB_PASSWORD"',
    'app --password オプション',
    'docker run -p8080:80 -u 1000:1000 nginx',
    'docker run -u node:node -path',
    'bypass=enabled',
    'password = var.db != "" ? var.db : local.db_password',
    'token: process.env.API_TOKEN || process.env.OLD_TOKEN',
    'token: process.env.API_TOKEN || ""',
    'password = var.db_password, user = "administrator"',
    'password = var.db_password\nname = "administrator"',
    'TOKEN=$API_TOKEN && deploy.sh --force',
    'token: refresh token rotation',
    'token: refresh on-demand',
    'credentials: include, mode: "same-site"',
    'password: bcrypt cost=12',
  ]) {
    assert.equal(scanCredentials(text).found, false, text);
    assert.equal(maskCredentials(text), text);
  }
});

test('構成の図に残る資格情報は、値を出さずに場所を知らせる', () => {
  const { diagram } = parseDSL(`diagram "例" {
  aws.ec2 api "受付" meta.password="${fake}"
  aws.rds db "postgres://admin:${fake}@db/x"
  aws.s3 logs "記録"
  api -> db id=main label="token=${fake}"
}`);
  const notices = [...codeInfoNotice(diagram!, 'svg'), ...credentialNotice(diagram!)];
  assert.deepEqual(
    notices.map((n) => n.code),
    ['share.text-credential'],
  );
  assert.deepEqual(notices[0].places, [
    '部品 api の meta.password（2 行 3 列）',
    '部品 db の label（3 行 3 列）',
    '線 main の label（5 行 3 列）',
  ]);
  // 値の型によらず、名前で分かる。
  for (const value of [fake, [fake], 12345678]) {
    const [item] = namedTexts({ key: 'password', value }).filter((t) => t.name === 'password');
    assert.equal(scanNamed(item).found, true, String(value));
  }
  // ID に同じ語を書いていても、場所から値が分からない。
  const [same] = textCredentialNotice(
    placeTexts([
      {
        kind: '部品',
        id: 'SENTINEL',
        value: { id: 'SENTINEL', label: 'password=SENTINEL' },
        at: { line: 4, column: 3 },
      },
    ]),
  );
  assert.doesNotMatch(JSON.stringify(same), /SENTINEL/);
  assert.match(same.places![0], /^部品（.*ID は伏せています）の? ?.*label（4 行 3 列）$/);
  assert.doesNotMatch(JSON.stringify(notices), /SENTINEL/);
});

test('属性名や ID の一部に書いた資格情報と同じ語も、場所に写さない', () => {
  const { diagram } = parseDSL(`diagram "例" {
  aws.ec2 b "受付" meta.SENTINEL="password=SENTINEL"
  aws.ec2 c_SENTINEL "受付"
  aws.ec2 d-SENTINEL-1 "受付" meta.note="token=SENTINEL"
  aws.ec2 db_main "受付" meta.password="my-password-SENTINEL"
}`);
  const [notice] = credentialNotice(diagram!);
  assert.doesNotMatch(JSON.stringify(notice), /SENTINEL/);
  assert.equal(notice.places![0], '部品 b の meta.…（2 行 3 列）');
  assert.match(notice.places![1], /ID は伏せています.*meta\.note（4 行 3 列）/);
  // 情報の名前は、値に含まれていても値を表さない。
  assert.equal(notice.places![2], '部品 db_main の meta.password（5 行 3 列）');
  const { shows } = placeTexts([
    { kind: '部品', id: 'b', value: { label: 'password=a_SENTINEL' } },
  ]);
  assert.deepEqual(['c_SENTINEL', 'c_a_SENTINEL', 'c_main'].map(shows), [false, false, true]);
});

test('位置の形でない location は、場所に写さず、文として調べる', () => {
  const [notice] = textCredentialNotice(
    placeTexts([
      {
        kind: 'view',
        id: 'main',
        value: { label: '例', location: { line: 'password=SENTINEL', column: 1 } },
      },
    ]),
  );
  assert.deepEqual(notice.places, ['view main の location.line']);
});

test('構成と合意用の図の両方に語があっても、同じ種類の知らせは 1 件にまとめる', () => {
  const notice = (code: 'share.text-code' | 'share.text-credential', more: object) => ({
    code,
    text: '',
    ...more,
  });
  const merged = mergeNotices([
    notice('share.text-code', { terms: ['aws_lb.a', 'b.tf'], places: ['題名'] }),
    notice('share.text-credential', { places: ['題名', '部品 a'] }),
    notice('share.text-code', { terms: ['b.tf', 'aws_lb.c'], places: ['部品 a'] }),
    notice('share.text-credential', { places: ['題名', '手順 b'] }),
  ]);
  assert.deepEqual(
    merged.map((n) => n.terms ?? n.places),
    [
      ['aws_lb.a', 'b.tf', 'aws_lb.c'],
      ['題名', '部品 a', '手順 b'],
    ],
  );
  assert.match(merged[0].text, /aws_lb\.a、b\.tf、aws_lb\.c。場所：題名、部品 a$/);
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
  // 遅い CI でも結果が変わらないよう、合計ではなく形ごとに測る。同じ所を何度も読む式は、1 つの形で数秒かかる。
  for (const part of [
    'a',
    'a_',
    'a.',
    'a/',
    'module.a.',
    'a_b.c',
    'a_b.c[',
    'a_b.v1',
    'a://',
    'u:p@',
    '?a=',
    'https://a@',
    'https://a?a_b.c',
    '-----BEGIN ' + 'PRIVATE KEY-----',
    '-p',
    ' -p',
    '-u a:',
    'mysql ',
    'token: refresh ',
    'token: $A || ',
    'token : ',
    'token: $A || "',
    'token=$A ',
    'mysql -p',
    'curl -u ',
    '--a-',
    '--password ',
    'authorization: ',
    'bearer ',
    'db_',
    'MII',
    'SG.a',
    'eyJ',
    'pass={',
    '$a',
    '1',
    '.tf',
    '構成.tf',
  ]) {
    const start = performance.now();
    codeLikeTerms(part.repeat(20_000));
    writtenTerms([part.repeat(20_000)]);
    assert.ok(performance.now() - start < 1000, part);
  }
});
