import { homedir } from 'node:os';
import { basename, isAbsolute, relative, sep } from 'node:path';
import {
  changeLabels,
  compareChangeLine,
  compareItemLine,
  compareStatusLabels,
  comparisonExitCode,
  comparisonSummary,
  type CompareItem,
  type Comparison,
} from './core/comparison.js';
import {
  notReconciledLine,
  reconcileItemLine,
  reconcileStatusLabel,
  reconciliationExitCode,
  reconciliationSummaryLine,
  unlistedLabel,
  unlistedLine,
  type CodeInput,
  type Reconciliation,
} from './core/agreement-reconcile.js';
import {
  checkStatusLabels,
  inspectionExitCode,
  inspectionResultLine,
  inspectionScopeLine,
  inspectionSummaryLine,
  notInspectedLine,
  type InspectionReport,
} from './core/inspection.js';
import type { DiagnosticFix } from './core/diagnostic-fix.js';
import type { Diagnostic, Diagram, SourceLocation } from './core/model.js';
import type { ShareNotice } from './core/share-notice.js';
import type { CatalogDiagram, catalogNotices } from './dsl-catalog.js';
import {
  sourceCheckLine,
  sourceCheckScope,
  sourceCheckStatusLabels,
  sourceCheckSummary,
  type SourceCheckResult,
} from './source-check.js';
import { AgreementSVGUnavailableError } from './export-agreement.js';
import type { DiagnosticPlaces } from './terraform/index.js';

/** 欄を足すだけなら変えない。欄や状態を消す・意味を変えるときに増やす。 */
export const schemaVersion = 1;

/** 終了コードと同じ意味の、全コマンドで共通の結果。 */
const results = { 0: 'ok', 1: 'error', 2: 'found', 3: 'undetermined' } as const;
type ExitCode = keyof typeof results;

/** コマンドごとの、項目の状態。counts には 0 件の状態も出す。 */
const statuses = {
  validate: ['warning'],
  schema: [],
  inspect: ['fail', 'unknown', 'pass'],
  compare: ['worse', 'unknown', 'better', 'excepted', 'same', 'only'],
  reconcile: ['unlisted', 'missing', 'differ', 'unknown', 'same', 'present', 'outside'],
  'trace-check': ['matched', 'unverified'],
  import: ['warning'],
  dsl: [],
  html: ['notice'],
  svg: ['notice'],
  png: ['notice'],
  pdf: ['notice'],
} satisfies Record<string, string[]>;
export type JSONCommand = keyof typeof statuses;
export const jsonCommands = Object.keys(statuses) as JSONCommand[];
export const isJSONCommand = (command: string | undefined): command is JSONCommand =>
  command !== undefined && Object.hasOwn(statuses, command);

type OutputLocation = NonNullable<OutputItem['location']>;
type OutputFix = Omit<DiagnosticFix, 'location'> & { location?: OutputLocation };
export interface OutputItem {
  id: string;
  /** 項目の種類。同じ状態の名前でも、種類ごとに読み分ける。 */
  kind: string;
  status: string;
  statusLabel: string;
  label: string;
  /** 指定なしの出力と同じ 1 行。 */
  message: string;
  reasons: string[];
  components: string[];
  /** summary.counts に数えるか。 */
  counted: boolean;
  code?: string;
  /** 機械が読める直し方。DSL の誤りと、validate の注意に付く。 */
  fixes?: OutputFix[];
  location?: {
    /** input は渡されたファイル、repository は読み取ったリポジトリの中のファイル。 */
    base: 'input' | 'repository';
    file: string;
    line?: number;
    column?: number;
    endLine?: number;
  };
  details?: Record<string, unknown>;
}
export interface OutputReport {
  exitCode: ExitCode;
  resultLabel: string;
  scope: { inputs: string[]; lines: string[]; unread: string[] };
  summary: { lines: string[]; totals?: Record<string, number> };
  items: OutputItem[];
  outputs?: { format: string; file: string }[];
  details?: Record<string, unknown>;
}

/** 手元の絶対パスを結果に残さない。相対パスは、渡されたまま返す。 */
export function shownPath(path: string): string {
  if (!isAbsolute(path)) return path;
  const inside = relative(process.cwd(), path);
  return inside && inside.split(sep)[0] !== '..' && !isAbsolute(inside) ? inside : basename(path);
}

/** 手で直した入力などで同じ ID が並んでも、項目を取り違えないよう 2 つ目から番号を付ける。 */
function uniqueIds(items: OutputItem[]): OutputItem[] {
  const all = new Set(items.map((i) => i.id));
  const used = new Set<string>();
  // 同じ ID が多くても遅くならないよう、次の番号を覚えておく。
  const next = new Map<string, number>();
  return items.map((item) => {
    let id = item.id;
    while (used.has(id) || (id !== item.id && all.has(id))) {
      const n = next.get(item.id) ?? 2;
      next.set(item.id, n + 1);
      id = `${item.id}#${n}`;
    }
    used.add(id);
    return { ...item, id };
  });
}

export function formatReport(command: string | null, report: OutputReport): string {
  const { exitCode, resultLabel, scope, summary, items, outputs = [], details = {} } = report;
  const counts: Record<string, number> = Object.fromEntries(
    (exitCode === 1 ? ['error'] : statuses[command as JSONCommand]).map((s) => [s, 0]),
  );
  for (const item of items) if (item.counted) counts[item.status]++;
  const document = {
    schemaVersion,
    command,
    result: results[exitCode],
    resultLabel,
    exitCode,
    scope: { ...scope, inputs: scope.inputs.map(shownPath) },
    summary: { lines: summary.lines, counts, totals: summary.totals ?? {} },
    items: uniqueIds(items),
    outputs: outputs.map((o) => ({ ...o, file: shownPath(o.file) })),
    details,
  };
  const text = JSON.stringify(document, null, 2);
  // 一覧は長いので、短い配列と項目を 1 行にまとめる。文字列の中に改行は残らない。
  const shown =
    command === 'schema'
      ? text.replace(/[[{]\n[^[\]{}]*[\]}]/g, (part) => part.replace(/\n\s*/g, ' '))
      : text;
  // JSON.stringify が残す制御文字と行区切りも、端末やログにそのまま出さない。
  return shown.replace(
    /[\u007f-\u009f\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

const inputLocation = (file: string, { line, column }: SourceLocation): OutputLocation => ({
  base: 'input',
  file: shownPath(file),
  line,
  column,
});
const outputFixes = (file: string, fixes: DiagnosticFix[]): OutputFix[] =>
  fixes.map(({ location, text, ...fix }) => ({
    ...fix,
    ...(location ? { location: inputLocation(file, location) } : {}),
    text,
  }));

export function schemaReport(diagrams: CatalogDiagram[]): OutputReport {
  return {
    exitCode: 0,
    resultLabel: '書き方の一覧',
    scope: { inputs: [], lines: ['今の CLI が読める書き方です。'], unread: [] },
    summary: {
      lines: schemaLines(diagrams),
      totals: { diagrams: diagrams.length },
    },
    items: [],
    details: { diagrams },
  };
}
export const schemaLines = (diagrams: CatalogDiagram[]): string[] =>
  diagrams.flatMap(({ id, description, checkedBy, statements, types, icons }) => [
    `${id}：${description}（確かめるコマンド：${checkedBy}）`,
    ...statements.map(({ syntax, attributes }) => {
      const required = attributes.filter((a) => a.required).map((a) => a.name);
      return `  ${syntax}${required.length ? `　必須：${required.join('・')}` : ''}`;
    }),
    `  ${[...(types ? [`種別 ${types.names.length} 個`] : []), ...(icons ? [`アイコン ${icons.names.length} 個`] : [])].join('、')}`,
  ]);

export function validateReport(
  input: string,
  diagram: Diagram,
  message: string,
  notices: ReturnType<typeof catalogNotices>,
): OutputReport {
  return {
    exitCode: 0,
    resultLabel: 'DSL は有効',
    scope: {
      inputs: [input],
      lines: ['構文、ID の参照、値の形を確かめました。'],
      unread: ['通信の成立', 'クラウドで作れるか', '安全性'],
    },
    summary: {
      lines: [message],
      totals: { resources: diagram.resources.length, connections: diagram.connections.length },
    },
    items: notices.map(({ code, message, owner, location, fixes = [] }) => ({
      id: `diagnostic:${code}:${owner}`,
      kind: 'diagnostic',
      status: 'warning',
      statusLabel: '注意',
      label: code,
      message,
      reasons: [message],
      components: [owner],
      counted: true,
      code,
      fixes: outputFixes(input, fixes),
      ...(location ? { location: inputLocation(input, location) } : {}),
    })),
  };
}

export function inspectReport(input: string, report: InspectionReport): OutputReport {
  const exitCode = inspectionExitCode(report);
  return {
    exitCode,
    resultLabel: { 0: '問題なし', 2: '満たさない項目あり', 3: '判断できない項目あり' }[exitCode],
    scope: { inputs: [input], lines: [inspectionScopeLine(report)], unread: report.unread },
    summary: {
      lines: [inspectionSummaryLine(report), ...(report.results.length ? [] : [notInspectedLine])],
      totals: report.flows === undefined ? {} : { flows: report.flows },
    },
    items: report.results.map((r) => ({
      id: r.id,
      kind: r.group === 'violation' ? 'violation' : 'check',
      status: r.status,
      statusLabel: checkStatusLabels[r.status],
      label: r.label,
      message: inspectionResultLine(r),
      reasons: r.note ? [r.note] : [],
      components: r.components ?? [],
      counted: true,
      ...(r.details ? { details: r.details } : {}),
    })),
  };
}

const changeStatuses = { add: 'added', remove: 'removed', modify: 'modified' } as const;
export function compareReport(inputs: string[], comparison: Comparison): OutputReport {
  const exitCode = comparisonExitCode(comparison);
  const item = (kind: 'check' | 'stop') => (i: CompareItem) => ({
    id: i.id,
    kind,
    status: i.status,
    statusLabel: compareStatusLabels[i.status],
    label: i.label,
    message: compareItemLine(i),
    reasons: i.notes,
    components: i.components ?? [],
    counted: kind === 'check',
    details: { before: i.before, after: i.after, ...i.details },
  });
  return {
    exitCode,
    resultLabel: {
      0: '悪くなった項目なし',
      2: '悪くなった項目あり',
      3: '判断できない項目あり',
    }[exitCode],
    scope: { inputs, lines: [comparison.scope], unread: comparison.unread },
    summary: {
      lines: [comparisonSummary(comparison)],
      totals: { changes: comparison.changes.length },
    },
    items: [
      ...comparison.items.map(item('check')),
      ...(comparison.stops ?? []).map(item('stop')),
      ...comparison.changes.map((c) => ({
        // id= のない線の ID は並び順の番号なので、比較の対応付けと同じ両端から作る。
        id: `change:${c.type}:${c.type === 'line' && c.components ? c.components.join('->') : `${c.before ?? ''}->${c.after ?? ''}`}`,
        kind: 'change',
        status: changeStatuses[c.change],
        statusLabel: changeLabels[c.change],
        label: c.label,
        message: compareChangeLine(c),
        reasons: c.details,
        components: c.components ?? [],
        counted: false,
        details: {
          type: c.type,
          ...(c.before === undefined ? {} : { beforeId: c.before }),
          ...(c.after === undefined ? {} : { afterId: c.after }),
        },
      })),
    ],
  };
}

export interface ReconcileInput {
  file: string;
  codes: { file: string; input: CodeInput }[];
  result: Reconciliation;
}
export function reconcileReport({ file, codes, result }: ReconcileInput): OutputReport {
  const exitCode = reconciliationExitCode(result);
  return {
    exitCode,
    resultLabel: { 0: '差がない', 2: '差がある', 3: '判断できない項目あり' }[exitCode],
    scope: {
      inputs: [file, ...codes.map((c) => c.file)],
      lines: result.scope,
      // 指定なしの出力では、最後の断り書きに入る。
      unread: [...result.unread, '図とコードのどちらが正しいか'],
    },
    summary: {
      lines: [reconciliationSummaryLine(result), ...(result.reconciled ? [] : [notReconciledLine])],
      totals: {
        reconciled: result.reconciled,
        auxiliary: [...result.auxiliary.values()].reduce((sum, n) => sum + n, 0),
        data: result.data,
      },
    },
    items: [
      ...result.unlistedParts.map(({ input, address, file, line }, i) => ({
        id: `resource:${input}:${address}`,
        kind: 'resource',
        status: 'unlisted',
        statusLabel: unlistedLabel,
        label: address,
        message: unlistedLine(result.unlisted[i]),
        reasons: [],
        components: [],
        counted: true,
        ...(file
          ? {
              location: {
                base: 'repository' as const,
                file: shownPath(file),
                ...(line ? { line } : {}),
              },
            }
          : {}),
        details: { address, input },
      })),
      ...result.items.map((i) => ({
        id: `component:${i.id}`,
        kind: 'component',
        status: i.status,
        statusLabel: reconcileStatusLabel(i.status),
        label: i.label,
        message: reconcileItemLine(i),
        reasons: i.notes,
        components: [i.id],
        counted: true,
        ...(i.location
          ? {
              location: {
                base: 'input' as const,
                file: shownPath(file),
                line: i.location.line,
                column: i.location.column,
              },
            }
          : {}),
        details: { addresses: i.code ?? [] },
      })),
    ],
    details: {
      codeInputs: codes.map(({ file, input }) => ({
        file: shownPath(file),
        ...(input.kind ? { kind: input.kind } : {}),
        ...(input.commit ? { commit: input.commit } : {}),
        complete: input.incomplete === undefined,
        ...(input.incomplete ? { reason: input.incomplete } : {}),
      })),
      auxiliary: [...result.auxiliary].map(([label, count]) => ({ label, count })),
    },
  };
}

export function sourceCheckReport(input: string, result: SourceCheckResult): OutputReport {
  return {
    exitCode: result.unverified ? 2 : 0,
    resultLabel: result.unverified ? '未再確認あり' : 'すべて一致',
    scope: {
      inputs: [input],
      lines: [sourceCheckScope],
      unread: ['コミットしていない変更', '説明の正しさ'],
    },
    summary: { lines: sourceCheckSummary(result) },
    items: result.items.map((i) => ({
      id: `${i.step}/${i.id}`,
      kind: 'trace',
      status: i.status,
      statusLabel: sourceCheckStatusLabels[i.status],
      label: `${i.step} / ${i.id}`,
      message: sourceCheckLine(i),
      reasons: i.reasons,
      components: i.components,
      counted: true,
      location: { base: 'repository', file: i.file, line: i.lines[0], endLine: i.lines[1] },
      details: { sourceId: i.source, stepId: i.step, ...(i.digest ? { digest: i.digest } : {}) },
    })),
    details: { sources: result.sources },
  };
}

export function importReport(
  inputs: string[],
  diagram: Diagram,
  places: DiagnosticPlaces,
  message: string,
  totals: Record<string, number>,
  outputs: OutputReport['outputs'],
): OutputReport {
  return {
    exitCode: 0,
    resultLabel: '取り込みを終えた',
    scope: {
      inputs,
      lines: ['Terraform は実行せず、ローカルのファイルだけを読みました。'],
      unread: ['クラウドの実際の構成'],
    },
    summary: { lines: [message], totals },
    items: diagram.diagnostics.map((d) => {
      const { file, line, address } = places.get(d) ?? {};
      return {
        // 行は編集で動くため、ID に入れない。
        id: ['diagnostic', d.code, address ?? file].filter(Boolean).join(':'),
        kind: 'diagnostic',
        status: 'warning',
        statusLabel: '取り込みの診断',
        label: d.code,
        message: d.message,
        reasons: [d.message],
        components: [],
        counted: true,
        code: d.code,
        ...(file
          ? { location: { base: 'repository' as const, file, ...(line ? { line } : {}) } }
          : {}),
        ...(address ? { details: { address } } : {}),
      };
    }),
    outputs,
  };
}

/** 図を書き出すコマンド。notices は、含まれるコードの情報の知らせ。 */
export function exportReport(
  format: string,
  input: string,
  output: string,
  notices: ShareNotice[] = [],
): OutputReport {
  return {
    exitCode: 0,
    resultLabel: '書き出しを終えた',
    scope: { inputs: [input], lines: [], unread: [] },
    summary: { lines: [`${format.toUpperCase()} を保存しました: ${shownPath(output)}`] },
    items: notices.map(({ code, text, lines = [], terms, places }, i) => ({
      id: `notice:${i + 1}`,
      kind: 'notice',
      status: 'notice',
      statusLabel: '知らせ',
      label: '書き出しに含まれる情報',
      // message だけを読んでも、何が含まれるか分かるようにする。
      message: lines.length ? `${text}${lines.join('／')}` : text,
      reasons: lines.length ? lines : [text],
      components: [],
      counted: true,
      code,
      ...(terms || places
        ? { details: { ...(terms ? { terms } : {}), ...(places ? { places } : {}) } }
        : {}),
    })),
    outputs: [{ format, file: output }],
  };
}

/** どのファイルの誤りかを、文とは別に残す。 */
export class FileInputError extends Error {
  constructor(
    readonly file: string,
    readonly reason: string,
    options?: ErrorOptions,
  ) {
    super(`${file}：${reason}`, options);
  }
}
export class DSLInputError extends Error {
  constructor(
    readonly file: string,
    readonly diagnostics: Diagnostic[],
  ) {
    super('DSL を修正してください。');
  }
}
export const failedMessage = '処理に失敗しました。入力、オプション、出力先を確認してください。';

export function dslInputError(error: unknown): DSLInputError | undefined {
  for (let at = error; at instanceof Error; at = at.cause)
    if (at instanceof DSLInputError) return at;
  return undefined;
}
/** 例外の文のうち、Omnodi が書いた文だけを出す。ほかは入力の中身や手元のパスを含み得る。 */
function describeError(
  error: unknown,
  args: string[],
): { code: string; message: string; file?: string } {
  const named = error instanceof FileInputError ? error : undefined;
  let root = error;
  while (root instanceof Error && root.cause !== undefined) root = root.cause;
  const system = root as NodeJS.ErrnoException | undefined;
  const file = named?.file ?? args.find((arg) => arg === system?.path);
  const where = file === undefined ? {} : { file: shownPath(file) };
  if (system?.syscall)
    return {
      code: 'cli.file',
      message: `ファイルかフォルダーを読み書きできません（${system.code}）。`,
      ...where,
    };
  if (root instanceof SyntaxError)
    return { code: 'cli.json', message: 'JSON として読めません。', ...where };
  const message = named?.reason ?? (error instanceof Error ? error.message : '');
  if (
    !/\p{Script=Hiragana}/u.test(message) ||
    [process.cwd(), homedir()].some((path) => message.includes(path))
  )
    return { code: 'cli.failed', message: failedMessage, ...where };
  const unavailable = error instanceof AgreementSVGUnavailableError;
  return { code: unavailable ? 'cli.unavailable' : 'cli.input', message, ...where };
}
export function errorReport(error: unknown, args: string[]): OutputReport {
  const item = (code: string, message: string, i: number) => ({
    id: `error:${i + 1}`,
    kind: 'error',
    status: 'error',
    statusLabel: '誤り',
    label: code,
    reasons: [message],
    components: [],
    counted: true,
    code,
  });
  const dsl = dslInputError(error);
  const items = dsl
    ? dsl.diagnostics.map((d, i) => ({
        ...item(d.code, d.message, i),
        message: `${shownPath(dsl.file)}:${d.line}:${d.column} [${d.code}] ${d.message}`,
        fixes: outputFixes(dsl.file, d.fixes ?? []),
        location: inputLocation(dsl.file, d),
      }))
    : [describeError(error, args)].map(({ code, message, file }, i) => ({
        ...item(code, message, i),
        message: file === undefined ? message : `${file}：${message}`,
        ...(file === undefined ? {} : { location: { base: 'input' as const, file } }),
      }));
  return {
    exitCode: 1,
    resultLabel: '入力の誤りか、処理の失敗',
    scope: { inputs: [], lines: [], unread: [] },
    summary: { lines: [dsl ? dsl.message : failedMessage] },
    items,
  };
}
