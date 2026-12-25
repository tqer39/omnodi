import type {
  Agreement,
  AgreementComponent,
  AgreementSource,
  AgreementStep,
  AgreementTrace,
  AgreementTraceItem,
  AgreementTraceState,
  Attribute,
  Diagram,
} from './model.js';

import {
  agreementAttributeNames,
  sourceVisibilities,
  traceItemKinds,
  traceStates,
  traceItemStates,
} from './agreement-names.js';
import { namedTexts, type NamedText } from './credentials.js';
import type { FixHint } from './diagnostic-fix.js';
import {
  maskNotice,
  shareNoticeLines,
  textCodeNotice,
  textCredentialNotice,
  writtenTerms,
  type ShareNotice,
  type SharedPlace,
} from './share-notice.js';

type Row = Record<string, unknown>;
/** 呼び出し元の検証器を受け取り、位置・未知の属性の扱いを agreement 全体とそろえる。 */
export interface SourceValidator {
  report: (
    owner: unknown,
    code: string,
    message: string,
    hints?: FixHint[],
    target?: unknown,
  ) => void;
  shape: (owner: unknown, keys: string[]) => owner is Row;
  register: (owner: Row) => void;
}

const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const name = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(value);
// oxlint-disable-next-line no-control-regex -- 見えない制御文字を含む参照先を拒否する。
const control = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** 認証情報が入り得る部分を URL の解釈前に拒否し、診断にも値を出さない。 */
export function isSourceRepository(value: unknown): value is string {
  if (typeof value !== 'string' || !/^https:\/\/[^/\\\s?#@]+\/[^\\\s?#]+$/.test(value))
    return false;
  if (control.test(value) || /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** リポジトリの外を指す表記を、OS の違いによらず拒否する。 */
export function isSourcePath(value: unknown): value is string {
  return (
    text(value) &&
    value === value.trim() &&
    !control.test(value) &&
    !value.includes('\\') &&
    !/^(?:[A-Za-z][A-Za-z0-9+.-]*:|~)/.test(value) &&
    value.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  );
}

/** call・check・result のどれかに書ける属性。書けない組み合わせは項目ごとに確かめる。 */
export const traceItemNames = (): string[] => [
  ...new Set<string>(traceItemKinds.flatMap((kind) => agreementAttributeNames[kind])),
];
const strength: Record<AgreementTraceState, number> = {
  confirmed: 2,
  tentative: 1,
  unavailable: 0,
};

export function agreementSourceIds(sources: unknown, validator: SourceValidator): Set<unknown> {
  const { report, shape, register } = validator;
  const ids = new Set<unknown>();
  if (sources === undefined) return ids;
  if (!Array.isArray(sources)) {
    report(undefined, 'shape', 'sources は source 宣言の配列で指定してください。');
    return ids;
  }
  for (const source of sources) {
    if (!shape(source, ['id', ...agreementAttributeNames.source])) continue;
    register(source);
    if (name(source.id)) ids.add(source.id);
    if (!isSourceRepository(source.repository))
      report(
        source,
        'source.repository',
        'repository は認証情報・? 以降・# 以降を含まない https のリポジトリ URL にしてください。',
        [{ attribute: 'repository' }],
      );
    if (typeof source.commit !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(source.commit))
      report(
        source,
        'source.commit',
        'commit は省略していない小文字の 16 進数（40 桁または 64 桁）を二重引用符で指定してください。ブランチ名や短いコミットは使えません。',
        [{ attribute: 'commit' }],
      );
    if (
      source.visibility !== undefined &&
      !(sourceVisibilities as readonly unknown[]).includes(source.visibility)
    )
      report(
        source,
        'source.visibility',
        'visibility は public または private にしてください。分からなければ省略します。省略時は非公開として扱います。',
        [{ attribute: 'visibility' }],
      );
  }
  return ids;
}

/** 読んだ根拠と分岐の対応を確かめる。対応の正しさや実際の動作までは判定しない。 */
export function validateAgreementTrace(
  step: Row,
  sourceIds: Set<unknown>,
  { report, shape }: SourceValidator,
): void {
  const trace = step.trace;
  if (trace === undefined) return;
  if (!shape(trace, [...agreementAttributeNames.trace, 'items'])) return;
  const fail = (owner: Row, code: string, message: string, hints: FixHint[]): void => {
    const kind = typeof owner.kind === 'string' ? owner.kind : undefined;
    const label = name(owner.id) ? ` ${owner.id.slice(0, 128)}` : '';
    report(
      { location: owner.location ?? trace.location, id: step.id },
      code,
      kind ? `${kind}${label}：${message}` : message,
      hints,
      { id: owner.id ?? step.id, location: owner.location },
    );
  };
  if (
    typeof trace.state !== 'string' ||
    !(traceStates as readonly string[]).includes(trace.state)
  ) {
    fail(
      trace,
      'trace.state',
      'trace の state は confirmed（コードで確認）・tentative（推測）・unavailable（コードなし）から選んでください。',
      [{ attribute: 'state' }],
    );
    return;
  }
  const unavailable = trace.state === 'unavailable';
  if (trace.source === undefined ? !unavailable : !sourceIds.has(trace.source))
    fail(
      trace,
      'trace.source',
      'trace の source には、agreement 直下で宣言した source の ID を指定してください。',
      [{ attribute: 'source', names: [...sourceIds].map(String) }],
    );
  const reason = (owner: Row): void => {
    const required = owner.state === 'tentative' || owner.state === 'unavailable';
    if (required ? !text(owner.reason) : owner.reason !== undefined)
      fail(
        owner,
        'trace.reason',
        required
          ? '推測とコードなしには、そう判断した理由を reason に書いてください。'
          : 'reason は state=tentative または state=unavailable と一緒に指定してください。',
        [
          required
            ? { attribute: 'reason' }
            : {
                attribute: 'reason',
                action: 'edit',
                text: '推測なら state=tentative にして reason を残す。コードで確かめたなら reason を消す。',
              },
        ],
      );
  };
  reason(trace);
  if (trace.endpoint !== undefined && !text(trace.endpoint))
    fail(trace, 'trace.endpoint', 'endpoint は空でない文字列で指定してください。', [
      { attribute: 'endpoint' },
    ]);
  if (!Array.isArray(trace.items)) {
    fail(trace, 'shape', 'trace の対応は items 配列で指定してください。', []);
    return;
  }
  const ids = new Set<unknown>();
  let evidence = 0;
  let stated = 0;
  for (const item of trace.items) {
    if (!shape(item, ['kind', 'id', ...traceItemNames()])) continue;
    if (item.kind !== 'call' && item.kind !== 'check' && item.kind !== 'result') {
      fail(
        { location: item.location },
        'trace.item',
        'trace には call・check・result を指定してください。',
        [],
      );
      continue;
    }
    const located = item.kind !== 'result';
    if (!text(item.description))
      fail(item, 'trace.item', 'description に何をする処理かを書いてください。', [
        { attribute: 'description' },
      ]);
    if (located && unavailable) {
      fail(
        item,
        'trace.unavailable',
        'コードなしの手順には、関数・ファイル・行を書けません。理由だけを残してください。',
        [{ text: 'この行を消し、trace の reason に理由を残す。' }],
      );
      continue;
    }
    if (located) {
      evidence++;
      if (!name(item.id) || ids.has(item.id))
        fail(
          item,
          'trace.id',
          '名前は英字または _ で始め、同じ trace 内で重複させないでください。同じ関数を 2 度呼ぶ場合や記号を含む関数名は、別の名前と function を指定します。',
          [
            {
              target: 'id',
              text: '同じ trace の中で重ならない名前に変え、本来の関数名を function に書く。',
            },
          ],
        );
      else ids.add(item.id);
      if (item.function !== undefined && !text(item.function))
        fail(item, 'trace.item', 'function は空でない関数名にしてください。', [
          { attribute: 'function' },
        ]);
      if (!isSourcePath(item.file))
        fail(
          item,
          'trace.file',
          'file はリポジトリのルートからの相対パスにしてください。絶対パス・..・\\ は使えません。',
          [{ attribute: 'file' }],
        );
      const lines = item.lines;
      if (
        !Array.isArray(lines) ||
        lines.length !== 2 ||
        !lines.every((line) => Number.isSafeInteger(line) && line > 0) ||
        lines[0] > lines[1]
      )
        fail(
          item,
          'trace.lines',
          'lines は [開始行, 終了行] の 1 以上の整数で、開始行を終了行以下にしてください。',
          [{ attribute: 'lines' }],
        );
      if (
        item.digest !== undefined &&
        (typeof item.digest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(item.digest))
      )
        fail(
          item,
          'trace.digest',
          'digest は trace-check が表示した sha256: で始まる値を、二重引用符で指定してください。',
          [
            {
              attribute: 'digest',
              action: 'remove',
              text: 'digest を消し、trace-check が表示した値を、行を読んで確かめてから書く。',
            },
          ],
        );
    } else if (
      ['id', 'function', 'file', 'lines', 'digest', 'response'].some(
        (key) => item[key] !== undefined,
      )
    )
      fail(
        item,
        'trace.item',
        'result には description と outcome だけを対応として書けます。',
        ['function', 'file', 'lines', 'digest', 'response']
          .filter((key) => item[key] !== undefined)
          .map((attribute) => ({ attribute, action: 'edit' })),
      );
    if (item.kind === 'call' && (item.outcome !== undefined || item.response !== undefined))
      fail(
        item,
        'trace.item',
        'outcome と response は check に書いてください。',
        ['outcome', 'response']
          .filter((key) => item[key] !== undefined)
          .map((attribute) => ({ attribute, action: 'edit' })),
      );
    if (item.response !== undefined && !text(item.response))
      fail(item, 'trace.item', 'response は空でない文字列で指定してください。', [
        { attribute: 'response' },
      ]);
    if (
      item.outcome !== undefined &&
      (!text(step.decision) ||
        !Array.isArray(step.outcomes) ||
        !step.outcomes.includes(item.outcome))
    )
      fail(
        item,
        'trace.outcome',
        'outcome は、同じ step の decision にある outcomes のいずれかと同じ文字にしてください。',
        [
          text(step.decision) && Array.isArray(step.outcomes)
            ? { attribute: 'outcome', names: step.outcomes.filter(text) }
            : { attribute: 'outcome', action: 'edit' },
        ],
      );
    if (item.state !== undefined) {
      stated++;
      if (!(traceItemStates as readonly unknown[]).includes(item.state))
        fail(item, 'trace.state', '個別の state は confirmed または tentative にしてください。', [
          { attribute: 'state' },
        ]);
    }
    if (unavailable && item.state !== undefined)
      fail(item, 'trace.unavailable', 'コードなしの手順では、個別の state を省略してください。', [
        { attribute: 'state', action: 'edit' },
      ]);
    else reason(item);
  }
  if (trace.state === 'confirmed' && !evidence)
    fail(
      trace,
      'trace.evidence',
      'コードで確認した手順には、読んだ箇所を call または check で 1 つ以上書いてください。',
      [
        {
          text: 'コードを読んだなら call か check を { } の中に足す。読んでいなければ state=tentative にして reason を書く。',
          example: 'call 名前 file="src/example.ts" lines=[10, 24] description="何をする処理か"',
        },
      ],
    );
  if (stated && stated !== trace.items.length)
    fail(
      trace,
      'trace.mixed',
      '確認と推測を分けて書く場合は、call・check・result のすべてに state を指定してください。',
      [{ text: 'この trace のすべての行に state を書くか、すべての行から state を消す。' }],
    );
}

/** 混在した手順を確認済みに見せないため、最も弱い根拠を全体の状態とする。 */
export function agreementTraceState(trace: AgreementTrace): AgreementTraceState {
  return [trace.state, ...trace.items.map((item) => item.state ?? trace.state)].reduce((a, b) =>
    strength[b] < strength[a] ? b : a,
  );
}
export const agreementTraceItemState = (
  trace: AgreementTrace,
  item: AgreementTraceItem,
): AgreementTraceState => item.state ?? trace.state;

export const agreementTraceLabels: Record<AgreementTraceState, string> = {
  confirmed: 'コードで確認',
  tentative: '推測',
  unavailable: 'コードなし',
};

const agreementSteps = (agreement: Agreement): AgreementStep[] =>
  agreement.flows.flatMap((flow) => flow.chapters.flatMap((chapter) => chapter.steps));
export const hasAgreementTrace = (steps: AgreementStep[]): boolean =>
  steps.some((step) => step.trace !== undefined);
export const hasAgreementSource = (agreement: Agreement): boolean =>
  agreement.sources !== undefined || hasAgreementTrace(agreementSteps(agreement));
const isPublic = (source: AgreementSource | undefined): boolean => source?.visibility === 'public';

/** 外部サービスなど source のない対応は、宣言がすべて公開の場合だけ公開とみなす。 */
export function isPublicTrace(agreement: Agreement, trace: AgreementTrace): boolean {
  const sources = agreement.sources ?? [];
  return trace.source === undefined
    ? sources.length > 0 && sources.every(isPublic)
    : isPublic(sources.find((source) => source.id === trace.source));
}

/** GitHub 形式で、固定したコミットの該当行だけを指す。 */
export function agreementSourceLink(
  source: AgreementSource,
  item: AgreementTraceItem,
): string | undefined {
  if (!isSourceRepository(source.repository) || !item.file || !item.lines) return undefined;
  const repository = source.repository.replace(/\/+$/, '').replace(/\.git$/, '');
  const file = item.file.split('/').map(encodeURIComponent).join('/');
  return `${repository}/blob/${source.commit}/${file}#L${item.lines[0]}-L${item.lines[1]}`;
}

const hasCode = (component: AgreementComponent): boolean => !!component.code?.length;
/** 書き出しで残すか除くかを決める情報があるか。空の code は、コードの外の相手を表すだけ。 */
export const hasAgreementCodeInfo = (agreement: Agreement): boolean =>
  hasAgreementSource(agreement) || agreement.components.some(hasCode);

export interface AgreementShareOptions {
  /** 公開と書いていない対応と code も、すべて含める。 */
  includePrivate?: boolean;
  /** 公開と書いていない code も含める。trace と source の扱いは変えない。 */
  includeCode?: boolean;
  /** 公開と書いたものも含め、コードの情報をすべて除く。 */
  excludeAll?: boolean;
}
type Share = boolean | AgreementShareOptions;
const shareOptions = (share: Share): AgreementShareOptions =>
  typeof share === 'boolean' ? { includePrivate: share } : share;

/** 残してよい情報の判定。どのリポジトリのものか書いていなければ、残さない側に倒す。 */
function shareRules(agreement: Agreement, share: Share) {
  const { includePrivate = false, includeCode = false, excludeAll = false } = shareOptions(share);
  const sources = new Map((agreement.sources ?? []).map((source) => [source.id, source]));
  return {
    source: (source: AgreementSource) => !excludeAll && (includePrivate || isPublic(source)),
    trace: (trace: AgreementTrace) =>
      !excludeAll && (includePrivate || isPublicTrace(agreement, trace)),
    code: ({ source }: AgreementComponent) =>
      !excludeAll &&
      (includePrivate || includeCode || (source !== undefined && isPublic(sources.get(source)))),
  };
}

// location.file には手元のパスが入り得る。診断用の位置は共有先で使わない。
const withoutLocation = (agreement: Agreement): Agreement =>
  JSON.parse(
    JSON.stringify(agreement, (key, value: unknown) => (key === 'location' ? undefined : value)),
  ) as Agreement;

const withoutFile = (value: unknown): unknown => {
  // 構成の属性にも location という名前の配列があり得るため、位置の形だけを扱う。
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const { file: _, ...rest } = value as { file?: unknown };
  return rest;
};

/**
 * 図全体を書き出すときに、JSON の入力が持ち得る手元のパスを除く。
 * 診断や位置の行・列は画面で使うため残す。構成の由来（provenance）のファイルは
 * リポジトリからの相対パスで、共有先でも意味があるため残す。
 */
export function withoutSourcePaths(diagram: Diagram): Diagram {
  return JSON.parse(
    JSON.stringify(diagram, (key, value: unknown) =>
      key === 'location'
        ? withoutFile(value)
        : key === 'diagnostics' && Array.isArray(value)
          ? value.map(withoutFile)
          : value,
    ),
  ) as Diagram;
}

/** 公開と書いていない対応と code を、渡すデータそのものから取り除く。元の設計は変更しない。 */
export function shareableAgreement(agreement: Agreement, share: Share = false): Agreement {
  // コードの情報のない図は従来の書き出しと同じデータを渡す。
  if (!hasAgreementCodeInfo(agreement)) return agreement;
  const keeps = shareRules(agreement, share);
  const sources = (agreement.sources ?? []).filter(keeps.source);
  const kept = new Set(sources.map((source) => source.id));
  const shared: Agreement = {
    ...agreement,
    components: agreement.components.map((component) => {
      if (component.code === undefined) return component;
      const { code, source, ...rest } = component;
      if (code.length && !keeps.code(component)) return rest;
      // 除いた source の名前も残さない。
      return { ...rest, code, ...(source !== undefined && kept.has(source) ? { source } : {}) };
    }),
    flows: agreement.flows.map((flow) => ({
      ...flow,
      chapters: flow.chapters.map((chapter) => ({
        ...chapter,
        steps: chapter.steps.map((step) => {
          if (!step.trace || keeps.trace(step.trace)) return step;
          const { trace: _trace, ...rest } = step;
          return rest;
        }),
      })),
    })),
  };
  if (sources.length) shared.sources = sources;
  else delete shared.sources;
  return withoutLocation(shared);
}

/** 書き出す前に読み手が確かめられるよう、実際に含まれる値を列挙する。 */
export function agreementSourceSummary(agreement: Agreement): string[] {
  const traces = agreementSteps(agreement).flatMap((step) => (step.trace ? [step.trace] : []));
  const items = traces.flatMap((trace) => trace.items);
  const unique = (values: (string | undefined)[]): string[] => [
    ...new Set(values.filter((value): value is string => !!value)),
  ];
  const row = (label: string, values: string[]): string[] =>
    values.length ? [`${label}（${values.length} 件）：${values.join('、')}`] : [];
  return [
    ...row(
      'リポジトリとコミット',
      (agreement.sources ?? []).map(
        (source) =>
          `${source.repository} @ ${source.commit}（${isPublic(source) ? '公開' : source.visibility === 'private' ? '非公開' : '公開範囲の指定なし・非公開として扱う'}）`,
      ),
    ),
    ...row('API', unique(traces.map((trace) => trace.endpoint))),
    ...row('関数・判定の名前', unique(items.map((item) => item.function ?? item.id))),
    ...row(
      'ファイルと行',
      unique(items.map((item) => item.file && `${item.file}:${item.lines?.join('-')}`)),
    ),
    ...(items.some((item) => item.digest)
      ? [`範囲の内容から計算した値（digest）：${items.filter((item) => item.digest).length} 件`]
      : []),
    ...row(
      '処理・判定・応答・理由の文',
      unique([
        ...traces.map((trace) => trace.reason),
        ...items.flatMap((item) => [item.description, item.response, item.reason]),
      ]),
    ),
    ...row('部品の参照先（code）', unique(agreement.components.flatMap((c) => c.code ?? []))),
  ];
}

/** 読み手に見える文。公開と明示した情報の欄と、画面に出ない ID は対象にしない。 */
const sharedTexts = (shared: Agreement, title: string, skipped: string[]): NamedText[] => [
  { name: '', text: title },
  ...namedTexts(shared, ['sources', 'code', 'id', 'branch', 'source', 'target', ...skipped]),
];
/** 資格情報は、公開と書いた欄や code にあっても知らせる。 */
function sharedPlaces({ components, flows, ...rest }: Agreement, title: string): SharedPlace[] {
  return [
    { kind: '題名', value: title },
    { kind: '合意用の図', value: rest },
    ...components.map((c) => ({ kind: '合意用の図の部品', id: c.id, value: c })),
    ...flows.flatMap(({ chapters, ...flow }) => [
      { kind: '合意用の図の流れ', id: flow.id, value: flow },
      ...chapters.flatMap(({ steps, ...chapter }) => [
        { kind: '合意用の図の章', id: chapter.id, value: chapter },
        ...steps.map((s) => ({ kind: '合意用の図の手順', id: s.id, value: s })),
      ]),
    ]),
  ];
}

/** 手順の文に手で書いた名前は自動で消せないため、残る値を書き出す前に知らせる。 */
function remainingSourceTerms(original: Agreement, shared: Agreement, title: string): string[] {
  const steps = new Map(agreementSteps(shared).map((step) => [step.id, step]));
  const removed = agreementSteps(original).flatMap((step) =>
    step.trace && !steps.get(step.id)?.trace ? [step.trace] : [],
  );
  const items = removed.flatMap((trace) => trace.items);
  const keptSources = new Set((shared.sources ?? []).map((source) => source.id));
  const keptCode = new Set(shared.components.flatMap((c) => c.code ?? []));
  const terms = [
    ...original.components.flatMap((c) => c.code ?? []).filter((code) => !keptCode.has(code)),
    ...(original.sources ?? [])
      .filter((source) => !keptSources.has(source.id))
      .flatMap((source) => [
        source.commit,
        source.repository
          .replace(/\/+$/, '')
          .replace(/\.git$/, '')
          .split('/')
          .at(-1)!,
      ]),
    ...removed.flatMap((trace) =>
      trace.endpoint ? [trace.endpoint, trace.endpoint.replace(/^[A-Z]+\s+/, '')] : [],
    ),
    ...items.flatMap((item) => [item.file, item.function ?? item.id, item.response]),
  ];
  const texts = sharedTexts(shared, title, ['trace']);
  // 短い語は普通の文にも現れるため、知らせる対象を 4 文字以上に絞る。
  return [...new Set(terms)].filter(
    (term): term is string =>
      term !== undefined &&
      term.length >= 4 &&
      texts.some(({ text: value }) => value.includes(term)),
  );
}

/** 共有先へ渡すデータと、その前に示す説明を同じ判定から作る。 */
export function prepareAgreementShare(
  agreement: Agreement,
  share: Share = false,
  title = '',
): { agreement: Agreement; notices: ShareNotice[]; notice: string[] } {
  const shared = shareableAgreement(agreement, share);
  const steps = (value: Agreement) =>
    agreementSteps(value).filter((step) => step.trace !== undefined).length;
  const removedSteps = steps(agreement) - steps(shared);
  const removedSources = (agreement.sources?.length ?? 0) - (shared.sources?.length ?? 0);
  const removedCode = agreement.components.filter(
    (component, index) => hasCode(component) && !hasCode(shared.components[index]!),
  );
  const { excludeAll } = shareOptions(share);
  const included = agreementSourceSummary(shared);
  const remaining = remainingSourceTerms(agreement, shared, title);
  const known = [...remaining, ...shared.components.flatMap((c) => c.code ?? [])];
  const written = writtenTerms(sharedTexts(shared, title, ['file', 'function'])).filter(
    (term) => !known.includes(term),
  );
  const removed = (text: string): ShareNotice => ({ code: 'share.removed', text });
  const all: ShareNotice[] = [
    ...(removedSteps || removedSources
      ? [
          removed(
            `${excludeAll ? 'コード' : '非公開または公開範囲の指定がないコード'}との対応を取り除きます（${removedSteps} 手順）。`,
          ),
        ]
      : []),
    ...(removedCode.length
      ? [
          removed(
            `部品の参照先（code）を取り除きます（${removedCode.length} 部品：${removedCode.map((c) => c.label).join('、')}）。${excludeAll ? '' : '残るのは、visibility=public の source を部品の source に書いた code だけです。'}`,
          ),
        ]
      : []),
    ...(remaining.length
      ? [
          {
            code: 'share.text-removed' as const,
            terms: remaining,
            text: `注意：取り除いた対応と同じ語が、図の題名・部品・手順の文に残ります。共有してよいか確かめてください：${remaining.join('、')}`,
          },
        ]
      : []),
    ...textCodeNotice(written),
    ...textCredentialNotice(sharedPlaces(shared, title)),
    ...(included.length
      ? [{ code: 'share.kept' as const, text: '書き出しに含まれるコードの情報：', lines: included }]
      : hasAgreementCodeInfo(agreement)
        ? [{ code: 'share.none' as const, text: '書き出しにコードの情報の欄は含まれません。' }]
        : []),
  ];
  const notices = all.map(maskNotice);
  return { agreement: shared, notices, notice: shareNoticeLines(notices) };
}

const quote = (value: Attribute): string => JSON.stringify(value);
export const serializeAgreementSource = (source: AgreementSource): string =>
  `source ${source.id} repository=${quote(source.repository)} commit=${quote(source.commit)}${source.visibility === undefined ? '' : ` visibility=${source.visibility}`}`;

export function serializeAgreementTrace(trace: AgreementTrace): string[] {
  const attributes = (owner: object, keys: string[]): string =>
    keys
      .filter((key) => (owner as Row)[key] !== undefined)
      .map((key) => {
        const value = (owner as Row)[key];
        return ` ${key}=${key === 'state' || key === 'source' ? String(value) : key === 'lines' ? `[${(value as number[]).join(', ')}]` : quote(value as string)}`;
      })
      .join('');
  const header = `trace${attributes(trace, ['source', 'state', 'endpoint', 'reason'])}`;
  if (!trace.items.length) return [header];
  return [
    `${header} {`,
    ...trace.items.map(
      (item) =>
        `  ${item.kind}${item.id === undefined ? '' : ` ${item.id}`}${attributes(item, ['function', 'file', 'lines', 'digest', 'description', 'outcome', 'response', 'state', 'reason'])}`,
    ),
    '}',
  ];
}
