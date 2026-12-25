import { agreementRedundancies } from './agreement-redundancy.js';
import {
  agreementFactDetail,
  agreementParticipants,
  factLabels,
  perspectiveLabels,
} from './agreement-view.js';
import {
  absentAfter,
  absentBefore,
  labelWithId,
  pointItem,
  type CompareChange,
  type CompareItem,
  type CompareStatus,
  type Comparison,
} from './comparison.js';
import { stepReached } from './flow-stops.js';
import {
  agreementSinglePoints,
  agreementStepFlows,
  agreementUnread,
  unreachedNote,
  withRedundancies,
  type AgreementPoints,
} from './inspection.js';
import {
  agreementPerspectives,
  type Agreement,
  type AgreementChapter,
  type AgreementComponent,
  type AgreementFact,
  type AgreementPerspective,
  type AgreementStep,
} from './model.js';
import { agreementStopTable, stopRowLabel, type StopRow } from './stop-table.js';

/** 比べる片方。別の設計どうしでも、同じ設計の章どうしでもよい。 */
export interface AgreementSide {
  agreement: Agreement;
  chapter: AgreementChapter;
}
export interface AgreementComparison extends Comparison {
  /** ネットワークの観点の判定。図の ▲/△ にも同じ結果を使う。 */
  points?: [AgreementPoints, AgreementPoints];
}

const factLabel = (key: string) => (Object.hasOwn(factLabels, key) ? factLabels[key] : key);
const factFields = (facts: AgreementFact[]) =>
  facts.map((f): [string, string] => [factLabel(f.key), agreementFactDetail(f)]);
/** 見出しと値のうち、違うものだけを並べる。 */
function fieldChanges(before: Map<string, string>, after: Map<string, string>): string[] {
  return [...new Set([...before.keys(), ...after.keys()])].flatMap((field) => {
    const [x, y] = [before.get(field) ?? '', after.get(field) ?? ''];
    return x === y ? [] : [`${field} ${x || '（なし）'} → ${y || '（なし）'}`];
  });
}

const chapterParts = ({ agreement, chapter }: AgreementSide): AgreementComponent[] =>
  chapter.components.map((id) => agreement.components.find((c) => c.id === id)!);
/** 部品は ID で対応させる。図の中の位置は比べない。 */
function partChanges(
  before: AgreementSide,
  after: AgreementSide,
  perspectives: readonly AgreementPerspective[],
): CompareChange[] {
  const shown = new Set(
    [before, after].flatMap((side) =>
      perspectives.flatMap((p) =>
        agreementParticipants(side.agreement, side.chapter, p).map((c) => c.id),
      ),
    ),
  );
  const [old, next] = [chapterParts(before), chapterParts(after)];
  const fields = (c: AgreementComponent) =>
    new Map([
      ['名前', c.label],
      ['役割', c.role],
      ['製品', c.product ?? ''],
      ['アイコン', c.icon ?? ''],
      ...factFields(c.facts),
    ]);
  return [...new Set([...old, ...next].map((c) => c.id))].flatMap((id): CompareChange[] => {
    if (!shown.has(id)) return [];
    const [a, b] = [old.find((c) => c.id === id), next.find((c) => c.id === id)];
    const label = labelWithId(b ? next : old, id);
    if (!a || !b)
      return [
        {
          type: 'part',
          ...(a ? { before: id } : { after: id }),
          label,
          change: a ? 'remove' : 'add',
          details: [],
          components: [id],
        },
      ];
    const details = fieldChanges(fields(a), fields(b));
    return details.length
      ? [
          {
            type: 'part',
            before: id,
            after: id,
            label,
            change: 'modify',
            details,
            components: [id],
          },
        ]
      : [];
  });
}

interface Entry {
  step: AgreementStep;
  /** 図の番号札と同じ、観点の中の番号。 */
  number: number;
  label: string;
}
/** 手順の ID は設計全体で一意なので、章どうしでは対応に使えない。観点・送り手・受け手・何番目かで決める。 */
function stepEntries(side: AgreementSide, perspective: AgreementPerspective): Map<string, Entry> {
  const parts = chapterParts(side);
  const counts = new Map<string, number>();
  const entries = new Map<string, Entry>();
  let number = 0;
  for (const step of side.chapter.steps) {
    if (step.perspective !== perspective) continue;
    const pair = JSON.stringify([step.source, step.target]);
    const nth = (counts.get(pair) ?? 0) + 1;
    counts.set(pair, nth);
    entries.set(`${pair}#${nth}`, {
      step,
      number: ++number,
      label: `${perspectiveLabels[step.perspective]}・${labelWithId(parts, step.source)} → ${labelWithId(parts, step.target)}${nth > 1 ? `（${nth} 番目）` : ''}「${step.action}」`,
    });
  }
  return entries;
}
/**
 * 両方にある手順のうち、前後の並びが保たれているもの。残りは順番が変わった手順とみなす。
 * 鍵は重ならないので、修正後の位置が増えていく最も長い並びを探す。手順の多い設計でも表を作らない。
 */
function keptOrder(before: string[], after: string[]): Set<string> {
  const position = new Map(after.map((key, i) => [key, i]));
  const at = (i: number) => position.get(before[i])!;
  /** 長さごとの、最後の位置がいちばん小さい並びの終わり。 */
  const ends: number[] = [];
  const previous: (number | undefined)[] = [];
  before.forEach((_, i) => {
    let [low, high] = [0, ends.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (at(ends[middle]) < at(i)) low = middle + 1;
      else high = middle;
    }
    previous.push(low ? ends[low - 1] : undefined);
    ends[low] = i;
  });
  const kept = new Set<string>();
  for (let i = ends.at(-1); i !== undefined; i = previous[i]) kept.add(before[i]);
  return kept;
}
function stepChanges(
  before: AgreementSide,
  after: AgreementSide,
  perspective: AgreementPerspective,
): CompareChange[] {
  const [old, next] = [stepEntries(before, perspective), stepEntries(after, perspective)];
  // 分岐の元も手順の ID で書いてあるので、対応の鍵に直して比べ、表示には動作の名前を使う。
  const keys = new Map(
    [old, next].map((entries) => [
      entries,
      new Map([...entries].map(([key, e]) => [e.step.id, key])),
    ]),
  );
  const branchKey = (entries: Map<string, Entry>, step: AgreementStep) =>
    keys.get(entries)!.get(step.branch!);
  const fields = ({ step }: Entry, entries: Map<string, Entry>) =>
    new Map([
      ['動作', step.action],
      ['説明', step.description],
      ['やさしい説明', step.simpleDescription ?? ''],
      ['意図', step.intent === 'block' ? '止める設計' : '届ける設計'],
      ['判定', step.decision ?? ''],
      ['判定の結果', step.outcomes?.join('・') ?? ''],
      [
        '分岐',
        step.branch === undefined
          ? ''
          : `「${entries.get(branchKey(entries, step)!)!.step.action}」の「${step.outcome}」`,
      ],
      ['経路の終わり', step.terminal ? 'ここで終わる' : ''],
      ...factFields(step.facts),
    ]);
  // 両方にある手順は、送り手と受け手が同じ。
  const ends = (step: AgreementStep) => [...new Set([step.source, step.target])];
  const changes: CompareChange[] = [];
  const kept = keptOrder(
    [...old.keys()].filter((key) => next.has(key)),
    [...next.keys()].filter((key) => old.has(key)),
  );
  for (const key of new Set([...old.keys(), ...next.keys()])) {
    const [a, b] = [old.get(key), next.get(key)];
    if (!a || !b) {
      changes.push({
        type: 'step',
        ...(a ? { before: a.step.id } : { after: b!.step.id }),
        label: (a ?? b)!.label,
        change: a ? 'remove' : 'add',
        details: [],
        components: ends((a ?? b)!.step),
      });
      continue;
    }
    const details = [
      ...fieldChanges(fields(a, old), fields(b, next)),
      // 同じ動作の名前の判定が 2 つあると、文字だけでは元の違いが分からない。
      ...(a.step.branch !== undefined &&
      b.step.branch !== undefined &&
      branchKey(old, a.step) !== branchKey(next, b.step)
        ? ['分岐の元の手順が違う']
        : []),
      ...(kept.has(key) ? [] : [`順番 手順 ${a.number} → 手順 ${b.number}`]),
    ];
    if (details.length)
      changes.push({
        type: 'step',
        before: a.step.id,
        after: b.step.id,
        label: b.label,
        change: 'modify',
        details,
        components: ends(b.step),
      });
  }
  return changes;
}

const impactWeight = { ok: 0, degraded: 1, stop: 2 };
/** ネットワークの観点の判定。inspect と画面の印と同じ処理の結果を、比べられる形にする。 */
function judge({ agreement, chapter }: AgreementSide) {
  const parts = chapterParts({ agreement, chapter });
  const redundant = agreementRedundancies(chapter, agreement.components);
  const label = (id: string) => labelWithId(parts, id);
  const points = agreementSinglePoints(chapter, label, redundant);
  const shown = agreementParticipants(agreement, chapter, 'network');
  const rows = new Map(
    agreementStopTable(chapter, shown, points, redundant).rows.map((r) => [r.ids[0], r]),
  );
  const flowName = (entry: string) =>
    redundant.find((g) => g.members[0] === entry)?.label ?? label(entry);
  // 終点をたどれない流れが通る部品は、ほかの流れで付いた結果より重い可能性が残る。
  const lost = new Set<string>();
  if (points.unreached.length) {
    const { routes } = agreementStepFlows(withRedundancies(chapter, redundant));
    for (const entry of points.unreached)
      for (const route of routes) for (const id of stepReached(route, entry)) lost.add(id);
  }
  // 手順に出てこない部品と、自分への手順だけの部品も表では「判断できない」だが、流れを止めないことは分かっている。
  const inFlow = new Set(
    chapter.steps
      .filter((s) => s.perspective === 'network' && s.intent === 'allow' && s.source !== s.target)
      .flatMap((s) => [s.source, s.target]),
  );
  /** 印（なければ印なし）より重い可能性が残るか。1 台あれば動く組と ▲ は、ほかの流れによらず決まる。 */
  const unsure = (id: string) => {
    if (redundant.some((g) => g.members.includes(id))) return false;
    if (points.marks.get(id) === 'stop') return false;
    // 流れの入口でも、終点をたどれない別の流れの途中にあれば、止まったときの影響は分からない。
    if (lost.has(id)) return true;
    // ほかの入口は止める対象ではないので、表に行がない。
    if (!rows.has(id)) return false;
    // 表は、関係のない流れの終点をたどれないだけでも「判断できない」とするので、流れごとの判定を見る。
    return inFlow.has(id) && !points.outcomes?.some((o) => o.parts.has(id));
  };
  return { parts, redundant, label, points, shown, rows, flowName, lost, unsure };
}
type Judged = ReturnType<typeof judge>;
/** 部品が止まったときの、流れごとの重さ。同じ「止まる」でも、影響する流れが増えたら重くなったとみなす。 */
function flowWeights({ points }: Judged, row: StopRow): Map<string, number> {
  if (row.outcome === 'ok') return new Map();
  return new Map(
    (points.outcomes ?? []).flatMap(({ entry, parts }) => {
      const outcome = parts.get(row.ids[0]);
      return outcome ? [[entry, impactWeight[outcome]] as const] : [];
    }),
  );
}
function stopItems(sides: [Judged, Judged]): CompareItem[] {
  const ids = [...new Set([...sides[1].shown, ...sides[0].shown].map((c) => c.id))];
  const absent = [absentBefore, absentAfter];
  return ids.flatMap((id): CompareItem[] => {
    const rows = sides.map((s) => s.rows.get(id));
    const present = sides.map((s) => s.shown.some((c) => c.id === id));
    // 流れの入口は止める対象ではないので、どちらの図でも入口なら行にしない。
    if (rows.every((r) => !r)) return [];
    const texts = rows.map((r, i) =>
      r
        ? `${stopRowLabel(r)}${r.flows.length ? `（${r.flows.join('、')}）` : ''}`
        : present[i]
          ? '流れの入口（止める対象にしない）'
          : absent[i],
    );
    const [x, y] = rows;
    let status: CompareStatus;
    if (rows.some((r, i) => (r ? !r.outcome : present[i]))) status = 'unknown';
    else if (!x || !y) status = 'only';
    else {
      const [a, b] = [flowWeights(sides[0], x), flowWeights(sides[1], y)];
      // 片方の図で終点をたどれない流れは、影響が増えたとも減ったとも言えない。
      const unreached = new Set(sides.flatMap((s) => s.points.unreached));
      const steps = [...new Set([...a.keys(), ...b.keys()])]
        .filter((entry) => !unreached.has(entry))
        .map((entry) => (b.get(entry) ?? 0) - (a.get(entry) ?? 0));
      status = steps.some((s) => s > 0)
        ? 'worse'
        : sides.some((s) => s.lost.has(id))
          ? 'unknown'
          : steps.some((s) => s < 0)
            ? 'better'
            : 'same';
    }
    return [
      {
        id: `part:${id}`,
        components: [id],
        label: `${sides[present[1] ? 1 : 0].label(id)} が止まったら`,
        status,
        before: texts[0],
        after: texts[1],
        notes: rows.flatMap((r, i) => (r?.note ? [`${i ? '修正後' : '修正前'}：${r.note}`] : [])),
      },
    ];
  });
}
/** 終点をたどれない流れは、2 つの図で同じでも「変わらない」とは言わない。 */
function flowEndItem(sides: [Judged, Judged]): CompareItem[] {
  const lost = sides.map((s) => (s.points.unknown ? [] : s.points.unreached));
  if (lost.every((l) => !l.length)) return [];
  const [before, after] = lost.map((l, i) =>
    l.length || sides[i].points.unknown ? '判断できない' : 'たどれる',
  );
  return [
    {
      id: 'flow-ends',
      label: '流れの終点',
      status: 'unknown',
      components: [...new Set(lost.flat())],
      before,
      after,
      notes: lost.flatMap((l, i) =>
        l.length ? [`${i ? '修正後' : '修正前'}：${unreachedNote(l, sides[i].flowName)}`] : [],
      ),
    },
  ];
}

/**
 * 合意用の 2 つの章の違いを計算する。図は書き換えず、値も補わない。
 * perspective を渡すと、その観点の図に出るものだけを比べる。▲/△ と止まる流れはネットワークの観点だけにある。
 */
export function compareAgreements(
  before: AgreementSide,
  after: AgreementSide,
  perspective?: AgreementPerspective,
): AgreementComparison {
  const perspectives = perspective ? [perspective] : agreementPerspectives;
  const network = perspectives.includes('network');
  const judged: [Judged, Judged] | undefined = network ? [judge(before), judge(after)] : undefined;
  const marked = ({ parts, label, points, unsure }: Judged) => ({
    parts: new Map(
      parts.map((c) => [
        c.id,
        { id: c.id, label: label(c.id), impact: points.marks.get(c.id), unsure: unsure(c.id) },
      ]),
    ),
    unknown: points.unknown,
  });
  const chapters = [before, after].map(({ chapter }) => `「${chapter.label}」（${chapter.id}）`);
  const unread = [
    'コードとの対応',
    ...(judged
      ? agreementUnread(judged.some((j) => j.redundant.length > 0))
      : ['IAM の中身', '実際の設定', '通信の成立']),
  ];
  return {
    unread,
    scope: `比べた範囲：合意用の図・${perspective ? perspectiveLabels[perspective] : '4 つの観点'}・修正前の章${chapters[0]}・修正後の章${chapters[1]}／手順と部品の違い${network ? '、ネットワークの観点の 1 か所で止まる部品と、止まったら影響する流れ' : ''}／読まなかったもの：${unread.join('、')}`,
    items: judged ? [pointItem(marked(judged[0]), marked(judged[1])), ...flowEndItem(judged)] : [],
    ...(judged ? { stops: stopItems(judged), points: [judged[0].points, judged[1].points] } : {}),
    changes: [
      ...partChanges(before, after, perspectives),
      ...perspectives.flatMap((p) => stepChanges(before, after, p)),
    ],
  };
}
