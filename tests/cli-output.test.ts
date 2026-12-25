import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { exportReport, formatReport, shownPath } from '../src/cli-output.js';
import { prepareAgreementShare } from '../src/core/agreement-source.js';
import { readAWSBoard } from '../src/core/aws-board.js';
import { initialAnswers, recommendAWS, requirementIssues } from '../src/core/aws-requirements.js';
import { issueComponents } from '../src/core/inspection.js';
import { parseDSL } from '../src/core/parser.js';

const schema = JSON.parse(readFileSync('schemas/cli-output.schema.json', 'utf8'));
const validate = new Ajv2020({ allErrors: true, allowUnionTypes: true }).compile(schema);

interface Item {
  id: string;
  kind: string;
  status: string;
  message: string;
  reasons: string[];
  components: string[];
  counted: boolean;
  code?: string;
  fixes?: { action: string; from?: string; to?: string; location?: Item['location'] }[];
  location?: { base: string; file: string; line?: number; column?: number; endLine?: number };
  details?: Record<string, unknown>;
}
interface Output {
  command: string | null;
  result: string;
  exitCode: number;
  scope: { inputs: string[]; lines: string[]; unread: string[] };
  summary: { lines: string[]; counts: Record<string, number>; totals: Record<string, number> };
  items: Item[];
  outputs: { format: string; file: string }[];
  details: Record<string, unknown>;
}
const run = (args: string[]) =>
  new Promise<{ status: number; stdout: string; stderr: string }>((done) => {
    execFile(
      process.execPath,
      ['--import', 'tsx', 'src/cli.ts', ...args],
      { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 },
      (error, stdout, stderr) =>
        done({ status: typeof error?.code === 'number' ? error.code : 0, stdout, stderr }),
    );
  });
// フックから実行された場合も、このリポジトリの GIT_DIR などを引き継がない。
const gitEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};
interface SchemaNode {
  $ref?: string;
  items?: SchemaNode;
  properties?: Record<string, SchemaNode>;
}
/** Schema は知らない欄を許すので、書き忘れた欄は別に調べる。 */
function undocumented(value: unknown, at: SchemaNode, path = ''): string[] {
  const rule: SchemaNode = at.$ref ? schema.$defs[at.$ref.split('/').at(-1)!] : at;
  if (Array.isArray(value)) return value.flatMap((v) => undocumented(v, rule.items ?? {}, path));
  const { properties } = rule;
  if (!value || typeof value !== 'object' || !properties) return [];
  return Object.entries(value).flatMap(([key, v]) =>
    Object.hasOwn(properties, key)
      ? undocumented(v, properties[key], `${path}/${key}`)
      : [`${path}/${key}`],
  );
}
function read(stdout: string): Output {
  const output = JSON.parse(stdout) as Output;
  assert.ok(validate(output), JSON.stringify(validate.errors, null, 2));
  assert.deepEqual(undocumented(output, schema), []);
  assert.equal(new Set(output.items.map((i) => i.id)).size, output.items.length);
  const counts = Object.fromEntries(Object.keys(output.summary.counts).map((s) => [s, 0]));
  for (const item of output.items) if (item.counted) counts[item.status]++;
  assert.deepEqual(output.summary.counts, counts);
  return output;
}
/** 指定なしと同じ終了コードで、JSON だけを出す。 */
async function both(args: string[]) {
  const [text, json] = await Promise.all([run(args), run([...args, '--format', 'json'])]);
  assert.equal(json.status, text.status, args.join(' '));
  assert.equal(json.stderr, '');
  const output = read(json.stdout);
  assert.equal(output.exitCode, json.status);
  return { text, output };
}
async function inFolder(work: (folder: string) => Promise<void>) {
  const folder = mkdtempSync(join(tmpdir(), 'omnodi-cli-output-'));
  try {
    await work(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
const byId = (output: Output, id: string) => output.items.find((i) => i.id === id)!;

test('見本の validate と inspect は、指定なしと同じ結果を Schema どおりに出す', async () => {
  const files = ['examples', 'tests/fixtures'].flatMap((folder) =>
    readdirSync(folder)
      .filter((name) => /^(?:agreement|aws-board).*\.infra$/.test(name))
      .map((name) => `${folder}/${name}`),
  );
  assert.ok(files.length > 10);
  const jobs = files.flatMap((file) => [
    ['validate', file],
    ['inspect', file, '--attack', 'true'],
  ]);
  const work = async () => {
    for (let args = jobs.pop(); args; args = jobs.pop()) {
      const { text, output } = await both(args);
      if (args[0] !== 'inspect' || output.exitCode === 1) continue;
      assert.deepEqual(text.stdout.trimEnd().split('\n'), [
        ...output.scope.lines,
        ...output.summary.lines,
        ...output.items.map((i) => i.message),
      ]);
    }
  };
  await Promise.all([work(), work(), work()]);
});

test('inspect は、部品の ID・止まり方・台数・経路を文とは別に出す', async () => {
  const file = 'examples/agreement-attack-open.infra';
  const { output } = await both(['inspect', file, '--attack', 'true']);
  assert.equal(output.result, 'found');
  assert.deepEqual(output.scope.inputs, [file]);
  assert.ok(output.scope.unread.includes('実際の設定'));
  const single = byId(output, 'single-point:submit');
  assert.equal(single.status, 'fail');
  assert.ok(single.components.includes('entrance'));
  assert.deepEqual((single.details!.impacts as unknown[])[0], {
    component: 'entrance',
    impact: 'stop',
  });
  const reach = byId(output, 'attack:submit:store');
  assert.equal(reach.status, 'unknown');
  assert.equal(reach.details!.count, 1);
  assert.deepEqual(reach.details!.missingBlocks, [
    { from: 'screen', to: 'store' },
    { from: 'desk', to: 'store' },
  ]);
  const unread = await both(['inspect', 'examples/agreement-order.infra', '--chapter', 'none']);
  assert.equal(unread.output.items[0].code, 'cli.input');
});

test('compare は、終了コードに数える項目と、図の違いを分けて出す', async () => {
  const boards = ['tests/fixtures/aws-board-2az.infra', 'tests/fixtures/aws-board-3az.infra'];
  const { output: board } = await both(['compare', ...boards]);
  assert.deepEqual(board.scope.inputs, boards);
  assert.ok(board.items.some((i) => i.kind === 'check' && i.counted));
  const { output } = await both([
    'compare',
    'tests/fixtures/agreement-plans.infra',
    '--chapter',
    'before',
    '--with-chapter',
    'after',
  ]);
  const changes = output.items.filter((i) => i.kind === 'change');
  assert.equal(changes.length, output.summary.totals.changes);
  assert.ok(changes.length && changes.every((i) => !i.counted));
  assert.ok(output.items.some((i) => i.kind === 'stop' && !i.counted));
  const step = changes.find((i) => i.details!.type === 'step')!;
  assert.ok(step.components.length);
  const { beforeId = '', afterId = '' } = step.details!;
  assert.equal(step.id, `change:step:${beforeId}->${afterId}`);
});

test('SG の受信の規則と、機密データに届くまでの台数の増減を、文とは別に出す', async () => {
  const [stopped, open] = ['ingress', 'ingress-open'].map(
    (name) => `tests/fixtures/aws-board-${name}.infra`,
  );
  const { output } = await both(['inspect', stopped, '--attack', 'true']);
  assert.equal(output.result, 'ok');
  assert.deepEqual(byId(output, 'attack:rds1').details!.ruleBlocks, [
    { from: 'user1', to: 'rds1' },
    { from: 'web1', to: 'rds1' },
  ]);
  const plain = await both(['compare', stopped, 'tests/fixtures/aws-board-2az.infra']);
  assert.equal(plain.output.result, 'ok');
  assert.ok(!plain.output.items.some((i) => i.id.startsWith('attack')));
  const off = await both([
    ...['compare', stopped, 'tests/fixtures/aws-board-2az.infra'],
    ...['--attack', 'false'],
  ]);
  assert.equal(off.text.stdout, plain.text.stdout);
  const compared = async (after: string) =>
    (await both(['compare', stopped, after, '--attack', 'true'])).output;
  const worse = await compared('tests/fixtures/aws-board-2az.infra');
  assert.equal(worse.result, 'found');
  assert.equal(byId(worse, 'attack:rds1').status, 'worse');
  assert.deepEqual(byId(worse, 'attack:rds1').details, {
    before: '図の設計では 2 台以上',
    after: '1 台で届く',
    beforeReach: { status: 'pass', atLeast: 2 },
    afterReach: { status: 'fail', count: 1 },
  });
  const unknown = await compared(open);
  assert.equal(unknown.result, 'undetermined');
  assert.equal(byId(unknown, 'attack:rds1').status, 'unknown');
  for (const args of [['--attack'], ['--attack', 'yes'], ['--attack', 'true', '--attack', 'true']])
    assert.equal(
      (await both(['compare', stopped, open, ...args])).output.items[0].code,
      'cli.input',
    );
});

test('id= のない線の違いは、行の順を変えても線を足しても同じ ID になる', async () => {
  await inFolder(async (folder) => {
    const base = 'tests/fixtures/aws-board-2az.infra';
    const lines = ['user1 -> alb1', 'alb1 -> ecs1', 'ecs1 -> rds1'];
    const source = readFileSync(base, 'utf8');
    const block = lines.map((l) => `  ${l}\n`).join('');
    assert.ok(source.includes(block));
    const changes = async (name: string, next: string[]) => {
      const file = join(folder, `${name}.infra`);
      writeFileSync(file, source.replace(block, next.map((l) => `  ${l}\n`).join('')));
      const { output } = await both(['compare', base, file]);
      return output.items.filter((i) => i.kind === 'change').map((i) => [i.id, i.status]);
    };
    const [user, alb, ecs] = lines;
    const replica = `${ecs} purpose=replication`;
    const extra = 'user1 -> ecs1';
    const modified = ['change:line:ecs1->rds1', 'modified'];
    const add = ['change:line:user1->ecs1', 'added'];
    assert.deepEqual(await changes('reordered', [ecs, user, alb]), []);
    assert.deepEqual(await changes('modified', [user, alb, replica]), [modified]);
    assert.deepEqual(await changes('modified-reordered', [replica, alb, user]), [modified]);
    assert.deepEqual(await changes('added-first', [extra, user, alb, ecs]), [add]);
    assert.deepEqual(await changes('added-last', [user, alb, ecs, extra]), [add]);
    assert.deepEqual(await changes('added-modified', [extra, replica, user, alb]), [modified, add]);
    assert.deepEqual(await changes('removed', [ecs, user]), [
      ['change:line:alb1->ecs1', 'removed'],
    ]);
    // 両端だけで ID が一意になるのは、同じ向きの線を 2 本書けないため。
    const twice = join(folder, 'twice.infra');
    writeFileSync(twice, source.replace(block, `${block}  ${replica}\n`));
    assert.equal((await both(['compare', base, twice])).output.items[0].code, 'cli.input');
  });
});

test('import の診断と reconcile の結果を、コード・アドレス・位置とともに出す', async () => {
  await inFolder(async (folder) => {
    const repository = join(folder, 'repository');
    mkdirSync(repository);
    writeFileSync(
      join(repository, 'main.tf'),
      'module "network" {\n  source = "example/network/aws"\n}\nresource "aws_s3_bucket" "logs" {}\n',
    );
    const model = join(folder, 'model.json');
    const { output: imported } = await both(['import', repository, '--out', model]);
    // 指定なしでは標準エラーに出す診断が、すべて項目になる。
    assert.deepEqual(
      imported.items.map((i) => i.code),
      ['TF_SOURCE', 'TF_STATIC'],
    );
    assert.deepEqual(imported.items[0].location, {
      base: 'repository',
      file: 'main.tf',
      line: 1,
    });
    assert.equal(imported.items[0].id, 'diagnostic:TF_SOURCE:module.network');
    assert.deepEqual(imported.items[0].details, { address: 'module.network' });
    assert.deepEqual(imported.outputs, [{ format: 'model', file: 'model.json' }]);

    const file = 'tests/fixtures/agreement-reconcile.infra';
    await run([
      'import',
      'examples/terraform',
      '--json',
      'fixture-plan.json',
      '--out',
      model,
      '--format',
      'json',
    ]);
    const { output } = await both(['reconcile', file, '--code', model]);
    assert.equal(output.result, 'found');
    assert.equal(output.summary.counts.unlisted, 2);
    assert.deepEqual(byId(output, 'resource:1:aws_security_group.app').location, {
      base: 'repository',
      file: 'main.tf',
      line: 13,
    });
    assert.ok(output.scope.unread.includes('図とコードのどちらが正しいか'));
    const store = byId(output, 'component:store');
    assert.equal(store.status, 'missing');
    assert.deepEqual(store.details, { addresses: ['aws_db_instance.main'] });
    assert.equal(store.location!.file, file);
    const [line, id] = [readFileSync(file, 'utf8').split('\n')[store.location!.line! - 1], 'store'];
    assert.match(line, new RegExp(`component ${id} `));
    assert.equal((output.details.codeInputs as { complete: boolean }[])[0].complete, true);
    assert.ok(!JSON.stringify(output).includes(folder));

    // 手で直したモデルに同じアドレスが 2 つあっても、ID は重ならない（read で確かめる）。
    const edited = JSON.parse(readFileSync(model, 'utf8'));
    const group = edited.resources.find(
      (r: { label: string }) => r.label === 'aws_security_group.app',
    );
    edited.resources.push({ ...group, id: `${group.id}-copy` });
    const copied = join(folder, 'copied.json');
    writeFileSync(copied, JSON.stringify(edited));
    const { output: twice } = await both(['reconcile', file, '--code', copied]);
    assert.ok(byId(twice, 'resource:1:aws_security_group.app#2'));

    const wrong = await both(['reconcile', file, '--code', join(folder, 'none.json')]);
    assert.equal(wrong.output.items[0].code, 'cli.file');
    assert.equal(wrong.output.items[0].location!.file, 'none.json');
    assert.ok(!JSON.stringify(wrong.output).includes(folder));
  });
});

test('import は、途中で失敗しても、残ったファイルだけを outputs に出す', async () => {
  await inFolder(async (folder) => {
    const out = join(folder, 'model.json');
    const base = ['import', 'examples/terraform', '--out', out, '--dsl'];
    const failed = await both([...base, join(folder, 'none', 'a.infra')]);
    assert.equal(failed.output.items[0].code, 'cli.file');
    assert.deepEqual(failed.output.outputs, [{ format: 'model', file: 'model.json' }]);
    const same = await both([...base, out]);
    assert.deepEqual(same.output.outputs, [{ format: 'dsl', file: 'model.json' }]);
    // 名前が違っても、リンクで同じファイルならモデルは残らない。
    symlinkSync(out, join(folder, 'symbolic.infra'));
    linkSync(out, join(folder, 'hard.infra'));
    for (const name of ['symbolic.infra', 'hard.infra']) {
      const { output } = await both([...base, join(folder, name)]);
      assert.deepEqual(output.outputs, [{ format: 'dsl', file: name }]);
    }
    const apart = await both([...base, join(folder, 'apart.infra')]);
    assert.deepEqual(
      apart.output.outputs.map((o) => o.format),
      ['model', 'dsl'],
    );
  });
});

test('同じ ID が並んでも、元からある番号付きの ID とも重ならない', () => {
  const report = exportReport(
    'html',
    'a.infra',
    'a.html',
    ['a', 'b', 'c', 'd'].map((text) => ({ code: 'share.kept', text })),
  );
  ['x', 'x#2', 'x', 'x'].forEach((id, i) => (report.items[i].id = id));
  assert.deepEqual(
    read(formatReport('html', report)).items.map((i) => i.id),
    ['x', 'x#2', 'x#3', 'x#4'],
  );
});

test('部品ではない名前の違反は、同じ名前の部品ではなく関係する区画を指す', () => {
  const issue = { rule: 'security-immutable', message: '', fix: '', placement: '' } as const;
  assert.deepEqual(
    issueComponents([
      { ...issue, node: 'immutable-east', components: ['east'] },
      { ...issue, node: 'db' },
      { ...issue, node: 'db' },
    ]),
    ['east', 'db'],
  );
  const board = readAWSBoard(readFileSync('tests/fixtures/aws-board-2az.infra', 'utf8'), true);
  const answers = initialAnswers();
  board.requirements = { answers, recommendation: recommendAWS(answers) };
  const ids = new Set(board.diagram.resources.map((r) => r.id));
  const issues = requirementIssues(board);
  assert.ok(issues.length);
  for (const id of issueComponents(issues)) assert.ok(ids.has(id), id);
});

test('trace-check は、手順・行・理由を出す', async () => {
  await inFolder(async (folder) => {
    const clone = join(folder, 'clone');
    mkdirSync(join(clone, 'src'), { recursive: true });
    writeFileSync(join(clone, 'src/login.ts'), 'export const login = 1;\n');
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=example', '-c', 'user.email=example@example.com', ...args],
        { cwd: clone, encoding: 'utf8', env: gitEnv },
      ).trim();
    git('init', '-q');
    git('add', 'src/login.ts');
    git('commit', '-qm', 'first');
    const input = join(folder, 'design.infra');
    writeFileSync(
      input,
      `diagram "架空の図" { agreement {
  source site repository="https://git.example.com/sample/site" commit="${git('rev-parse', 'HEAD')}"
  component user "利用者" role="利用"
  component web "画面" role="画面"
  flow f "流れ" { chapter c "章" components=[user, web] {
    step s user -> web perspective=process action="開く" description="開きます。" intent=allow {
      trace source=site state=confirmed {
        call login file="src/login.ts" lines=[1, 1] description="入口"
      }
    }
  } }
} }
`,
    );
    const { text, output } = await both(['trace-check', input, '--clone', `site=${clone}`]);
    assert.equal(text.status, 2, text.stderr);
    const [item] = output.items;
    assert.equal(item.id, 's/login');
    assert.equal(item.status, 'unverified');
    assert.deepEqual(item.components, ['user', 'web']);
    assert.deepEqual(item.location, {
      base: 'repository',
      file: 'src/login.ts',
      line: 1,
      endLine: 1,
    });
    assert.match(String(item.details!.digest), /^sha256:/);
    assert.ok(!JSON.stringify(output).includes(folder));
  });
});

test('入力の誤りは、診断のコードと位置を持つ JSON で 1 を返す', async () => {
  await inFolder(async (folder) => {
    const broken = join(folder, 'broken.infra');
    writeFileSync(
      broken,
      readFileSync('examples/agreement-order.infra', 'utf8').replace(
        /(step \w+ \w+ -> )\w+/,
        '$1none',
      ),
    );
    for (const args of [
      ['validate', broken],
      ['inspect', broken],
      ['compare', broken, broken, '--chapter', 'submit'],
    ]) {
      const { text, output } = await both(args);
      assert.equal(output.result, 'error');
      const shown = text.stderr.split('\n').filter((l) => l.startsWith(`${broken}:`));
      assert.equal(output.items.length, shown.length);
      const [item] = output.items;
      assert.equal(item.code, 'agreement.step.reference');
      assert.equal(item.location!.file, 'broken.infra');
      assert.ok(shown[0].startsWith(`${broken}:${item.location!.line}:${item.location!.column} `));
      assert.ok(!JSON.stringify(output).includes(folder));
    }
    // 解析の誤りの文には入力の一部が入るため、出さない。
    const secret = join(folder, 'plan.json');
    writeFileSync(secret, 'SENTINEL');
    for (const args of [
      ['validate', secret],
      ['import', folder, '--json', 'plan.json', '--out', join(folder, 'model.json')],
      ['compare', secret, secret],
    ]) {
      const { output } = await both(args);
      assert.ok(!JSON.stringify(output).includes('SENTINEL'));
      assert.ok(!JSON.stringify(output).includes(folder));
    }
    const missing = await both(['validate', 'none.infra']);
    assert.equal(missing.output.items[0].code, 'cli.file');
    assert.deepEqual(missing.output.items[0].location, { base: 'input', file: 'none.infra' });
  });
});

test('validate の誤りと注意は、位置と、機械が読める直し方を持つ', async () => {
  await inFolder(async (folder) => {
    const file = join(folder, 'design.infra');
    const good = readFileSync('examples/agreement-order.infra', 'utf8');
    writeFileSync(file, good.replace('perspective=process', 'perspective=proces'));
    const { text, output } = await both(['validate', file]);
    const line = good.split('\n').findIndex((l) => l.includes('perspective=process')) + 1;
    assert.deepEqual(output.items[0].fixes, [
      {
        action: 'replace',
        target: 'value',
        owner: output.items[0].message.split('対象: ')[1],
        attribute: 'perspective',
        from: 'proces',
        to: 'process',
        candidates: ['process'],
        values: ['process', 'network', 'authentication', 'security'],
        valueType: 'string',
        location: {
          base: 'input',
          file: 'design.infra',
          line,
          column: good.split('\n')[line - 1].indexOf('perspective=') + 'perspective='.length + 1,
        },
        text: 'perspective の proces を process に変える。',
      },
    ]);
    // 指定なしの出力には、直し方を足さない。
    assert.ok(!text.stderr.includes('に変える'));
    assert.ok(!JSON.stringify(output).includes(folder));

    writeFileSync(file, 'diagram "架空の図" {\n  aws.lamda run\n}\n');
    const typo = await both(['validate', file]);
    assert.equal(typo.output.result, 'ok');
    assert.deepEqual(typo.output.summary.counts, { warning: 1 });
    const [notice] = typo.output.items;
    assert.equal(notice.code, 'type.similar');
    assert.deepEqual(notice.components, ['run']);
    assert.equal(notice.fixes![0].to, 'aws.lambda');
    assert.equal(notice.location!.line, 2);
    assert.equal(typo.text.stdout, 'DSL は有効です: 1 要素、0 接続。\n');
    assert.equal(typo.text.stderr, '');
  });
});

test('schema は、指定がなければ JSON で、図の種類ごとの書き方を出す', async () => {
  const all = await run(['schema']);
  assert.equal(all.status, 0);
  assert.equal(all.stderr, '');
  assert.equal(all.stdout, (await run(['schema', '--format', 'json'])).stdout);
  const kinds = (output: Output) => (output.details.diagrams as { id: string }[]).map((d) => d.id);
  assert.deepEqual(kinds(read(all.stdout)), ['agreement', 'architecture', 'aws-board']);
  for (const kind of ['agreement', 'architecture', 'aws-board']) {
    const { stdout } = await run(['schema', kind]);
    assert.deepEqual(kinds(read(stdout)), [kind]);
    assert.ok(!stdout.includes(resolve('.')));
  }
  const text = await run(['schema', 'agreement', '--format', 'text']);
  assert.equal(text.status, 0);
  assert.ok(text.stdout.split('\n').length < 20);
  assert.match(text.stdout, /component ID/);
  for (const bad of [
    ['schema', 'agrement'],
    ['schema', 'agreement', 'extra'],
  ]) {
    const result = await run(bad);
    assert.equal(result.status, 1);
    const output = read(result.stdout);
    assert.equal(output.command, 'schema');
    assert.match(output.items[0].message, /agreement・architecture・aws-board/);
    const plain = await run([...bad, '--format', 'text']);
    assert.equal(plain.status, 1);
    assert.match(plain.stderr, /agreement・architecture・aws-board/);
  }
});

test('書き出しの知らせは、見出しごとにまとめて Schema どおりに出す', () => {
  // html の書き出しはビルドした画面が要るため、CLI からの確認はブラウザーのテストで行う。
  const { agreement, title } = parseDSL(
    readFileSync('examples/agreement-source.infra', 'utf8'),
  ).diagram!;
  const { notice, notices } = prepareAgreementShare(agreement!, true, title);
  assert.ok(notice.some((line) => line.startsWith('- ')));
  const output = read(formatReport('html', exportReport('html', 'a.infra', 'a.html', notices)));
  assert.deepEqual(output.outputs, [{ format: 'html', file: 'a.html' }]);
  // message だけを読んでも、reasons だけを読んでも、含まれる値が分かる。
  const messages = output.items.map((i) => i.message).join('\n');
  for (const line of notice) assert.ok(messages.includes(line.replace(/^- /, '')), line);
  const reasons = output.items.flatMap((i) => i.reasons);
  for (const line of notice.filter((l) => l.startsWith('- ')))
    assert.ok(reasons.includes(line.slice(2)), line);
});

test('書き出しの知らせの種類は、文を読まずに code と details.terms で見分けられる', async () => {
  const report = (name: string, share: Parameters<typeof prepareAgreementShare>[1], title = '') => {
    const { agreement } = parseDSL(readFileSync(`examples/${name}.infra`, 'utf8')).diagram!;
    const { notices } = prepareAgreementShare(agreement!, share, title);
    return read(formatReport('html', exportReport('html', 'a.infra', 'a.html', notices))).items;
  };
  const codes = (items: { code?: string }[]) => items.map((i) => i.code);
  assert.deepEqual(codes(report('agreement-order', false)), ['share.removed', 'share.none']);
  assert.deepEqual(codes(report('agreement-order', { includeCode: true })), ['share.kept']);
  const written = report('agreement-order', { includeCode: true }, '/infra/main.tf の図');
  assert.deepEqual(codes(written), ['share.text-code', 'share.kept']);
  assert.deepEqual(written[0].details, { terms: ['/infra/main.tf'], places: ['題名'] });
  // 除いた code と同じ語が題名に残る。
  const { agreement } = parseDSL(readFileSync('examples/agreement-order.infra', 'utf8')).diagram!;
  const code = agreement!.components.flatMap((c) => c.code ?? [])[0];
  const left = report('agreement-order', false, code);
  assert.deepEqual(codes(left), ['share.removed', 'share.text-removed', 'share.none']);
  assert.ok((left[1].details!.terms as string[]).includes(code));
  // 種類は後から増えるため、Schema は知らない値も拒まない。
  read(
    formatReport(
      'svg',
      exportReport('svg', 'a.infra', 'a.svg', [
        { code: 'share.later' as 'share.none', text: '例' },
      ]),
    ),
  );

  // 実際の書き出しはビルドした結果が要るため、ブラウザーのテストで行う。
  for (const format of ['html', 'svg', 'png', 'pdf']) {
    const { summary } = read(
      formatReport(
        format,
        exportReport(format, 'a.infra', `a.${format}`, [{ code: 'share.none', text: '例' }]),
      ),
    );
    assert.deepEqual(summary.counts, { notice: 1 });
  }
});

test('dsl は、書き出したファイルを出す', async () => {
  await inFolder(async (folder) => {
    const out = join(folder, 'out.infra');
    const { output } = await both(['dsl', 'examples/aws.infra', '--out', out]);
    assert.deepEqual(output.outputs, [{ format: 'dsl', file: 'out.infra' }]);
    const failed = await both([
      'dsl',
      'examples/aws.infra',
      '--out',
      join(folder, 'none', 'out.infra'),
    ]);
    assert.equal(failed.output.items[0].code, 'cli.file');
    assert.ok(!JSON.stringify(failed.output).includes(folder));
  });
});

test('--format はどこに書いても同じで、誤った指定は 1 で終わる', async () => {
  const args = ['validate', 'examples/aws.infra'];
  const expected = await run([...args, '--format', 'json']);
  assert.equal((await run(['--format', 'json', ...args])).stdout, expected.stdout);
  assert.equal((await run(['--format=json', ...args])).stdout, expected.stdout);
  assert.deepEqual(await run([...args, '--format', 'text']), await run(args));
  assert.deepEqual(await run([...args, '--format=text']), await run(args));
  const wrong = await run([...args, '--format', 'yaml']);
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /--format には json か text/);
  const cases: [string[], string | null][] = [
    [['--format', 'json', '--format', 'json', ...args], 'validate'],
    [['inspect', 'examples/aws.infra', '--chapter', '--format', 'json'], 'inspect'],
    [['preview', 'examples/aws.infra', '--format', 'json'], 'preview'],
    [[...args, '--format', '--format', 'json'], 'validate'],
    [[...args, '--format=', '--format=json'], 'validate'],
    [['inspect', 'examples/aws.infra', '--chapter', '--format=json'], 'inspect'],
    [['inspect', 'examples/agreement-order.infra', '--attack=true', '--format=json'], 'inspect'],
    [['help', '--format', 'json'], 'help'],
    [['--help', '--format', 'json'], '--help'],
    [['unknown', '--format', 'json'], null],
    [['--format', 'json'], null],
  ];
  await Promise.all(
    cases.map(async ([bad, command]) => {
      const result = await run(bad);
      assert.equal(result.status, 1);
      assert.equal(result.stderr, '');
      assert.equal(read(result.stdout).command, command);
    }),
  );
});

test('絶対パスは、作業フォルダーの中なら相対パス、外ならファイル名だけにする', () => {
  assert.equal(shownPath('../design/a.infra'), '../design/a.infra');
  assert.equal(shownPath(resolve('examples/aws.infra')), join('examples', 'aws.infra'));
  assert.equal(shownPath(join(dirname(resolve('.')), 'outside', 'a.infra')), 'a.infra');
});

test('Schema は、状態の数・kind と status の組・kind ごとの欄が欠けた結果を通さない', async () => {
  const outputs: Record<string, Output> = {};
  const commands: Record<string, string[]> = {
    attack: ['inspect', 'examples/agreement-attack-open.infra', '--attack', 'true'],
    compare: [
      'compare',
      'tests/fixtures/agreement-plans.infra',
      '--chapter',
      'before',
      '--with-chapter',
      'after',
    ],
    error: ['validate', 'none.infra'],
  };
  for (const [name, args] of Object.entries(commands))
    outputs[name] = read((await run([...args, '--format', 'json'])).stdout);
  const kind = (output: Output, name: string) => output.items.find((i) => i.kind === name)!;
  const breaks: [string, (output: Output) => void][] = [
    ['compare', (o) => delete o.summary.counts.worse],
    ['compare', (o) => (kind(o, 'change').status = 'worse')],
    ['compare', (o) => (kind(o, 'check').status = 'added')],
    ['compare', (o) => (kind(o, 'change').counted = true)],
    ['compare', (o) => delete kind(o, 'check').details!.before],
    ['compare', (o) => delete kind(o, 'stop').details],
    ['compare', (o) => (kind(o, 'change').details = { type: 'step' })],
    ['attack', (o) => delete byId(o, 'attack:submit:store').details!.route],
    ['attack', (o) => delete byId(o, 'attack:submit:store').details!.target],
    ['error', (o) => (o.summary.counts = {})],
    ['error', (o) => delete o.items[0].code],
  ];
  // 状態の数が後から足されても、今の Schema で読める。
  const added = structuredClone(outputs.compare);
  added.summary.counts.later = 0;
  assert.ok(validate(added));
  for (const [name, change] of breaks) {
    const output = structuredClone(outputs[name]);
    change(output);
    assert.equal(validate(output), false, `${name}: ${change}`);
  }
});
