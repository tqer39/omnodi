import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { iconTypes } from '../src/assets/icon-types.js';
import { readAWSBoard } from '../src/core/aws-board.js';
import { parseDSL } from '../src/core/parser.js';
import type { Resource } from '../src/core/model.js';
import type { DeclarationPlace } from '../src/core/diagnostic-fix.js';
import { catalogNotices, dslCatalog } from '../src/dsl-catalog.js';

const [agreement, architecture, board] = dslCatalog();
type Attribute = (typeof agreement)['statements'][number]['attributes'][number];
const errors = (source: string): string[] =>
  parseDSL(source).diagnostics.map((d) => `${d.code} ${d.message}`);
const passes = (source: string, why: string): void =>
  assert.deepEqual(errors(source), [], `${why}\n${source}`);
const fails = (source: string, why: string): void =>
  assert.ok(errors(source).length, `通ってしまう：${why}\n${source}`);
const attributesOf = (diagram: typeof agreement, statement: string): Attribute[] =>
  diagram.statements.find((s) => s.name === statement)!.attributes;
const write = (values: Record<string, string | undefined>): string =>
  Object.entries(values)
    .flatMap(([name, value]) => (value === undefined ? [] : [`${name}=${value}`]))
    .join(' ');

/** 一覧だけを読んで値を書く。 */
const references: Record<string, string> = {
  resource: 'other',
  subnet: 'net',
  sg: 'group',
  connection: 'link',
  port: 'https',
  route: 'main',
  purpose: 'order',
  component: 'user',
  source: 'site',
  step: 'judge',
  outcome: '"成功"',
};
function sample(attribute: Attribute): string {
  const { type, values, example, reference } = attribute;
  const array = type.endsWith('[]');
  const one = values?.[0] ?? (reference ? references[reference] : undefined);
  if (example !== undefined) return example;
  if (one !== undefined) return array ? `[${one}]` : one;
  return { number: '1', boolean: 'true', 'string[]': '["例"]' }[type as string] ?? '"例"';
}
/** 種別や相手の値で決まる組み合わせ。一覧では rule の文で伝えている。 */
const together: Record<string, Record<string, string>> = {
  display: { columns: '["列"]', rows: '["値"]' },
  items: { display: 'list' },
  polarity: { kind: 'cause' },
  delay: { kind: 'cause' },
  fixed: { x: '24', y: '24' },
};
function withRequired(attributes: Attribute[], name: string): Record<string, string> {
  const attribute = attributes.find((a) => a.name === name)!;
  const others = Object.fromEntries(
    (attribute.requires ?? []).map((other) => [
      other,
      sample(attributes.find((a) => a.name === other)!),
    ]),
  );
  return { ...others, ...together[name], [name]: sample(attribute) };
}

test('どの図の例も、確かめるコマンドと同じ検査を通る', () => {
  passes(agreement.example, 'agreement');
  passes(architecture.example, 'architecture');
  assert.equal(board.checkedBy, 'inspect');
  assert.ok(readAWSBoard(board.example, true));
});

const resourceSource = (type: string, attributes: string) => `diagram "例" {
  vpc home { subnet net }
  sg group
  custom.part other
  other -> net id=link
  ${type} item ${attributes}
}`;
const typeFor = (name: string, onlyTypes?: readonly string[]): string =>
  onlyTypes?.[0] ?? (name === 'columnsBy' ? 'vpc' : 'custom.part');

test('構成図の部品の属性は、一覧の値がすべて通り、一覧にない値は通らない', () => {
  const attributes = attributesOf(architecture, 'resource');
  assert.ok(attributes.length > 80);
  for (const { name, values, onlyTypes, requires } of attributes) {
    if (name === 'meta.*') {
      passes(resourceSource('custom.part', 'meta.note="例"'), name);
      fails(resourceSource('custom.part', 'note="例"'), name);
      continue;
    }
    const type = typeFor(name, onlyTypes);
    const all = withRequired(attributes, name);
    for (const t of onlyTypes ?? [type]) passes(resourceSource(t, write(all)), name);
    if (onlyTypes) fails(resourceSource('custom.part', write(all)), `${name} の種別`);
    for (const value of values ?? [])
      passes(
        resourceSource(
          type,
          write({ ...all, [name]: value, ...(value === 'list' ? listValues : {}) }),
        ),
        `${name}=${value}`,
      );
    if (values) fails(resourceSource(type, write({ ...all, [name]: 'zz-none' })), `${name} の値`);
    for (const other of requires ?? [])
      fails(resourceSource(type, write({ ...all, [other]: undefined })), `${name} と ${other}`);
  }
  fails(resourceSource('custom.part', 'zz-none=1'), '一覧にない属性');
});
const listValues = { columns: undefined, rows: undefined, items: '["例"]' };

test('接続・ビュー・図の属性は、一覧の値がすべて通り、一覧にない値は通らない', () => {
  const connection = (values: string) => `diagram "例" {
  custom.part a ports=[https]
  custom.part b ports=[https]
  a -> b ${values}
}`;
  const view = (values: string) => `diagram "例" {
  custom.part a
  custom.part b
  a -> b route=main step=1 purpose=order
  view look ${values}
}`;
  const diagram = (values: string) => `diagram "例" ${values} { custom.part a }`;
  for (const [statement, source] of [
    ['connection', connection],
    ['view', view],
    ['diagram', diagram],
  ] as const) {
    const attributes = attributesOf(architecture, statement);
    for (const { name, type, values, requires } of attributes) {
      const all = withRequired(attributes, name);
      const put = (value: string) => (type === 'string[]' ? `[${value}]` : value);
      passes(source(write(all)), `${statement} ${name}`);
      for (const value of values ?? [])
        passes(source(write({ ...all, [name]: put(value) })), `${name}=${value}`);
      if (values) fails(source(write({ ...all, [name]: put('zz-none') })), `${name} の値`);
      for (const other of requires ?? [])
        fails(source(write({ ...all, [other]: undefined })), `${name} と ${other}`);
    }
    fails(source('zz-none=1'), `${statement} の一覧にない属性`);
  }
});

test('構成図の種別とアイコンは、一覧にあれば注意が出ず、近い書き間違いには注意が出る', () => {
  const notices = (source: string) => {
    const places = new Map<Resource, DeclarationPlace>();
    const { diagram, diagnostics } = parseDSL(source, { places });
    assert.deepEqual(diagnostics, []);
    return catalogNotices(diagram!, places);
  };
  const types = architecture.types!;
  assert.equal(types.open, true);
  for (const { name, boundary } of types.names) {
    const members = name === 'overlay' ? ' members=[other]' : '';
    const block = (inside: string) =>
      `diagram "例" { custom.part other; ${name} item${members}${inside} }`;
    assert.deepEqual(notices(block('')), [], name);
    if (boundary) passes(block(' { custom.part inside }'), name);
    else fails(block(' { custom.part inside }'), name);
  }
  assert.deepEqual(architecture.icons!.names, [...iconTypes]);
  for (const icon of architecture.icons!.names)
    assert.deepEqual(notices(`diagram "例" { custom.part a icon=${icon} }`), []);

  const [type] = notices('diagram "例" {\n  aws.lamdba run\n}');
  assert.equal(type.code, 'type.similar');
  assert.deepEqual(type.fixes![0].candidates, ['aws.lambda']);
  assert.deepEqual(type.location, { line: 2, column: 3 });
  const [icon] = notices('diagram "例" {\n  custom.part run icon="lambda"\n}');
  assert.equal(icon.code, 'icon.unlisted');
  // 前を省いた名前は、どのクラウドのものか決められない。
  assert.equal(icon.fixes![0].to, undefined);
  assert.deepEqual(icon.fixes![0].candidates, ['aws.lambda']);
  const [typo] = notices('diagram "例" { custom.part run icon="aws.lamdba" }');
  assert.equal(typo.fixes![0].to, '"aws.lambda"');
  // 近い名前がなければ、candidates があるようには言わない。
  const [unknown] = notices('diagram "例" { custom.part run icon="zzqq" }');
  assert.equal(unknown.fixes![0].candidates, undefined);
  assert.doesNotMatch(unknown.fixes![0].text, /candidates/);
  assert.deepEqual(icon.fixes![0].location, { line: 2, column: 24 });
  // JSON の location は元の .infra の位置なので、入力の位置としては出さない。
  const { diagram: stored } = parseDSL('diagram "例" { custom.part run icon="aws.lamdba" }');
  const [fromJSON] = catalogNotices(stored!, new Map());
  assert.equal(fromJSON.location, undefined);
  assert.equal(fromJSON.fixes![0].location, undefined);
  assert.equal(fromJSON.fixes![0].action, 'replace');
  assert.equal(fromJSON.fixes![0].from, '"aws.lamdba"');
  assert.equal(fromJSON.fixes![0].to, '"aws.lambda"');
  // 実在する別のサービスや独自の種別を、綴りの誤りとして扱わない。
  for (const name of ['aws.efs', 'aws.nat', 'gcp.dns', 'custom.api', 'software.component'])
    assert.deepEqual(notices(`diagram "例" { ${name} a }`), [], name);
  for (const folder of ['examples', 'tests/fixtures'])
    for (const file of readdirSync(folder).filter((name) => name.endsWith('.infra'))) {
      const source = readFileSync(`${folder}/${file}`, 'utf8');
      if (parseDSL(source).diagram) assert.deepEqual(notices(source), [], file);
    }
});

/** 一覧にある属性だけで、宣言が 1 つずつある合意用の図を書く。 */
type Values = Record<string, string | undefined>;
function design(change: Record<string, Values> = {}): string {
  const put = (statement: string, extra: Values = {}): string => {
    const required = attributesOf(agreement, statement).filter((a) => a.required);
    return write({
      ...Object.fromEntries(required.map((a) => [a.name, sample(a)])),
      ...extra,
      ...change[statement],
    });
  };
  return `diagram "例" {
  agreement {
    source site ${put('source')}
    component user "利用者" ${put('component')} {
      fact zone ${put('fact', { value: '"例"' })}
    }
    component api "API" role="窓口"
    flow order "流れ" {
      chapter submit "章" ${put('chapter', { components: '[user, api]' })} {
        step judge user -> api perspective=process action="確かめる" description="確かめます。" intent=allow decision="よいか" outcomes=["成功", "失敗"] {
          trace ${put('trace', { source: 'site' })} {
            call load ${put('call')}
            check verify ${put('check')}
            result ${put('result')}
          }
        }
        step good user -> api perspective=process action="進む" description="進みます。" intent=allow branch=judge outcome="成功"
        step bad user -> api perspective=process action="止まる" description="止まります。" intent=allow branch=judge outcome="失敗"
        step target user -> api ${put('step', change.step?.outcomes ? {} : { branch: 'judge', outcome: '"成功"' })}
        ${change.step?.outcomes ? `step t1 user -> api perspective=${change.step.perspective ?? 'process'} action="a" description="b" intent=allow branch=target outcome="成功"\n        step t2 user -> api perspective=${change.step.perspective ?? 'process'} action="a" description="b" intent=allow branch=target outcome="失敗"` : ''}
      }
    }
  }
}`;
}

test('合意用の図は、一覧の属性と値がすべて通り、一覧にない値や必須の欠けは通らない', () => {
  passes(design(), 'もとの図');
  const statements = agreement.statements.filter((s) => s.attributes.length);
  assert.ok(statements.length >= 9);
  const itemStates = (value?: string): Record<string, Values> => {
    const extra =
      value === undefined
        ? {}
        : { state: value, ...(value === 'tentative' ? { reason: '"例"' } : {}) };
    return { call: extra, check: extra, result: extra };
  };
  for (const { name: statement, attributes } of statements) {
    if (statement === 'diagram') continue;
    for (const { name, required, values, requires } of attributes) {
      const item = ['call', 'check', 'result'].includes(statement);
      // state と reason の組み合わせは、一覧では rule の文で伝えている。
      const source = (value: string | undefined): string => {
        if (item && name === 'state') return design(itemStates(value));
        if (item && name === 'reason') return design(itemStates('tentative'));
        const all = {
          ...withRequired(attributes, name),
          [name]: value,
          ...(statement === 'trace' && name === 'reason' ? { state: 'tentative' } : {}),
          ...(statement === 'trace' && value === 'tentative' ? { reason: '"例"' } : {}),
          ...(statement === 'fact' && value === 'undecided' ? { value: undefined } : {}),
          ...(name === 'perspective' ? { branch: undefined, outcome: undefined } : {}),
        };
        const changed = design({ [statement]: all });
        // コードなしの trace には、call と check を書けない。
        return value === 'unavailable'
          ? changed
              .replace('state=unavailable', 'state=unavailable reason="例"')
              .replace(/\n +(?:call|check) .*/g, '')
          : changed;
      };
      const label = `${statement} ${name}`;
      const attribute = attributes.find((a) => a.name === name)!;
      if (name !== 'components') passes(source(sample(attribute)), label);
      for (const value of values ?? []) passes(source(value), `${label}=${value}`);
      if (values) fails(source('zz-none'), `${label} の値`);
      if (required) fails(design({ [statement]: { [name]: undefined } }), `${label} の欠け`);
      if (!item && statement !== 'step')
        for (const other of requires ?? [])
          fails(
            design({ [statement]: { ...withRequired(attributes, name), [other]: undefined } }),
            `${label} と ${other}`,
          );
    }
    fails(design({ [statement]: { 'zz-none': '1' } }), `${statement} の一覧にない属性`);
  }
  assert.equal(agreement.icons!.open, false);
  for (const icon of agreement.icons!.names)
    passes(design({ component: { product: '"例"', icon } }), icon);
  fails(design({ component: { product: '"例"', icon: 'aws.zz-none' } }), 'icon');
});

test('AWS 構成図の種別は、一覧にあれば読め、一覧になければ読めない', () => {
  assert.equal(board.types!.open, false);
  const names = board.types!.names;
  const add = (type: string, zone?: string) => {
    const line =
      zone === undefined || zone === 'service'
        ? `${type} extra "追加"`
        : zone === 'external'
          ? ''
          : `${type} extra "追加" subnets=[${zone}_a]`;
    const anchor =
      zone === undefined || zone === 'service' ? /(region region .*\n)/ : /(vpc vpc .*\n)/;
    const source = line ? board.example.replace(anchor, `$1${line}\n`) : board.example;
    if (zone === 'external') return source.replace(/\n}\s*$/, `\n${type} extra "追加"\n}\n`);
    assert.notEqual(source, board.example);
    return source;
  };
  for (const { name, zone } of names.filter((t) => t.zone))
    assert.ok(readAWSBoard(add(name, zone), true), name);
  for (const { name } of names.filter((t) => !t.zone))
    assert.match(board.example, new RegExp(`^ *${name} `, 'm'));
  assert.throws(() => readAWSBoard(add('aws.lambda', 'service'), true), /扱えない部品/);
});

test('facts の values にない値も通ることを、open で示す', () => {
  const withValues = agreement.facts!.names.filter(({ values }) => values);
  assert.deepEqual(withValues.map(({ name }) => name).sort(), ['authenticationKind', 'trustLevel']);
  for (const { name, open } of withValues) {
    assert.equal(open, true);
    passes(
      agreement.example.replace(
        /( role="[^"]*")\n/,
        `$1 { fact ${name} state=tentative value="zzz" }\n`,
      ),
      name,
    );
  }
});
