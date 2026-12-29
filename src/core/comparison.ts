import { stopImpactLabels, type StopImpact } from './flow-stops.js';

/** only は片方の図にしかない項目。良し悪しを比べられないので、終了コードに数えない。 */
export type CompareStatus = 'worse' | 'unknown' | 'better' | 'excepted' | 'same' | 'only';
export const compareStatusLabels: Record<CompareStatus, string> = {
  worse: '悪くなった',
  unknown: '判断できない',
  better: '良くなった',
  // 図は直っていないので、良くなったとは分ける。
  excepted: '例外にした',
  same: '変わらない',
  only: '片方の図だけ',
};
export interface CompareItem {
  id: string;
  label: string;
  status: CompareStatus;
  before: string;
  after: string;
  /** 増えた・減ったものの名前や、判断できない理由。 */
  notes: string[];
  /** 違いのあった部品か区画の ID。修正前と修正後の両方の ID を含む。 */
  components?: string[];
  /** CLI の JSON に足す、文にする前の値。 */
  details?: Record<string, unknown>;
}
export interface CompareChange {
  type: 'part' | 'line' | 'step' | 'frame' | 'group';
  /** 図の強調に使う ID。片方にしかなければ、もう片方は undefined。 */
  before?: string;
  after?: string;
  label: string;
  change: 'add' | 'remove' | 'modify';
  details: string[];
  /** 部品そのものか、線・手順の両端の部品の ID。 */
  components?: string[];
}
export interface Comparison {
  scope: string;
  /** 比べなかった情報の種類。scope の文にも入る。 */
  unread: string[];
  items: CompareItem[];
  changes: CompareChange[];
  /**
   * 部品ごとの「止まったら影響する流れ」。直列の部品を足すだけで増えるため、
   * 項目の数と終了コードには数えない。
   */
  stops?: CompareItem[];
}

export const absentBefore = '修正前の図にない';
export const absentAfter = '修正後の図にない';
export const changeLabels = { add: '追加', remove: '削除', modify: '変更' } as const;
/** 色が見分けられなくても分かるよう、変更の種類を記号と文字で付ける。 */
export const compareMarkLabels: Record<CompareChange['change'], string> = {
  add: '＋追加',
  remove: '−削除',
  modify: '変更',
};
export const changeTypeLabels = {
  part: '部品',
  line: '線',
  step: '手順',
  frame: '枠',
  group: 'SG',
} as const;
export const stopsHeading = '部品が止まったら影響する流れ（項目の数と終了コードには数えない）';

/** 手で直したファイルでも、項目の書いた順の違いは違いに数えない。 */
export const stable = (value: unknown) =>
  JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
/** 同じ名前のものがあれば、ID を添えて区別する。 */
export const labelWithId = (items: { id: string; label: string }[], id: string) => {
  const label = items.find((n) => n.id === id)!.label;
  return items.filter((n) => n.label === label).length > 1 ? `${label}（${id}）` : label;
};

export interface MarkedParts {
  /** 2 つの図で同じ部品を指す鍵ごとの、名前と ▲/△。 */
  parts: Map<
    string,
    {
      id: string;
      label: string;
      impact?: StopImpact;
      /** 終点をたどれない流れがあり、impact（なければ印なし）より重い可能性が残る。 */
      unsure?: boolean;
    }
  >;
  unknown?: string;
}
const impactWeight = (impact: StopImpact | undefined) =>
  impact === 'stop' ? 2 : impact === 'partial' ? 1 : 0;
type MarkedPart = MarkedParts['parts'] extends Map<string, infer T> ? T : never;
/** 判定できない部品は、最も軽い場合と最も重い場合の幅で見る。幅が重ならないときだけ増減が決まる。 */
const impactRange = (part: MarkedPart | undefined) => {
  const least = impactWeight(part?.impact);
  return { least, most: part?.unsure ? impactWeight('stop') : least };
};
/** ▲/△ を件数ではなく部品ごとに比べ、1 つ直して別の 1 つを増やした図を「変わらない」としない。 */
export function pointItem(a: MarkedParts, b: MarkedParts): CompareItem {
  const count = ({ parts, unknown }: MarkedParts) => {
    const marks = (impact: StopImpact) =>
      [...parts.values()].filter((p) => p.impact === impact).length;
    if (unknown) return '判断できない';
    const unsure = [...parts.values()].filter((p) => p.unsure && !p.impact).length;
    return `${stopImpactLabels.stop.mark} ${marks('stop')} 件・${stopImpactLabels.partial.mark} ${marks('partial')} 件${unsure ? `・判断できない ${unsure} 件` : ''}`;
  };
  const item = {
    id: 'single-point',
    label: '1 か所で止まる部品',
    before: count(a),
    after: count(b),
  };
  const unknown = [
    ...(a.unknown ? [`修正前：${a.unknown}`] : []),
    ...(b.unknown ? [`修正後：${b.unknown}`] : []),
  ];
  if (unknown.length) return { ...item, status: 'unknown', notes: unknown };
  const text = ({ impact, unsure }: MarkedPart) =>
    impact
      ? `${stopImpactLabels[impact].mark}${stopImpactLabels[impact].text}${unsure ? '（ほかの流れは判断できない）' : ''}`
      : unsure
        ? '判断できない'
        : '印なし';
  let worse = false,
    better = false,
    unsure = false;
  const components = new Set<string>();
  const notes = [...new Set([...a.parts.keys(), ...b.parts.keys()])].flatMap((key) => {
    const [x, y] = [a.parts.get(key), b.parts.get(key)];
    const [from, to] = [impactRange(x), impactRange(y)];
    if (to.least > from.most) worse = true;
    else if (to.most < from.least) better = true;
    else if (x?.unsure || y?.unsure) unsure = true;
    else return [];
    for (const part of [x, y]) if (part) components.add(part.id);
    return [`${(y ?? x)!.label}：${x ? text(x) : absentBefore} → ${y ? text(y) : absentAfter}`];
  });
  return {
    ...item,
    status: worse ? 'worse' : unsure ? 'unknown' : better ? 'better' : 'same',
    notes,
    components: [...components],
  };
}

/** inspect と数字の意味をそろえる。悪くなった項目があれば、判断できない項目より先に知らせる。 */
export function comparisonExitCode(comparison: Comparison): 0 | 2 | 3 {
  const has = (status: CompareStatus) => comparison.items.some((i) => i.status === status);
  return has('worse') ? 2 : has('unknown') ? 3 : 0;
}
export const comparisonSummary = ({ items, stops }: Comparison): string =>
  (['worse', 'unknown', 'better', 'excepted', 'same', 'only'] as const)
    // 例外は AWS 構成図の違反にだけ付くので、流れの表を持つ合意用の図では数えない。
    .filter((status) => !stops || status !== 'excepted')
    .map(
      (status) =>
        `${compareStatusLabels[status]} ${items.filter((i) => i.status === status).length} 項目`,
    )
    .join('・');
export const compareItemLine = (i: CompareItem): string =>
  `${compareStatusLabels[i.status]}：${i.label}：${i.before} → ${i.after}`;
export const compareChangeLine = (c: CompareChange): string =>
  `${changeLabels[c.change]}：${changeTypeLabels[c.type]} ${c.label}${c.details.length ? `（${c.details.join('、')}）` : ''}`;
export function comparisonLines(comparison: Comparison): string[] {
  const { items, changes, stops } = comparison;
  const lines = (i: CompareItem) => [compareItemLine(i), ...i.notes.map((note) => `  ${note}`)];
  return [
    comparison.scope,
    comparisonSummary(comparison),
    ...items.flatMap(lines),
    ...(stops?.length ? [stopsHeading, ...stops.flatMap(lines).map((line) => `  ${line}`)] : []),
    changes.length ? `図の違い ${changes.length} 件` : '図の違いはありません',
    ...changes.map((c) => `  ${compareChangeLine(c)}`),
  ];
}
