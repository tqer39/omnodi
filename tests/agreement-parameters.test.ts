import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { parseDSL } from '../src/core/parser.js';
import { serializeDSL } from '../src/core/serialize.js';
import { agreementDiagnostics } from '../src/core/agreement.js';
import { agreementIconTypes } from '../src/core/agreement-icons.js';
import {
  agreementLineKey,
  agreementParameterBlock,
  agreementParameterRows,
  agreementParameterSubtitle,
  agreementEscapedSteps,
  agreementSpacingViolations,
  agreementSplitsWord,
  agreementTextLines,
  layoutAgreement,
  routeAgreement,
} from '../src/core/agreement-view.js';
import type { Agreement, AgreementComponent } from '../src/core/model.js';

const read = (path: string) => readFileSync(path, 'utf8');
const sample = () => parseDSL(read('examples/agreement-parameters.infra')).diagram!;

/** 変更前のコミットで求めた配置の基準。配置は純粋な計算なので環境によらない。 */
function layoutHash(agreement: Agreement, file: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const chapter of agreement.flows.flatMap((f) => f.chapters))
    for (const perspective of [...new Set(chapter.steps.map((s) => s.perspective))])
      for (const compact of [false, true]) {
        const map = layoutAgreement(agreement, chapter, perspective, compact);
        const bundles = [...new Map(map.steps.map((s, i) => [agreementLineKey(s), i])).values()];
        const geometry = {
          width: map.width,
          height: map.height,
          nodes: map.nodes.map((n) => [
            n.component.id,
            n.x,
            n.y,
            n.width,
            n.height,
            n.fontSize,
            n.badgeSide,
          ]),
          groups: map.groups.map((g) => [
            g.id,
            g.label,
            g.x,
            g.y,
            g.width,
            g.height,
            g.headingInset,
          ]),
          routes: bundles.map((i) => {
            const r = routeAgreement(map, map.steps[i], i);
            return [r.d, r.x, r.y, r.badge, r.leader];
          }),
        };
        result[`${file}/${chapter.id}/${perspective}/${compact ? 'compact' : 'wide'}`] = createHash(
          'sha256',
        )
          .update(JSON.stringify(geometry))
          .digest('hex');
      }
  return result;
}

test('既存の合意用サンプルは「詳細」を足しても、やさしく・くわしくの配置と線が変わらない', () => {
  const baseline = JSON.parse(read('tests/fixtures/agreement-layout-baseline.json'));
  const actual = Object.assign(
    {},
    ...['agreement-audience', 'agreement-branch', 'agreement-order'].map((file) =>
      layoutHash(parseDSL(read(`examples/${file}.infra`)).diagram!.agreement!, file),
    ),
  );
  assert.deepEqual(actual, baseline);
});

test('既存のサンプルは icon を持たず、DSL の書き出しも往復で変わらない', () => {
  const files = readdirSync('examples', { recursive: true })
    .map(String)
    .filter(
      (f) =>
        f.endsWith('.infra') &&
        ![
          'agreement-parameters.infra',
          'agreement-attack.infra',
          'agreement-attack-open.infra',
        ].includes(f),
    );
  assert.ok(files.length > 20);
  for (const file of files) {
    const text = read(join('examples', file));
    const diagram = parseDSL(text).diagram;
    if (!diagram?.agreement) continue;
    assert.ok(
      diagram.agreement.components.every((c) => !('icon' in c)),
      file,
    );
    const again = serializeDSL(parseDSL(serializeDSL(diagram)).diagram!);
    assert.equal(again, serializeDSL(diagram), file);
    assert.doesNotMatch(serializeDSL(diagram), / icon=/, file);
  }
});

test('部品の icon は DSL と JSON で往復し、製品が決まった部品の同梱 AWS アイコンだけを許す', () => {
  const diagram = sample();
  const gateway = diagram.agreement!.components.find((c) => c.id === 'gateway')!;
  assert.equal(gateway.icon, 'aws.api-gateway');
  const text = serializeDSL(diagram);
  assert.match(text, /product="Amazon API Gateway" icon="aws\.api-gateway"/);
  assert.deepEqual(
    parseDSL(text).diagram!.agreement!.components.map((c) => c.icon),
    diagram.agreement!.components.map((c) => c.icon),
  );
  assert.equal(serializeDSL(parseDSL(text).diagram!), text);
  assert.deepEqual(agreementDiagnostics(JSON.parse(JSON.stringify(diagram.agreement))), []);

  const broken = (component: Partial<AgreementComponent>) =>
    agreementDiagnostics({
      components: [{ id: 'api', label: '窓口', role: 'API', facts: [], ...component }],
      flows: [],
    }).map((d) => d.code);
  assert.deepEqual(broken({ product: 'Amazon API Gateway', icon: 'aws.unknown' }), [
    'agreement.icon',
  ]);
  assert.deepEqual(broken({ product: 'GitHub', icon: 'saas.github' }), ['agreement.icon']);
  // 仮の製品や未定の製品にアイコンを付けると、決まった製品に見えてしまう。
  assert.deepEqual(broken({ icon: 'aws.lambda' }), ['agreement.icon']);
  assert.deepEqual(
    broken({
      icon: 'aws.lambda',
      facts: [{ key: 'product', state: 'tentative', value: 'AWS Lambda' }],
    }),
    ['agreement.icon'],
  );
  assert.deepEqual(broken({ product: 'AWS Lambda', icon: 'aws.lambda' }), []);

  const parsed = parseDSL(`diagram "架空" {
  agreement {
    component api "窓口" role="API" icon=aws.lambda
  }
}`);
  const icon = parsed.diagnostics.find((d) => d.code === 'agreement.icon');
  assert.ok(icon);
  assert.equal(icon.line, 3);
  assert.match(icon.message, /product/);
});

test('詳細で使うアイコンは、既存画面と同じ同梱の公式 AWS アイコンで、出典とハッシュがある', () => {
  const assets = read('src/assets/icons.ts');
  const imports = new Map(
    [...assets.matchAll(/^import (\w+) from '\.\/([^']+)';$/gm)].map((m) => [m[1], m[2]]),
  );
  const files = new Map(
    [...assets.matchAll(/^\s+'([^']+)': (\w+),$/gm)].map((m) => [m[1], imports.get(m[2])]),
  );
  const agreement = read('src/agreement/icons.ts');
  const agreementImports = new Map(
    [...agreement.matchAll(/^import (\w+) from '\.\.\/assets\/([^']+)';$/gm)].map((m) => [
      m[1],
      m[2],
    ]),
  );
  const agreementFiles = new Map(
    [...agreement.matchAll(/^\s+'([^']+)': (\w+),$/gm)].map((m) => [
      m[1],
      agreementImports.get(m[2]),
    ]),
  );
  assert.deepEqual([...agreementFiles.keys()].sort(), [...agreementIconTypes].sort());
  const manifest = JSON.parse(read('src/assets/manifest.json')) as {
    type: string;
    file: string;
    sha256: string;
    source: string;
    archivePath: string;
  }[];
  for (const type of agreementIconTypes) {
    assert.ok(type.startsWith('aws.'), type);
    const file = files.get(type);
    assert.ok(file, `${type} は既存画面の対応表にある`);
    assert.equal(agreementFiles.get(type), file, type);
    const entry = manifest.find((m) => m.file === file);
    assert.ok(entry, `${file} はマニフェストにある`);
    assert.equal(entry.source, 'https://aws.amazon.com/architecture/icons/');
    assert.match(entry.archivePath, /^Architecture-Service-Icons_/);
    assert.equal(
      createHash('sha256')
        .update(readFileSync(`src/assets/${file}`))
        .digest('hex'),
      entry.sha256,
      file,
    );
  }
});

test('詳細の設定値は未定・仮・許可を取り違えず、入らない分は全文を残す', () => {
  const component: AgreementComponent = {
    id: 'job',
    label: '処理',
    role: 'アプリ',
    product: 'AWS Lambda',
    icon: 'aws.lambda',
    facts: [
      { key: 'timeout', state: 'confirmed', value: '10 秒' },
      { key: 'memory', state: 'undecided' },
      { key: 'iamPermission', state: 'tentative', value: 'dynamodb:PutItem' },
      { key: 'customSetting', state: 'confirmed', value: 'とても長い架空の設定値'.repeat(4) },
      { key: 'a1', state: 'confirmed', value: 1 },
      { key: 'a2', state: 'confirmed', value: 2 },
      { key: 'a3', state: 'tentative', value: 3 },
      { key: 'a4', state: 'confirmed', value: 4 },
    ],
  };
  const rows = agreementParameterRows(component, 160);
  assert.deepEqual(
    rows.slice(0, 3).map((r) => r.full),
    ['タイムアウト：10 秒', 'メモリ：未定', 'IAM の権限：許可が必要（仮）：dynamodb:PutItem'],
  );
  assert.equal(rows[2].tentative, true);
  assert.ok(rows.every((r) => r.lines.length <= 4));
  assert.equal(rows[3].shortened, true);
  assert.match(rows[3].lines.at(-1)!, /…$/);
  assert.equal(rows.length, 7);
  assert.deepEqual(rows[6].lines, ['ほか2件']);
  assert.equal(rows[6].full, 'a3：3（仮）／a4：4');
  assert.equal(rows[6].tentative, true);
  // 文字は 14px のまま、部品の高さを中身に合わせる。
  const block = agreementParameterBlock(component, 1, 24, 160);
  const lines = rows.reduce((sum, r) => sum + r.lines.length, 0);
  assert.equal(block.height, 10 + 34 + 29 + 18 + 2 + lines * 18 + 10);
  assert.deepEqual(agreementParameterSubtitle(component, 160).lines, ['AWS Lambda']);
  assert.ok(agreementTextLines(rows[0].lines[0], Math.floor((160 - 12) / 14)).length === 1);
});

test('詳細は同じ部品と区画のまま部品を高く広くし、間隔の条件を保って図を広げる', () => {
  const diagram = sample();
  for (const chapter of diagram.agreement!.flows.flatMap((f) => f.chapters))
    for (const perspective of [...new Set(chapter.steps.map((s) => s.perspective))])
      for (const compact of [false, true]) {
        const normal = layoutAgreement(diagram.agreement!, chapter, perspective, compact);
        const detail = layoutAgreement(diagram.agreement!, chapter, perspective, compact, true);
        const label = `${perspective}/${compact}`;
        assert.ok(detail.width >= normal.width, label);
        assert.deepEqual(agreementSpacingViolations(detail), [], label);
        for (const g of detail.groups)
          assert.ok(g.x >= 0 && g.x + g.width <= detail.width, `${label} ${g.id}`);
        // 通路の格子と列配置のどちらになっても、同じ部品を同じ区画に置く。
        const members = (map: typeof normal) =>
          map.nodes.map((n) => `${n.component.id}:${n.group}`).sort();
        assert.deepEqual(members(detail), members(normal), label);
        for (const node of detail.nodes) {
          const before = normal.nodes.find((n) => n.component.id === node.component.id)!;
          assert.ok(node.width >= before.width, label);
          assert.equal(node.fontSize, before.fontSize, label);
          const lines = agreementTextLines(
            node.component.label,
            Math.max(2, (node.width - 16) / node.fontSize),
          ).length;
          assert.ok(
            node.height >=
              agreementParameterBlock(node.component, lines, node.fontSize, node.width).height,
            `${label} ${node.component.id}`,
          );
        }
        // 同じ列の部品の間隔は、通常の配置の間隔より狭くしない。
        const gaps = (map: typeof normal) => {
          const result: number[] = [];
          for (const a of map.nodes)
            for (const b of map.nodes)
              if (a !== b && a.x === b.x && b.y > a.y) result.push(b.y - (a.y + a.height));
          return result.length ? Math.min(...result) : Infinity;
        };
        assert.ok(
          gaps(detail) >= Math.min(gaps(normal), detail.corridors ? 72 : compact ? 86 : 48),
          label,
        );
        for (const [i, step] of detail.steps.entries()) routeAgreement(detail, step, i);
      }
});

test('公式スキルの詳細の例は検証に通り、AWS 以外の部品にはアイコンを付けない', () => {
  const reference = read('skills/omnodi/references/parameters.md');
  const [example] = [...reference.matchAll(/```text\r?\n([\s\S]*?)```/g)].map((m) => m[1]);
  const parsed = parseDSL(example);
  assert.deepEqual(parsed.diagnostics, []);
  const components = parsed.diagram!.agreement!.components;
  assert.deepEqual(
    components.filter((c) => c.icon).map((c) => c.id),
    ['handler', 'store'],
  );
  assert.ok(components.filter((c) => c.icon).every((c) => c.product));
  for (const step of parsed.diagram!.agreement!.flows[0].chapters[0].steps)
    assert.ok(step.simpleDescription && step.description !== step.simpleDescription);
  assert.match(read('skills/omnodi/SKILL.md'), /references\/parameters\.md/);
  assert.match(read('docs/dsl.md'), /agreement-parameters\.infra/);
});

test('共有 HTML には図で使うアイコンだけを入れ、使わない図には入れない', async () => {
  const { embedAgreement } = await import('../src/agreement/share.js');
  const template = '<script id="agreement-data">__AGREEMENT_DATA__</script>';
  const data = (agreement: Agreement) =>
    JSON.parse(
      embedAgreement(
        template,
        { agreement, title: '架空', allowFree: false },
        (type) => `data:image/svg+xml,${type}`,
      ).match(/>([\s\S]*)</)![1],
    );
  const withIcons = data(sample().agreement!);
  assert.deepEqual(Object.keys(withIcons.icons), [
    'aws.api-gateway',
    'aws.cloudfront',
    'aws.cognito',
    'aws.dynamodb',
    'aws.lambda',
  ]);
  const order = parseDSL(read('examples/agreement-order.infra')).diagram!.agreement!;
  assert.equal('icons' in data(order), false);
  assert.throws(
    () =>
      embedAgreement(template, { agreement: sample().agreement!, title: '架空', allowFree: false }),
    /mise run build/,
  );
});

test('詳細の折り返しは空白・「：」・「／」・「、」の後と「（」の前だけで、識別子や「（仮）」を切らない', async () => {
  const { agreementWordLines, agreementLongestWord, shortAgreementWords, agreementParameterRows } =
    await import('../src/core/agreement-view.js');
  // 英字は 1 文字幅、記号と数字は 0.6 文字幅で数える。
  assert.deepEqual(agreementWordLines('Amazon API Gateway', 14), ['Amazon API', 'Gateway']);
  assert.deepEqual(agreementWordLines('ランタイム：Node.js 24', 12), [
    'ランタイム：',
    'Node.js 24',
  ]);
  assert.deepEqual(agreementWordLines('メモリ：1024 MB（仮）', 9), ['メモリ：1024 MB', '（仮）']);
  assert.deepEqual(agreementWordLines('IAM の権限：許可が必要（仮）：dynamodb:PutItem', 16), [
    'IAM の権限：許可が必要',
    '（仮）：',
    'dynamodb:PutItem',
  ]);
  assert.ok(Math.abs(agreementLongestWord('IAM の権限：dynamodb:PutItem') - (15 + 0.6)) < 1e-9);
  assert.deepEqual(agreementWordLines('タイムアウト：10 秒', 20), ['タイムアウト：10 秒']);
  // 「(」や「「」では切らない。入る語はまとめて次の行へ送る。
  assert.deepEqual(agreementWordLines('foo abcdefghij(klmn)', 16), ['foo', 'abcdefghij(klmn)']);
  assert.deepEqual(agreementWordLines('値あ、値い「値う」', 20), ['値あ、値い「値う」']);
  assert.deepEqual(agreementWordLines('値あいう、値えお「値か」', 8), [
    '値あいう、',
    '値えお「値か」',
  ]);
  // 配列の設定値は「、」で連結するので、その後で折り返し、識別子を途中で切らない。
  const iam = (value: string[]) =>
    agreementParameterRows(
      {
        id: 'x',
        label: 'x',
        role: 'r',
        facts: [{ key: 'iamPermission', state: 'confirmed', value }],
      },
      300,
    )[0].lines;
  assert.deepEqual(iam(['dynamodb:PutItem', 'dynamodb:GetItem']), [
    'IAM の権限：',
    'dynamodb:PutItem、',
    'dynamodb:GetItem',
  ]);
  assert.deepEqual(iam(['s3:GetObject', 's3:PutObject']), [
    'IAM の権限：s3:GetObject、',
    's3:PutObject',
  ]);
  // 語の間に残す空白も幅に数え、幅を超える行を作らない。
  assert.deepEqual(agreementWordLines('ab cd', 4), ['ab', 'cd']);
  assert.deepEqual(agreementWordLines('ab cd', 5), ['ab cd']);
  const short = shortAgreementWords('区画：' + 'アプリ区画／'.repeat(8), 8, 2, true);
  assert.ok(short.length <= 2 && short.every((line) => line.length <= 8 + 4));
  assert.match(short.at(-1)!, /…（仮）$/);
});

test('詳細は語を切らない幅まで部品を広げ、列の間を空けて図を横にも広げる', () => {
  const diagram = sample();
  const chapter = diagram.agreement!.flows[0].chapters[0];
  const normal = layoutAgreement(diagram.agreement!, chapter, 'process');
  const detail = layoutAgreement(diagram.agreement!, chapter, 'process', false, true);
  assert.ok(detail.width > normal.width);
  const columns = [...new Set(detail.nodes.map((n) => n.x))].sort((a, b) => a - b);
  for (const node of detail.nodes) {
    for (const row of agreementParameterRows(node.component, node.width))
      for (const line of row.lines)
        assert.ok(
          !/[A-Za-z0-9]$/.test(line) || row.lines.at(-1) === line || /\s/.test(row.full),
          line,
        );
  }
  // 同じ行の隣り合う部品の間は、線・番号札・注記の幅を確保する。
  const byRow = new Map<number, typeof detail.nodes>();
  for (const node of detail.nodes) byRow.set(node.y, [...(byRow.get(node.y) ?? []), node]);
  for (const nodes of byRow.values()) {
    nodes.sort((a, b) => a.x - b.x);
    for (const [i, node] of nodes.slice(1).entries())
      assert.ok(
        node.x - (nodes[i].x + nodes[i].width) >= 180,
        `${nodes[i].component.id}→${node.component.id}`,
      );
  }
  assert.ok(columns.length >= 3);
});

test('詳細の部品は小数の幅の識別子も 1 行に収まる幅にする', async () => {
  const { agreementParameterWidth } = await import('../src/core/agreement-view.js');
  // 「dynamodb:PutItem」は英字 15 と記号 0.6 で 15.6 列。列数の切り捨てで分かれないこと。
  const component = {
    id: 'store',
    label: '記録',
    role: 'store',
    facts: [
      { key: 'iamPermission', state: 'confirmed' as const, value: 'dynamodb:PutItem' },
      { key: 'memory', state: 'confirmed' as const, value: '128 MB' },
    ],
  };
  const width = agreementParameterWidth(component, 120);
  const rows = agreementParameterRows(component, width);
  assert.ok(
    rows.some((row) => row.lines.includes('dynamodb:PutItem')),
    JSON.stringify({ width, rows }),
  );
});

test('詳細の切れ目のない長い値は折り返し、部品の幅の上限 312px を守る', async () => {
  const { agreementParameterWidth, agreementTextWidth } =
    await import('../src/core/agreement-view.js');
  for (const value of ['あ'.repeat(42), `https://example.invalid/${'a'.repeat(38)}`]) {
    const component = {
      id: 'store',
      label: '記録',
      role: 'store',
      facts: [{ key: 'runtime', state: 'confirmed' as const, value }],
    };
    const width = agreementParameterWidth(component, 120);
    assert.ok(width <= 312, `${value}: ${width}`);
    for (const row of agreementParameterRows(component, width))
      for (const line of row.lines)
        assert.ok(agreementTextWidth(line) * 14 + 16 <= width, `${line}: ${width}`);
  }
});

test('製品名は切らずに語の切れ目で折り返し、注記は閉じ括弧の前で折り返さない', async () => {
  const { agreementSubtitleLines, layoutAgreement } = await import('../src/core/agreement-view.js');
  const component = (product: string) => ({
    id: 'a',
    label: '名前',
    role: '役割',
    product,
    facts: [],
  });
  for (const name of ['Amazon Cognito', 'Amazon DynamoDB', 'Amazon API Gateway'])
    assert.deepEqual(agreementSubtitleLines(component(name), 180), [name]);
  assert.deepEqual(
    agreementSubtitleLines(component('Amazon Managed Streaming for Apache Kafka'), 180),
    ['Amazon Managed', 'Streaming for', 'Apache Kafka'],
  );
  assert.deepEqual(agreementTextLines('3 範囲：許可が必要（仮）：予約の表だけ', 12), [
    '3 範囲：許可が必要',
    '（仮）：予約の表だけ',
  ]);
  // 折り返しが増えた分だけ部品を高くする。
  const agreement = sample().agreement!;
  const long = structuredClone(agreement);
  long.components.find((c) => c.id === 'store')!.product =
    'Amazon Managed Streaming for Apache Kafka';
  const height = (a: typeof agreement) =>
    layoutAgreement(a, a.flows[0].chapters[0], 'process').nodes.find(
      (n) => n.component.id === 'store',
    )!.height;
  assert.ok(height(long) >= height(agreement) + 36 - 12);
});

test('行頭に置けない文字の前では、直前の語ごと次の行へ送る', () => {
  assert.deepEqual(agreementTextLines('1 認証：未定／トークン：未定', 12), [
    '1 認証：未定／',
    'トークン：未定',
  ]);
  assert.deepEqual(agreementTextLines('確認トークン', 5), ['確認', 'トークン']);
  // 語ごと送ると行が空になる長い語だけは、文字単位で送る。
  assert.deepEqual(agreementTextLines('トークントークン：未定', 8), ['トークントーク', 'ン：未定']);
});

test('語の途中の折り返しを見分ける', () => {
  assert.equal(agreementSplitsWord('ID トークン：未定', ['ID トー', 'クン：未定']), true);
  assert.equal(agreementSplitsWord('ID トークン：未定', ['ID', 'トークン：', '未定']), false);
  assert.equal(agreementSplitsWord('GitHub OAuth', ['GitHub O', 'Auth']), true);
  assert.equal(agreementSplitsWord('GitHub OAuth の応答', ['GitHub ', 'OAuth…']), false);
});

test('長い製品名があっても配置を組み替えず、部品の行だけを広げる', () => {
  const long = 'Amazon Managed Streaming for Apache Kafka';
  for (const [file, product, only] of [
    ['examples/agreement-order.infra', 'AWS Application Load Balancer', '注文の入口'],
    ['examples/agreement-order.infra', 'Amazon RDS for PostgreSQL', '注文の入口'],
    ['examples/agreement-order.infra', long, undefined],
    ['tests/fixtures/agreement-review/network-12-chain.infra', long, undefined],
    ['tests/fixtures/agreement-review/spacing-roadmap.infra', long, undefined],
    ['tests/fixtures/agreement-review/boundary-stops.infra', long, undefined],
  ] as const) {
    const agreement = parseDSL(read(file)).diagram!.agreement!;
    const named = structuredClone(agreement);
    const changed = named.components.filter((c) => !only || c.label === only);
    assert.ok(changed.length);
    for (const c of changed) {
      c.product = product;
      c.facts = c.facts.filter((f) => f.key !== 'product');
    }
    const chapter = agreement.flows[0].chapters[0];
    for (const perspective of ['process', 'network', 'authentication', 'security'] as const)
      for (const compact of [false, true]) {
        if (!chapter.steps.some((s) => s.perspective === perspective)) continue;
        const before = layoutAgreement(agreement, chapter, perspective, compact);
        const after = layoutAgreement(named, named.flows[0].chapters[0], perspective, compact);
        const label = `${file} ${product} ${perspective} ${compact}`;
        assert.equal(after.width, before.width, label);
        assert.ok(after.height <= before.height * 1.3, `${label}: ${after.height}`);
        assert.ok(after.height <= before.height + 36 * after.nodes.length, label);
        // 部品の列と上下の順は変わらない。
        assert.deepEqual(
          after.nodes.map((n) => [n.component.id, n.x, n.width]),
          before.nodes.map((n) => [n.component.id, n.x, n.width]),
          label,
        );
        const rows = (map: typeof after) =>
          [...map.nodes].sort((a, b) => a.y - b.y || a.x - b.x).map((n) => n.component.id);
        assert.deepEqual(rows(after), rows(before), label);
        assert.deepEqual(agreementSpacingViolations(after), [], label);
        assert.deepEqual(agreementEscapedSteps(after), [], label);
        if (['network', 'security'].includes(perspective))
          after.steps.forEach((step, i) => {
            const { points } = routeAgreement(after, step, i);
            for (const [k, p] of points.slice(1).entries())
              assert.ok(p.x === points[k].x || p.y === points[k].y, `${label} 直角`);
          });
      }
  }
});

test('長い IAM の操作名は単語の途中で切らず、行を「、」で始めない', async () => {
  const { agreementWordLines, agreementParameterWidth } =
    await import('../src/core/agreement-view.js');
  assert.deepEqual(agreementWordLines('dynamodb:BatchWriteItem、kms:GenerateDataKey', 21), [
    'dynamodb:BatchWrite',
    'Item、',
    'kms:GenerateDataKey',
  ]);
  // ちょうど 20 文字の操作名は、続く「、」も含めて 1 行に入る幅まで部品を広げる。
  const names = ['dynamodb:PutItemsNow', 'dynamodb:GetItemsNow'];
  assert.equal(names[0].length, 20);
  const component = {
    id: 'store',
    label: '記録',
    role: 'store',
    facts: [{ key: 'iamPermission', state: 'confirmed' as const, value: names }],
  };
  const [row] = agreementParameterRows(component, agreementParameterWidth(component, 120));
  assert.deepEqual(row.lines.slice(-2), [`${names[0]}、`, names[1]]);
  for (const line of agreementWordLines(`${'あ'.repeat(21)}、い`, 21))
    assert.doesNotMatch(line, /^、/);
});

test('icon を書いた部品は、やさしく・くわしくでもアイコンの分だけ高くなる', async () => {
  const { layoutAgreement, agreementIconHeight } = await import('../src/core/agreement-view.js');
  const agreement = sample().agreement!;
  const plain = structuredClone(agreement);
  for (const c of plain.components) delete c.icon;
  for (const perspective of ['process', 'network', 'authentication', 'security'] as const)
    for (const compact of [false, true]) {
      const heights = (a: typeof agreement) =>
        layoutAgreement(a, a.flows[0].chapters[0], perspective, compact).nodes;
      const before = new Map(heights(plain).map((n) => [n.component.id, n.height]));
      for (const n of heights(agreement)) {
        const grown = n.height - before.get(n.component.id)!;
        assert.ok(
          n.component.icon ? grown >= agreementIconHeight(n.component) - 12 : grown === 0,
          `${perspective} ${n.component.id}: ${grown}`,
        );
      }
    }
});

test('検査用の agreementHTML も、icon のある図に使うアイコンだけを埋め込む', () => {
  const agreement = sample().agreement!;
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `import { agreementHTML } from './scripts/build-agreement.mjs';process.stdout.write((await agreementHTML(${JSON.stringify(agreement)}, '架空の予約受付')).html);`,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  // 使うアイコンだけを data URL で入れる。
  const icons = [
    ...result.stdout
      .match(/"icons":\{([^}]*)\}/)![1]
      .matchAll(/"(aws\.[^"]+)":"data:image\/svg\+xml/g),
  ].map((m) => m[1]);
  assert.deepEqual(icons, [
    'aws.api-gateway',
    'aws.cloudfront',
    'aws.cognito',
    'aws.dynamodb',
    'aws.lambda',
  ]);
});

test('詳細で 4 行に入らない切れ目のない値も、入る所まで出して末尾を「…」で切る', async () => {
  const { agreementParameterWidth, agreementTextWidth } =
    await import('../src/core/agreement-view.js');
  const value = `https://example.invalid/${'a'.repeat(200)}`;
  const component = {
    id: 'store',
    label: '記録',
    role: 'store',
    facts: [{ key: 'memory', state: 'tentative' as const, value }],
  };
  const width = agreementParameterWidth(component, 120);
  const [row] = agreementParameterRows(component, width);
  assert.equal(row.shortened, true);
  assert.equal(row.lines.length, 4);
  assert.match(row.lines.at(-1)!, /…（仮）$/);
  const shown = row.lines.join('');
  // 値が丸ごと消えず、4 行目まで値の続きで埋める。
  assert.ok(shown.startsWith('メモリ：https://example.invalid/aaa'), shown);
  assert.ok(shown.length > 40, shown);
  for (const line of row.lines) assert.ok(agreementTextWidth(line) * 14 + 16 <= width, line);
  // 全文は行の外（title と図の下の一覧）に残す。
  assert.equal(row.full, `メモリ：${value}（仮）`);
});

test('詳細はアイコンか詳細用の設定値を書いた図だけで選べ、書いていない図の書き出しは断る', async () => {
  const { hasAgreementParameters } = await import('../src/core/agreement-view.js');
  assert.equal(hasAgreementParameters(sample().agreement!), true);
  for (const file of ['agreement-audience', 'agreement-branch', 'agreement-order'])
    assert.equal(
      hasAgreementParameters(parseDSL(read(`examples/${file}.infra`)).diagram!.agreement!),
      false,
      file,
    );
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-parameters-'));
  try {
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'src/cli.ts',
        'html',
        'examples/agreement-order.infra',
        '--style',
        'agreement',
        '--detail',
        'parameters',
        '--out',
        join(folder, 'order.html'),
      ],
      { encoding: 'utf8' },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /詳細で出すアイコンや設定値がありません/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
