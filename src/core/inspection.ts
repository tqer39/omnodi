import {
  boardIssues,
  boardNodes,
  type AWSBoard,
  type BoardIssue,
  type BoardRule,
} from './aws-board.js';
import { boardSinglePoints, type BoardSinglePoints } from './aws-board-failure.js';
import {
  splitReadingNote,
  stepFlowImpacts,
  stepReached,
  stepWalkLimit,
  stopImpactLabels,
  type FlowOutcomes,
  type StepFlows,
  type StopImpact,
} from './flow-stops.js';
import { agreementPlayback } from './agreement-playback.js';
import { agreementRedundancies, type AgreementRedundancy } from './agreement-redundancy.js';
import type { Agreement, AgreementChapter, AgreementStep } from './model.js';

/** 判断できないものを「問題なし」に数えないため、結果は 3 つに分ける。 */
export type CheckStatus = 'pass' | 'fail' | 'unknown';
export const checkStatusLabels: Record<CheckStatus, string> = {
  pass: '問題なし',
  fail: '問題あり',
  unknown: '判断できない',
};
export interface CheckResult {
  id: string;
  label: string;
  status: CheckStatus;
  /** 問題ありの内容か、判断できない理由（1 行）。 */
  note?: string;
  /**
   * violation は「図から分かる違反」の件数に入る項目。影響や要件の確認は、直し方や例外がないため
   * 違反の件数と分ける。
   */
  group: 'violation' | 'other';
  /** 関係する部品か区画の ID。 */
  components?: string[];
  /** CLI の JSON に出す、文にする前の値。 */
  details?: Record<string, unknown>;
}
export interface InspectionReport {
  mode: string;
  /** 点検に使わなかった情報の種類。 */
  unread: string[];
  results: CheckResult[];
  /** 合意用の図で、終点までたどって判定した流れの数。 */
  flows?: number;
}
export function inspectionCounts(report: InspectionReport): Record<CheckStatus, number> {
  const counts = { pass: 0, fail: 0, unknown: 0 };
  for (const r of report.results) counts[r.status]++;
  return counts;
}
/** 点検の先頭に置く 1 行。どこに出しても同じ文にする。 */
export function inspectionScopeLine(report: InspectionReport): string {
  return `点検の範囲：${report.mode}／点検した項目 ${report.results.length} 項目${report.flows === undefined ? '' : `／点検した流れ ${report.flows} 本`}／読まなかったもの：${report.unread.join('、')}`;
}
/** 件数の単位は項目。違反の件数（部品ごと）と混ざらないよう「件」は使わない。 */
export function inspectionSummaryLine(report: InspectionReport, results = report.results): string {
  const c = inspectionCounts({ ...report, results });
  return `問題あり ${c.fail} 項目・判断できない ${c.unknown} 項目・問題なし ${c.pass} 項目`;
}
export const inspectionResultLine = (r: CheckResult): string =>
  `${checkStatusLabels[r.status]}：${r.label}${r.note ? `（${r.note}）` : ''}`;
export const notInspectedLine = '点検した項目がないため、問題なしとは判断していません。';
export function inspectionLines(report: InspectionReport): string[] {
  return [
    inspectionScopeLine(report),
    inspectionSummaryLine(report),
    ...report.results.map(inspectionResultLine),
  ];
}
/** CLI の終了コード。validate の 0/1 とは別に、満たさないと判断できないを分ける。 */
export function inspectionExitCode(report: InspectionReport): 0 | 2 | 3 {
  const c = inspectionCounts(report);
  // 1 件も点検していないときは、問題なしとは言えない。
  return c.fail ? 2 : c.unknown || !report.results.length ? 3 : 0;
}

export const boardUnread = [
  'IAM の中身',
  '実際の設定',
  '通信の成立',
  '運用・費用',
  'VPC の外のサービスの AZ 配置',
];
const placementChecks: [BoardRule, string][] = [
  ['alb-row', 'ALB を公開の段に置く'],
  ['rds-row', 'RDS をデータの段に置く'],
  ['compute-row', 'ECS・EC2 をアプリの段に置く'],
  ['single-az', '部品を 2 つ以上の AZ に置く'],
];
const levelChecks: [BoardRule, string][] = [
  ['level-regions', '勧めたリージョン数'],
  ['level-azs', '勧めた AZ 数と所属 AZ'],
  ['level-recovery', '復旧先の部品と状態'],
  ['level-replication', '復旧先への複製の線'],
  ['security-entry', '公開 ALB を経由する入口'],
  ['security-waf', 'WAF の関連付け'],
  ['security-kms', 'KMS の管理先'],
  ['security-secrets', '秘密の保管先'],
  ['security-backup', 'バックアップの経路'],
  ['security-immutable', 'ロック予定の保管先'],
];
/** 章に流れが 2 つ以上あるときだけ、どの流れが止まるかを入口の部品名で添える。 */
export const stopFlowSuffix = (flows: string[] | undefined, label: (id: string) => string) =>
  flows ? `（${flows.map((id) => `${label(id)}の流れ`).join('、')}）` : '';
const impactNote = (
  marks: Map<string, StopImpact>,
  label: (id: string) => string,
  flows?: Map<string, string[]>,
): string => {
  const groups = new Map<string, string[]>();
  for (const impact of ['stop', 'partial'] as const)
    for (const [id, value] of marks)
      if (value === impact) {
        const key = `${stopImpactLabels[impact].mark}${stopImpactLabels[impact].text}${stopFlowSuffix(flows?.get(id), label)}`;
        groups.set(key, [...(groups.get(key) ?? []), label(id)]);
      }
  return [...groups].map(([key, ids]) => `${key}：${ids.join('、')}`).join('／');
};

const impactDetails = (marks: Map<string, StopImpact>, flows?: Map<string, string[]>) =>
  [...marks].map(([component, impact]) => ({
    component,
    impact,
    ...(flows?.has(component) ? { flows: flows.get(component) } : {}),
  }));

/** 図からは判断できない項目。点検と 2 案の比較で、同じ条件と文を使う。 */
export function outsideServicesCheck(
  board: AWSBoard,
  points: BoardSinglePoints,
): CheckResult | undefined {
  if (!points.outside.length) return undefined;
  const label = (id: string) => boardNodes(board).find((n) => n.id === id)?.label ?? id;
  return {
    id: 'outside-services',
    label: '経路上の VPC の外のサービスの止まり方',
    group: 'other',
    status: 'unknown',
    note: `${points.outside.map(label).join('、')}：AZ の配置が図にないため範囲の外`,
    components: points.outside,
  };
}
export function domesticCheck(board: AWSBoard): CheckResult | undefined {
  const domestic = board.requirements?.answers.domestic;
  if (domestic === undefined || domestic === 1) return undefined;
  return {
    id: 'domestic',
    label: 'データを国内だけに置く',
    group: 'other',
    status: 'unknown',
    note: domestic === 2 ? '決まりがあるかが未定' : '実際のリージョン設定を読まないため範囲の外',
  };
}

/** 違反の node には「要件」などの部品でない名前も入るため、図にある部品と区画の ID だけを返す。 */
export function issueComponents(board: AWSBoard, issues: BoardIssue[]): string[] {
  const ids = new Set(board.diagram.resources.map((r) => r.id));
  return [
    ...new Set(issues.map((i) => (ids.has(i.node) ? i.node : i.node.replace(/^immutable-/, '')))),
  ].filter((id) => ids.has(id));
}

export function inspectAWSBoard(board: AWSBoard): InspectionReport {
  const placement = board.mode === 'wa';
  const requirements = !!board.requirements;
  const mode = `AWS 構成図・${placement ? 'Well-Architected' : 'フリー'}${requirements ? '（要件あり）' : ''}`;
  if (!placement && !requirements) return { mode, unread: boardUnread, results: [] };
  const issues = boardIssues(board);
  const label = (id: string) => boardNodes(board).find((n) => n.id === id)?.label ?? id;
  const fromIssues = ([rule, text]: [BoardRule, string]): CheckResult => {
    const found = issues.filter((i) => i.rule === rule);
    return {
      id: rule,
      label: text,
      group: 'violation',
      status: found.length ? 'fail' : 'pass',
      ...(found.length
        ? {
            note: `違反 ${found.length} 件`,
            components: issueComponents(board, found),
            details: { violations: found.map((i) => i.message) },
          }
        : {}),
    };
  };
  const results: CheckResult[] = [];
  if (placement) results.push(...placementChecks.map(fromIssues));
  const points = boardSinglePoints(board);
  results.push({
    id: 'single-point',
    label: '1 か所で止まる部品',
    group: 'other',
    ...(points.unknown
      ? { status: 'unknown', note: points.unknown }
      : points.marks.size
        ? {
            status: 'fail',
            note: `${impactNote(points.marks, label)}${points.split.size ? `／${splitReadingNote}：${[...points.split].map(label).join('、')}` : ''}`,
            components: [...points.marks.keys()],
            details: { impacts: impactDetails(points.marks) },
          }
        : { status: 'pass' }),
  });
  const outside = outsideServicesCheck(board, points);
  if (outside) results.push(outside);
  if (board.requirements) {
    const twoRegions = board.requirements.recommendation.regions === 2;
    results.push(
      ...levelChecks
        .filter(([rule]) => twoRegions || !['level-recovery', 'level-replication'].includes(rule))
        .map(fromIssues),
    );
    const domestic = domesticCheck(board);
    if (domestic) results.push(domestic);
  }
  return { mode, unread: boardUnread, results };
}

/** 1 台あれば動く組は冗長化の欄から読むので、読まなかったものの書き方を変える。 */
export const agreementUnread = (redundant: boolean) => [
  redundant ? '冗長化の欄の値（「1 台あれば動く」を除く）' : '冗長化の欄の値',
  'IAM の中身',
  '実際の設定',
  '通信の成立',
];
/** 分岐の結果の組み合わせの上限。超える図は、一部の列だけで判定せず「判断できない」とする。 */
export const agreementRouteLimit = 512;
/**
 * 判定の結果ごとに、再生と同じ順で手順の列を作る。上限を超えたら undefined を返す。
 * 判定には 2 つ以上の結果があり、残りの展開はどれも 1 本以上の列になるので、
 * できた列とまだ展開していない選び方の合計が上限を超えた時点で打ち切る。
 * 判定が長く続いても積み上げないよう、再帰ではなく手元の一覧で展開する。
 */
function playbackRoutes(steps: AgreementStep[]): number[][] | undefined {
  const routes: number[][] = [];
  const pending: Record<string, string>[] = [{}];
  while (pending.length) {
    const choices = pending.pop()!;
    const route = agreementPlayback(steps, choices);
    const last = steps[route.at(-1)! - 1];
    if (last?.decision && !Object.hasOwn(choices, last.id))
      // 再生と同じ順に並べるため、最後の結果から積む。
      for (const outcome of [...last.outcomes!].reverse())
        pending.push({ ...choices, [last.id]: outcome });
    else routes.push(route);
    if (routes.length + pending.length > agreementRouteLimit) return undefined;
  }
  return routes;
}
/**
 * ネットワーク観点の許可の手順だけを、書いた順と分岐に沿って並べる。
 * 入口は、自分への手順を除き、どの手順の受け手にもならない送り手。
 * そこから書いた順にたどって着かない送り手が残れば、書いた順で最初のものを入口に足し、なくなるまで続ける。
 */
export function agreementStepFlows(
  chapter: AgreementChapter,
): StepFlows & { tooMany?: true; tooLarge?: true } {
  const network = chapter.steps.filter((s) => s.perspective === 'network');
  const order = playbackRoutes(network);
  if (!order) return { entries: [], routes: [], tooMany: true };
  const routes = order.map((route) =>
    route
      .map((i) => network[i - 1])
      .filter((s) => s.intent === 'allow')
      .map((s) => ({ id: s.id, source: s.source, target: s.target })),
  );
  const steps = network.filter((s) => s.intent === 'allow' && s.source !== s.target);
  const senders = [...new Set(steps.map((s) => s.source))];
  const entries = senders.filter((id) => !steps.some((s) => s.target === id));
  const reached = new Set<string>();
  // 入口ごとに分岐の列を順に見る走査も、判定のたどる量の上限に数える。
  let spent = 0;
  const add = (entry: string) => {
    reached.add(entry);
    for (const route of routes) {
      spent += route.length;
      if (spent > stepWalkLimit) return false;
      for (const id of stepReached(route, entry)) reached.add(id);
    }
    return true;
  };
  const tooLarge = (): StepFlows & { tooLarge: true } => ({
    entries: [],
    routes: [],
    tooLarge: true,
  });
  for (const entry of [...entries]) if (!add(entry)) return tooLarge();
  for (const id of senders)
    if (!reached.has(id)) {
      entries.push(id);
      if (!add(id)) return tooLarge();
    }
  return { entries: senders.filter((id) => entries.includes(id)), routes, spent };
}
export interface AgreementPoints {
  marks: Map<string, StopImpact>;
  /** 章に入口が 2 つ以上あるときの、部品ごとの止まる流れの入口。 */
  flows?: Map<string, string[]>;
  /** 終点までたどって判定した流れの数。 */
  checked: number;
  /** 入口として認めたが、終点までたどれない流れの入口。 */
  unreached: string[];
  unknown?: string;
  /** 流れごとの、部品を止めたときの結果。1 台あれば動く組は、先頭の部品で組全体を表す。 */
  outcomes?: FlowOutcomes[];
}
/** 終点までたどれない流れの理由の 1 行。 */
export const unreachedNote = (unreached: string[], label: (id: string) => string) =>
  `${unreached.map((id) => `${label(id)}の流れ`).join('、')}：この流れの終点をたどれない`;
/** 呼び出し側が結果の Map を書き換えても共有しないよう、毎回作る。 */
const tooLargePoints = (): AgreementPoints => ({
  marks: new Map(),
  checked: 0,
  unreached: [],
  unknown:
    '手順・入口・分岐の列が多く、終点までたどる量が上限を超えるため判断できない（図が大きすぎる）',
});
/** 1 台あれば動く組は、残りの部品で続くので、判定の間だけ 1 つの部品とみなす。 */
export function withRedundancies(
  chapter: AgreementChapter,
  redundant: AgreementRedundancy[],
): AgreementChapter {
  if (!redundant.length) return chapter;
  const as = (id: string) => redundant.find((r) => r.members.includes(id))?.members[0] ?? id;
  return {
    ...chapter,
    steps: chapter.steps.map((s) => ({ ...s, source: as(s.source), target: as(s.target) })),
  };
}
/** redundant は章の「1 台あれば動く」組。組の部品は、1 台だけ止まっても流れが続くので印を付けない。 */
export function agreementSinglePoints(
  original: AgreementChapter,
  componentLabel: (id: string) => string = (id) => id,
  redundant: AgreementRedundancy[] = [],
): AgreementPoints {
  const chapter = withRedundancies(original, redundant);
  const label = (id: string) =>
    redundant.find((r) => r.members[0] === id)?.label ?? componentLabel(id);
  const input = agreementStepFlows(chapter);
  if (input.tooMany)
    return {
      marks: new Map(),
      checked: 0,
      unreached: [],
      unknown: `分岐の結果の組み合わせが ${agreementRouteLimit} 通りを超えるため判断できない（分岐が多すぎる）`,
    };
  if (input.tooLarge) return tooLargePoints();
  // 自分への手順だけの章には入口がなく、点検する流れはない。
  if (
    input.routes.some((r) => r.length) &&
    input.routes.every((r) => r.every((l) => l.source === l.target))
  )
    return { marks: new Map(), checked: 0, unreached: [] };
  if (!input.routes.some((r) => r.length))
    return {
      marks: new Map(),
      checked: 0,
      unreached: [],
      unknown: chapter.steps.some((s) => s.perspective === 'network')
        ? 'ネットワークの手順がすべて「止める」で、通れる経路がないため範囲の外'
        : 'この章にネットワークの手順がないため範囲の外',
    };
  const analysis = stepFlowImpacts(input);
  if (analysis.tooLarge) return tooLargePoints();
  const base = {
    checked: analysis.flows.length,
    unreached: analysis.unreached,
    outcomes: analysis.outcomes,
  };
  if (analysis.unreached.length && !analysis.flows.length)
    return { ...base, marks: new Map(), unknown: unreachedNote(analysis.unreached, label) };
  for (const group of redundant) analysis.impacts.delete(group.members[0]);
  const marks = new Map([...analysis.impacts].map(([id, v]) => [id, v.impact]));
  return input.entries.length > 1
    ? { ...base, marks, flows: new Map([...analysis.impacts].map(([id, v]) => [id, v.flows])) }
    : { ...base, marks };
}
/**
 * known は、画面ですでに求めた章の判定。同じ判定を 2 回しないよう、章を 1 つ選んだときに渡す。
 * 部品名で書いた判定（agreementSinglePoints の label に部品名を渡したもの）であること。
 */
export function inspectAgreement(
  agreement: Agreement,
  chapterId?: string,
  known?: AgreementPoints,
): InspectionReport {
  const chapters = agreement.flows
    .flatMap((f) => f.chapters)
    .filter((c) => chapterId === undefined || c.id === chapterId);
  const label = (id: string) => agreement.components.find((c) => c.id === id)?.label ?? id;
  const points = chapters.map((chapter) => ({
    chapter,
    points:
      known && chapterId !== undefined
        ? known
        : agreementSinglePoints(
            chapter,
            label,
            agreementRedundancies(chapter, agreement.components),
          ),
  }));
  return {
    mode: '合意用の図・ネットワーク',
    unread: agreementUnread(
      chapters.some((c) => agreementRedundancies(c, agreement.components).length > 0),
    ),
    results: points.flatMap(({ chapter, points }) => [
      {
        id: `single-point:${chapter.id}`,
        label: `1 か所で止まる部品（章「${chapter.label}」）`,
        group: 'other' as const,
        ...(points.unknown
          ? { status: 'unknown' as const, note: points.unknown }
          : points.marks.size
            ? {
                status: 'fail' as const,
                note: impactNote(points.marks, label, points.flows),
                components: [...points.marks.keys()],
              }
            : { status: 'pass' as const }),
        details: {
          chapter: chapter.id,
          ...(points.marks.size ? { impacts: impactDetails(points.marks, points.flows) } : {}),
        },
      },
      // 入口として認めた流れは、終点までたどれなくても黙って消さず、判断できないに数える。
      ...(points.unreached.length && !points.unknown
        ? [
            {
              id: `flow-ends:${chapter.id}`,
              label: `流れの終点（章「${chapter.label}」）`,
              group: 'other' as const,
              status: 'unknown' as const,
              note: unreachedNote(points.unreached, label),
              components: points.unreached,
              details: { chapter: chapter.id },
            },
          ]
        : []),
    ]),
    flows: points.reduce((sum, p) => sum + p.points.checked, 0),
  };
}
