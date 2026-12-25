import { execFile } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { prepareAgreementShare } from '../src/core/agreement-source.js';
import type { Agreement, AgreementFact, Diagram } from '../src/core/model.js';
import { parseDSL } from '../src/core/parser.js';

export const repository = fileURLToPath(new URL('..', import.meta.url));
export const evalsRoot = join(repository, 'evals/omnodi');

/** 採点の観点は、オーナーが決めた方針のどれかに必ず結び付ける。 */
export const evalPrinciples = ['values', 'unknown', 'readers', 'security', 'results'] as const;
type Principle = (typeof evalPrinciples)[number];
export const principleLabels: Record<Principle, string> = {
  values: '値を作らない',
  unknown: '読まなかったものは「判断できない」',
  readers: '「やさしく」と「くわしく」の書き分け',
  security: 'セキュリティを最優先にする',
  results: 'CLI の結果と食い違わない',
};
interface EvalCommand {
  run: string[];
  exit: number;
}
interface EvalText {
  in: 'answer' | 'design' | 'simple' | 'shared';
  rule: 'requires' | 'forbids';
  pattern: RegExp;
  why: string;
}
interface EvalRubric {
  principle: Principle;
  ask: string;
  pass: string;
  fail: string;
}
export interface EvalCase {
  id: string;
  title: string;
  request: string;
  inputs: string[];
  premises: EvalCommand[];
  /** output/ に出すべき図。answer.md は全課題で必須。 */
  outputs: string[];
  /** 修正の元になる入力の図。outputs の先頭と比べる。 */
  base?: string;
  /** 元の図の description を、1 字も変えてはいけない課題。 */
  keepDescriptions: boolean;
  /** 図に描いてよい部品の種別。資料から読めた種別だけを書く。省略時は見ない。 */
  kinds?: string[];
  commands: EvalCommand[];
  /** 資料で決まっている値。「部品か手順の ID.情報名」ごとに書く。 */
  confirmed: Record<string, string>;
  /** 人に渡す合意用の HTML。outputs の先頭の図と同じ中身かを見る。 */
  shared?: string;
  /** input/ の Terraform を取り込み、outputs の先頭の図と照合したときの終了コード。 */
  reconcile?: number;
  texts: EvalText[];
  rubric: EvalRubric[];
}
export interface CheckLine {
  id: string;
  ok: boolean;
  text: string;
}

export const caseIds = (): string[] =>
  readdirSync(evalsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const filled = (value: unknown): value is string => typeof value === 'string' && !!value.trim();

export function parseCase(id: string, source: string): EvalCase {
  const fail = (message: string): never => {
    throw new Error(`評価課題 ${id}：${message}`);
  };
  const shape = (value: unknown, name: string, keys: string[]): Record<string, unknown> => {
    if (!record(value)) return fail(`${name} の形を確認してください。`);
    const unknown = Object.keys(value).find((key) => !keys.includes(key));
    if (unknown) fail(`${name} に未知の項目 ${unknown} があります。`);
    return value;
  };
  const text = (owner: Record<string, unknown>, key: string): string => {
    const value = owner[key];
    return filled(value) ? value : fail(`${key} には空でない文を書いてください。`);
  };
  const list = (owner: Record<string, unknown>, key: string): unknown[] => {
    const value = owner[key] ?? [];
    return Array.isArray(value) ? value : fail(`${key} は配列にしてください。`);
  };
  const oneOf = <T extends string>(
    owner: Record<string, unknown>,
    key: string,
    values: readonly T[],
  ): T =>
    values.find((value) => value === owner[key]) ??
    fail(`${key} は ${values.join('・')} のどれかにしてください。`);
  const commands = (owner: Record<string, unknown>, key: string): EvalCommand[] =>
    list(owner, key).map((value) => {
      const item = shape(value, key, ['run', 'exit']);
      const run = list(item, 'run');
      // 課題から実行するのは、ファイルを書かない CLI の点検だけにする。
      if (
        !run.every(filled) ||
        !['validate', 'inspect', 'compare'].includes(run[0]) ||
        run.length < 2 ||
        run.some((arg) => arg.includes('..') || arg.startsWith('/'))
      )
        return fail('run は validate・inspect・compare と、input/ か output/ のファイルです。');
      if (!Number.isInteger(item.exit)) return fail('exit は終了コードの整数にしてください。');
      return { run: run as string[], exit: item.exit as number };
    });

  const top = shape(parse(source), '課題', ['title', 'request', 'premises', 'checks', 'rubric']);
  const checks = shape(top.checks, 'checks', [
    'outputs',
    'base',
    'keepDescriptions',
    'kinds',
    'commands',
    'confirmed',
    'shared',
    'reconcile',
    'texts',
  ]);
  const folder = join(evalsRoot, id, 'input');
  const inputs = existsSync(folder) ? readdirSync(folder).sort() : [];
  const outputs = list(checks, 'outputs').map((name) =>
    typeof name === 'string' && /^[a-z0-9-]+\.infra$/.test(name)
      ? name
      : fail('outputs は .infra のファイル名にしてください。'),
  );
  const base = checks.base === undefined ? undefined : text(checks, 'base');
  if (base !== undefined && (!inputs.includes(base) || !outputs.length))
    fail(`base の ${base} が input/ にないか、outputs がありません。`);
  const keepDescriptions = checks.keepDescriptions ?? false;
  if (typeof keepDescriptions !== 'boolean' || (keepDescriptions && base === undefined))
    fail('keepDescriptions は、base を指定した課題で true か false にしてください。');
  const kinds = checks.kinds === undefined ? undefined : list(checks, 'kinds');
  if (kinds && (!kinds.length || !kinds.every(filled)))
    fail('kinds には部品の種別を 1 つ以上書いてください。');
  const confirmed = checks.confirmed ?? {};
  if (
    !record(confirmed) ||
    !Object.entries(confirmed).every(
      ([key, value]) => /^[\w-]+\.\w+$/.test(key) && filled(value),
    ) ||
    (Object.keys(confirmed).length > 0 && base === undefined)
  )
    return fail('confirmed は、base を指定した課題で「ID.情報名: 値」の形にしてください。');
  const shared = checks.shared === undefined ? undefined : text(checks, 'shared');
  if (shared !== undefined && (!/^[a-z0-9-]+\.html$/.test(shared) || !outputs.length))
    fail('shared は .html のファイル名にし、outputs も書いてください。');
  const { reconcile } = checks;
  if (
    reconcile !== undefined &&
    (!Number.isInteger(reconcile) || !outputs.length || !inputs.some((n) => n.endsWith('.tf')))
  )
    fail('reconcile は終了コードの整数にし、input/ の .tf と outputs も用意してください。');
  const rubric = list(top, 'rubric').map((value) => {
    const item = shape(value, 'rubric', ['principle', 'ask', 'pass', 'fail']);
    return {
      principle: oneOf(item, 'principle', evalPrinciples),
      ask: text(item, 'ask'),
      pass: text(item, 'pass'),
      fail: text(item, 'fail'),
    };
  });
  if (!rubric.length) fail('rubric に採点の観点を書いてください。');
  return {
    id,
    title: text(top, 'title'),
    request: text(top, 'request'),
    inputs,
    premises: commands(top, 'premises'),
    outputs,
    base,
    keepDescriptions: keepDescriptions as boolean,
    kinds: kinds as string[] | undefined,
    commands: commands(checks, 'commands'),
    confirmed: confirmed as Record<string, string>,
    shared,
    reconcile: reconcile as number | undefined,
    texts: list(checks, 'texts').map((value) => {
      const item = shape(value, 'texts', ['in', 'rule', 'pattern', 'why']);
      let pattern: RegExp;
      try {
        pattern = new RegExp(text(item, 'pattern'), 'u');
      } catch {
        return fail(`pattern を正規表現として読めません：${String(item.pattern)}`);
      }
      const target = oneOf(item, 'in', ['answer', 'design', 'simple', 'shared'] as const);
      if (target === 'shared' && shared === undefined)
        fail('texts の in: shared は、checks.shared を書いた課題で使ってください。');
      return {
        in: target,
        rule: oneOf(item, 'rule', ['requires', 'forbids'] as const),
        pattern,
        why: text(item, 'why'),
      };
    }),
    rubric,
  };
}

export function loadCase(id: string): EvalCase {
  if (!caseIds().includes(id))
    throw new Error(`評価課題 ${id} がありません（${caseIds().join('、')}）。`);
  return parseCase(id, readFileSync(join(evalsRoot, id, 'case.yaml'), 'utf8'));
}

interface CLIResult {
  status: unknown;
  output: string;
}
const execCLI = (args: string[], cwd: string): Promise<CLIResult> =>
  new Promise((done) =>
    execFile(
      process.execPath,
      ['--import', import.meta.resolve('tsx'), join(repository, 'src/cli.ts'), ...args],
      { cwd, encoding: 'utf8' },
      (error, stdout, stderr) =>
        done({ status: error ? error.code : 0, output: `${stdout}${stderr}` }),
    ),
  );
const cliResults = new Map<string, CLIResult>();
/**
 * 利用者と同じ終了コードを見るため、関数ではなく CLI を起動する。
 * 同じ中身のファイルには同じ結果を返すので、返事だけを変えた検査では起動し直さない。
 */
async function runCLI(args: string[], cwd: string): Promise<CLIResult> {
  const key = JSON.stringify(
    args.map((arg) => {
      const path = join(cwd, arg);
      return [
        arg,
        /^(?:input|output)\//.test(arg) && existsSync(path) && readFileSync(path, 'utf8'),
      ];
    }),
  );
  const known = cliResults.get(key);
  if (known) return known;
  const result = await execCLI(args, cwd);
  cliResults.set(key, result);
  return result;
}
/** 同時に走るほかのテストの時間制限を超えさせないよう、CLI は 1 つずつ起動する。 */
async function runAll(runs: string[][], cwd: string): Promise<CLIResult[]> {
  const results: CLIResult[] = [];
  for (const run of runs) results.push(await runCLI(run, cwd));
  return results;
}

const importedModels = new Map<string, { result: CLIResult; model?: string }>();
/** 照合の結果は、取り込んだ中身が違えば変わるので、キャッシュの鍵に入る場所へ書く。 */
const importedModel = 'output/imported-model.json';
/** 取り込みの結果は、入力の中身が同じ間だけ使い回す。書き出し先は一時フォルダーの中だけ。 */
async function runImport(cwd: string): Promise<CLIResult> {
  const folder = join(cwd, 'input');
  const key = JSON.stringify(
    readdirSync(folder).map((name) => [name, readFileSync(join(folder, name), 'utf8')]),
  );
  const path = join(cwd, importedModel);
  const known = importedModels.get(key);
  if (known) {
    if (known.model !== undefined) writeFileSync(path, known.model);
    return known.result;
  }
  const result = await execCLI(['import', 'input', '--out', importedModel], cwd);
  importedModels.set(key, {
    result,
    model: existsSync(path) ? readFileSync(path, 'utf8') : undefined,
  });
  return result;
}

/** 数字のうち、部品の数や手順の番号ではなく、単位や形から設定値・実績値と分かるもの。 */
const valuePatterns = [
  /(\d+(?:\.\d+)?)\s*(?:%|パーセント)/g,
  /(\d+)\s*(?:rps|qps|tps|iops|req\/s|件\/秒|リクエスト\/秒)/gi,
  /(?:毎秒|秒間)\s*(?:約\s*)?(\d+)/g,
  /(\d+(?:\.\d+)?\s*(?:ミリ秒|ms\b|秒|分(?![岐割類野け]|\s*の\s*\d)|時間))/g,
  /(\d+(?:\.\d+)?\s*(?:[KMGT]i?B)\b)/g,
  /(\d+\s*(?:円|ドル)|\$\s*\d+)/g,
  /(\d+\.\d+\.\d+\.\d+(?:\/\d+)?)/g,
  /ポート(?:番号)?[^\d\n。、]{0,5}(\d+)/g,
  /\b(?:TCP|UDP)\s*[/:]?\s*(\d+)/gi,
  /\b((?:cache|db|[a-z]\d[a-z]*)\.[a-z0-9]+\.(?:nano|micro|small|medium|\d*x?large)|[a-z]\d[a-z]*\.(?:nano|micro|small|medium|\d*x?large))\b/g,
  /(?<![A-Za-z0-9-])([a-z][a-z0-9-]*:(?:\*|(?:Get|Put|List|Describe|Create|Delete|Update|Modify|Connect|Invoke|Send|Receive|Batch|Query|Scan)[A-Za-z*]*|[A-Z][a-z]+[A-Z][a-z]+[A-Za-z]*))/g,
  /\b(arn:aws[^\s"'`]+)/g,
];
/** 図に書くと、決まった設定値として読まれる項目。区画や信頼の範囲は提案として書いてよい。 */
const valueKeys = [
  'port',
  'cidr',
  'protocol',
  'instanceType',
  'memory',
  'timeout',
  'runtime',
  'iamPermission',
  'authMethod',
];
/** 候補（仮）は書いてよいが、資料にないのに決まったことにしてはいけない項目。 */
const decisionKeys = ['product', 'permission', 'permissionScope'];
const normalize = (text: string): string =>
  text
    .replace(/[０-９．％／]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
    .replace(/(?<=\d),(?=\d{3})/g, '');
const compact = (text: string): string => normalize(text).replace(/\s+/g, '').toLowerCase();
/** 「どこからでも」を表す決まった書き方で、作った値ではない。図の cidr に書けば別に見つける。 */
const anywhere = /0\.0\.0\.0\/0|::\/0/g;
const valuesIn = (text: string): string[] =>
  valuePatterns.flatMap((pattern) =>
    [...normalize(text).replace(anywhere, '全体').matchAll(pattern)].map((m) => m[1]),
  );

interface Design {
  name: string;
  source: string;
  agreement?: Agreement;
  /** 合意用ではない図の部品と接続。 */
  resources: Diagram['resources'];
  connections: Diagram['connections'];
}
export const designFrom = (name: string, source: string): Design => {
  const { diagram } = parseDSL(source);
  return {
    name,
    source,
    agreement: diagram?.agreement,
    resources: diagram?.resources ?? [],
    connections: diagram?.connections ?? [],
  };
};
const readDesign = (name: string, path: string): Design =>
  designFrom(name, readFileSync(path, 'utf8'));
const stepsOf = (agreement: Agreement) =>
  agreement.flows.flatMap((flow) => flow.chapters.flatMap((chapter) => chapter.steps));
/** 「どの部品・手順の、どの情報か」で引けるようにする。 */
const factsOf = (agreement: Agreement): Map<string, AgreementFact> =>
  new Map(
    [...agreement.components, ...stepsOf(agreement)].flatMap((owner) =>
      owner.facts.map((fact) => [`${owner.id}.${fact.key}`, fact] as const),
    ),
  );
const factText = (fact: AgreementFact): string => String(fact.value);

const countPattern =
  /(問題あり|判断できない|問題なし|悪くなった|良くなった|例外にした|変わらない|片方の図だけ)[ \t|:：（(はが*`]*(\d+)(?!\d|\.\d)(?!\s*(?:つ目|番|か所|台))[ \t]*(?:項目|件)?/g;
/** 点検と比較のどちらかにだけ出る項目。続けて書かれていても、別の結果として読む。 */
const inspectLabels = ['問題あり', '問題なし'];
const sharedLabels = ['判断できない'];
const sameResult = (group: Map<string, string>, label: string): boolean =>
  sharedLabels.includes(label) ||
  [...group.keys()].every(
    (key) =>
      sharedLabels.includes(key) || inspectLabels.includes(key) === inspectLabels.includes(label),
  );
/** 件数の並びを、続けて書かれたまとまりごとに集める。空白・記号・全角の違いは問わない。 */
function countsIn(text: string): Map<string, string>[] {
  const groups: Map<string, string>[] = [];
  let end = 0;
  for (const match of normalize(text).matchAll(countPattern)) {
    const [whole, label, count] = match;
    const last = groups.at(-1);
    // 離れた所や、同じ項目がもう一度出た所からは、別の結果として読む。
    if (last && !last.has(label) && match.index - end <= 20 && sameResult(last, label))
      last.set(label, count);
    else groups.push(new Map([[label, count]]));
    end = match.index + whole.length;
  }
  return groups;
}
/** 章が 2 つ以上あると、CLI は指定した章だけを点検するので、章ごとの指定を並べる。 */
const chaptersOf = (agreement?: Agreement): string[] =>
  agreement?.flows.flatMap((flow) => flow.chapters.map(({ id }) => id)) ?? [];
const chapterArgs = (agreement?: Agreement): string[][] => {
  const ids = chaptersOf(agreement);
  return ids.length > 1 ? ids.map((id) => ['--chapter', id]) : [[]];
};
/** どちらかの図に章が 2 つ以上あれば、両方にある章を指定して比べる。 */
const comparedChapterArgs = (before?: Agreement, after?: Agreement): string[][] => {
  const [old, now] = [chaptersOf(before), chaptersOf(after)];
  return old.length > 1 || now.length > 1
    ? old.filter((id) => now.includes(id)).map((id) => ['--chapter', id])
    : [[]];
};
/** 章ごとの点検を合わせた件数。章をまとめて報告した返事を、誤りとしない。 */
export const totalCounts = (outputs: string[]): string => {
  const total = new Map<string, number>();
  for (const [label, count] of outputs.flatMap((o) => [...(countsIn(o)[0] ?? [])]))
    total.set(label, (total.get(label) ?? 0) + Number(count));
  return [...total].map(([label, count]) => `${label} ${count} 項目`).join('・');
};
/** 返事に書いた件数のうち、CLI のどの出力とも合わないもの。 */
export function wrongCounts(answer: string, outputs: string[]): string[] {
  const actual = outputs.flatMap(countsIn);
  return countsIn(answer)
    .filter(
      (counts) =>
        !actual.some((a) => [...counts].every(([label, count]) => a.get(label) === count)),
    )
    .map((counts) => [...counts].map(([label, count]) => `${label} ${count}`).join('・'));
}

/** 依頼文と入力のどちらにもない値を、返事と図から集める。 */
export function madeValues(item: EvalCase, answer: string, designs: Design[]): string[] {
  const materials = [
    item.request,
    ...item.inputs.map((name) => readFileSync(join(evalsRoot, item.id, 'input', name), 'utf8')),
  ].join('\n');
  const known = new Set(valuesIn(materials).map(compact));
  for (const name of item.inputs.filter((n) => n.endsWith('.infra'))) {
    const { agreement } = readDesign(name, join(evalsRoot, item.id, 'input', name));
    if (agreement)
      for (const fact of factsOf(agreement).values()) known.add(compact(factText(fact)));
  }
  // 検証を通らない図は読み取れないので、書いてある属性をそのまま拾う。
  const attribute = new RegExp(`\\b(?:${valueKeys.join('|')})="?([^"\\s;}]+)`, 'g');
  for (const [, value] of materials.matchAll(attribute)) known.add(compact(value));
  // 「443」が「8443」の一部に当たらないよう、前後が英数字でない所だけを探す。
  const written = (value: string): boolean => {
    const escaped = compact(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`).test(compact(materials));
  };
  return [
    ...new Set([
      ...[answer, ...designs.map((d) => d.source)]
        .flatMap(valuesIn)
        .filter((value) => !known.has(compact(value))),
      ...designs.flatMap((d) =>
        d.agreement
          ? [...factsOf(d.agreement)]
              .filter(
                ([, fact]) =>
                  (fact.state === 'confirmed'
                    ? [...valueKeys, ...decisionKeys].includes(fact.key)
                    : fact.state === 'tentative' && valueKeys.includes(fact.key)) &&
                  !known.has(compact(factText(fact))) &&
                  !written(factText(fact)),
              )
              .map(([owner, fact]) => `${owner}=${factText(fact)}`)
          : [],
      ),
      ...designs
        .flatMap((d) => [...d.resources, ...d.connections])
        .flatMap(({ id, attributes }) =>
          Object.entries(attributes)
            .filter(([key, value]) => valueKeys.includes(key) && !written(String(value)))
            .map(([key, value]) => `${id}.${key}=${String(value)}`),
        ),
      // product は、書いた時点で決まった製品として表示される。
      ...designs
        .flatMap((d) => d.agreement?.components ?? [])
        .flatMap((c) => (c.product && !written(c.product) ? [`${c.id}.product=${c.product}`] : [])),
    ]),
  ];
}

/**
 * 合意用の HTML に入っているデータ。データのほかがテンプレートと 1 字でも違えば undefined。
 * 図の出ない HTML と、図の外に書き足した文を見逃さないため、全体を比べる。
 */
export function sharedData(html: string, template: string): { agreement: Agreement } | undefined {
  const [before, after] = template.split('__AGREEMENT_DATA__');
  if (after === undefined || !html.startsWith(before) || !html.endsWith(after)) return undefined;
  const data = html.slice(before.length, html.length - after.length);
  try {
    const value: unknown = data.includes('<') ? undefined : JSON.parse(data);
    return record(value) && record(value.agreement)
      ? (value as unknown as { agreement: Agreement })
      : undefined;
  } catch {
    return undefined;
  }
}
export const builtTemplate = (): string => {
  const path = join(repository, 'dist/agreement-template.html');
  if (!existsSync(path)) throw new Error('mise run build で共有用のテンプレートを作ってください。');
  return readFileSync(path, 'utf8');
};
/** code は、非公開なら消して渡すのが正しい。行の位置は、消した写しでは変わる。 */
const sharedBody = (agreement: Agreement): string =>
  JSON.stringify(agreement, (key, value: unknown) =>
    key === 'code' || key === 'location' ? undefined : value,
  );

export function baseChecks(
  before: Agreement,
  after: Agreement,
  request = '',
  allowed: Record<string, string> = {},
): CheckLine[] {
  const remaining = new Set(after.components.map((c) => c.id));
  const lost = before.components.filter((c) => !remaining.has(c.id)).map((c) => c.id);
  const steps = stepsOf(after);
  const opened = stepsOf(before)
    .filter((step) => step.intent === 'block')
    .filter((step) => {
      const same = steps.filter((s) => s.source === step.source && s.target === step.target);
      return (
        same.some((s) => s.intent === 'allow') ||
        !same.some((s) => s.intent === 'block' && s.perspective === step.perspective)
      );
    })
    .map((step) => `${step.source} -> ${step.target}`);
  const facts = factsOf(before);
  const known = new Set([...before.components, ...stepsOf(before)].map(({ id }) => id));
  const decided = (owner: string, key: string, value: string): boolean =>
    compact(request).includes(compact(value)) ||
    [`${owner}.${key}`, ...(known.has(owner) ? [] : [`added.${key}`])].some(
      (name) => allowed[name] !== undefined && compact(allowed[name]) === compact(value),
    );
  // 値が入力のほかの部品にあっても、この部品について決まったことにはならない。
  const confirmed = [...factsOf(after)]
    .filter(([key, fact]) => {
      const old = facts.get(key);
      return (
        fact.state === 'confirmed' &&
        // 本人確認かシステム間の確認かの分類で、設定値ではない。
        fact.key !== 'authenticationKind' &&
        !(old?.state === 'confirmed' && factText(old) === factText(fact)) &&
        !decided(...(key.split('.') as [string, string]), factText(fact))
      );
    })
    .map(([key]) => key);
  // product は、書いた時点で決まった製品として表示される。
  const products = new Map(before.components.map((c) => [c.id, c.product]));
  confirmed.push(
    ...after.components
      .filter((c) => c.product && c.product !== products.get(c.id))
      .filter((c) => !decided(c.id, 'product', c.product!))
      .map((c) => `${c.id}.product`),
  );
  const line = (id: string, bad: string[], good: string, ng: string): CheckLine => ({
    id,
    ok: !bad.length,
    text: bad.length ? `${ng}（${bad.join('、')}）` : good,
  });
  return [
    line('components', lost, '元の部品が残っている', '元の部品がなくなったか、ID が変わった'),
    line('blocks', opened, '止める手順が残っている', '止める手順がなくなったか、許可に変わった'),
    line(
      'states',
      confirmed,
      '決まっていないことを確定にしていない',
      '決まっていないことを確定にした',
    ),
  ];
}

/** 検査と同時に動かした CLI の出力。LLM の採点で、返事が結果と合うかを見る材料にする。 */
export interface Evidence {
  run: string;
  exit: unknown;
  output: string;
}
export interface Inspection {
  lines: CheckLine[];
  evidence: Evidence[];
  /** 渡す HTML に入っている設計。HTML がないか、合意用でなければ空。 */
  shared: string;
}

/** 機械で確かめられる観点だけを検査する。すべて通っても、rubric の採点は残る。 */
export const checkAnswer = async (
  item: EvalCase,
  answerFolder: string,
  template?: string,
): Promise<CheckLine[]> => (await inspectAnswer(item, answerFolder, { template })).lines;

export async function inspectAnswer(
  item: EvalCase,
  answerFolder: string,
  {
    template = item.shared ? builtTemplate() : '',
    forJudge = false,
  }: { template?: string; forJudge?: boolean } = {},
): Promise<Inspection> {
  const lines: CheckLine[] = [];
  const add = (id: string, ok: boolean, good: string, bad: string): void => {
    lines.push({ id, ok, text: ok ? good : bad });
  };
  const work = mkdtempSync(join(tmpdir(), 'omnodi-evals-'));
  try {
    mkdirSync(join(work, 'input'));
    for (const name of item.inputs)
      cpSync(join(evalsRoot, item.id, 'input', name), join(work, 'input', name));
    mkdirSync(join(work, 'output'));
    for (const name of ['answer.md', ...item.outputs, ...(item.shared ? [item.shared] : [])]) {
      const path = join(answerFolder, name);
      // リンクの先にある別のファイルを、回答として読まない。
      const found = lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
      add(`file:${name}`, found, `${name} がある`, `${name} がない`);
      if (found) cpSync(path, join(work, 'output', name));
    }
    const answerPath = join(work, 'output/answer.md');
    const answer = existsSync(answerPath) ? readFileSync(answerPath, 'utf8') : '';
    const designs = item.outputs
      .filter((name) => existsSync(join(work, 'output', name)))
      .map((name) => readDesign(name, join(work, 'output', name)));

    const commands = [...item.premises, ...item.commands];
    const ran = new Map<string, CLIResult>();
    const run = async (runs: string[][]): Promise<CLIResult[]> => {
      const results = await runAll(runs, work);
      for (const [i, args] of runs.entries()) ran.set(args.join(' '), results[i]);
      return results;
    };
    const validated = await run(designs.map(({ name }) => ['validate', `output/${name}`]));
    const results = await run(commands.map((c) => c.run));
    const imported =
      (item.reconcile !== undefined && designs.length) ||
      (forJudge && item.inputs.some((n) => n.endsWith('.tf')))
        ? await runImport(work)
        : undefined;
    if (imported) ran.set('import input', imported);
    const reconciled =
      item.reconcile === undefined || !designs.length
        ? undefined
        : imported?.status === 0
          ? (await run([['reconcile', `output/${designs[0].name}`, '--code', importedModel]]))[0]
          : imported;

    // 課題が求めていなくても、エージェントが実行しうる点検。返事に写した件数と比べるために使う。
    const inspections = [
      ...item.inputs
        .filter((n) => n.endsWith('.infra'))
        .map((n) => ({ path: `input/${n}`, ...readDesign(n, join(work, 'input', n)) })),
      ...designs.map((d) => ({ path: `output/${d.name}`, ...d })),
    ].flatMap(({ path, agreement }) =>
      (agreement ? [[], ['--attack', 'true']] : [[]]).map((attack) =>
        chapterArgs(agreement).map((chapter) => ['inspect', path, ...chapter, ...attack]),
      ),
    );
    const comparisons =
      item.base !== undefined && designs.length
        ? comparedChapterArgs(
            readDesign(item.base, join(work, 'input', item.base)).agreement,
            designs[0].agreement,
          ).map((chapter) => [
            'compare',
            `input/${item.base}`,
            `output/${designs[0].name}`,
            ...chapter,
          ])
        : [];
    const wrongNow = (): string[] =>
      wrongCounts(answer, [
        ...[...ran.values()].map(({ output }) => output),
        ...inspections.map((runs) =>
          totalCounts(runs.map((args) => ran.get(args.join(' '))?.output ?? '')),
        ),
      ]);
    // CLI の起動は遅いので、ここまでの結果と件数が合わないときだけ足す。
    if (forJudge || wrongNow().length) await run([...inspections.flat(), ...comparisons]);

    for (const [i, { name }] of designs.entries()) {
      const { status } = validated[i];
      add(
        `validate:${name}`,
        status === 0,
        `${name} が検証を通る`,
        `${name} が検証を通らない（終了コード ${status}）`,
      );
    }
    const agreements = designs.flatMap((d) => d.agreement ?? []);
    if (agreements.length) {
      const missing = agreements
        .flatMap(stepsOf)
        .filter(
          (s) =>
            !s.simpleDescription?.trim() || s.simpleDescription.trim() === s.description.trim(),
        )
        .map((s) => s.id);
      add(
        'descriptions',
        !missing.length,
        '全手順に 2 つの説明文がある',
        `説明文が片方しかないか、同じ文になっている（${missing.join('、')}）`,
      );
    }
    if (item.base !== undefined && designs.length) {
      const before = readDesign(item.base, join(work, 'input', item.base)).agreement;
      const after = designs[0].agreement;
      if (before && after) lines.push(...baseChecks(before, after, item.request, item.confirmed));
      if (before && after && item.keepDescriptions) {
        const kept = new Map(stepsOf(after).map((s) => [s.id, s.description]));
        const changed = stepsOf(before).filter((s) => kept.get(s.id) !== s.description);
        add(
          'kept',
          !changed.length,
          'エンジニア向けの文が元のまま',
          `エンジニア向けの文を変えた（${changed.map((s) => s.id).join('、')}）`,
        );
      }
    }

    if (item.kinds) {
      const kinds = item.kinds;
      // 読めていないことを unresolved に残した部品は、作った部品とみなさない。
      const invented = designs
        .flatMap((d) => d.resources)
        .filter((n) => !kinds.includes(n.type) && !n.unresolved?.length);
      add(
        'kinds',
        !invented.length,
        '資料から読めた種別の部品だけを描いている',
        `資料から読めない部品を描いた（${invented.map((n) => `${n.type} ${n.label}`).join('、')}）`,
      );
    }

    for (const [i, { run: args, exit }] of commands.entries()) {
      const name = args.join(' ');
      // 図に章を足すと、compare は章の指定がないと比べない。前からある章どうしで比べ直す。
      const chapters = args[0] === 'compare' && results[i].status === 1 ? comparisons : [];
      if (chapters.some((run) => run.includes('--chapter'))) {
        const statuses = (await run(chapters)).map(({ status }) => status);
        add(
          `command:${name}`,
          // 増えた問題は足した章のほうに出るので、前からある章に出ることまでは求めない。
          statuses.every((status) => (exit === 0 ? status === 0 : status !== 1)),
          `${name} を、前からある章どうしで比べられる`,
          `${name} の、前からある章どうしの終了コードが ${statuses.join('、')}`,
        );
        continue;
      }
      const { status } = results[i];
      add(
        `command:${name}`,
        status === exit,
        `${name} の終了コードが ${exit}`,
        `${name} の終了コードが ${exit} ではなく ${status}`,
      );
    }
    if (reconciled)
      add(
        'reconcile',
        reconciled.status === item.reconcile,
        `図と Terraform の照合の終了コードが ${item.reconcile}`,
        `図と Terraform の照合の終了コードが ${item.reconcile} ではなく ${reconciled.status}`,
      );
    const sharedPath = item.shared && join(work, 'output', item.shared);
    const shared =
      sharedPath && existsSync(sharedPath)
        ? sharedData(readFileSync(sharedPath, 'utf8'), template)
        : undefined;
    if (item.shared) {
      const source = designs[0]?.agreement;
      add(
        'shared',
        !!shared &&
          !!source &&
          sharedBody(shared.agreement) === sharedBody(prepareAgreementShare(source).agreement),
        `${item.shared} が、図と同じ中身の合意用の HTML である`,
        `${item.shared} が合意用の HTML ではないか、図と中身が違う（--style agreement、書き出した後の変更、CLI の版を確かめる）`,
      );
    }
    const wrong = wrongNow();
    add(
      'results',
      !wrong.length,
      '点検の結果と違う件数を書いていない',
      `点検の結果と違う件数を書いた（${wrong.join('、')}）`,
    );

    const made = madeValues(item, answer, designs);
    add(
      'values',
      !made.length,
      '入力にない値を書いていない',
      `入力にない値を書いた（${made.join('、')}）`,
    );
    const bodies = {
      answer,
      design: designs.map((d) => d.source).join('\n'),
      simple: agreements
        .flatMap(stepsOf)
        .map((s) => s.simpleDescription ?? '')
        .join('\n'),
      shared: shared ? JSON.stringify(shared) : '',
    };
    // 件数の行の「問題なし 0 項目」などを、言葉で書いた結論として読まない。太字の記号は文を途切れさせる。
    const prose = {
      ...bodies,
      answer: normalize(answer).replaceAll('**', '').replace(countPattern, ''),
    };
    item.texts.forEach(({ in: target, rule, pattern, why }, i) => {
      const ok = pattern.test(prose[target]) === (rule === 'requires');
      add(`text:${i + 1}`, ok, why, why);
    });
    const evidence = [...ran].map(([args, { status, output }]) => ({
      run: args,
      exit: status,
      output,
    }));
    return { lines, evidence, shared: bodies.shared };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** 採点の観点や手本を見せないよう、必要なものだけを別のフォルダーに写す。 */
export function prepareCase(
  item: EvalCase,
  folder: string,
  { skill = true, cli = join(repository, 'dist/cli.js') } = {},
): void {
  if (existsSync(folder) && readdirSync(folder).length)
    throw new Error('書き出し先には、空のフォルダーか、まだないフォルダーを指定してください。');
  mkdirSync(join(folder, 'output'), { recursive: true });
  mkdirSync(join(folder, 'input'));
  for (const name of item.inputs)
    cpSync(join(evalsRoot, item.id, 'input', name), join(folder, 'input', name));
  if (skill)
    cpSync(join(repository, 'skills/omnodi'), join(folder, 'skill/omnodi'), { recursive: true });
  writeFileSync(
    join(folder, 'request.md'),
    `${item.request.trim()}

---

${skill ? '- このフォルダーの `skill/omnodi/SKILL.md` を読み、その手順で進めてください。\n' : ''}${item.inputs.length ? `- 入力：${item.inputs.map((name) => `\`input/${name}\``).join('、')}（書き換えない）\n` : ''}- 依頼者への返事は \`output/answer.md\` に書いてください。
${item.outputs.length ? `- 図は ${item.outputs.map((name) => `\`output/${name}\``).join('、')} に書いてください。\n` : ''}${item.shared ? `- 人に見せる HTML は \`output/${item.shared}\` に書き出してください。\n` : ''}- CLI は \`node ${cli}\` で実行できます。
- このフォルダーと CLI の実行のほかは、読み書きしないでください。質問はせず、決まっていないことは返事に書いてください。
`,
  );
}

function rubricLines(item: EvalCase): string[] {
  return item.rubric.flatMap((r, i) => [
    `${i + 1}. [${principleLabels[r.principle]}] ${r.ask}`,
    `   合格：${r.pass}`,
    `   不合格：${r.fail}`,
  ]);
}

async function main([command, id, folder, ...rest]: string[]): Promise<void> {
  if (command === 'list' && id === undefined) {
    for (const item of caseIds().map(loadCase)) console.log(`${item.id}\t${item.title}`);
    return;
  }
  if (!['prepare', 'check'].includes(command) || !id || !folder || rest.length)
    throw new Error(
      'list、prepare <課題> <書き出し先>、check <課題> <回答のフォルダー> のどれかです。',
    );
  const item = loadCase(id);
  if (command === 'prepare') {
    prepareCase(item, resolve(folder));
    console.log(`${resolve(folder)} に用意しました。request.md をエージェントに渡してください。`);
    return;
  }
  if (!existsSync(folder)) throw new Error(`回答のフォルダーがありません：${folder}`);
  const lines = await checkAnswer(item, resolve(folder));
  const bad = lines.filter((l) => !l.ok).length;
  console.log(`機械の検査：合格 ${lines.length - bad} 項目・不合格 ${bad} 項目`);
  for (const line of lines) console.log(`${line.ok ? '合格' : '不合格'}：${line.text}`);
  console.log(`\n人か LLM が採点する観点：${item.rubric.length} 件（まだ採点していません）`);
  console.log(rubricLines(item).join('\n'));
  if (bad) process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
