import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { agreementDiagnostics } from '../src/core/agreement.js';
import {
  certainName,
  isSecretAttribute,
  isSecretName,
  similarNames,
  type DiagnosticFix,
} from '../src/core/diagnostic-fix.js';
import { iconTypes } from '../src/assets/icon-types.js';
import {
  agreementStatements,
  connectionAttributes,
  knownResourceTypes,
  resourceAttributes,
  viewAttributes,
  type AttributeSpecs,
} from '../src/core/attribute-schema.js';
import type { Diagnostic } from '../src/core/model.js';
import { parseDSL } from '../src/core/parser.js';

const diagnose = (source: string): Diagnostic[] => parseDSL(source).diagnostics;
/** エージェントと同じく、fixes の欄だけを読んで直す。文は読まない。 */
function apply(source: string, fix: DiagnosticFix): string {
  const lines = source.split('\n');
  const { line, column } = fix.location!;
  const at = lines.slice(0, line - 1).reduce((sum, l) => sum + l.length + 1, 0) + column - 1;
  const rest = source.slice(at);
  if (fix.action === 'replace') {
    assert.ok(rest.startsWith(fix.from!), `${fix.from} が ${line}:${column} にない`);
    return source.slice(0, at) + fix.to! + rest.slice(fix.from!.length);
  }
  if (fix.action === 'add' && fix.target === 'reference')
    return `${source.slice(0, at + 1)}${fix.to}, ${rest.slice(1)}`;
  if (fix.action === 'add' && fix.target === 'attribute') {
    const end = /(?: \{)?(?:\n|$)/.exec(rest)!.index;
    return `${source.slice(0, at)}${rest.slice(0, end)} ${fix.to}${rest.slice(end)}`;
  }
  if (fix.action === 'add') return `${source.slice(0, at)}${fix.to}${rest}`;
  assert.equal(fix.action, 'remove');
  return fix.target === 'attribute'
    ? source.slice(0, at) + rest.replace(/^[^=\s]+=(?:"(?:[^"\\]|\\.)*"|\[[^\]]*\]|[^\s]+) ?/, '')
    : source.slice(0, at) + rest.slice(fix.from!.length).replace(/^, /, '');
}
const mechanical = (fix: DiagnosticFix): boolean =>
  fix.action === 'remove' || (fix.action !== 'edit' && fix.to !== undefined);
function repair(source: string): string {
  let current = source;
  for (let i = 0; i < 20; i++) {
    const found = diagnose(current);
    if (!found.length) return current;
    const fix = found.flatMap((d) => d.fixes ?? []).find(mechanical);
    assert.ok(fix, `機械で直せない：${JSON.stringify(found, null, 1)}`);
    current = apply(current, fix);
  }
  assert.fail(`直り切らない：${current}`);
}

const agreement = (step: string, more = '') => `diagram "例" {
  agreement {
    component user "利用者" role="利用者"
    component api "API" role="窓口" ${more}
    component store "記録" role="保存先"
    flow order "流れ" {
      chapter submit "章" components=[user, api] {
        ${step}
      }
    }
  }
}`;
const step =
  'step send user -> api perspective=process action="送る" description="送ります。" intent=allow';

test('綴りの誤りは、fixes を当てはめるだけで元の図に戻る', () => {
  const good = agreement(step);
  assert.deepEqual(diagnose(good), []);
  for (const [from, to] of [
    ['component store', 'componet store'],
    ['flow order', 'folw order'],
    ['chapter submit', 'chaptr submit'],
    ['step send', 'setp send'],
    ['agreement {', 'agrement {'],
    ['role="窓口"', 'roel="窓口"'],
    ['perspective=process', 'perspectiv=process'],
    ['perspective=process', 'perspective=proces'],
    ['intent=allow', 'intent=alow'],
    ['components=[user, api]', 'components=[User, api]'],
    ['user -> api perspective', 'USER -> api perspective'],
    ['user -> api perspective', 'user → api perspective'],
    ['user -> api perspective', 'user -> "api" perspective'],
    ['component user "利用者"', 'component user 利用者'],
    ['component api "API"', 'component api API'],
    ['intent=allow', 'intent＝allow'],
  ]) {
    const bad = good.replace(from!, to!);
    assert.notEqual(bad, good);
    if (to === 'component user 利用者') {
      // 文字ごとの誤りになるので、文として囲む直し方だけを伝える。
      assert.ok(diagnose(bad).every((d) => d.fixes!.length));
      continue;
    }
    assert.equal(repair(bad), good, to);
  }
});

test('図の値・参照・型・余分な属性の誤りも、fixes を当てはめるだけで通る', () => {
  const wrap = (body: string) => `diagram "例" {\n${body}\n}`;
  for (const source of [
    wrap('subnet inner_a\naws.ecs api subnets=[inner-a]'),
    wrap('subnet net\naws.ecs api subnets=net'),
    wrap('sg web_group\naws.ecs api securityGroups=[web-group]'),
    wrap('aws.ecs api\naws.rds store\napi -> Store'),
    wrap('aws.ecs api\naws.rds store\napi -> store kind=trafic'),
    wrap('aws.ecs api\naws.rds store\napi -> store kind=traffic port="443"'),
    wrap('aws.ecs api\naws.rds store\napi -> store signals=[metric, logs]'),
    wrap('aws.ecs api\naws.rds store\napi -> store signals=log'),
    wrap('aws.ecs api\naws.rds store\napi -> store kind=traffic\nview look kinds=traffc'),
    wrap('aws.ecs api\naws.rds store\napi -> store evidence=Design'),
    wrap('aws.ecs api\naws.rds store\napi -> store route=main step=2'),
    wrap('aws.ecs api\nview look leevl=resource'),
    wrap('aws.ecs api\nview look level=resorce'),
    wrap('aws.ecs api verson="1"'),
    wrap('aws.ecs api version=1'),
    wrap('aws.ecs api public="true"'),
    wrap('aws.ecs api team="受付"'),
    wrap('aws.ecs api shape=elipse'),
    wrap('aws.ecs api launchType=FARGAE'),
    wrap('aws.ecs api columnsBy=az'),
    wrap('aws.ecs api display=tabel columns=["a"] rows=["b"]'),
    wrap('aws.ecs api items=["a"]'),
    wrap('aws.ecs api ports=[a, a]'),
    wrap('regoin tokyo { aws.ecs api }'),
    wrap('custom.site tokyo {\naws.ecs api\n}'),
    wrap('sg web_group\nsg db ingress=["tcp 5432 sg:web-group"]'),
    wrap('aws.ecs api\nnote memo anchor=Store\naws.rds store'),
    'diagram "例" version="1" { aws.ecs api }',
    'diagram "例" { aws.ecs api',
    'diagam "例" { aws.ecs api }',
    agreement(step, 'product="Lambda" icon=aws.lamdba'),
    agreement(step.replace('-> api', '-> store')),
  ]) {
    assert.ok(diagnose(source).length, source);
    repair(source);
  }
});

test('候補と values は、その場所で実際に使える値だけを出す', () => {
  const only = (source: string): DiagnosticFix => {
    const fixes = diagnose(source).flatMap((d) => d.fixes!);
    assert.equal(fixes.length, 1, JSON.stringify(fixes));
    return fixes[0]!;
  };
  // すでに書いた属性と、種別の違う部品は勧めない。
  const attribute = only('diagram "例" { aws.ecs api description="a" descripton="b" }');
  assert.equal(attribute.candidates, undefined);
  assert.equal(attribute.to, 'meta.descripton');
  const subnet = only('diagram "例" { subnet app_a; aws.ecs app_b; aws.ecs api subnets=[app_c] }');
  assert.deepEqual(subnet.candidates, ['app_a']);
  assert.deepEqual(subnet.values, ['app_a']);
  const note = only('diagram "例" { aws.ecs api; note apis; api -> apix }');
  assert.deepEqual(note.candidates, ['api']);
  // 番号だけが違う ID は、別の部品かもしれないので決めない。
  const numbered = only('diagram "例" { aws.ecs web1; aws.rds db; web2 -> db }');
  assert.deepEqual(numbered.candidates, ['web1']);
  assert.equal(numbered.to, undefined);
  // 章に入れ忘れた部品は、綴りの誤りではなく章に足す。
  const forgotten = only(agreement(step.replace('-> api', '-> store')));
  assert.equal(forgotten.action, 'add');
  assert.equal(forgotten.owner, 'submit');
  assert.equal(forgotten.to, 'store');
  // 意味の違う値を、近い綴りとして勧めない。
  const intent = only(agreement(step.replace('intent=allow', 'intent=deny')));
  assert.equal(intent.to, undefined);
  assert.equal(intent.candidates, undefined);
  assert.deepEqual(intent.values, ['allow', 'block']);
  // 分岐の結果は、指した判定の結果だけから選ぶ。
  const branch = diagnose(
    agreement(`${step} decision="よいか" outcomes=["成功です", "失敗です"]
        ${step.replace('send', 'good')} branch=send outcome="成功です"
        ${step.replace('send', 'bad')} branch=send outcome="失敗でず"`),
  );
  const outcome = branch.find((d) => d.code === 'agreement.branch')!.fixes![0]!;
  assert.equal(outcome.to, undefined);
  assert.deepEqual(outcome.candidates, ['失敗です']);
  assert.deepEqual(outcome.values, ['成功です', '失敗です']);
});

test('必須の属性を書き間違えたときは、名前を直す直し方だけを出し、重ねて足させない', () => {
  const fixes = diagnose(agreement(step).replace('role="窓口"', 'roel="窓口"')).flatMap(
    (d) => d.fixes!,
  );
  assert.ok(fixes.length > 1);
  for (const fix of fixes) assert.deepEqual([fix.action, fix.to], ['replace', 'role']);
});

test('秘密が入り得る値と、近い値のない値は、直し方に書き写さない', () => {
  const secret = 'SENTINEL-token';
  for (const source of [
    agreement(step).replace(
      '  agreement {',
      `  agreement {\n    source site repository="https://user:${secret}@git.example.com/a/b" commit="${secret}"`,
    ),
    `diagram "例" { aws.ecs api launchType="${secret}" }`,
    `diagram "例" { aws.ecs api config=["${secret}"] }`,
    agreement(step.replace('intent=allow', `intent="${secret}"`)),
  ]) {
    const found = diagnose(source);
    assert.ok(found.length);
    assert.ok(!JSON.stringify(found.map((d) => d.fixes)).includes(secret), source);
  }
});

test('直し方の位置は図のデータに残さず、誤りのない図の結果を変えない', () => {
  const source = readFileSync('examples/agreement-order.infra', 'utf8');
  const { diagram, diagnostics } = parseDSL(source);
  assert.deepEqual(diagnostics, []);
  assert.ok(!/"(?:fixes|places|raw)":/.test(JSON.stringify(diagram)));
});

/** 見本の語を 1 つずつ書き間違え、直し方が元の語を指すことを確かめる。 */
test('見本のどの語を書き間違えても直し方が付き、1 つに決めた直し方は元に戻る', () => {
  let decided = 0;
  let broken = 0;
  for (const file of ['agreement-order', 'agreement-branch', 'agreement-source', 'transit-vpn']) {
    const source = readFileSync(`examples/${file}.infra`, 'utf8');
    const names = [...source.matchAll(/(?<=[\s[=])[A-Za-z][A-Za-z0-9_.-]{4,}(?=[\s=,\]])/g)];
    // 同じ語は、場所ごとに違う誤りになる。数が多い見本では間を空けて選ぶ。
    const gap = Math.ceil(names.length / 150);
    for (const { 0: name, index } of names.filter((_, i) => i % gap === 0)) {
      const wrong = name[0]! + name[2] + name[1] + name.slice(3);
      if (wrong === name) continue;
      const bad = source.slice(0, index) + wrong + source.slice(index + name.length);
      const found = diagnose(bad);
      if (!found.length) continue;
      broken++;
      for (const d of found) {
        assert.ok(d.fixes?.length, `${file}: ${name} -> ${wrong} [${d.code}]`);
        for (const fix of d.fixes) assert.ok(fix.text && fix.location, d.code);
      }
      const fix = found.flatMap((d) => d.fixes!).find((f) => f.from === wrong && f.to === name);
      if (fix) {
        assert.deepEqual(diagnose(apply(bad, fix)), []);
        decided++;
      }
    }
  }
  assert.ok(broken > 200, String(broken));
  // ID の参照と、確認・状態の値は、候補にとどめる。
  assert.ok(decided / broken > 0.5, `${decided} / ${broken}`);
});

test('近い綴りは、長さに見合う違いだけを、使える名前から近い順に返す', () => {
  const icons = ['aws.lambda', 'aws.ecs', 'aws.eks', 'aws.api-gateway'];
  assert.deepEqual(similarNames('aws.lamda', icons), ['aws.lambda']);
  assert.deepEqual(similarNames('lambda', icons), ['aws.lambda']);
  assert.deepEqual(similarNames('AWS.APIGateway', icons), ['aws.api-gateway']);
  assert.deepEqual(similarNames('postgresql', icons), []);
  assert.deepEqual(similarNames('', icons), []);
  assert.deepEqual(similarNames('x'.repeat(10_000), icons), []);
  assert.equal(certainName('aws.exs', icons), undefined);
  assert.equal(certainName('aws.lamda', icons), 'aws.lambda');
});

const only = (source: string, code: string): DiagnosticFix =>
  diagnose(source).find((d) => d.code === code)!.fixes![0]!;

test('当てはめても直らない直し方を出さない', () => {
  // 循環の外から参照しているだけの部品ではなく、循環を閉じている部品を示す。
  const cycle = only(
    'diagram "例" { custom.part entry logicalService=a; custom.part a logicalService=b; custom.part b logicalService=a }',
    'architecture.invalid',
  );
  assert.deepEqual([cycle.action, cycle.owner], ['edit', 'b']);
  // 書いていない boundary を消すとは言わない。
  for (const key of ['fields', 'operations'])
    assert.equal(
      only(`diagram "例" { uml.class c ${key}=123 }`, 'resource.content').attribute,
      key,
    );
  // sg にしか書けない属性は、ほかの種別の候補にしない。
  const rule = 'ingres=["tcp 443 0.0.0.0/0"]';
  assert.equal(only(`diagram "例" { sg a ${rule} }`, 'attribute.unknown').to, 'ingress');
  const other = only(`diagram "例" { custom.part a ${rule} }`, 'attribute.unknown');
  assert.equal(other.to, undefined);
  assert.equal(other.candidates?.includes('ingress') ?? false, false);
  // すでにある meta. の名前へは変えない。
  const custom = (more: string) =>
    only(`diagram "例" { custom.part a zzqq="x"${more} }`, 'attribute.unknown');
  assert.equal(custom('').to, 'meta.zzqq');
  assert.equal(custom(' meta.zzqq="y"').action, 'edit');
  assert.equal(custom(' meta.zzqq="y"').to, undefined);
  // 接続の両端は ID なので、引用符を付けない。
  const edge = 'diagram "例" { custom.part true; custom.part db; True -> db }';
  assert.deepEqual(diagnose(repair(edge)), []);
});

test('決まった値に替えるときも、似ていない値は写さず、長い一覧は付けない', () => {
  const version = only('diagram "例" version="SENTINEL-token" {}', 'attribute.type');
  assert.equal(version.to, undefined);
  assert.doesNotMatch(JSON.stringify(version), /SENTINEL/);
  const long = only('diagram "例" { custom.part a colur="red" }', 'attribute.unknown');
  assert.equal(long.values, undefined);
});

test('読み込んだデータの ID が文字列でなくても、例外にせず診断を返す', () => {
  const broken = { toString: 0 };
  const base = { source: 'a', target: 'a', perspective: 'process', action: '例', intent: 'allow' };
  const found = agreementDiagnostics({
    components: [{ id: 'a', label: '例', role: '例', facts: [] }],
    flows: [
      {
        id: 'f',
        label: '例',
        chapters: [
          {
            id: 'c',
            label: '例',
            components: ['a'],
            steps: [
              {
                ...base,
                id: broken,
                description: '例',
                facts: [],
                decision: '例',
                outcomes: ['x', 'y'],
              },
              {
                ...base,
                id: 's',
                description: '例',
                facts: [],
                branch: { toString: 0 },
                outcome: 'x',
              },
            ],
          },
        ],
      },
    ],
  });
  const codes = found.map((d) => d.code);
  for (const code of ['id', 'branch', 'decision.empty'])
    assert.ok(codes.includes(`agreement.${code}`), codes.join());
});

/** to を 1 つでも当てると、書いた意味が変わる書き方。 */
test('綴りが近くても意味が違う語には to を付けず、候補にとどめる', () => {
  const wrap = (body: string) => `diagram "例" {\n${body}\n}`;
  const edge = (attributes: string) => wrap(`custom.part a\ncustom.part b\na -> b ${attributes}`);
  const fact = (body: string) => agreement(`${step} { fact port ${body} }`);
  const cases: [source: string, candidate?: string][] = [
    [fact('state=unconfirmed value="x"'), 'confirmed'],
    [fact('state=decided'), 'undecided'],
    [wrap('custom.part a change=move'), 'remove'],
    [wrap('custom.part a change=remote'), 'remove'],
    [edge('change=move'), 'remove'],
    [wrap('custom.part a note="メモ"'), 'role'],
    [wrap('custom.part a title="受付"'), 'file'],
    [wrap('custom.part a tier="web"'), 'cidr'],
    [wrap('custom.part a mode="web"'), 'role'],
    [wrap('custom.part a node="web"'), 'role'],
    [wrap('custom.part a hosts=[web]'), 'ports'],
    [wrap('custom.part a protect="web"'), 'project'],
    [edge('router="web"'), 'route'],
    ...['zone', 'mode', 'node'].map((name): [string, string] => [
      agreement(step, `${name}="private"`),
      'code',
    ]),
    // 確かめていないことを、確認済みや証拠ありにしない。
    [wrap('custom.part a resolve=["確認"]'), 'resolved'],
    [wrap('custom.part a resolvd=["確認"]'), 'resolved'],
    [wrap('custom.part a evidence=observe'), 'observed'],
    [edge('evidence=observe'), 'observed'],
    [edge('evidence=obsevred'), 'observed'],
    [fact('state=confrimed value="x"'), 'confirmed'],
    [fact('stat=confirmed value="x"'), 'state'],
    [wrap('custom.part a sourceKind=plain'), 'plan'],
    [wrap('custom.part a cid="10.0.0.0/16"'), 'cidr'],
    [wrap('custom.part a cider="10.0.0.0/16"'), 'cidr'],
    [edge('kind=clause'), 'cause'],
    [edge('kind=case'), 'cause'],
    // 別の部品を指しているかもしれない ID。
    [wrap('custom.part b\ncustom.part form\nb -> from'), 'form'],
    [wrap('custom.part b\ncustom.part planet\nb -> plant'), 'planet'],
    [wrap('custom.part b\ncustom.part trial\nb -> trail'), 'trial'],
    [wrap('custom.part trial\nnote memo anchor=trail'), 'trial'],
    [agreement(step.replace('user ->', 'uesr ->')), 'user'],
    [agreement(step).replace('[user, api]', '[usre, api]'), 'user'],
    [wrap('subnet db_a\ncustom.part api subnets=[db_c]'), 'db_a'],
    [wrap('custom.part users\ncustom.part api\napi -> user'), 'users'],
    [wrap('custom.part async\ncustom.part api\napi -> sync'), 'async'],
    // 一方を選ぶと、もう一方の判断を捨てることになる書き方。
    [edge('kind=traffic polarity=positive')],
    [edge('delay=true')],
    [wrap('custom.part a description="a" description="b"')],
    [wrap('custom.part a count=1 countMin=1 countMax=2')],
    [wrap('custom.part a display=list items=["a"] rows=["b"]')],
    [wrap('custom.part a\ncustom.part b\na -> b route=r step=1\nb -> a route=r step=1')],
    [fact('state=undecided value=443')],
    [agreement(step, 'icon=aws.lambda')],
    [agreement(step, 'security="none"')],
    ['diagram "例" version=2 { custom.part a }'],
  ];
  for (const [source, candidate] of cases) {
    const fixes = diagnose(source).flatMap((d) => d.fixes!);
    assert.ok(fixes.length, source);
    for (const fix of fixes) {
      assert.ok(!mechanical(fix), `${source}\n${JSON.stringify(fix)}`);
      assert.doesNotMatch(fix.text, /undefined/);
    }
    if (candidate)
      assert.ok(
        fixes.some((f) => f.candidates?.includes(candidate)),
        source,
      );
  }
  // 進む順が決まっている番号だけ、詰めて振り直す。
  const gap = 'custom.part a\ncustom.part b\na -> b route=r step=1\nb -> a route=r step=3';
  assert.match(repair(wrap(gap)), /b -> a route=r step=2/);
});

test('配列の属性に 1 つの値を書いたときは、綴りと一緒に 1 回で直す', () => {
  const edge = 'custom.part a\ncustom.part b\na -> b';
  for (const [source, to] of [
    [`${edge} signals=log`, '[logs]'],
    [`${edge} signals=logs`, '[logs]'],
    [`${edge}\nview look kinds=traffc`, '[traffic]'],
  ]) {
    const text = `diagram "例" {\n${source}\n}`;
    const [fix] = diagnose(text).flatMap((d) => d.fixes!);
    assert.equal(fix!.to, to);
    assert.deepEqual(diagnose(apply(text, fix!)), []);
  }
  const reference = only('diagram "例" { custom.part store; Store -> store }', 'reference.missing');
  assert.match(reference.text, /^接続の Store を/);
});

test('to を付けた直し方には、書き換える from と candidates も付く', () => {
  const fix = only(
    'diagram "例" { custom.part backend.a; custom.part client; client -> Backend.a }',
    'reference.missing',
  );
  assert.deepEqual([fix.from, fix.to, fix.candidates], ['Backend.a', 'backend.a', ['backend.a']]);
});

test('境界にできない種別では、別のサービスを勧めず boundary=true を足す', () => {
  for (const type of ['ecs', 'efs', 'ebs', 'service', 'ECS', 'aws.ecs', 'aws.rds', 'custom.site']) {
    const source = `diagram "例" {\n  ${type} a "API" {\n    custom.part b\n  }\n}`;
    const [fix] = diagnose(source).flatMap((d) => d.fixes!);
    assert.deepEqual([fix!.action, fix!.to], ['add', 'boundary=true'], type);
    assert.match(repair(source), new RegExp(`${type.replace('.', '\\.')} a "API" boundary=true`));
  }
  const near = only('diagram "例" { vcp a { custom.part b } }', 'resource.boundary');
  assert.equal(near.to, undefined);
  assert.deepEqual(near.candidates, ['vpc']);
  assert.equal(
    near.text,
    'vcp は、中に部品を入れられる種別ではない。vpc の綴りの誤りなら、その種別に変える。独自の種別なら、{ の前に boundary=true を足す。',
  );
  // 自由に付けられる種別なので、短い名前は打ち間違いと決めない。
  assert.equal(
    only('diagram "例" { suite a { custom.part b } }', 'resource.boundary').to,
    undefined,
  );
});

/** 表の中の名前どうしと、否定や別の語が、打ち間違いとして扱われないことを確かめる。 */
test('一覧にある名前を、同じ一覧の別の名前の打ち間違いとみなさない', () => {
  const statements = Object.values(agreementStatements).map((s): AttributeSpecs => s.attributes);
  const tables = [resourceAttributes, connectionAttributes, viewAttributes, ...statements];
  const lists = tables.flatMap((specs) => [
    Object.keys(specs),
    ...Object.values(specs).flatMap((spec) => (spec.values ? [spec.values] : [])),
  ]);
  for (const names of [...lists, [...knownResourceTypes(), ...iconTypes]])
    for (const name of names) {
      const others = names.filter((other) => other.replace(/s$/, '') !== name.replace(/s$/, ''));
      assert.equal(certainName(name, others), undefined, name);
      for (const prefix of [
        'un',
        'in',
        'non-',
        'not_',
        're',
        ...(name.startsWith('a') ? [] : ['a']),
      ])
        assert.notEqual(certainName(prefix + name, names), name, prefix + name);
    }
});

test('候補が 1 つだけでも、ほかの値を選ぶ道と選ばない道を文で示す', () => {
  const state = only(
    agreement(`${step} { fact port state=unconfirmed value="x" }`),
    'agreement.fact.state',
  );
  assert.deepEqual(state.candidates, ['confirmed']);
  assert.deepEqual(state.values, ['tentative', 'confirmed', 'undecided']);
  assert.match(state.text, /候補（confirmed）か values から.*合うものがなければ選ばず/);
  const reference = only(
    'diagram "例" { custom.part b; custom.part form; b -> from }',
    'reference.missing',
  );
  assert.match(reference.text, /合うものがなければ、足りない宣言を足す/);
  const attribute = only('diagram "例" { custom.part a note="メモ" }', 'attribute.unknown');
  assert.match(attribute.text, /なければ変えずに/);
});

test('repository_url のような名前は、秘密とみなさず repository に直す', () => {
  const source = (attribute: string) =>
    readFileSync('examples/agreement-source.infra', 'utf8').replace(
      ' repository=',
      ` ${attribute}=`,
    );
  for (const name of [
    'repository_url',
    'repositoryUrl',
    'repositry_url',
    'repo_url',
    'git_url',
    'url',
  ]) {
    // 足りない repository の誤りも、足すのではなく名前を直す。
    const fixes = diagnose(source(name)).flatMap((d) => d.fixes ?? []);
    assert.ok(fixes.length > 0);
    for (const fix of fixes) {
      assert.deepEqual([fix.action, fix.from, fix.to], ['replace', name, 'repository'], name);
      assert.doesNotMatch(fix.text, /秘密|meta\./, name);
    }
  }
  // url を書ける宣言では、別の url を repository に変えない。
  const both = diagnose('diagram "例" { aws.ecs a url="/a" Url="/b" }');
  assert.equal(both.find((d) => d.code === 'attribute.unknown')!.fixes![0].action, 'remove');
  // 名前が近くても、秘密の値そのものを表す名前と、ほかの URL は残さない。
  for (const name of [
    'repository_token',
    'repository_token_url',
    'repository_password',
    'webhook_url',
    'database_url',
  ])
    assert.equal(
      diagnose(source(name)).find((d) => d.code === 'attribute.unknown')!.fixes![0].action,
      'remove',
      name,
    );
});

test('秘密の値を表す名前は、使える属性に近くても、残す直し方にしない', () => {
  const words = [
    'password',
    'passwrod',
    'token',
    'tokne',
    'secret',
    'secrte',
    'apiKey',
    'credential',
    'signature',
    'pin',
    'dsn',
  ];
  const specs = [
    resourceAttributes,
    connectionAttributes,
    viewAttributes,
    ...Object.values(agreementStatements).map((s) => s.attributes),
  ];
  for (const word of words)
    for (const spec of specs) assert.ok(isSecretAttribute(word, Object.keys(spec)), word);
});

test('秘密を表す属性は、fact や meta. に残す案内をせず、消す直し方だけを出す', () => {
  const secret = 'SENTINEL value';
  const names = [
    'password',
    'dbPassword',
    'secret',
    'client_secret',
    'token',
    'apiKey',
    'private-key',
    'passwrod',
    'webhook_url',
    'dsn',
    'signature',
    'pin',
    'databaseUri',
    'api_kye',
    'tokne',
  ];
  for (const name of names)
    for (const source of [
      agreement(step).replace('role="窓口"', `role="窓口" ${name}="${secret}"`),
      agreement(`${step} ${name}="${secret}"`),
      `diagram "例" {\n  aws.ecs api ${name}="${secret}"\n}`,
      `diagram "例" {\n  aws.ecs api\n  aws.ecs web\n  api -> web ${name}="${secret}"\n}`,
    ]) {
      const found = diagnose(source);
      assert.equal(found.length, 1, source);
      assert.ok(!JSON.stringify(found).includes('SENTINEL'), source);
      const [fix, ...rest] = found[0].fixes!;
      assert.deepEqual(
        [rest.length, fix.action, fix.to, fix.candidates],
        [0, 'remove', undefined, undefined],
      );
      assert.doesNotMatch(fix.text + found[0].message, /残すなら|meta\.|state=/);
      assert.match(fix.text, /消す/);
    }
  const twice = diagnose(
    agreement(step).replace('role="窓口"', `role="窓口" token="${secret}" token="${secret}"`),
  );
  assert.ok(!JSON.stringify(twice).includes('SENTINEL'));
  assert.match(twice.find((d) => d.code === 'attribute.duplicate')!.fixes![0].text, /両方とも消す/);
  // 秘密ではない情報には、今までどおり残し方を案内する。
  const [kept] = diagnose(agreement(step).replace('role="窓口"', 'role="窓口" tokenType="JWT"'));
  assert.match(kept.fixes![0].text, /fact tokenType/);
  for (const name of ['note', 'dns', 'pipeline', 'keyword', 'design', 'team', 'signals'])
    assert.equal(isSecretName(name), false, name);
  // url は使える属性なので、書き間違いなら名前を直す。
  assert.equal(only('diagram "例" { aws.ecs a Url="/orders" }', 'attribute.unknown').to, 'url');
  const urls = diagnose('diagram "例" { aws.ecs a url="/a" url="/b" }');
  assert.match(urls[0].fixes![0].text, /どちらかを消す/);
  // url を書けない宣言では、重複の案内でも残さない。
  const views = diagnose('diagram "例" { view main url="/a" url="/b" }');
  assert.match(views.find((d) => d.code === 'attribute.duplicate')!.fixes![0].text, /両方とも消す/);
});
