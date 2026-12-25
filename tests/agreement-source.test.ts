import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  agreementDiagnostics,
  agreementSourceLink,
  agreementTraceState,
  isPublicTrace,
  parseDSL,
  prepareAgreementShare,
  serializeDSL,
  shareableAgreement,
  validateDiagram,
  withoutSourcePaths,
} from '../src/core/index.js';
import type { Agreement, AgreementTrace, Diagram } from '../src/core/model.js';
import { readAgreementDraft, writeAgreementDraft } from '../src/core/agreement-editor.js';
import { agreementSourceLegend, agreementSourcePanel } from '../src/agreement/source-panel.js';

const source = readFileSync('examples/agreement-source.infra', 'utf8');
const sample = (text = source): Diagram => {
  const parsed = parseDSL(text);
  assert.deepEqual(parsed.diagnostics, []);
  return validateDiagram(parsed.diagram);
};
const semantic = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value, (key, item) => (key === 'location' ? undefined : item)));
const steps = (agreement: Agreement) =>
  agreement.flows.flatMap((f) => f.chapters.flatMap((c) => c.steps));
const trace = (agreement: Agreement, id: string): AgreementTrace =>
  steps(agreement).find((s) => s.id === id)!.trace!;
const codes = (text: string) => parseDSL(text).diagnostics.map((d) => d.code);

test('source と trace は DSL・JSON・設計ファイルを往復しても変わらない', () => {
  const diagram = sample();
  assert.deepEqual(trace(diagram.agreement!, 'verify').items[0].lines, [8, 40]);
  assert.deepEqual(semantic(sample(serializeDSL(diagram))), semantic(diagram));
  assert.deepEqual(validateDiagram(JSON.parse(JSON.stringify(diagram))), diagram);
  assert.deepEqual(
    readAgreementDraft(writeAgreementDraft(diagram.agreement!)),
    JSON.parse(JSON.stringify(diagram.agreement)),
  );
});

test('digest は任意で、往復しても残り、非公開の対応と一緒に取り除かれる', () => {
  const digest = `sha256:${'a'.repeat(64)}`;
  const text = source.replace('lines=[12, 28]', `lines=[12, 28] digest="${digest}"`);
  const diagram = sample(text);
  assert.equal(trace(diagram.agreement!, 'start').items[0].digest, digest);
  assert.deepEqual(semantic(sample(serializeDSL(diagram))), semantic(diagram));
  assert.deepEqual(
    readAgreementDraft(writeAgreementDraft(diagram.agreement!)),
    JSON.parse(JSON.stringify(diagram.agreement)),
  );
  assert(prepareAgreementShare(diagram.agreement!).notice.some((l) => l.includes('digest')));
  assert(!serializeDSL(sample()).includes('digest'));
  const hidden = sample(text.replace(' visibility=public', '')).agreement!;
  assert(!JSON.stringify(shareableAgreement(hidden)).includes(digest));
});

test('書かれていない図には source と trace を補わず、共有でも同じデータを使う', () => {
  for (const file of ['redundant', 'branch', 'audience']) {
    const agreement = sample(readFileSync(`examples/agreement-${file}.infra`, 'utf8')).agreement!;
    assert(!('sources' in agreement) && agreement.components.every((c) => !c.code?.length));
    assert(steps(agreement).every((step) => !('trace' in step)));
    assert.equal(shareableAgreement(agreement), agreement);
    assert.deepEqual(prepareAgreementShare(agreement), { agreement, notices: [], notice: [] });
  }
});

test('参照・確度・理由・分岐・行とパスの誤りを、位置の分かる診断にする', () => {
  const replace = (from: string, to: string) => {
    assert(source.includes(from), from);
    return source.replace(from, () => to);
  };
  for (const [from, to, code] of [
    ['trace source=site state=confirmed', 'trace source=other state=confirmed', 'trace.source'],
    ['trace source=site state=confirmed', 'trace state=confirmed', 'trace.source'],
    ['trace source=site state=confirmed', 'trace source=site state=maybe', 'trace.state'],
    ['trace source=site state=confirmed', 'trace source=site', 'trace.state'],
    ['trace source=site state=confirmed', 'trace source=site state=tentative', 'trace.reason'],
    [
      ' reason="外部の本人確認サービスの内部処理で、読めるコードがない"',
      ' reason=" "',
      'trace.reason',
    ],
    ['endpoint="GET /login"', 'endpoint=""', 'trace.endpoint'],
    ['endpoint="GET /login"', 'reason="不要な理由"', 'trace.reason'],
    ['call redirect', 'call startLogin', 'trace.id'],
    ['lines=[12, 28]', 'lines=[28, 12]', 'trace.lines'],
    ['lines=[12, 28]', 'lines=[0, 12]', 'trace.lines'],
    ['lines=[12, 28]', 'lines=[12, 28] digest="sha256:abc"', 'trace.digest'],
    ['lines=[12, 28]', `lines=[12, 28] digest="${'a'.repeat(64)}"`, 'trace.digest'],
    ['lines=[12, 28]', `lines=[12, 28] digest="sha256:${'A'.repeat(64)}"`, 'trace.digest'],
    [
      'result description="両方を通ると会員の取得へ進む"',
      `result digest="sha256:${'a'.repeat(64)}" description="両方を通ると会員の取得へ進む"`,
      'trace.item',
    ],
    ['lines=[12, 28]', 'lines=[12]', 'trace.lines'],
    ['lines=[12, 28]', 'lines=[x, y]', 'trace.lines'],
    ['lines=[12, 28]', '', 'trace.lines'],
    ['file="src/auth/login.ts" lines=[12, 28]', 'lines=[12, 28]', 'trace.file'],
    ['file="src/auth/login.ts"', 'file="/src/auth/login.ts"', 'trace.file'],
    ['file="src/auth/login.ts"', 'file="src/../../login.ts"', 'trace.file'],
    ['file="src/auth/login.ts"', 'file="C:/login.ts"', 'trace.file'],
    ['file="src/auth/login.ts"', 'file="src\\\\login.ts"', 'trace.file'],
    ['file="src/auth/login.ts"', 'file="https://git.example.com/login.ts"', 'trace.file'],
    ['file="src/auth/login.ts"', 'file="~/login.ts"', 'trace.file'],
    [
      'outcome="正しくない" response="400 invalid state"',
      'outcome="別の結果" response="400 invalid state"',
      'trace.outcome',
    ],
    [
      'description="確かめた箇所ごとに理由を返す"',
      'description="返す" outcome="正しくない"',
      'trace.outcome',
    ],
    ['description="識別子で会員を 1 件探す" state=confirmed', 'description="探す"', 'trace.mixed'],
    [
      ' reason="呼び出しが設定で切り替わり、どちらを使うかコードだけでは決まらない"',
      '',
      'trace.reason',
    ],
    ['description="確認用の値を作り、Cookie に保存する"', 'description=""', 'trace.item'],
    [
      'description="確認用の値を作り、Cookie に保存する"',
      'description="作る" response="200"',
      'trace.item',
    ],
    [
      'result description="両方を通ると会員の取得へ進む"',
      'result description="進む" file="src/a.ts"',
      'trace.item',
    ],
    ['source site ', 'source store ', 'id'],
    ['commit="0123456789abcdef0123456789abcdef01234567"', 'commit="main"', 'source.commit'],
    ['visibility=public', 'visibility=internal', 'source.visibility'],
  ] as const) {
    const parsed = parseDSL(replace(from, to));
    const found = parsed.diagnostics.find((d) => d.code === `agreement.${code}`);
    assert(found, `${to}: ${parsed.diagnostics.map((d) => d.code).join(', ')}`);
    assert(found.line > 1, code);
  }
  // 読み取れない値は、直す場所が分かるよう宣言そのものの行を示す。
  const bad = parseDSL(replace('lines=[14, 17]', 'lines=[17, 14]'));
  const line = source.split('\n').findIndex((row) => row.includes('check state')) + 1;
  assert.deepEqual(
    bad.diagnostics.map((d) => [d.code, d.line]),
    [['agreement.trace.lines', line]],
  );
  assert.match(bad.diagnostics[0].message, /check state.*対象: verify/);
});

test('認証情報などを含み得るリポジトリ URL を拒否し、値を診断に出さない', () => {
  for (const repository of [
    'http://git.example.com/sample/site',
    'https://user:hidden@git.example.com/sample/site',
    'https://@git.example.com/sample/site',
    'https://git.example.com/sample/site?token=hidden',
    'https://git.example.com/sample/site#hidden',
    'https://git.example.com/',
    'https://git.example.com/sample/../site',
    'https://git.example.com\\sample',
    'git@git.example.com:sample/site.git',
    'javascript:alert(1)',
    'ssh://git.example.com/sample/site',
  ]) {
    const result = parseDSL(
      source.replace('"https://git.example.com/sample/member-site"', JSON.stringify(repository)),
    );
    const errors = result.diagnostics;
    assert(
      errors.some((d) => d.code === 'agreement.source.repository'),
      repository,
    );
    assert(!JSON.stringify(errors).includes('hidden'));
  }
});

test('コードなしの手順に、関数・ファイル・行や確認の印を書かせない', () => {
  const unavailable = 'reason="外部の本人確認サービスの内部処理で、読めるコードがない"';
  for (const item of [
    'call guess file="src/guess.ts" lines=[1, 2] description="推測の関数"',
    'check guess description="推測の判定"',
    'result description="進む" file="src/guess.ts"',
    'result description="進む" state=confirmed',
  ])
    assert(
      codes(source.replace(unavailable, `${unavailable} { ${item} }`)).some((code) =>
        ['agreement.trace.unavailable', 'agreement.trace.item'].includes(code),
      ),
      item,
    );
  assert(
    codes(
      source.replace(/(trace source=site state=confirmed endpoint="GET \/login") \{[^}]*\}/, '$1'),
    ).includes('agreement.trace.evidence'),
  );
  const duplicate = source.replace(
    unavailable,
    `${unavailable}\n trace state=unavailable reason="二つ目"`,
  );
  assert.deepEqual(codes(duplicate), ['agreement.trace.duplicate']);
});

test('外部 JSON の壊れた trace も例外ではなく診断にする', () => {
  for (const value of [
    null,
    [],
    'x',
    {},
    { state: 'confirmed' },
    { state: 'tentative', items: [null] },
  ]) {
    const agreement = structuredClone(sample().agreement!) as Agreement;
    Object.assign(steps(agreement)[0], { trace: value });
    assert(agreementDiagnostics(agreement).length > 0, JSON.stringify(value));
  }
  for (const value of [null, {}, [null], [{ id: 1 }]]) {
    const agreement = { ...sample().agreement!, sources: value } as unknown as Agreement;
    assert(agreementDiagnostics(agreement).length > 0, JSON.stringify(value));
  }
});

test('確認と推測が混じる手順は推測として示し、個別の印と理由を残す', () => {
  const agreement = sample().agreement!;
  const mixed = trace(agreement, 'load');
  assert.equal(mixed.state, 'confirmed');
  assert.equal(agreementTraceState(mixed), 'tentative');
  const step = steps(agreement).find((s) => s.id === 'load')!;
  const html = agreementSourcePanel({ agreement, steps: steps(agreement), step, position: 5 });
  assert.match(html, /<h3>アプリの処理<\/h3><span class="source-status tentative"/);
  assert.match(html, /findMember[\s\S]*コードで確認[\s\S]*MemberCache\.get[\s\S]*推測の理由/);
});

test('対応の表示は固定コミットの行へつなぎ、DSL の文字を HTML として扱わない', () => {
  const agreement = structuredClone(sample().agreement!);
  const item = trace(agreement, 'verify').items[1];
  item.file = 'src/a b/[id]#?.ts';
  assert.equal(
    agreementSourceLink(agreement.sources![0], item),
    'https://git.example.com/sample/member-site/blob/0123456789abcdef0123456789abcdef01234567/src/a%20b/%5Bid%5D%23%3F.ts#L14-L17',
  );
  assert.match(
    agreementSourceLink(
      { ...agreement.sources![0], repository: 'https://git.example.com/sample/member-site.git/' },
      item,
    )!,
    /member-site\/blob\//,
  );
  const attack = '"><img src=x onerror=alert(1)>';
  const verify = steps(agreement).find((s) => s.id === 'verify')!;
  Object.assign(verify, { action: attack, decision: attack, outcomes: [attack, '正しい'] });
  Object.assign(verify.trace!, { endpoint: attack });
  for (const entry of verify.trace!.items)
    Object.assign(entry, {
      description: attack,
      ...(entry.kind === 'result'
        ? { outcome: attack }
        : {
            function: attack,
            file: attack,
            ...(entry.kind === 'check' ? { response: attack } : {}),
          }),
    });
  agreement.sources![0].repository = `https://git.example.com/${attack.replaceAll(' ', '')}`;
  const html = agreementSourcePanel({
    agreement,
    steps: steps(agreement),
    step: verify,
    position: 3,
    choice: attack,
  });
  assert(!html.includes('<img'));
  assert(!/href="[^"]*"[^ >]/.test(html));
  assert.match(html, /実行して動作を確かめたものではありません/);
});

const secrets = [
  'git.example.com',
  'member-site',
  '0123456789abcdef',
  'src/auth',
  'src/members',
  'startLogin',
  'findMember',
  'MemberCache',
  '/login"',
  '400 expired',
  '期限を過ぎている',
  '両方を通ると',
  '読めるコードがない',
  'private/module.tf',
];
const privateSource = (visibility: string) =>
  source
    .replace(' visibility=public', visibility)
    .replace('role="受付と確認"', 'role="受付と確認" code=["private/module.tf"]');

test('公開と書かれていない対応を、共有するデータから取り除く', () => {
  for (const visibility of ['', ' visibility=private']) {
    const agreement = sample(privateSource(visibility)).agreement!;
    const before = structuredClone(agreement);
    const share = prepareAgreementShare(agreement);
    const text = JSON.stringify(share.agreement);
    for (const secret of secrets) assert(!text.includes(secret), secret);
    assert(!text.includes('"trace"') && !text.includes('"location"'));
    assert.match(share.notice.join('\n'), /取り除きます（5 手順/);
    assert.deepEqual(agreement, before);
    assert.deepEqual(agreementDiagnostics(share.agreement), []);
    assert.deepEqual(shareableAgreement(agreement, true), semantic(agreement));
    const full = prepareAgreementShare(agreement, true).notice.join('\n');
    for (const value of ['member-site', '0123456789abcdef', 'src/auth', 'private/module.tf'])
      assert(full.includes(value), value);
    // 何でも書ける文は写さず、手順の ID で示す。
    assert.match(full, /API（endpoint）（4 手順）：start、verify/);
    for (const value of ['GET /login', 'startLogin', '400 expired', '期限を過ぎている'])
      assert(!full.includes(value), value);
  }
  const shared = sample().agreement!;
  assert.deepEqual(shareableAgreement(shared), semantic(shared));
});

test('公開だけの図や、非公開を含めると明示した書き出しにも診断用の位置を残さない', () => {
  // JSON の入力では、位置に手元のパスが入り得る。
  const located = (text: string) =>
    validateDiagram(
      JSON.parse(
        JSON.stringify(sample(text), (key, value: unknown) =>
          key === 'location'
            ? { ...(value as object), file: '/home/example/private/design.infra' }
            : value,
        ),
      ),
    ).agreement!;
  for (const [agreement, includePrivate] of [
    [located(source), false],
    [located(source), true],
    [located(privateSource('')), true],
  ] as const) {
    const before = structuredClone(agreement);
    const text = JSON.stringify(prepareAgreementShare(agreement, includePrivate).agreement);
    assert(!text.includes('"location"') && !text.includes('/home/example'));
    assert(text.includes('startLogin'));
    assert.deepEqual(agreement, before);
  }
  // 対応のない図は、これまでどおり同じデータを渡す。
  const plain = sample(readFileSync('examples/agreement-branch.infra', 'utf8')).agreement!;
  assert.equal(prepareAgreementShare(plain, true).agreement, plain);
});

test('図全体の書き出しは、診断と位置のパスだけを除き、構成の由来のファイルは残す', () => {
  const diagram = sample(source);
  // 構成の由来は、clone の中の相対パスで、共有先でも読める。
  diagram.resources.push({
    id: 'web',
    type: 'compute',
    label: 'web',
    // 構成の属性の location は位置ではないため、そのまま残す。
    attributes: { location: ['tokyo', 'osaka'] },
    location: { file: '/home/example/private/design.infra', line: 3, column: 1 },
    provenance: { kind: 'design', file: 'infra/main.tf', line: 12 },
  });
  diagram.diagnostics = [
    {
      file: '/home/example/private/design.infra',
      line: 2,
      column: 1,
      code: 'example',
      message: 'example',
      severity: 'warning',
    },
  ];
  const shared = withoutSourcePaths(diagram);
  assert(!JSON.stringify(shared).includes('/home/example'));
  assert.deepEqual(shared.resources.at(-1)!.location, { line: 3, column: 1 });
  assert.deepEqual(shared.resources.at(-1)!.attributes, { location: ['tokyo', 'osaka'] });
  assert.deepEqual(shared.diagnostics[0], {
    line: 2,
    column: 1,
    code: 'example',
    message: 'example',
    severity: 'warning',
  });
  assert.deepEqual(shared.resources.at(-1)!.provenance, {
    kind: 'design',
    file: 'infra/main.tf',
    line: 12,
  });
});

test('手で書いた文に残る関数名や API を、書き出す前に知らせる', () => {
  const text = privateSource('').replace(
    'description="会員サイトが会員記録から、',
    'description="findMember が GET /callback の後で、',
  );
  const { agreement, notice } = prepareAgreementShare(sample(text).agreement!);
  assert(JSON.stringify(agreement).includes('findMember'));
  // 関数名の ID は語で示し、何でも書ける API の文は場所だけで示す。
  assert.match(notice.join('\n'), /注意：.*findMember.*場所：合意用の図の手順 \S+ の description/);
  assert.doesNotMatch(notice.join('\n'), /GET \/callback/);
  assert(
    !prepareAgreementShare(sample(privateSource('')).agreement!)
      .notice.join('\n')
      .includes('注意'),
  );
});

test('公開と非公開が混じる設計は、公開の対応だけを残す', () => {
  const text = source
    .replace(
      '    component visitor',
      '    source hidden repository="https://code.example.net/private/app" commit="fedcba9876543210fedcba9876543210fedcba98"\n    component visitor',
    )
    .replace(
      'trace source=site state=confirmed endpoint="GET /login"',
      'trace source=hidden state=confirmed endpoint="GET /login"',
    );
  const agreement = sample(text).agreement!;
  assert.equal(isPublicTrace(agreement, trace(agreement, 'prove')), false);
  const shared = shareableAgreement(agreement);
  assert.deepEqual(
    steps(shared)
      .filter((s) => s.trace)
      .map((s) => s.id),
    ['verify', 'reject', 'load'],
  );
  assert.deepEqual(
    shared.sources!.map((s) => s.id),
    ['site'],
  );
  for (const secret of ['code.example.net', 'fedcba', 'startLogin', '読めるコードがない'])
    assert(!JSON.stringify(shared).includes(secret), secret);
});

test('静止画の一覧も確認・推測・コードなしと固定コミットを文字で示す', () => {
  const agreement = sample().agreement!;
  const rows = agreementSourceLegend(agreement, agreement.flows[0].chapters[0].steps).join('\n');
  for (const value of ['0123456789abcdef', 'コードで確認', '推測', 'コードなし', '対応の記載なし'])
    assert(rows.includes(value), value);
  assert.deepEqual(agreementSourceLegend(agreement, agreement.flows[0].chapters[1].steps), []);
});

const address = 'module.shop.aws_ecs_service.web';
const other = 'aws_dynamodb_table.members';
/** 会員サイトと会員記録に code を書いた図。 */
const coded = (web: string, text = source) =>
  sample(
    text
      .replace('role="受付と確認"', `role="受付と確認" code=["${address}"]${web}`)
      .replace('role="会員の保存先"', `role="会員の保存先" code=["${other}"]`),
  ).agreement!;
const codeOf = (agreement: Agreement) => agreement.components.flatMap((c) => c.code ?? []);

test('部品の code は、公開の source に結び付けた部品だけに残し、除いたことを知らせる', () => {
  const plain = readFileSync('examples/agreement-order.infra', 'utf8');
  // source がない図でも除き、知らせる。
  const order = prepareAgreementShare(sample(plain).agreement!);
  assert(!JSON.stringify(order.agreement).includes('module.orders'));
  assert.match(order.notice.join('\n'), /部品の参照先（code）を取り除きます（1 部品：api）/);
  assert(!order.notice.join('\n').includes('module.orders'));

  // source と trace がすべて公開でも、code がどこを指すかは書いていない。
  const unbound = prepareAgreementShare(coded(''));
  assert.deepEqual(codeOf(unbound.agreement), []);
  assert(!JSON.stringify(unbound).includes(address));
  assert(JSON.stringify(unbound.agreement).includes('startLogin'));
  assert.match(unbound.notice.join('\n'), /（2 部品：web、store）/);

  const bound = prepareAgreementShare(coded(' source=site'));
  assert.deepEqual(codeOf(bound.agreement), [address]);
  assert(!JSON.stringify(bound.agreement).includes(other));
  assert.match(bound.notice.join('\n'), /（1 部品：store）[\s\S]*部品の参照先（code）（1 件）/);
  assert.deepEqual(agreementDiagnostics(bound.agreement), []);

  for (const visibility of ['', ' visibility=private']) {
    const agreement = coded(' source=site', source.replace(' visibility=public', visibility));
    const { agreement: shared } = prepareAgreementShare(agreement);
    assert(!/"code"|"source":"site"|aws_/.test(JSON.stringify(shared)));
    assert.deepEqual(agreementDiagnostics(shared), []);
  }
  // 空の code は、コードの外の相手という意味だけなので残す。
  const outside = sample(plain.replace(/code=\[[^\]]*\]/, 'code=[]')).agreement!;
  assert.deepEqual(prepareAgreementShare(outside), { agreement: outside, notices: [], notice: [] });
});

test('code だけを残す指定は trace を増やさず、すべて除く指定は公開の対応も残さない', () => {
  const hidden = coded('', source.replace(' visibility=public', ''));
  const code = prepareAgreementShare(hidden, { includeCode: true });
  assert.deepEqual(codeOf(code.agreement), [address, other]);
  assert(!/startLogin|git\.example\.com/.test(JSON.stringify(code.agreement)));
  assert(code.notice.join('\n').includes(address));
  const bound = shareableAgreement(
    coded(' source=site', source.replace(' visibility=public', '')),
    {
      includeCode: true,
    },
  );
  assert.deepEqual(agreementDiagnostics(bound), []);
  assert(!JSON.stringify(bound).includes('"source":"site"'));

  assert.deepEqual(codeOf(prepareAgreementShare(hidden, true).agreement), [address, other]);

  const none = prepareAgreementShare(coded(' source=site'), { excludeAll: true });
  const text = JSON.stringify(none.agreement);
  for (const value of [address, other, ...secrets.filter((s) => s !== 'private/module.tf')])
    assert(!text.includes(value), value);
  assert.match(none.notice.join('\n'), /取り除きます（5 手順）[\s\S]*（2 部品/);
  assert.deepEqual(agreementDiagnostics(none.agreement), []);
});

test('図の文に書いた Terraform のアドレスとファイル名は、除けないので知らせる', () => {
  const plain = readFileSync('examples/agreement-branch.infra', 'utf8');
  const { agreement, title } = sample(plain);
  agreement!.components[0].label = '受付 aws_instance.worker["a"]';
  agreement!.components[1].facts.push({
    key: 'note',
    state: 'confirmed',
    value: 'envs/prod/main.tf を見る',
  });
  const { notice } = prepareAgreementShare(agreement!, false, `${title} module.shop`);
  assert.equal(notice.length, 1);
  for (const term of ['aws_instance.worker["a"]', 'envs/prod/main.tf', 'module.shop'])
    assert(notice[0].includes(term), term);
  // 公開と書いた trace の説明の中も見る。
  const traced = sample(
    source.replace(
      'description="確認用の値を作り',
      'description="aws_lambda_function.login が値を作り',
    ),
  ).agreement!;
  assert.match(
    prepareAgreementShare(traced).notice.join('\n'),
    /注意：.*aws_lambda_function\.login/,
  );
  // 図の種別、ホスト名、権限の名前は、アドレスとして扱わない。
  for (const text of [
    'aws.lambda',
    'api.example.com',
    'dynamodb:PutItem',
    'Node.js 24',
    '10.0.0.0/16',
  ]) {
    agreement!.components[0].label = text;
    agreement!.components[1].facts = [];
    assert.deepEqual(prepareAgreementShare(agreement!).notice, [], text);
  }
});

test('合意用の図の知らせに資格情報を写さず、場所だけを伝える', () => {
  const fake = 'db_pw.SENTINEL';
  const { agreement, title } = sample(readFileSync('examples/agreement-order.infra', 'utf8'));
  const component = agreement!.components.find((c) => c.code)!;
  component.label = `postgres://admin:${fake}@db_host.example.com/x`;
  agreement!.components[0].facts.push({
    key: 'password',
    state: 'confirmed',
    value: fake,
  });
  const step = agreement!.flows[0].chapters[0].steps[0];
  step.description = 'https://u:SENTINEL@git.example.com/infra/main.tf?token=SENTINEL を読む';
  const place = (c: Agreement['components'][number], key: string) =>
    `合意用の図の部品 ${c.id} の ${key}（${c.location!.line} 行 ${c.location!.column} 列）`;
  const { notices } = prepareAgreementShare(agreement!, false, title);
  assert.doesNotMatch(JSON.stringify(notices), /SENTINEL|admin/);
  assert.match(notices.find((n) => n.code === 'share.removed')!.text, /1 部品：api）/);
  const written = notices.find((n) => n.code === 'share.text-code')!;
  const { line, column } = step.location!;
  const at = `合意用の図の手順 ${step.id} の description（${line} 行 ${column} 列）`;
  assert.deepEqual([written.terms, written.places], [[], [at]]);
  assert.deepEqual(notices.find((n) => n.code === 'share.text-credential')!.places, [
    ...new Set([place(agreement!.components[0], 'fact'), place(component, 'label')]),
    at,
  ]);
});

test('知らせには、検出できない形の値を部品名・関数名・code に書いても写さない', () => {
  const secret = '合言葉 SENTINEL';
  const agreement = coded(' source=site');
  const [web, store] = agreement.components.filter((c) => c.code);
  web.label = secret;
  web.code!.push(secret);
  store.label = secret;
  const { trace } = agreement.flows[0].chapters[0].steps[0];
  trace!.endpoint = secret;
  Object.assign(trace!.items[0], { function: secret, description: secret, file: `${secret}.ts` });
  for (const share of [false, true, { includeCode: true }, { excludeAll: true }]) {
    const { notices } = prepareAgreementShare(agreement, share, secret);
    assert.ok(notices.length);
    assert.doesNotMatch(JSON.stringify(notices), /SENTINEL|合言葉/);
  }
  // 部品名やラベルではなく ID に書いた形も伏せ、行と列で示す。
  store.id = `${'sk'}_live_${'SENTINEL'.repeat(2)}`;
  const [removed] = prepareAgreementShare(agreement, false).notices;
  assert.match(removed.text, /ID は伏せています。\d+ 行 \d+ 列/);
  assert.doesNotMatch(removed.text, /SENTINEL/);
});

test('書き出しから除いた資格情報と同じ語も、ID やコミットとして知らせに写さない', () => {
  const agreement = coded('');
  const web = agreement.components.find((c) => c.code)!;
  web.id = 'SENTINEL';
  web.code = ['password=SENTINEL'];
  const commit = agreement.sources![0].commit;
  agreement.components[0].facts.push({ key: 'token', state: 'confirmed', value: commit });
  for (const share of [false, true, { includeCode: true }, { excludeAll: true }]) {
    const text = JSON.stringify(prepareAgreementShare(agreement, share).notices);
    assert.doesNotMatch(text, /SENTINEL/);
    assert.ok(!text.includes(commit));
  }
  // 構成の側に書いた資格情報と同じ語も伏せる。
  web.code = [address];
  const { notices } = prepareAgreementShare(agreement, false, '', { label: 'password=SENTINEL' });
  assert.doesNotMatch(JSON.stringify(notices), /SENTINEL/);
});

test('部品の source は、宣言した source を code と一緒に書いたときだけ使える', () => {
  const at = 'role="受付と確認"';
  assert.deepEqual(codes(source.replace(at, `${at} source=site`)), ['agreement.component.source']);
  assert.deepEqual(codes(source.replace(at, `${at} code=["aws_vpc.main"] source=other`)), [
    'agreement.component.source',
  ]);
  const diagram = sample(source.replace(at, `${at} code=["aws_vpc.main"] source=site`));
  assert.equal(diagram.agreement!.components[1].source, 'site');
  assert.deepEqual(semantic(sample(serializeDSL(diagram))), semantic(diagram));
});

// 書き出しが成功する場合は共有用テンプレートのビルドが要るため、ブラウザー検査で確かめる。
test('CLI は誤った共有の指定を拒否し、出力を書き換えない', () => {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-source-'));
  try {
    const input = join(folder, 'fictional.infra');
    const output = join(folder, 'shared.html');
    writeFileSync(input, privateSource(''));
    const run = (...args: string[]) =>
      spawnSync(
        process.execPath,
        ['--import', 'tsx', 'src/cli.ts', args[0], input, ...args.slice(1), '--out', output],
        { encoding: 'utf8' },
      );
    writeFileSync(output, '元の出力');
    for (const args of [
      ['html', '--style', 'agreement', '--include-private-source', 'yes'],
      ['html', '--style', 'agreement', '--detail', 'source'],
      ['pdf', '--include-private-source', 'true'],
      ['svg', '--include-private-source', 'true'],
      ['png', '--include-code', 'true'],
      ['dsl', '--exclude-code-info', 'true'],
      ['html', '--style', 'agreement', '--exclude-code-info', 'yes'],
      ['html', '--style', 'agreement', '--exclude-code-info', 'true', '--include-code', 'true'],
      // 合意用の図だけのファイルは、合意用の見た目でないと中身が出ない。
      ['html'],
      ['svg'],
      ['png'],
      ['pdf'],
    ]) {
      const result = run(...args);
      assert.equal(result.status, 1, args.join(' '));
      if (args.length === 1) assert.match(result.stderr, /--style agreement を指定/);
      assert.equal(readFileSync(output, 'utf8'), '元の出力');
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
