import type {
  Agreement,
  AgreementChapter,
  AgreementComponent,
  AgreementFact,
  AgreementPerspective,
  AgreementStep,
} from './model.js';

export const perspectiveLabels: Record<AgreementPerspective, string> = {
  process: '処理の流れ',
  network: 'ネットワーク',
  authentication: '認証',
  security: 'セキュリティ',
};
export const factLabels: Record<string, string> = {
  zone: '区画',
  zoneReason: '区画の理由',
  redundancy: '冗長化',
  cidr: 'CIDR',
  protocol: '通信方式',
  port: 'ポート',
  product: '製品',
  authMethod: '認証方式',
  tokenType: 'トークンの種類',
  permission: '通信の許可',
  permissionScope: '権限の範囲',
  encryption: '暗号化',
  trustLevel: '信頼の段階',
  authenticationKind: '認証の区分',
};
export function factText(fact?: AgreementFact): string {
  if (!fact || fact.state === 'undecided') return '未定';
  if (fact.state === 'tentative' && ['permission', 'permissionScope'].includes(fact.key))
    return '許可が必要（仮）';
  const value = Array.isArray(fact.value) ? fact.value.join('、') : String(fact.value);
  if (
    (fact.key === 'zone' && (typeof fact.value !== 'string' || !fact.value.trim())) ||
    (fact.key === 'trustLevel' && !trustLabel(fact.value)) ||
    (fact.key === 'authenticationKind' && !['identity', 'system'].includes(String(fact.value)))
  )
    return `未定（配置に使えない値：${value}）${fact.state === 'tentative' ? '（仮）' : ''}`;
  const display =
    fact.key === 'trustLevel'
      ? trustLabel(fact.value)!
      : typeof fact.value === 'string' && fact.value.trim() !== fact.value
        ? JSON.stringify(fact.value)
        : value;
  return `${display}${fact.state === 'tentative' ? '（仮）' : ''}`;
}
export const tentative = (facts: AgreementFact[]): boolean =>
  facts.some((f) => f.state === 'tentative');
const graphemes = new Intl.Segmenter('ja', { granularity: 'grapheme' });
export function agreementTextLines(text: string, size: number): string[] {
  const chars = [...graphemes.segment(text)].map((s) => s.segment);
  return Array.from({ length: Math.ceil(chars.length / size) }, (_, i) =>
    chars.slice(i * size, (i + 1) * size).join(''),
  );
}

export interface AgreementNode {
  component: AgreementComponent;
  x: number;
  y: number;
  width: number;
  height: number;
  group: string;
}
export interface AgreementGroup {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  tentative: boolean;
  undecided: boolean;
}
export interface AgreementMap {
  nodes: AgreementNode[];
  groups: AgreementGroup[];
  steps: AgreementStep[];
  width: number;
  height: number;
}

/** 第 1 段階と同じ数え方で、観点固有の部品と共通部品だけを取り出す。 */
export function agreementParticipants(
  agreement: Agreement,
  chapter: AgreementChapter,
  perspective: AgreementPerspective,
): AgreementComponent[] {
  const used = new Set(chapter.steps.flatMap((s) => [s.source, s.target]));
  const selected = new Set(
    chapter.steps.filter((s) => s.perspective === perspective).flatMap((s) => [s.source, s.target]),
  );
  return chapter.components
    .filter((id) => selected.has(id) || !used.has(id))
    .map((id) => agreement.components.find((c) => c.id === id)!);
}

const trust = ['external', 'public', 'internal', 'confidential'];
const trustLabels = ['外部', '公開', '内部', '機密'];
export function trustLabel(value: unknown): string | undefined {
  return typeof value === 'string' ? trustLabels[trust.indexOf(value)] : undefined;
}
interface GroupMeaning {
  id: string;
  label: string;
  tentative: boolean;
  undecided: boolean;
  rank: number;
}
function groupOf(
  component: AgreementComponent,
  steps: AgreementStep[],
  perspective: AgreementPerspective,
): GroupMeaning {
  const fact = component.facts.find(
    (f) => f.key === (perspective === 'network' ? 'zone' : 'trustLevel'),
  );
  const group = (
    id: string,
    label: string,
    isTentative = false,
    undecided = false,
    rank = 0,
  ): GroupMeaning => ({ id, label, tentative: isTentative, undecided, rank });
  if (perspective === 'network') {
    if (!fact || typeof fact.value !== 'string' || !fact.value.trim() || fact.state === 'undecided')
      return group('zone:undecided', '区画：未定', false, true);
    return group(
      JSON.stringify(['zone', fact.state, fact.value]),
      `区画：${factText(fact)}`,
      fact.state === 'tentative',
    );
  }
  if (perspective === 'security') {
    const label = trustLabel(fact?.value);
    return !fact || fact.state === 'undecided' || !label
      ? group('trust:undecided', '信頼の段階：未定', false, true, 4)
      : group(
          JSON.stringify(['trust', fact.state, fact.value]),
          `${label}${fact.state === 'tentative' ? '（仮）' : ''}`,
          fact.state === 'tentative',
          false,
          trust.indexOf(String(fact.value)),
        );
  }
  const kinds = new Set(
    steps
      .filter((s) => s.source === component.id || s.target === component.id)
      .map((s) => s.facts.find((f) => f.key === 'authenticationKind'))
      .map((f) => (f?.state === 'confirmed' ? f.value : undefined)),
  );
  if (kinds.size === 1 && kinds.has('identity'))
    return group('identity', '利用者の本人確認', false, false, 0);
  if (kinds.size === 1 && kinds.has('system'))
    return group('system', 'システム自身の権限', false, false, 2);
  return group('common', '共通・区分未定', false, true, 1);
}

/** 座標は観点の全ステップから一度だけ決め、再生位置や詳しさに依存させない。 */
export function layoutAgreement(
  agreement: Agreement,
  chapter: AgreementChapter,
  perspective: AgreementPerspective,
  compact = false,
): AgreementMap {
  const width = compact ? 392 : 1160;
  const maxColumns = compact ? 2 : 6;
  const steps = chapter.steps.filter((s) => s.perspective === perspective);
  if (!steps.length) return { nodes: [], groups: [], steps, width, height: 420 };
  let components = agreementParticipants(agreement, chapter, perspective);
  if (perspective === 'process') {
    const order = [...new Set(steps.flatMap((s) => [s.source, s.target]))];
    components = [...components].sort(
      (a, b) =>
        (order.indexOf(a.id) < 0 ? 99 : order.indexOf(a.id)) -
        (order.indexOf(b.id) < 0 ? 99 : order.indexOf(b.id)),
    );
    const columns = compact
      ? Math.min(2, components.length)
      : components.length > 8
        ? 6
        : Math.min(4, components.length);
    const cell = (width - 56) / columns;
    const nodeWidth = cell - (compact ? 28 : 52);
    const nodeHeight = Math.max(
      78,
      ...components.map(
        (c) =>
          agreementTextLines(c.label, Math.max(4, Math.floor((nodeWidth - 16) / 17))).length * 19 +
          16,
      ),
    );
    const rowHeight = Math.max(150, nodeHeight + 72);
    return {
      steps,
      width,
      height: Math.max(420, 110 + Math.ceil(components.length / columns) * rowHeight),
      groups: [],
      nodes: components.map((component, i) => ({
        component,
        x: 28 + (i % columns) * cell + 14,
        y: 110 + Math.floor(i / columns) * rowHeight,
        width: nodeWidth,
        height: nodeHeight,
        group: '',
      })),
    };
  }
  const grouped = new Map<string, { meaning: GroupMeaning; members: AgreementComponent[] }>();
  for (const component of components) {
    const meaning = groupOf(component, steps, perspective);
    const entry = grouped.get(meaning.id) ?? { meaning, members: [] };
    entry.members.push(component);
    grouped.set(meaning.id, entry);
  }
  const entries = [...grouped.values()];
  if (perspective === 'security' || perspective === 'authentication')
    entries.sort((a, b) => a.meaning.rank - b.meaning.rank);
  // 幅に応じた棚詰めを全候補で比較する。最大 12 部品なので乱数や時刻は不要。
  let best: { col: number; row: number; cols: number; rows: number }[] = [];
  let bestHeight = Infinity;
  function pack(index: number, col: number, row: number, shelf: number, placed: typeof best): void {
    if (row + shelf > bestHeight) return;
    if (index === entries.length) {
      if (row + shelf < bestHeight) {
        bestHeight = row + shelf;
        best = placed;
      }
      return;
    }
    const count = entries[index].members.length;
    for (let cols = Math.min(maxColumns, count); cols >= 1; cols--) {
      const rows = Math.ceil(count / cols);
      const nextRow = col + cols > maxColumns ? row + shelf : row;
      const nextCol = col + cols > maxColumns ? 0 : col;
      pack(index + 1, nextCol + cols, nextRow, nextCol === 0 ? rows : Math.max(shelf, rows), [
        ...placed,
        { col: nextCol, row: nextRow, cols, rows },
      ]);
    }
  }
  pack(0, 0, 0, 0, []);
  const headerHeight = Math.max(
    54,
    ...entries.map(
      (entry, i) =>
        agreementTextLines(entry.meaning.label, Math.floor((best[i].cols * 186 - 30) / 14)).length *
          19 +
        16,
    ),
  );
  const nodeHeight = Math.max(
    66,
    ...components.map((c) => agreementTextLines(c.label, 8).length * 19 + 16),
  );
  const cellHeight = headerHeight + nodeHeight + 20;
  const nodes: AgreementNode[] = [];
  const groups: AgreementGroup[] = [];
  entries.forEach(({ meaning, members }, i) => {
    const p = best[i];
    groups.push({
      id: meaning.id,
      label: meaning.label,
      x: 20 + p.col * 186,
      y: 36 + p.row * cellHeight,
      width: p.cols * 186 - 10,
      height: p.rows * cellHeight - 12,
      tentative: meaning.tentative,
      undecided: meaning.undecided,
    });
    members.forEach((component, j) =>
      nodes.push({
        component,
        group: meaning.id,
        x: 30 + (p.col + (j % p.cols)) * 186,
        y: 36 + headerHeight + (p.row + Math.floor(j / p.cols)) * cellHeight,
        width: 156,
        height: nodeHeight,
      }),
    );
  });
  const height = Math.max(420, bestHeight * cellHeight + 96);
  const offset = (height - (bestHeight * cellHeight + 96)) / 2;
  nodes.forEach((node) => {
    node.y += offset;
  });
  groups.forEach((group) => {
    group.y += offset;
  });
  return { nodes, groups, steps, width, height };
}

export interface AgreementLine {
  d: string;
  x: number;
  y: number;
  endX: number;
  endY: number;
  boundary?: boolean;
  boundarySide?: 'left' | 'right' | 'top' | 'bottom';
  span?: [number, number];
}
export const agreementLineKey = (step: AgreementStep): string =>
  JSON.stringify([step.source, step.target, step.intent]);
/** 線は部品の間の通路を使い、同じ端点の繰り返しだけを共有する。 */
export function routeAgreement(
  map: AgreementMap,
  step: AgreementStep,
  index: number,
): AgreementLine {
  index = map.steps.findIndex((s) => agreementLineKey(s) === agreementLineKey(step));
  const a = map.nodes.find((n) => n.component.id === step.source)!;
  const b = map.nodes.find((n) => n.component.id === step.target)!;
  const portOffset = 24 * ((index + 1) / (map.steps.length + 1) - 0.5);
  const startX = a.x + a.width / 2 + portOffset;
  const startY = a.y + a.height;
  const lanes: { left: number; right: number; row: number; targetRow: number; lane: number }[] = [];
  for (let i = 0; i < map.steps.length; i++) {
    const s = map.steps[i];
    const repeated = map.steps.findIndex(
      (other) => agreementLineKey(other) === agreementLineKey(s),
    );
    if (repeated < i) {
      lanes.push(lanes[repeated]);
      continue;
    }
    const from = map.nodes.find((n) => n.component.id === s.source)!;
    const to = map.nodes.find((n) => n.component.id === s.target)!;
    const left = Math.min(from.x + from.width / 2, to.x + to.width / 2) - 14;
    const right = Math.max(from.x + from.width / 2, to.x + to.width / 2) + 14;
    let lane = 0;
    while (
      lanes.some(
        (other) =>
          [other.row, other.targetRow].some((row) => row === from.y || row === to.y) &&
          other.lane === lane &&
          left < other.right &&
          right > other.left,
      )
    )
      lane++;
    lanes.push({ left, right, row: from.y, targetRow: to.y, lane });
  }
  const spacing = Math.min(24, 48 / Math.max(1, ...lanes.map((l) => l.lane)));
  const offset = 12 + lanes[index].lane * spacing;
  const laneY = startY + offset;
  const gutter = a.x + a.width + 6 + (16 * (index + 1)) / (map.steps.length + 1);
  let endX = b.x + b.width / 2 + portOffset;
  let endY = b.y + b.height;
  if (step.intent === 'block') {
    // 別の信頼段階・区画へ踏み込む前の、送り手側の境界で止める。
    const group = map.groups.find((g) => g.id === a.group);
    const targetGroup = map.groups.find((g) => g.id === b.group);
    const kind =
      step.perspective === 'network'
        ? 'zone'
        : step.perspective === 'security'
          ? 'trustLevel'
          : undefined;
    const sourceFact = a.component.facts.find((f) => f.key === kind);
    const targetFact = b.component.facts.find((f) => f.key === kind);
    const boundary =
      !!kind &&
      !!group &&
      !group.undecided &&
      !!targetGroup &&
      !targetGroup.undecided &&
      sourceFact?.value !== targetFact?.value;
    const boundarySide = boundary
      ? b.x + b.width / 2 > group.x + group.width
        ? 'right'
        : b.x + b.width / 2 < group.x
          ? 'left'
          : b.y + b.height / 2 < group.y
            ? 'top'
            : 'bottom'
      : undefined;
    const insideLane = Math.min(startY + 4, (group?.y ?? 0) + (group?.height ?? 0) - 4);
    endX = boundary
      ? boundarySide === 'right'
        ? group.x + group.width
        : boundarySide === 'left'
          ? group.x
          : Math.min(group.x + group.width - 4, a.x + a.width + 4)
      : startX + (b.x < a.x ? -1 : 1) * Math.min(60, a.width / 2 + 14);
    endY = boundary
      ? boundarySide === 'top'
        ? group.y
        : boundarySide === 'bottom'
          ? group.y + group.height
          : insideLane
      : laneY;
    return {
      d: boundary
        ? `M ${startX} ${startY} V ${insideLane} H ${endX} V ${endY}`
        : `M ${startX} ${startY} V ${laneY} H ${endX} V ${endY}`,
      x: (startX + endX) / 2,
      y: laneY,
      endX,
      endY,
      boundary,
      boundarySide,
      span: [startX, endX],
    };
  }
  if (a === b)
    return {
      d: `M ${a.x + a.width} ${a.y + a.height / 2} H ${gutter} V ${laneY} H ${startX} V ${startY}`,
      x: (startX + gutter) / 2,
      y: laneY,
      endX: startX,
      endY: startY,
      span: [startX, gutter],
    };
  const destLane = endY + offset;
  const d =
    a.y === b.y
      ? `M ${startX} ${startY} V ${laneY} H ${endX} V ${endY}`
      : `M ${startX} ${startY} V ${laneY} H ${gutter} V ${destLane} H ${endX} V ${endY}`;
  const labelX = a.y === b.y ? (startX + endX) / 2 : (startX + gutter) / 2;
  return { d, x: labelX, y: laneY, endX, endY, span: [startX, a.y === b.y ? endX : gutter] };
}
