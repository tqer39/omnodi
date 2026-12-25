import {
  agreementAnnotations,
  agreementFactDetail,
  agreementStrokeAllowance,
} from '../core/agreement-details.js';
import { isAgreementIconType } from '../core/agreement-icons.js';
import { agreementBranchLegend } from '../core/agreement-legend.js';
import { agreementRedundancyNote } from '../core/agreement-redundancy.js';
import {
  agreementDescription,
  agreementHeading,
  agreementHeadingColumns,
  agreementIconGap,
  agreementIconSize,
  agreementLineKey,
  agreementNodeBadge,
  agreementNodeSubtitle,
  agreementParameterRows,
  agreementParameterSubtitle,
  agreementStackBounds,
  agreementStepBadgeWidth,
  agreementStepLabel,
  agreementSubtitleLines,
  agreementTextLines,
  agreementTextWidth,
  factLabels,
  layoutAgreement,
  perspectiveLabels,
  routeAgreement,
  simpleFactLabels,
  tentative,
} from '../core/agreement-view.js';
import type { AgreementNode } from '../core/agreement-view.js';
import { attackLegend, type AgreementAttackView, type AttackMark } from '../core/attack-reach.js';
import { stopImpactLabels } from '../core/flow-stops.js';
import {
  inspectionScopeLine,
  inspectionSummaryLine,
  stopFlowSuffix,
  type AgreementPoints,
  type InspectionReport,
} from '../core/inspection.js';
import type {
  Agreement,
  AgreementFact,
  AgreementPerspective,
  AgreementStep,
} from '../core/model.js';
import { esc as escape } from '../html.js';
import { agreementIcon } from './icon-store.js';

const wrap = agreementTextLines;
const svgText = (
  text: string,
  x: number,
  y: number,
  size: number,
  className = '',
  fontSize?: number,
  lines = wrap(text, size),
): string =>
  `<text class="${className}" x="${x}" y="${y}" ${fontSize ? `style="font-size:${fontSize}px"` : ''}>${lines
    .map(
      (line, i) =>
        `<tspan x="${x}" dy="${i ? (fontSize ? fontSize + 5 : 19) : 0}">${escape(line)}</tspan>`,
    )
    .join('')}</text>`;
/**
 * 印の注記の枠と、部品・線・番号札・ほかの注記の枠との座標の空き。
 * 見た目の空き 16px に、注記の枠線（0.5）と、相手のいちばん太い線（止める印 5、印付きの部品の枠 3.5）の半分ずつを足す。
 */
const pointNoteGap = 16 + 0.5 / 2 + 5 / 2;
/**
 * 部品の上へ入る線を避けるとき、印の注記を折り返す文字数。6 は「▲ 止まると」と「全体停止」、
 * 9 は「変更・▲ 止まると」と「全体停止」に分かれる幅。
 */
const narrowPointColumns = [6, 9];
/** 乗っ取りの届き方の文は長いので、行数が増えないよう、広い幅から順に試す。 */
const attackPointColumns = [11, 10, 9, 8, 7, 6];
/** 部品の中の名前・補助行・設定値の行の間。 */
const nodeTextGap = 2;
/** 図に描く箱。1 台あれば動く組をまとめた箱は、入っている部品と箱に書く文を持つ。 */
export interface ShownNode extends AgreementNode {
  members: AgreementNode[];
  note?: string;
}
/** 1 行に入らなければ、まず「のうち」の後で分ける。 */
const noteLines = (note: string, columns: number): string[] =>
  agreementTextWidth(note) <= columns
    ? [note]
    : note.split(/(?<=のうち) /).flatMap((part) => wrap(part, columns));
/** 「やさしく」では組を 1 つの箱にする。箱は、くわしくで 1 台ずつ出す範囲をそのままおおう。 */
function shownNodes(layout: ReturnType<typeof layoutAgreement>, merge: boolean): ShownNode[] {
  const merged = (merge ? (layout.redundant ?? []) : []).flatMap((group) => {
    const bounds = agreementStackBounds(layout, group);
    return bounds ? [{ group, bounds }] : [];
  });
  return layout.nodes.flatMap((n): ShownNode[] => {
    const found = merged.find(({ group }) => group.members.includes(n.component.id));
    if (!found) return [{ ...n, members: [n] }];
    const { group, bounds } = found;
    if (group.members[0] !== n.component.id) return [];
    return [
      {
        ...n,
        ...bounds,
        component: { ...n.component, label: group.label },
        members: group.members.map((id) => layout.nodes.find((m) => m.component.id === id)!),
        note: agreementRedundancyNote(group),
      },
    ];
  });
}
/**
 * 乗っ取りの届き方の枠。▲/△ の二重枠と取り違えないよう、部品の左右の縁の内側に縦の帯を描く。
 * 足がかりは左だけ、機密データは左右。文字と「仮」の札には重ねない。
 */
function attackBars(n: ShownNode, kinds: AttackMark['kind'][]): string {
  const target = kinds.some((k) => k !== 'foothold');
  const left = target || kinds.includes('foothold');
  const bar = (x: number) =>
    `<path class="attack-bar" d="M ${x} ${n.y + 7} V ${n.y + n.height - 7}"/>`;
  return `${left ? bar(n.x + 5) : ''}${target ? bar(n.x + n.width - 5) : ''}`;
}
type AgreementLayout = ReturnType<typeof layoutAgreement>;
/** 同じ線に重ねて描く手順。indexes は手順の番号 − 1。 */
export type AgreementBundles = Map<string, { s: AgreementStep; indexes: number[] }>;
/** 線と箱の置き方を決める。線と番号が重ならない配置を作れなければ例外を投げる。 */
export function arrangeAgreementFigure(
  layout: AgreementLayout,
  merge: boolean,
): { bundles: AgreementBundles; nodes: ShownNode[] } {
  const bundles: AgreementBundles = new Map();
  layout.steps.forEach((s, i) => {
    const key = agreementLineKey(s);
    const bundle = bundles.get(key) ?? { s, indexes: [] };
    bundle.indexes.push(i);
    bundles.set(key, bundle);
  });
  for (const { s, indexes } of bundles.values()) routeAgreement(layout, s, indexes[0]);
  return { bundles, nodes: shownNodes(layout, merge) };
}
export const agreementFactLabel = (key: string, detailed: boolean): string => {
  const labels = detailed ? factLabels : simpleFactLabels;
  return Object.hasOwn(labels, key) ? labels[key] : key;
};
/** 観点ごとに、線に添える情報。 */
export const agreementEdgeKeys = (perspective: AgreementPerspective): string[] =>
  perspective === 'process'
    ? ['protocol']
    : perspective === 'network'
      ? ['port', 'protocol']
      : perspective === 'authentication'
        ? ['authMethod', 'tokenType', 'permissionScope']
        : ['permission', 'encryption'];
/** 「詳細」では観点ごとの項目に加え、書かれた設定値をすべて出す。 */
export const allFactKeys = (keys: string[], facts: AgreementFact[]): string[] => [
  ...new Set([...keys, ...facts.map((f) => f.key)]),
];
export interface AgreementFigureInput {
  agreement: Agreement;
  layout: AgreementLayout;
  bundles: AgreementBundles;
  nodes: ShownNode[];
  perspective: AgreementPerspective;
  detailed: boolean;
  parameterView: boolean;
  parameterable: boolean;
  /** 今の手順。0 は全体像。 */
  position: number;
  build: boolean;
  /** 選んだ経路にある手順の番号。描き足しのときに使う。 */
  route: number[];
  camera: { x: number; y: number; scale: number };
  reducedMotion: boolean;
  points?: AgreementPoints;
  inspection?: InspectionReport;
  /** 乗っ取りの届き方。points とは同時に渡さない。 */
  attack?: AgreementAttackView;
  sourceLegend: string[];
  /** 印の注記の文字の大きさの下限。 */
  minPointFont: number;
  /** 1 つのページに図を 2 つ描くとき、矢印などの定義が混ざらないようにする接頭辞。 */
  idPrefix?: string;
  /** 比べる画面で部品に付ける外枠の種類と文字。▲/△ の注記と 1 つにまとめて置く。 */
  marks?: ReadonlyMap<string, { className: string; text: string }>;
}
export interface AgreementFigure {
  visible: (id: string) => boolean;
  redundantLegend: string[];
  /** 図に置けなかったか、省略した注記。 */
  overflowDetails: Parameters<typeof agreementAnnotations>[1];
  /** 図に置けなかった注記があるか。 */
  missing: boolean;
  /** 乗っ取りの届き方の凡例。図に出せなかった印と線も含む。 */
  attackNotes: string[];
  /** 印の注記の文字の大きさ。印がなければ 0。 */
  pointFont: number;
}

/**
 * 部品の中身（アイコン・名前・補助行・設定値）を上から積み、まとまり全体を枠の中央へ置く。
 * 字体ごとに上下の幅が違うため、描いた後の実寸で決める。枠に入らず外した補助行の全文を返す。
 */
function centerNodes(svg: SVGSVGElement, nodes: ShownNode[], parameterView: boolean): string[] {
  const omitted: string[] = [];
  // 測ってから動かすと、部品ごとに配置を計算し直さずに済む。
  const measured = nodes.map((n) => {
    const node = svg.querySelector<SVGGElement>(
      `.node[data-component="${CSS.escape(n.component.id)}"]`,
    )!;
    const texts = [
      ...node.querySelectorAll<SVGTextElement>('.node-label, .node-subtitle, .node-parameter'),
    ].map((element) => {
      const box = element.getBBox();
      // 「詳細」の行は配置が 1 行 18px で高さを確保している。字面の高さが違う字体でも行の間隔を変えない。
      const height = parameterView && !element.matches('.node-label') ? 16 : box.height;
      return { element, box, height };
    });
    return { n, node, texts, icon: node.querySelector<SVGImageElement>('.node-icon') };
  });
  for (const { n, node, texts, icon } of measured) {
    const iconHeight = icon ? agreementIconSize + agreementIconGap : 0;
    const total = () => iconHeight + texts.reduce((sum, t) => sum + t.height, 0);
    const subtitles = texts.filter((t) => t.element.matches('.node-subtitle'));
    if (!parameterView && subtitles.length && total() > n.height) {
      // 14px を下回る縮小はせず、補助情報は図の下の部品説明に残す。
      const full = subtitles[0].element.querySelector('title')!.textContent!;
      omitted.push(`${n.component.label}：${full}`);
      node.querySelector('title')!.textContent += `：${full}`;
      for (const t of subtitles) {
        t.element.remove();
        texts.splice(texts.indexOf(t), 1);
      }
    }
    // 字面の高い字体で行が枠から出るときは、行の間から詰める。
    const gap = Math.min(
      nodeTextGap,
      Math.max(0, n.height - 4 - total()) / Math.max(1, texts.length - 1),
    );
    let top = n.y + (n.height - total() - gap * (texts.length - 1)) / 2;
    icon?.setAttribute('y', String(top));
    top += iconHeight;
    for (const { element, box, height } of texts) {
      const y = top + (height - box.height) / 2;
      element.setAttribute('y', String(Number(element.getAttribute('y')) + y - box.y));
      top += height + gap;
    }
  }
  return omitted;
}
/**
 * 図を SVG に描く。操作は付けず、再生やキー操作は呼び出し側が受け持つ。
 * 文字の高さを測って中央へそろえるため、svg は画面の中に置いてから渡す。
 */
export function drawAgreementFigure(
  svg: SVGSVGElement,
  {
    agreement,
    layout,
    bundles,
    nodes,
    perspective,
    detailed,
    parameterView,
    parameterable,
    position,
    build,
    route,
    camera,
    reducedMotion,
    points,
    inspection,
    attack,
    sourceLegend,
    minPointFont,
    idPrefix = '',
    marks,
  }: AgreementFigureInput,
): AgreementFigure {
  const step = layout.steps[position - 1];
  const crowded =
    layout.nodes.length > 8 && layout.nodes.some((n) => n.height < 50 || n.width < 100);
  const routePositions = new Set(route);
  const restrictBuild = build && layout.steps.some((s) => !!s.decision);
  const componentLabel = (id: string) => agreement.components.find((c) => c.id === id)?.label ?? id;

  const seenNodes = new Set(
    route
      .filter((i) => i <= position)
      .flatMap((i) => [layout.steps[i - 1].source, layout.steps[i - 1].target]),
  );
  const visible = (id: string) =>
    !build ||
    (position > 0 &&
      (seenNodes.has(id) || !layout.steps.some((s) => s.source === id || s.target === id)));
  const active = new Set(
    step ? [step.source, ...(step.intent === 'block' ? [] : [step.target])] : [],
  );
  const description = layout.steps
    .map(
      (s, i) =>
        `${i + 1}. ${agreement.components.find((c) => c.id === s.source)?.label}から${agreement.components.find((c) => c.id === s.target)?.label}へ、${s.action}。${agreementDescription(s, detailed)}${s.decision ? ` 判定条件：${s.decision}。結果：${s.outcomes?.join('、')}。` : ''}${s.branch ? ` 経路：${s.branch} の「${s.outcome}」。` : ''}${s.terminal ? ' この応答で経路を終了。' : ''}`,
    )
    .join(' ');
  const headings = layout.groups.map((original) => {
    const group = {
      ...original,
      label: detailed
        ? original.label
        : original.label
            .replace(/^区画：/, '場所：')
            .replace(/^信頼の段階：/, '信用の度合：')
            .replace(/^システム自身の権限$/, 'システムの操作権限')
            .replace(/^共通・区分未定$/, '共通・分類未定'),
    };
    return { group, heading: agreementHeading(group) };
  });
  let content = `<title id="${idPrefix}map-title">${escape(perspectiveLabels[perspective])}</title><desc id="${idPrefix}map-description">${escape([...headings.map(({ group }) => group.label), description || 'この観点のステップはありません。', ...nodes.flatMap((n) => (n.note ? [`${n.component.label}：${n.note}`] : []))].join('。'))}</desc><defs><marker id="${idPrefix}arrow" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto"><path d="M0 0 L10 5 L0 10 Z"/></marker>${attack ? `<marker id="${idPrefix}attack-arrow" class="attack-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="16" markerHeight="16" orient="auto"><path d="M0 0 L10 5 L0 10 Z"/></marker>` : ''}</defs><g class="world" transform="translate(${camera.x} ${camera.y}) scale(${camera.scale})">`;
  content += layout.groups
    .map(
      (g) =>
        `<g class="region ${g.tentative ? 'tentative' : ''}" data-group="${escape(g.id)}" ${build && position === 0 ? 'visibility="hidden"' : ''}><rect x="${g.x}" y="${g.y}" width="${g.width}" height="${g.height}" rx="8"/></g>`,
    )
    .join('');
  // 部品の枠は ▲/△ に使うので、その外側に別の枠を描く。矢印の先を隠さないよう、線より下に置く。
  content += nodes
    .map((n) => {
      const mark = marks?.get(n.component.id);
      return mark
        ? `<g class="mark-frame ${escape(mark.className)}" data-mark="${escape(n.component.id)}"><rect class="change-box" x="${n.x - 5}" y="${n.y - 5}" width="${n.width + 10}" height="${n.height + 10}" rx="10"/></g>`
        : '';
    })
    .join('');
  content += [...bundles.values()]
    .sort(
      (a, b) => Number(a.indexes.includes(position - 1)) - Number(b.indexes.includes(position - 1)),
    )
    .map(({ s, indexes }) => {
      const i = indexes[0];
      const line = routeAgreement(layout, s, i);
      const shownIndexes = restrictBuild
        ? indexes.filter((j) => routePositions.has(j + 1) && j < position)
        : indexes;
      const hidden = build && !indexes.some((j) => routePositions.has(j + 1) && j < position);
      const active = shownIndexes.includes(position - 1);
      const status = (
        active ? tentative(step.facts) : shownIndexes.some((j) => tentative(layout.steps[j].facts))
      )
        ? 'tentative'
        : '';
      const arrowSegment = line.points
        .slice(1)
        .map((p, j) => ({
          a: line.points[j],
          b: p,
          length: Math.hypot(p.x - line.points[j].x, p.y - line.points[j].y),
        }))
        .sort((a, b) => b.length - a.length)
        .flatMap((segment) =>
          [0.5, 0.25, 0.75].map((t) => ({
            ...segment,
            x: segment.a.x + (segment.b.x - segment.a.x) * t,
            y: segment.a.y + (segment.b.y - segment.a.y) * t,
            room: Math.min(t, 1 - t) * segment.length,
          })),
        )
        .find(
          ({ x, y, room }) =>
            room >= 10 &&
            Math.hypot(x - line.endX, y - line.endY) >= 20 &&
            !(
              x > line.badge.x - 10 &&
              x < line.badge.x + line.badge.width + 10 &&
              y > line.badge.y - 10 &&
              y < line.badge.y + line.badge.height + 10
            ),
        );
      const onRoute =
        s.intent === 'allow' &&
        !!attack?.segments.some((p) => p.source === s.source && p.target === s.target);
      const directionArrow =
        active && reducedMotion && s.intent === 'block' && arrowSegment
          ? (() => {
              const { a, b, length, x, y } = arrowSegment;
              const dx = (b.x - a.x) / length,
                dy = (b.y - a.y) / length;
              return `<g mask="url(#${idPrefix}flow-mask)"><path class="flow-direction" d="M ${x + dx * 6} ${y + dy * 6} L ${x - dx * 5 + dy * 4} ${y - dy * 5 - dx * 4} L ${x - dx * 5 - dy * 4} ${y - dy * 5 + dx * 4} Z"/></g>`;
            })()
          : '';
      const numbers = shownIndexes.map((j) => j + 1);
      const all = numbers.join('・');
      const overviewLabel = shownIndexes.length ? agreementStepLabel(shownIndexes) : '';
      const label = active ? String(position) : overviewLabel;
      const badgeWidth = agreementStepBadgeWidth(active ? [position - 1] : shownIndexes);
      const badge = `<rect class="step-badge" x="${line.x - badgeWidth / 2}" y="${line.y - 11}" width="${badgeWidth}" height="22" rx="11"/><text x="${line.x}" y="${line.y + 4}">${label}</text>${status ? `<text class="provisional ${line.boundary ? 'stop-status' : ''}" x="${line.x}" y="${line.y + 27}">仮</text>` : ''}`;
      return `<g class="edge ${status} ${s.intent === 'block' ? 'blocked' : ''} ${active ? 'active' : step ? 'unrelated' : ''}${onRoute ? ' attack-route' : ''}" data-step="${escape(s.id)}" data-current-step="${active ? escape(step.id) : ''}" data-status-side="${line.statusTop ? 'top' : 'bottom'}" data-source="${escape(s.source)}" data-target="${escape(s.target)}" ${hidden ? 'visibility="hidden"' : ''}><title>ステップ ${all}${status ? '、仮の情報あり' : ''}${onRoute ? '、乗っ取りの経路' : ''}</title><path d="${line.d}" ${s.intent === 'block' ? '' : `marker-end="url(#${idPrefix}${onRoute ? 'attack-arrow' : 'arrow'})"`}/>${active && !reducedMotion ? `<g mask="url(#${idPrefix}flow-mask)"><circle class="flow-dot" r="4" aria-hidden="true"><animateMotion dur="1.6s" repeatCount="indefinite" path="${line.d}" ${s.intent === 'block' ? 'keyPoints="0;1;1" keyTimes="0;0.8;1" calcMode="linear"' : ''}/></circle></g>` : ''}${directionArrow}${s.intent === 'block' ? `<path class="stop-mark" d="M ${line.endX - 7} ${line.endY - 7} l14 14 m0 -14 l-14 14"/>` : ''}${line.leader ? `<path class="badge-leader" d="${line.leader.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ')}"/><circle class="badge-anchor" cx="${line.leader[0].x}" cy="${line.leader[0].y}" r="3"/>` : ''}${badge}</g>`;
    })
    .join('');
  const edgeKeys = agreementEdgeKeys(perspective);
  const diagramFacts = (facts: AgreementFact[], keys: string[], includeUnknown: boolean) =>
    [...keys]
      .sort(
        (a, b) =>
          Number(facts.some((f) => f.key === b && f.state !== 'undecided')) -
          Number(facts.some((f) => f.key === a && f.state !== 'undecided')),
      )
      .flatMap((key) => {
        const values = [
          ...new Set(
            facts
              .filter((f) => f.key === key && f.state !== 'undecided')
              .map((f) => agreementFactDetail(f)),
          ),
        ];
        if (!values.length && includeUnknown) values.push('未定');
        const label =
          (
            {
              protocol: '通信',
              authMethod: '認証',
              tokenType: 'トークン',
              permissionScope: '範囲',
              permission: '許可',
            } as Record<string, string>
          )[key] || agreementFactLabel(key, detailed);
        return values.map((value) => `${label}：${value}`);
      })
      .join('／');
  // 「詳細」では観点ごとの項目に加え、書かれた設定値をすべて出す。
  const withAll = (keys: string[], facts: AgreementFact[]) =>
    parameterView ? allFactKeys(keys, facts) : keys;
  const requests: Parameters<typeof agreementAnnotations>[1] = [];
  if (detailed) {
    for (const { s, indexes } of bundles.values()) {
      const shownIndexes = restrictBuild
        ? indexes.filter((j) => routePositions.has(j + 1) && j < position)
        : indexes;
      const current = shownIndexes.includes(position - 1);
      if (build && !indexes.some((j) => routePositions.has(j + 1) && j < position)) continue;
      if ((crowded || step) && !current) continue;
      const actualFacts = current ? step.facts : shownIndexes.flatMap((i) => layout.steps[i].facts);
      const lineKeys = withAll(edgeKeys, actualFacts);
      const text = diagramFacts(actualFacts, lineKeys, current);
      if (text) {
        const line = routeAgreement(layout, s, indexes[0]);
        requests.push({
          id: current ? step.id : s.id,
          text: `${current ? position : agreementStepLabel(shownIndexes)} ${text}`,
          provisional: actualFacts.some((f) => lineKeys.includes(f.key) && f.state === 'tentative'),
          anchor: { x: line.x, y: line.y },
          // 「詳細」の長い設定値も、狭い図では線と部品の間の空きに入る幅で折り返す。
          ...(parameterView
            ? {
                words: true,
                maxDistance: layout.width < 700 ? 110 : 200,
                ...(layout.width < 700
                  ? { columns: Math.floor((layout.width / 2 - 60) / 14), maxLines: 4 }
                  : {}),
              }
            : {}),
        });
      }
    }
    if (perspective === 'network')
      for (const g of layout.groups) {
        const members = layout.nodes.filter((n) => n.group === g.id);
        if (build && !members.some((n) => visible(n.component.id))) continue;
        const current = members.some(
          (n) => active.has(n.component.id) || step?.target === n.component.id,
        );
        if ((crowded || step) && !current) continue;
        const facts = members.flatMap((n) =>
          n.component.facts.filter((f) => f.key === 'zoneReason'),
        );
        const knownReasons = [
          ...new Set(
            facts.filter((f) => f.state !== 'undecided').map((f) => agreementFactDetail(f)),
          ),
        ];
        const text = knownReasons.length
          ? `理由：${knownReasons.join('／')}`
          : step && current
            ? '理由：未定'
            : '';
        if (text)
          requests.push({
            id: g.id,
            text,
            fullText: `${g.label}：${text}`,
            provisional: tentative(facts),
            anchor: { x: g.x + g.width / 2, y: g.y + 54 },
            bounds: { x: g.x + 8, y: g.y + 6, width: g.width - 16, height: g.height - 12 },
            maxLines: window.innerWidth <= 700 ? 1 : 3,
          });
      }
    if (perspective === 'network')
      for (const n of layout.nodes) {
        if (build && !visible(n.component.id)) continue;
        const current =
          !!step && (step.source === n.component.id || step.target === n.component.id);
        if ((crowded || step) && !current) continue;
        const fact = n.component.facts.find((f) => f.key === 'redundancy');
        if ((!fact || fact.state === 'undecided') && !current) continue;
        requests.push({
          id: `node:${n.component.id}`,
          text: `${n.component.label}：冗長化：${agreementFactDetail(fact)}`,
          provisional: fact?.state === 'tentative',
          anchor: { x: n.x + n.width / 2, y: n.y + n.height + 20 },
        });
      }
  }
  // 印の注記は部品のすぐ上に寄せ、隣に置けたときだけ部品名を省く。全文は title と凡例に残す。
  const pointText = (id: string, named: boolean) => {
    const impact = points?.marks.get(id);
    const label = layout.nodes.find((n) => n.component.id === id)!.component.label;
    const texts = [
      marks?.get(id)?.text,
      impact &&
        `${stopImpactLabels[impact].mark} ${stopImpactLabels[impact].text}${stopFlowSuffix(points!.flows?.get(id), componentLabel)}`,
      ...(attack?.marks.get(id) ?? []).map((m) => m.text),
    ].filter(Boolean);
    return `${texts.join('・')}${named ? `：${label}` : ''}`;
  };
  // 図は枠に合わせて縮むため、画面上で 14px を割らないよう図の座標での大きさを上げる。
  const shown = svg.getBoundingClientRect();
  const scale =
    shown.width > 0 && shown.height > 0
      ? Math.min(shown.width / layout.width, shown.height / layout.height)
      : 1;
  let pointFont = 0;
  // 自由な拡大縮小（camera.scale）で縮めたときも、画面上で 14px を割らないようにする。
  const font = Math.max(14, Math.ceil(14 / Math.min(1, scale * camera.scale)), minPointFont);
  for (const n of layout.nodes) {
    const { id } = n.component;
    if (
      !(points?.marks.has(id) || marks?.has(id) || attack?.marks.has(id)) ||
      (build && !visible(id))
    )
      continue;
    pointFont = font;
    requests.push({
      fontSize: font,
      // 手順の ID と重ならないよう、ID に使えない空白で区切り、種類は point で示す。
      id: `point ${n.component.id}`,
      point: n.component.id,
      // 描かれた枠線・線の外側の縁どうしで 16px 以上あける。
      gap: pointNoteGap,
      text: pointText(n.component.id, false),
      provisional: false,
      anchor: { x: n.x + n.width / 2, y: n.y - pointNoteGap - (font + 12) / 2 },
    });
  }
  const currentGroups = new Set(
    layout.nodes
      .filter((n) => step && (n.component.id === step.source || n.component.id === step.target))
      .map((n) => n.group),
  );
  const priority = (r: { id: string; point?: string }) =>
    r.point !== undefined ||
    r.id === step?.id ||
    currentGroups.has(r.id) ||
    r.id === `node:${step?.source}` ||
    r.id === `node:${step?.target}`;
  // 区画内に限る注記から場所を確保し、自由に置ける線の注記で空きを塞がない。
  requests.sort(
    (a, b) => Number(priority(b)) - Number(priority(a)) || Number(!!b.bounds) - Number(!!a.bounds),
  );
  // 区画の枠線も線として扱い、注記を枠線に重ねない。icon や設定値を書いていない図は
  // 「詳細」を足す前と同じ置き方のまま変えない。
  const borders = (parameterable ? layout.groups : []).flatMap((g) => [
    { x: g.x, y: g.y, width: g.width, height: 1 },
    { x: g.x, y: g.y + g.height - 1, width: g.width, height: 1 },
    { x: g.x, y: g.y, width: 1, height: g.height },
    { x: g.x + g.width - 1, y: g.y, width: 1, height: g.height },
  ]);
  // まとめた箱は、部品の間の空きにも注記を置かせない。
  const merged = nodes.filter((n) => n.note);
  // 「詳細」は周りの描画と外側の縁どうしで 16px を空け、空けられない注記は全文欄に回す。
  if (parameterView) for (const r of requests) r.clearance = 16;
  // 印の注記を部品の隣とみなす空き。「詳細」は上の空きで置くので、その分まで隣とする。
  const pointNear = parameterView
    ? Math.max(pointNoteGap, 16 + agreementStrokeAllowance)
    : pointNoteGap;
  // 枠線を避けて置けない注記だけは、図の外へ追い出さずに枠線を避けない置き方へ戻す。
  const placeAll = (list: typeof requests) => {
    const placed = agreementAnnotations(layout, list, [...merged, ...borders]);
    const missing = list.filter(
      (r) => r.clearance === undefined && !placed.some((a) => a.id === r.id),
    );
    return missing.length && borders.length
      ? [...placed, ...agreementAnnotations(layout, missing, [...merged, ...placed])]
      : placed;
  };
  const place = () => {
    let placed = placeAll(requests);
    if (layout.nodes.length > 8 && placed.length < requests.length)
      placed = placeAll(requests.filter(priority));
    return placed;
  };
  let annotations = place();
  const apart = (a: (typeof annotations)[number]) => {
    const n = layout.nodes.find((n) => n.component.id === a.point)!;
    return (
      a.x + a.width < n.x ||
      a.x > n.x + n.width ||
      a.y - (n.y + n.height) > pointNear ||
      n.y - (a.y + a.height) > pointNear
    );
  };
  const distantPoints = () =>
    new Set([
      ...annotations.filter((a) => a.point !== undefined && apart(a)).map((a) => a.point!),
      ...requests
        .filter((r) => r.point !== undefined && !annotations.some((a) => a.id === r.id))
        .map((r) => r.point!),
    ]);
  let distant = distantPoints();
  // 比べる画面と乗っ取りの届き方では、部品の上へ入る線の横にも置けるよう、離れた注記だけを狭く折り返して置き直す。
  // ▲/△ と印のない図の置き方は変えない。
  if (marks || attack) {
    for (const id of distant) {
      const request = requests.find((r) => r.point === id)!;
      const node = layout.nodes.find((n) => n.component.id === id)!;
      const { anchor } = request;
      const usual = annotations;
      const fits = (attack ? attackPointColumns : narrowPointColumns).some((columns) => {
        const height = wrap(request.text, columns).length * (font + 4) + 8;
        request.columns = columns;
        request.anchor = { x: anchor.x, y: node.y - pointNoteGap - height / 2 };
        annotations = place();
        const retried = distantPoints();
        // 省略した文や、ほかの注記を部品から離す置き方は使わない。
        return (
          !retried.has(id) &&
          !annotations.find((a) => a.id === request.id)!.shortened &&
          [...retried].every((other) => distant.has(other))
        );
      });
      if (fits) continue;
      delete request.columns;
      request.anchor = anchor;
      annotations = usual;
    }
    distant = distantPoints();
  }
  if (distant.size) {
    for (const r of requests)
      if (r.point !== undefined && distant.has(r.point)) r.text = pointText(r.point, true);
    annotations = place();
    // 部品名を足して長くなった注記が、部品の隣の場所を奪ったときは、隣に置ける注記から先に置く。
    if ((marks || attack) && [...distantPoints()].some((id) => !distant.has(id))) {
      requests.sort((a, b) => Number(distant.has(a.point!)) - Number(distant.has(b.point!)));
      annotations = place();
    }
  }
  // 印の注記は、置けたかどうかに関わらず、読み上げと一覧に部品名付きの全文を残す。
  for (const a of annotations)
    if (a.point !== undefined) {
      a.text = pointText(a.point, true);
      if (a.fullText !== undefined) a.fullText = a.text;
    }
  for (const r of requests) if (r.point !== undefined) r.text = pointText(r.point, true);
  const overflowDetails = requests.filter((r) => {
    const note = annotations.find((a) => a.id === r.id);
    return !note || note.shortened;
  });
  content += annotations
    .map(
      (a) =>
        `<g class="diagram-annotation ${a.provisional ? 'tentative' : ''} ${step && !priority(a) ? 'unrelated' : ''}" data-detail="${escape(a.id)}"${a.point === undefined ? '' : ` data-point="${escape(a.point)}"`} data-shortened="${a.shortened}"><title>${escape(a.fullText ?? a.text)}</title><rect x="${a.x}" y="${a.y}" width="${a.width}" height="${a.height}" rx="3"/><text class="diagram-detail-label" x="${a.x + 5}" y="${a.y + (a.fontSize ?? 14) + 2}" ${a.fontSize ? `style="font-size:${a.fontSize}px"` : ''}>${a.lines.map((l, i) => `<tspan x="${a.x + 5}" dy="${i ? (a.fontSize ?? 14) + 4 : 0}">${escape(l)}</tspan>`).join('')}</text></g>`,
    )
    .join('');
  const maskBoxes = [
    ...nodes,
    ...[...bundles.values()].map(({ s, indexes }) => routeAgreement(layout, s, indexes[0]).badge),
    ...annotations,
  ];
  content += `<defs><mask id="${idPrefix}flow-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="${layout.width}" height="${layout.height}"><rect x="0" y="0" width="${layout.width}" height="${layout.height}" fill="white"/>${maskBoxes.map((b) => `<rect x="${b.x - 2}" y="${b.y - 2}" width="${b.width + 4}" height="${b.height + 4}" fill="black"/>`).join('')}</mask></defs>`;
  content += headings
    .map(
      ({ group: g, heading }) =>
        `<g ${build && position === 0 ? 'visibility="hidden"' : ''}>${svgText(heading.text, g.x + 10, g.y + 22, agreementHeadingColumns(g.width), 'region-label', undefined, heading.lines)}</g>`,
    )
    .join('');
  const omittedSubtitles: string[] = [];
  content += nodes
    .map((n) => {
      const c = n.component;
      const has = (id: string) => n.members.some((m) => m.component.id === id);
      const shown = n.members.some((m) => visible(m.component.id));
      const provisional = tentative(c.facts);
      const labelChars = Math.max(2, (n.width - 16) / n.fontSize);
      // 折り返しの行末に残る空白で、行の中央がずれないようにする。
      const labelLines = wrap(c.label, labelChars).map((line) => line.trim());
      const nodeCurrent = !!step && (has(step.source) || has(step.target));
      const subFull = agreementNodeSubtitle(c);
      const subLines = agreementSubtitleLines(c, n.width);
      const subFont = 14;
      const impact = points?.marks.get(c.id);
      const mark = marks?.get(c.id);
      const attacked = n.members.flatMap((m) =>
        (attack?.marks.get(m.component.id) ?? []).map((a) => ({
          kind: a.kind,
          text: n.note ? `${a.text}（${m.component.label}）` : a.text,
        })),
      );
      const nodeTitle = `<title>${escape(c.label)}${n.note ? `：${escape(n.note)}（${escape(n.members.map((m) => m.component.label).join('、'))}）` : ''}${impact ? `：${escape(stopImpactLabels[impact].detail + stopFlowSuffix(points!.flows?.get(c.id), componentLabel))}` : ''}${mark ? `：${escape(mark.text)}` : ''}${attacked.map((a) => `：${escape(a.text)}`).join('')}${provisional ? '（仮の情報あり）' : ''}${step?.intent === 'block' && has(step.target) ? '（通信を止める先）' : ''}</title>`;
      const nodeClass = `node${impact ? ` single-point ${impact}` : ''}${[...new Set(attacked.map((a) => ` attack-${a.kind}`))].join('')} ${provisional ? 'tentative' : ''} ${n.members.some((m) => active.has(m.component.id)) ? 'active' : step && !has(step.target) ? 'unrelated' : ''} ${step?.intent === 'block' && has(step.target) ? 'blocked-target' : ''}`;
      const nodeInner =
        impact === 'stop'
          ? `<rect class="single-point-inner" x="${n.x + 4}" y="${n.y + 4}" width="${n.width - 8}" height="${n.height - 8}" rx="4"/>`
          : attackBars(
              n,
              attacked.map((a) => a.kind),
            );
      // くわしくで 1 台ずつに分かれる位置を、箱の左右の縁に短い線で示す。
      const seams = n.note
        ? n.members
            .slice(1)
            .map((m, i) => {
              const above = n.members[i];
              const y = (above.y + above.height + m.y) / 2;
              return `<path class="redundant-seam" d="M ${n.x} ${y} h8 M ${n.x + n.width} ${y} h-8"/>`;
            })
            .join('')
        : '';
      const nodeBadge = provisional
        ? (() => {
            const b = agreementNodeBadge(n);
            return `<text class="node-badge" x="${b.x + b.width / 2}" y="${b.y + b.height / 2}" dominant-baseline="central">仮</text>`;
          })()
        : '';
      const center = n.x + n.width / 2;
      const icon =
        c.icon && isAgreementIconType(c.icon) && agreementIcon(c.icon)
          ? `<image class="node-icon" href="${escape(agreementIcon(c.icon)!)}" x="${center - agreementIconSize / 2}" y="${n.y}" width="${agreementIconSize}" height="${agreementIconSize}" preserveAspectRatio="xMidYMid meet"/>`
          : '';
      // 縦の位置は、描いた後に文字の高さを測って中央へ揃える（centerNodes）。
      const nodeStart = `<g class="${nodeClass}" data-component="${escape(c.id)}" data-group="${escape(n.group)}" ${n.note ? `data-members="${escape(n.members.map((m) => m.component.id).join(' '))}" ` : ''}${parameterView ? 'data-parameters="true" ' : ''}${shown ? '' : 'visibility="hidden"'}>${nodeTitle}<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="7"/>${nodeInner}${seams}${icon}${svgText(c.label, center, n.y + n.fontSize, labelChars, 'node-label', n.fontSize, labelLines)}`;
      if (parameterView) {
        // 未定の設定値は、表示中の処理の両端の部品だけに出す。高さは配置で確保したまま変えない。
        // 全文は図の下の「未定の情報」に残る。
        const rows = agreementParameterRows(c, n.width).filter((r) => !r.undecided || nodeCurrent);
        const sub = agreementParameterSubtitle(c, n.width);
        if (visible(c.id))
          omittedSubtitles.push(
            ...rows.filter((r) => r.shortened).map((r) => `${c.label}：${r.full}`),
          );
        return `${nodeStart}${sub.lines.map((line) => `<text class="node-subtitle" style="font-size:${subFont}px" x="${center}" y="${n.y}"><title>${escape(sub.full)}</title>${escape(line)}</text>`).join('')}${rows
          .flatMap((r) => r.lines.map((line) => ({ ...r, line })))
          .map(
            (r) =>
              `<text class="node-parameter ${r.tentative ? 'tentative' : ''}" x="${center}" y="${n.y}"><title>${escape(r.full)}</title>${escape(r.line)}</text>`,
          )
          .join('')}${nodeBadge}</g>`;
      }
      const showSubtitle = detailed && (!crowded || nodeCurrent);
      if (detailed && !showSubtitle && visible(c.id))
        omittedSubtitles.push(`${c.label}：${subFull}`);
      if (n.note)
        return `${nodeStart}${noteLines(n.note, Math.max(2, (n.width - 24) / subFont))
          .map(
            (line) =>
              `<text class="node-subtitle" style="font-size:${subFont}px" x="${center}" y="${n.y}"><title>${escape(n.note!)}</title>${escape(line)}</text>`,
          )
          .join('')}${nodeBadge}</g>`;
      return `${nodeStart}${showSubtitle ? subLines.map((line) => `<text class="node-subtitle" style="font-size:${subFont}px" x="${center}" y="${n.y}"><title>${escape(subFull)}</title>${escape(line)}</text>`).join('') : ''}${nodeBadge}</g>`;
    })
    .join('');
  content += '</g>';
  // 新しい点を古い時刻で開始してから巻き戻すと、次の周期まで始点で待ってしまう。
  svg.setCurrentTime(0);
  svg.innerHTML = content;
  const legend = agreementBranchLegend(layout.steps);
  if (legend.length) svg.dataset.branchLegend = JSON.stringify(legend);
  else delete svg.dataset.branchLegend;
  if (inspection)
    svg.dataset.inspectionLegend = JSON.stringify([
      inspectionScopeLine(inspection),
      inspectionSummaryLine(inspection),
      // 判断できない流れも消さずに凡例へ残す。
      ...inspection.results
        .filter((r) => r.note)
        .map((r) => (r.status === 'unknown' ? `判断できない：${r.note}` : r.note!)),
      ...(points?.unknown
        ? []
        : [
            `二重枠と ${stopImpactLabels.stop.mark}：${stopImpactLabels.stop.detail}／太枠と ${stopImpactLabels.partial.mark}：${stopImpactLabels.partial.detail}`,
          ]),
    ]);
  else delete svg.dataset.inspectionLegend;
  const attackNotes = attack
    ? attackLegend(
        attack,
        componentLabel,
        (id) => layout.nodes.some((n) => n.component.id === id),
        ({ source, target }) =>
          layout.steps.some(
            (s) => s.intent === 'allow' && s.source === source && s.target === target,
          ),
      )
    : [];
  if (attack) svg.dataset.attackLegend = JSON.stringify({ notes: attackNotes, rows: attack.rows });
  else delete svg.dataset.attackLegend;
  // まとめられない配置では、理由を添えて 1 台ずつ示す。
  const redundantLegend = (detailed ? [] : (layout.redundant ?? [])).map((group) => {
    const done = nodes.some((n) => n.note && n.component.id === group.members[0]);
    return `${group.label}：${agreementRedundancyNote(group)}。${done ? '1 つの箱にまとめています。箱の左右の短い線は、1 台ずつに分かれる位置です。「くわしく」で 1 台ずつ見られます。' : '図の幅や線の形を保つため、1 台ずつ表示しています。'}`;
  });
  if (redundantLegend.length) svg.dataset.redundantLegend = JSON.stringify(redundantLegend);
  else delete svg.dataset.redundantLegend;
  omittedSubtitles.push(...centerNodes(svg, nodes, parameterView));
  const fullNotes = [
    ...new Set([...overflowDetails.map((r) => r.fullText ?? r.text), ...omittedSubtitles]),
  ];
  if (fullNotes.length) svg.dataset.annotationLegend = JSON.stringify(fullNotes);
  else delete svg.dataset.annotationLegend;
  if (sourceLegend.length) svg.dataset.sourceLegend = JSON.stringify(sourceLegend);
  else delete svg.dataset.sourceLegend;
  // 字体ごとの基準線の差を吸収し、札の枠と経路を動かさず文字を中央へ置く。
  for (const badge of svg.querySelectorAll<SVGRectElement>('.step-badge')) {
    const text = badge.nextElementSibling as SVGTextElement;
    const frame = badge.getBBox(),
      bounds = text.getBBox();
    text.setAttribute(
      'y',
      String(
        Number(text.getAttribute('y')) + frame.y + (frame.height - bounds.height) / 2 - bounds.y,
      ),
    );
    const provisional = badge.parentElement!.querySelector<SVGTextElement>('.provisional');
    if (provisional) {
      const status = provisional.getBBox();
      provisional.setAttribute(
        'y',
        String(
          Number(provisional.getAttribute('y')) +
            (badge.parentElement!.getAttribute('data-status-side') === 'top'
              ? frame.y - 8 - status.y - status.height
              : frame.y + frame.height + 8 - status.y),
        ),
      );
    }
  }
  // 混植の字面が基準線からはみ出す字体でも、注記の背景枠は動かさない。
  for (const note of svg.querySelectorAll<SVGGElement>('.diagram-annotation')) {
    const text = note.querySelector<SVGTextElement>('text')!;
    const frame = note.querySelector<SVGRectElement>('rect')!.getBBox();
    const bounds = text.getBBox();
    if (bounds.y < frame.y || bounds.y + bounds.height > frame.y + frame.height) {
      text.setAttribute(
        'y',
        String(
          Number(text.getAttribute('y')) + frame.y + (frame.height - bounds.height) / 2 - bounds.y,
        ),
      );
    }
    if (bounds.x < frame.x || bounds.x + bounds.width > frame.x + frame.width) {
      const shift = frame.x + (frame.width - bounds.width) / 2 - bounds.x;
      text.setAttribute('x', String(Number(text.getAttribute('x')) + shift));
      for (const line of text.querySelectorAll('tspan'))
        line.setAttribute('x', String(Number(line.getAttribute('x')) + shift));
    }
  }
  svg.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
  return {
    visible,
    redundantLegend,
    overflowDetails,
    attackNotes,
    missing: requests.some((r) => !annotations.some((a) => a.id === r.id)),
    pointFont,
  };
}
