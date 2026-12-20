import { agreementPerspectives } from './model.js';
import type {
  Agreement,
  AgreementChapter,
  AgreementComponent,
  AgreementFact,
  AgreementPerspective,
  AgreementStep,
} from './model.js';

export function agreementDescription(step: AgreementStep, detailed: boolean): string {
  return detailed ? step.description : (step.simpleDescription ?? step.description);
}

/** 一時的な代替表示で、利用者が選んだ観点を上書きしない。 */
export function chapterPerspective(
  chapter: AgreementChapter | undefined,
  preferred: AgreementPerspective,
  fallback?: AgreementPerspective,
): AgreementPerspective {
  const available = agreementPerspectives.filter((p) =>
    chapter?.steps.some((s) => s.perspective === p),
  );
  return available.includes(preferred)
    ? preferred
    : fallback && available.includes(fallback)
      ? fallback
      : (available[0] ?? preferred);
}

export const perspectiveLabels: Record<AgreementPerspective, string> = {
  process: '処理の流れ',
  network: 'ネットワーク',
  authentication: '認証',
  security: 'セキュリティ',
};
export const factLabels: Record<string, string> = {
  flowStatus: '流れの状態',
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
export const simpleFactLabels: Record<string, string> = {
  flowStatus: '流れの確かさ',
  zone: '置く場所の区分',
  zoneReason: 'その場所に置く理由',
  redundancy: '故障に備えた予備',
  cidr: '通信に使う住所の範囲',
  protocol: 'やり取りの方法',
  port: '通信の窓口の番号',
  product: '使うサービスや製品',
  authMethod: '本人や接続元を確かめる方法',
  tokenType: '本人や接続元を示す合い鍵の種類',
  permission: 'やり取りしてよいか',
  permissionScope: '操作してよい範囲',
  encryption: '内容を他の人に読まれないようにする方法',
  trustLevel: '相手をどこまで信用するか',
  authenticationKind: '本人確認とシステムの操作権限の区分',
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
const words = new Intl.Segmenter('ja', { granularity: 'word' });
const graphemes = new Intl.Segmenter('ja', { granularity: 'grapheme' });
export function agreementTextLines(text: string, size: number): string[] {
  const chars = [...graphemes.segment(text)].map((s) => s.segment);
  const lines: string[] = [];
  let line = '',
    width = 0;
  for (const char of chars) {
    const advance = /^[\x20-\x7e]$/.test(char) && !/[MW@#%&]/.test(char) ? 0.6 : 1;
    if (line && width + advance > size) {
      lines.push(line);
      line = '';
      width = 0;
    }
    line += char;
    width += advance;
  }
  if (line) lines.push(line);
  // 末尾の一文字だけを残すより、直前の語を同じ行へ移して読む単位を保つ。
  if (lines.length > 1 && [...graphemes.segment(lines.at(-1)!)].length === 1) {
    const joined = lines.at(-2)! + lines.at(-1)!;
    const segments = [...words.segment(joined)];
    const last = segments.at(-1)!;
    if (last.index > 0 && last.segment.length > 1 && agreementTextWidth(last.segment) <= size) {
      lines.splice(-2, 2, ...[joined.slice(0, last.index).trimEnd(), last.segment].filter(Boolean));
    }
  }
  return lines;
}
function agreementTextWidth(text: string): number {
  return [...graphemes.segment(text)].reduce(
    (sum, { segment }) =>
      sum + (/^[\x20-\x7e]$/.test(segment) && !/[MW@#%&]/.test(segment) ? 0.6 : 1),
    0,
  );
}
const agreementNumberLabelLimit = 13;
/** 描画と経路探索が同じ文字幅を使い、和文の区切りやまとめた札も収める。 */
export function agreementStepBadgeWidth(indexes: number[]): number {
  if (!indexes.length) return 22;
  const width = agreementTextWidth(agreementStepLabel(indexes));
  return Math.max(22, Math.ceil(width * 14) + 8);
}
/** 実際の分岐経路とその接頭辞だけから、固定配置に必要な幅を求める。 */
export function agreementReachableBadgeWidth(steps: AgreementStep[], indexes: number[]): number {
  let width = Math.max(
    agreementStepBadgeWidth(indexes),
    ...indexes.map((i) => agreementStepBadgeWidth([i])),
  );
  if (!steps.some((step) => step.decision)) return width;
  type Summary = { first: number; last: number; count: number; length: number };
  const empty: Summary = { first: Infinity, last: -1, count: 0, length: 0 };
  const members = new Set(indexes);
  const key = (owner = '', outcome = '') => JSON.stringify([owner, outcome]);
  const groups = new Map<string, { step: AgreementStep; index: number }[]>();
  steps.forEach((step, index) => {
    const owner = key(step.branch, step.outcome);
    const group = groups.get(owner) ?? [];
    group.push({ step, index });
    groups.set(owner, group);
  });
  const combine = (left: Summary[], right: Summary[]): Summary[] => {
    const result = new Map<string, Summary>();
    for (const a of left)
      for (const b of right) {
        const summary = !a.count
          ? b
          : !b.count
            ? a
            : {
                first: Math.min(a.first, b.first),
                last: Math.max(a.last, b.last),
                count: a.count + b.count,
                length: Math.min(agreementNumberLabelLimit + 1, a.length + b.length + 1),
              };
        result.set(JSON.stringify(summary), summary);
      }
    return [...result.values()];
  };
  // 選択履歴を列挙せず、分岐木ごとに番号の先頭・末尾・件数・桁数を集約する。
  // 終了済みの経路を除くため、表示する接頭辞の終点ごとに計算する。
  for (const end of indexes) {
    const visit = (owner = '', outcome = ''): Summary[] => {
      let result = [empty];
      for (const { step, index } of groups.get(key(owner, outcome)) ?? []) {
        if (index > end) continue;
        if (step.terminal && index < end) return [];
        let part: Summary[] = [
          members.has(index)
            ? { first: index, last: index, count: 1, length: String(index + 1).length }
            : empty,
        ];
        if (step.decision)
          part = combine(
            part,
            step.outcomes!.flatMap((value) => visit(step.id, value)),
          );
        result = combine(result, part);
      }
      return result;
    };
    for (const summary of visit()) {
      if (summary.last !== end) continue;
      const labelWidth =
        summary.count === 1
          ? agreementTextWidth(String(end + 1))
          : summary.count === end - summary.first + 1
            ? agreementTextWidth(`${summary.first + 1}–${end + 1}`)
            : summary.length <= agreementNumberLabelLimit
              ? (summary.length - summary.count + 1) * 0.6 + summary.count - 1
              : agreementTextWidth(`${summary.first + 1} ほか${summary.count - 1}件`);
      width = Math.max(width, Math.ceil(labelWidth * 14) + 8);
    }
  }
  return width;
}

export const agreementHeadingColumns = (width: number, inset = 10): number =>
  Math.max(2, Math.floor((width - inset * 2) / 14));

export interface AgreementNode {
  component: AgreementComponent;
  x: number;
  y: number;
  width: number;
  height: number;
  group: string;
  fontSize: number;
  badgeSide: 'left' | 'right' | 'top';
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
  headingInset?: number;
}
/** 状態の印を末尾に残し、見出しだけを二行以内に短縮する。 */
export function agreementHeading(
  group: Pick<AgreementGroup, 'label' | 'width' | 'tentative' | 'undecided' | 'headingInset'>,
) {
  const columns = agreementHeadingColumns(group.width, group.headingInset);
  const original = agreementTextLines(group.label, columns);
  if (original.length <= 2) return { text: group.label, lines: original, shortened: false };
  const suffix = `${group.undecided ? '未定' : ''}${group.tentative ? '（仮）' : ''}`;
  const body = [
    ...graphemes.segment(
      group.label.endsWith(suffix) && suffix ? group.label.slice(0, -suffix.length) : group.label,
    ),
  ].map((s) => s.segment);
  let text: string, lines: string[];
  do {
    text = `${body.join('')}…${suffix}`;
    lines = agreementTextLines(text, columns);
    if (lines.length <= 2) break;
    body.pop();
  } while (body.length);
  if (lines.length > 2) {
    text = `…${suffix}`;
    lines = agreementTextLines(text, columns);
  }
  return { text, lines, shortened: true };
}

export interface AgreementMap {
  nodes: AgreementNode[];
  groups: AgreementGroup[];
  steps: AgreementStep[];
  width: number;
  height: number;
  routingBaseHeight?: number;
  allowSharedSegments?: boolean;
  sharedSegments?: boolean;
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

/** 初出の受け手を次の列へ置く。既出の部品は動かさず、戻りを列の計算に使わない。 */
function columnsFor(
  components: AgreementComponent[],
  steps: AgreementStep[],
): AgreementComponent[][] {
  const ranks = new Map<string, number>();
  for (const step of steps) {
    if (!ranks.has(step.source)) ranks.set(step.source, 0);
    if (!ranks.has(step.target)) ranks.set(step.target, ranks.get(step.source)! + 1);
  }
  for (const component of components) if (!ranks.has(component.id)) ranks.set(component.id, 0);
  const columns: AgreementComponent[][] = [];
  for (const [id, rank] of ranks) {
    const component = components.find((c) => c.id === id);
    if (component) (columns[rank] ??= []).push(component);
  }
  return columns.filter((column) => column?.length);
}

/** 新しい制約だけで図を失わないよう、最後は従来の接続点で表示を優先する。 */
function preserveRouteDisplay(map: AgreementMap): AgreementMap | undefined {
  const fallback: AgreementMap = {
    ...map,
    allowSharedSegments: true,
    routingBaseHeight: undefined,
    groups: map.groups.map((g) => ({ ...g, headingInset: undefined })),
  };
  try {
    routeAgreement(fallback, fallback.steps[0], 0);
    return fallback;
  } catch {
    return undefined;
  }
}

/** 主線の重複を避ける空きが足りない場合だけ、14px を保てる範囲で余白を足す。 */
function routeWithSpace(map: AgreementMap): AgreementMap {
  if (!map.steps.length) return map;
  const fits = (candidate: AgreementMap) => {
    try {
      routeAgreement(candidate, candidate.steps[0], 0);
      return true;
    } catch {
      return false;
    }
  };
  if (fits(map)) return map;
  const limit = Math.floor((438 * Math.min(...map.nodes.map((n) => n.fontSize))) / 14) / map.height;
  for (const factor of [...new Set([1.1, 1.25, limit])].filter((f) => f > 1 && f <= limit)) {
    const candidate = {
      ...map,
      height: map.height * factor,
      routingBaseHeight: map.routingBaseHeight ?? map.height,
      nodes: map.nodes.map((n) => ({ ...n, y: n.y * factor })),
      groups: map.groups.map((g) => ({ ...g, y: g.y * factor, height: g.height * factor })),
    };
    if (fits(candidate)) return candidate;
  }
  return preserveRouteDisplay(map) ?? map;
}

/** 再生と詳しさに依存しない列配置。狭い画面では同じ順序を縦に読む。 */
export function layoutAgreement(
  agreement: Agreement,
  chapter: AgreementChapter,
  perspective: AgreementPerspective,
  compact = false,
): AgreementMap {
  const first = layoutAgreementColumns(agreement, chapter, perspective, compact, new Set());
  if (compact && first.steps.length) {
    // 再生前に一度だけ余白を増やし、操作中は同じ地図を保つ。
    for (const factor of [1, 1.5, 2, 3]) {
      const candidate =
        factor === 1
          ? first
          : {
              ...first,
              height: first.height * factor,
              nodes: first.nodes.map((n) => ({ ...n, y: n.y * factor })),
              groups: first.groups.map((g) => ({
                ...g,
                y: g.y * factor,
                height: g.height * factor,
              })),
            };
      try {
        routeAgreement(candidate, candidate.steps[0], 0);
        return candidate;
      } catch {
        // 重なり条件は緩めず、次の余白で探索し直す。
      }
    }
    for (const factor of [1, 1.5, 2, 3]) {
      const candidate =
        factor === 1
          ? first
          : {
              ...first,
              height: first.height * factor,
              nodes: first.nodes.map((n) => ({ ...n, y: n.y * factor })),
              groups: first.groups.map((g) => ({
                ...g,
                y: g.y * factor,
                height: g.height * factor,
              })),
            };
      const fallback = preserveRouteDisplay(candidate);
      if (fallback) return fallback;
    }
    return first;
  }
  if (compact || !['network', 'security'].includes(perspective) || !first.nodes.length)
    return routeWithSpace(first);
  const maxHeight = Math.floor((438 * Math.min(...first.nodes.map((n) => n.fontSize))) / 14);
  const folded = new Set(
    first.groups
      .filter((g) => {
        const members = first.nodes.filter((n) => n.group === g.id);
        return (
          members.length > 1 &&
          members.reduce((sum, n) => sum + n.height, 0) + (members.length - 1) * 3 + 52 + 26 >
            maxHeight
        );
      })
      .map((g) => g.id),
  );
  if (folded.size)
    return routeWithSpace(layoutAgreementColumns(agreement, chapter, perspective, false, folded));
  const canRoute = (map: AgreementMap): boolean => {
    try {
      routeAgreement(map, map.steps[0], 0);
      return true;
    } catch {
      return false;
    }
  };
  if (canRoute(first)) return first;
  // 密な縦列で戻り線を通せない場合も、大きな区画だけを分けて再確認する。
  for (const group of first.groups) {
    if (first.nodes.filter((n) => n.group === group.id).length <= 6) continue;
    const candidate = layoutAgreementColumns(
      agreement,
      chapter,
      perspective,
      false,
      new Set([group.id]),
    );
    if (candidate.height <= maxHeight && canRoute(candidate)) return candidate;
  }
  return routeWithSpace(first);
}

/** 名前の高さで収まらない区画だけを、元の順番を保つ二つの縦列へ分ける。 */
function layoutAgreementColumns(
  agreement: Agreement,
  chapter: AgreementChapter,
  perspective: AgreementPerspective,
  compact: boolean,
  folded: ReadonlySet<string>,
): AgreementMap {
  const width = compact ? 392 : 1160;
  const steps = chapter.steps.filter((s) => s.perspective === perspective);
  const components = agreementParticipants(agreement, chapter, perspective);
  if (!steps.length) return { nodes: [], groups: [], steps, width, height: 420 };
  const entries: { meaning: GroupMeaning; columns: AgreementComponent[][] }[] = [];
  if (perspective === 'process') {
    entries.push({
      meaning: { id: '', label: '', rank: 0, tentative: false, undecided: false },
      columns: columnsFor(components, steps),
    });
  } else {
    const grouped = new Map<string, { meaning: GroupMeaning; members: AgreementComponent[] }>();
    for (const component of components) {
      const meaning = groupOf(component, steps, perspective);
      const entry = grouped.get(meaning.id) ?? { meaning, members: [] };
      entry.members.push(component);
      grouped.set(meaning.id, entry);
    }
    const groups = [...grouped.values()];
    if (perspective !== 'network') groups.sort((a, b) => a.meaning.rank - b.meaning.rank);
    for (const { meaning, members } of groups)
      entries.push({
        meaning,
        columns: folded.has(meaning.id)
          ? [
              members.slice(0, Math.ceil(members.length / 2)),
              members.slice(Math.ceil(members.length / 2)),
            ]
          : perspective === 'authentication'
            ? columnsFor(members, steps)
            : [members],
      });
  }
  // 長い一直線は隣接する二部品ずつ縦に読み、次の列へ進む。名前を細い枠へ押し込めない。
  if (
    !compact &&
    perspective === 'process' &&
    entries[0].columns.length > 8 &&
    entries[0].columns.every((column) => column.length === 1) &&
    components.some((c) => agreementTextWidth(c.label) >= 6)
  ) {
    const ordered = entries[0].columns.flat();
    entries[0].columns = Array.from({ length: Math.ceil(ordered.length / 2) }, (_, i) =>
      ordered.slice(i * 2, i * 2 + 2),
    );
  }
  const contactHeights = new Map<string, number>();
  while (!compact && entries.some((entry) => entry.columns.some((column) => column.length > 4))) {
    contactHeights.clear();
    const ranks = new Map<string, number>();
    entries
      .flatMap((entry) => entry.columns)
      .forEach((column, i) => column.forEach((c) => ranks.set(c.id, i)));
    const bundles = [...new Map(steps.map((step) => [agreementLineKey(step), step])).values()];
    for (const component of components) {
      if (!tentative(component.facts)) continue;
      const side = steps.filter((step) => step.source === component.id).length > 1 ? -1 : 1;
      const contacts = bundles.filter((step) => {
        if (
          step.intent === 'block' ||
          (step.source !== component.id && step.target !== component.id)
        )
          return false;
        const source = ranks.get(step.source)!,
          target = ranks.get(step.target)!;
        if (['process', 'authentication'].includes(perspective) && target <= source) return false;
        const other = ranks.get(step.source === component.id ? step.target : step.source)!;
        return Math.sign(other - ranks.get(component.id)!) === side;
      }).length;
      if (contacts) contactHeights.set(component.id, contacts <= 2 ? 44 : 42 + contacts * 10);
    }
    // 仮印と矢印のために高さが必要な列だけを、再生開始前に分ける。
    const bodyLimit = Math.floor((438 * 17) / 14) - (perspective === 'process' ? 0 : 52) - 26;
    const previousCount = entries.reduce((sum, entry) => sum + entry.columns.length, 0);
    for (const entry of entries)
      entry.columns = entry.columns.flatMap((column) =>
        column.reduce((sum, c) => sum + (contactHeights.get(c.id) ?? 34), 0) > bodyLimit
          ? [
              column.slice(0, Math.ceil(column.length / 2)),
              column.slice(Math.ceil(column.length / 2)),
            ]
          : [column],
      );
    if (entries.reduce((sum, entry) => sum + entry.columns.length, 0) === previousCount) break;
  }
  const flat = entries.flatMap((entry) => entry.columns.map((members) => ({ entry, members })));
  const count = flat.length;
  const fontSize = components.length > 8 ? 17 : 24;
  const maxRows = Math.max(...flat.map((column) => column.members.length));
  const shortRows = !compact && maxRows > 4;
  const reserveStacked = shortRows && ['network', 'security'].includes(perspective);
  // 狭い列の余白を長い部品名へ配分し、1 件の長名だけで全体が縮むことを防ぐ。
  const weights = flat.map(({ members }) =>
    Math.max(0, ...members.map((c) => agreementTextLines(c.label, 2).length - 2)),
  );
  const totalWeight = weights.reduce((sum, value) => sum + value, 0);
  const widths = flat.map((_, i) =>
    compact
      ? 328
      : count > 8
        ? 80 + (width - 32 - count * 80) * (totalWeight ? weights[i] / totalWeight : 1 / count)
        : (width - 32) / count,
  );
  const nodeWidths = widths.map((cell) =>
    compact ? 248 : Math.min(202, cell - (count > 8 ? 42 : 66)),
  );
  const nodeFonts = new Map<string, number>();
  flat.forEach(({ members }, i) =>
    members.forEach((c) => {
      const fit = (nodeWidths[i] - 18) / agreementTextWidth(c.label);
      nodeFonts.set(
        c.id,
        components.length <= 8 && fit >= fontSize * 0.9 && fit < fontSize ? fit : fontSize,
      );
    }),
  );
  const heights = new Map<string, number>();
  flat.forEach(({ entry, members }, i) =>
    members.forEach((c) => {
      const font = nodeFonts.get(c.id)!;
      const lines = agreementTextLines(c.label, Math.max(2, (nodeWidths[i] - 16) / font)).length;
      // 折り返し後の二行名には、製品名も読める補助行の高さを残す。
      const minimum = folded.has(entry.meaning.id) ? 64 : reserveStacked ? 37 : shortRows ? 34 : 76;
      const base = Math.max(
        minimum,
        shortRows ? (contactHeights.get(c.id) ?? 0) : 0,
        lines * (fontSize + 5) + (shortRows ? 8 : 22),
      );
      const subGap =
        base >= 60 ? 18 : font >= 20 ? (reserveStacked ? 21 : 17) : reserveStacked ? 17 : 14;
      heights.set(c.id, Math.max(base, font + (lines - 1) * (font + 5) + subGap + 3));
    }),
  );
  const entryWidths = new Map<(typeof entries)[number], number>();
  let offset = 0;
  for (const entry of entries) {
    entryWidths.set(
      entry,
      compact
        ? 344
        : widths
            .slice(offset, offset + entry.columns.length)
            .reduce((sum, value) => sum + value, 0) - 12,
    );
    offset += entry.columns.length;
  }
  // 二行分を常に確保し、見出しの長さで図の配置や倍率を変えない。
  const headerHeight = perspective === 'process' ? 0 : 52;
  const sumHeight = (members: AgreementComponent[]) =>
    members.reduce((sum, c) => sum + heights.get(c.id)!, 0);
  const contentHeight = (members: AgreementComponent[], gap: number) =>
    sumHeight(members) + Math.max(0, members.length - 1) * gap;
  let gap = shortRows ? 3 : 48,
    padding = shortRows ? 34 : 134,
    topPadding = shortRows ? 20 : 48,
    inset = shortRows ? 40 : 120;
  // 1280×720 の固定枠（61vh）で、余白による縮小だけで名前が 14px を割らないようにする。
  const maxHeight = Math.floor((438 * Math.min(...nodeFonts.values())) / 14);
  const bodyHeight = () => Math.max(...flat.map(({ members }) => contentHeight(members, gap)));
  if (!compact && headerHeight + bodyHeight() + padding > maxHeight) {
    if (!shortRows) {
      padding = 80;
      topPadding = 32;
      inset = 64;
    }
    gap = Math.max(
      0,
      Math.min(
        gap,
        ...flat
          .filter(({ members }) => members.length > 1)
          .map(({ members }) =>
            Math.floor(
              (maxHeight - headerHeight - padding - sumHeight(members)) / (members.length - 1),
            ),
          ),
      ),
    );
  }
  // 行間をゼロにしても僅かに超える場合は、見出しと枠内の余白から収める。
  if (!compact && shortRows && headerHeight + bodyHeight() + padding > maxHeight) {
    padding = Math.max(26, Math.min(padding, maxHeight - headerHeight - bodyHeight()));
    topPadding = 17;
  }
  const height = compact
    ? components.reduce((sum, c) => sum + heights.get(c.id)! + 86, 0) +
      entries.length * headerHeight +
      64
    : Math.max(420, headerHeight + bodyHeight() + padding);
  const nodes: AgreementNode[] = [],
    groups: AgreementGroup[] = [];
  let column = 0,
    x = 16,
    top = 24;
  for (const entry of entries) {
    const groupWidth = entryWidths.get(entry)!;
    const groupHeight = compact
      ? entry.columns.flat().reduce((sum, c) => sum + heights.get(c.id)! + 86, 0) + headerHeight
      : height - 32;
    if (entry.meaning.id)
      groups.push({
        ...entry.meaning,
        x: compact ? 24 : x,
        y: compact ? top : 16,
        width: groupWidth,
        height: groupHeight,
      });
    for (const members of entry.columns) {
      let y =
        headerHeight +
        topPadding +
        (height - headerHeight - inset - contentHeight(members, gap)) / 2;
      for (const component of members) {
        const nodeHeight = heights.get(component.id)!;
        nodes.push({
          component,
          group: entry.meaning.id,
          x: compact ? 72 : x + (widths[column] - 12 - nodeWidths[column]) / 2,
          y: compact ? top + headerHeight + 28 : y,
          width: nodeWidths[column],
          height: nodeHeight,
          fontSize: nodeFonts.get(component.id)!,
          badgeSide: shortRows
            ? steps.filter((step) => step.source === component.id).length > 1
              ? 'left'
              : 'right'
            : 'top',
        });
        y += nodeHeight + gap;
        if (compact) top += nodeHeight + 86;
      }
      x += widths[column];
      column++;
    }
    if (compact) top += headerHeight;
  }
  if (compact)
    for (const group of groups) {
      const upward = [
        ...new Map(steps.map((step) => [agreementLineKey(step), step])).values(),
      ].filter((step) => {
        const kind =
          perspective === 'network'
            ? 'zone'
            : perspective === 'security'
              ? 'trustLevel'
              : undefined;
        if (step.intent !== 'block' || group.undecided || !kind) return false;
        const a = nodes.find((n) => n.component.id === step.source)!,
          b = nodes.find((n) => n.component.id === step.target)!;
        const other = groups.find((g) => g.id === b.group);
        return (
          a.group === group.id &&
          b.group !== a.group &&
          b.y < a.y &&
          other &&
          !other.undecided &&
          a.component.facts.find((f) => f.key === kind)?.value !==
            b.component.facts.find((f) => f.key === kind)?.value
        );
      }).length;
      // 上向き停止線の必要な通路だけを見出しの左右に残す。部品の座標・区画幅は変えない。
      if (upward > 1)
        group.headingInset = Math.min(group.width / 3, 8 + Math.ceil(upward / 2) * 18);
    }
  return { nodes, groups, steps, width, height };
}

export interface AgreementPoint {
  x: number;
  y: number;
}
export interface AgreementBox {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** 描画と経路・注記の障害物で、同じ仮印の領域を使う。 */
export function agreementNodeBadge(node: AgreementNode): AgreementBox {
  return {
    x:
      node.badgeSide === 'left'
        ? node.x - 42
        : node.x + node.width + (node.badgeSide === 'right' ? 14 : -30),
    y: node.badgeSide === 'top' ? node.y - 24 : node.y + (node.height - 22) / 2,
    width: 30,
    height: 22,
  };
}
export interface AgreementLine {
  d: string;
  points: AgreementPoint[];
  x: number;
  y: number;
  badge: AgreementBox;
  leader?: AgreementPoint[];
  statusTop?: boolean;
  endX: number;
  endY: number;
  boundary?: boolean;
  boundarySide?: 'left' | 'right' | 'top' | 'bottom';
}
export const agreementLineKey = (step: AgreementStep): string =>
  JSON.stringify([step.source, step.target, step.intent]);
export function agreementStepLabel(indexes: number[]): string {
  const first = indexes[0],
    numbers = indexes.map((i) => i + 1),
    all = numbers.join('・');
  return indexes.length === 1
    ? String(first + 1)
    : indexes.every((i, k) => i === first + k)
      ? `${first + 1}–${numbers.at(-1)}`
      : all.length <= agreementNumberLabelLimit
        ? all
        : `${first + 1} ほか${indexes.length - 1}件`;
}

/** 線分と枠の内部の交差。端に接する矢印・線幅も余白を加えて検査できる。 */
export function agreementSegmentIntersects(
  a: AgreementPoint,
  b: AgreementPoint,
  box: AgreementBox,
  margin = 0,
): boolean {
  const left = box.x - margin,
    right = box.x + box.width + margin;
  const top = box.y - margin,
    bottom = box.y + box.height + margin;
  let lo = 0,
    hi = 1;
  for (const [start, delta, min, max] of [
    [a.x, b.x - a.x, left, right],
    [a.y, b.y - a.y, top, bottom],
  ]) {
    if (delta === 0) {
      if (start <= min || start >= max) return false;
    } else {
      const t1 = (min - start) / delta,
        t2 = (max - start) / delta;
      lo = Math.max(lo, Math.min(t1, t2));
      hi = Math.min(hi, Math.max(t1, t2));
    }
  }
  return lo < hi && hi > 0 && lo < 1;
}
const boxesIntersect = (a: AgreementBox, b: AgreementBox, margin = 0): boolean =>
  a.x < b.x + b.width + margin &&
  a.x + a.width > b.x - margin &&
  a.y < b.y + b.height + margin &&
  a.y + a.height > b.y - margin;
const pathIntersects = (points: AgreementPoint[], box: AgreementBox, margin = 0): boolean =>
  points.slice(1).some((p, i) => agreementSegmentIntersects(points[i], p, box, margin));
type AgreementSegment = readonly [AgreementPoint, AgreementPoint];
const segmentsOf = (points: AgreementPoint[]): AgreementSegment[] =>
  points.slice(1).map((p, i) => [points[i], p]);
/** 一点の交差・接触を許し、同一直線上の正の長さの共有だけを除く。 */
function segmentsOverlap([a, b]: AgreementSegment, [c, d]: AgreementSegment): boolean {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    length = Math.hypot(dx, dy);
  if (length < 1e-7) return false;
  const cross = (p: AgreementPoint) => Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)) / length;
  if (cross(c) > 1e-7 || cross(d) > 1e-7) return false;
  const project = (p: AgreementPoint) => ((p.x - a.x) * dx + (p.y - a.y) * dy) / length;
  return (
    Math.min(length, Math.max(project(c), project(d))) -
      Math.max(0, Math.min(project(c), project(d))) >
    1e-7
  );
}
const hasSharedSegment = (points: AgreementPoint[], previous: AgreementSegment[]): boolean => {
  const segments = segmentsOf(points);
  return segments.some((segment, i) =>
    [...previous, ...segments.slice(0, i)].some((other) => segmentsOverlap(segment, other)),
  );
};
const routeCache = new WeakMap<AgreementMap, Map<string, AgreementLine> | Error>();

/** 他の部品と既に置いた番号を障害物にする、決定的な直交経路探索。 */
function detour(
  start: AgreementPoint,
  end: AgreementPoint,
  obstacles: AgreementBox[],
  map: AgreementMap,
  endpoints: AgreementNode[] = [],
  occupied: AgreementSegment[] = [],
): AgreementPoint[] | undefined {
  const occupiedVertical = new Map<number, [number, number][]>(),
    occupiedHorizontal = new Map<number, [number, number][]>();
  for (const [a, b] of occupied) {
    const vertical = Math.abs(a.x - b.x) < 1e-7,
      horizontal = Math.abs(a.y - b.y) < 1e-7;
    if (!vertical && !horizontal) continue;
    const table = vertical ? occupiedVertical : occupiedHorizontal;
    const key = Math.round((vertical ? a.x : a.y) * 1e6);
    const interval: [number, number] = vertical
      ? [Math.min(a.y, b.y), Math.max(a.y, b.y)]
      : [Math.min(a.x, b.x), Math.max(a.x, b.x)];
    table.set(key, [...(table.get(key) ?? []), interval]);
  }
  const overlapsOccupied = (a: AgreementPoint, b: AgreementPoint) => {
    const vertical = a.x === b.x,
      table = vertical ? occupiedVertical : occupiedHorizontal;
    const intervals = table.get(Math.round((vertical ? a.x : a.y) * 1e6)) ?? [];
    const lo = Math.min(vertical ? a.y : a.x, vertical ? b.y : b.x),
      hi = Math.max(vertical ? a.y : a.x, vertical ? b.y : b.x);
    return intervals.some(([from, to]) => Math.min(hi, to) - Math.max(lo, from) > 1e-7);
  };
  const xs = [
    ...new Set([
      start.x,
      end.x,
      start.x - 8,
      start.x + 8,
      end.x - 8,
      end.x + 8,
      8,
      map.width - 8,
      ...[...occupiedVertical.keys()].flatMap((x) => [x / 1e6 - 4, x / 1e6 + 4]),
      ...obstacles.flatMap((b) => [b.x - 8, b.x + b.width + 8]),
    ]),
  ]
    .filter((x) => x >= 4 && x <= map.width - 4)
    .sort((a, b) => a - b);
  const ys = [
    ...new Set([
      start.y,
      end.y,
      start.y - 8,
      start.y + 8,
      end.y - 8,
      end.y + 8,
      8,
      map.height - 8,
      ...[...occupiedHorizontal.keys()].flatMap((y) => [y / 1e6 - 4, y / 1e6 + 4]),
      ...obstacles.flatMap((b) => [b.y - 8, b.y + b.height + 8]),
    ]),
  ]
    .filter((y) => y >= 4 && y <= map.height - 4)
    .sort((a, b) => a - b);
  const key = (x: number, y: number) => y * xs.length + x;
  const from = key(xs.indexOf(start.x), ys.indexOf(start.y)),
    to = key(xs.indexOf(end.x), ys.indexOf(end.y));
  const distances = new Map([[from, 0]]),
    previous = new Map<number, number>(),
    pending = new Set([from]);
  while (pending.size) {
    let current = -1,
      best = Infinity;
    for (const id of pending) {
      const score =
        distances.get(id)! +
        Math.abs(xs[id % xs.length] - end.x) +
        Math.abs(ys[Math.floor(id / xs.length)] - end.y);
      if (score < best) {
        best = score;
        current = id;
      }
    }
    if (current === to) {
      const points: AgreementPoint[] = [];
      for (let id: number | undefined = to; id !== undefined; id = previous.get(id))
        points.unshift({ x: xs[id % xs.length], y: ys[Math.floor(id / xs.length)] });
      return points.filter(
        (p, i) =>
          !i ||
          i === points.length - 1 ||
          !(
            (points[i - 1].x === p.x && p.x === points[i + 1].x) ||
            (points[i - 1].y === p.y && p.y === points[i + 1].y)
          ),
      );
    }
    pending.delete(current);
    const x = current % xs.length,
      y = Math.floor(current / xs.length),
      a = { x: xs[x], y: ys[y] };
    for (const [nx, ny] of [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ]) {
      if (nx < 0 || ny < 0 || nx >= xs.length || ny >= ys.length) continue;
      const b = { x: xs[nx], y: ys[ny] };
      // 側面の端点では縦の枠をなぞらず、外側から横切る向きで出入りする。
      const alongBorder = (p: AgreementPoint, q: AgreementPoint) =>
        endpoints.some(
          (n) =>
            n.badgeSide !== 'top' &&
            tentative(n.component.facts) &&
            (p.x === n.x || p.x === n.x + n.width) &&
            p.y > n.y &&
            p.y < n.y + n.height &&
            p.x === q.x,
        );
      if (
        (current === from && alongBorder(a, b)) ||
        (b.x === end.x && b.y === end.y && alongBorder(b, a))
      )
        continue;
      if (overlapsOccupied(a, b)) continue;
      if (obstacles.some((box) => agreementSegmentIntersects(a, b, box, 3))) continue;
      const id = key(nx, ny),
        distance = distances.get(current)! + Math.abs(b.x - a.x) + Math.abs(b.y - a.y) + 0.1;
      if (distance < (distances.get(id) ?? Infinity)) {
        distances.set(id, distance);
        previous.set(id, current);
        pending.add(id);
      }
    }
  }
  return undefined;
}

interface StepBundle {
  step: AgreementStep;
  indexes: number[];
}
const stepIndexes = new WeakMap<
  AgreementMap,
  {
    bundles: Map<string, StepBundle>;
    outgoing: Map<string, AgreementStep[]>;
  }
>();
/** 共有線の初出と端点を一度だけ数え、繰り返しが多くても接続点の計算で全走査しない。 */
function indexedSteps(map: AgreementMap) {
  let index = stepIndexes.get(map);
  if (index) return index;
  index = { bundles: new Map(), outgoing: new Map() };
  map.steps.forEach((step, i) => {
    const key = agreementLineKey(step),
      bundle = index!.bundles.get(key);
    if (bundle) bundle.indexes.push(i);
    else {
      index!.bundles.set(key, { step, indexes: [i] });
      const list = index!.outgoing.get(step.source) ?? [];
      list.push(step);
      index!.outgoing.set(step.source, list);
    }
  });
  stepIndexes.set(map, index);
  return index;
}
const endpointPorts = new WeakMap<AgreementMap, Map<string, Map<AgreementStep, number>>>();
function endpointPort(map: AgreementMap, step: AgreementStep, node: AgreementNode): number {
  if (step.intent === 'block') return 0;
  const remoteId = step.source === node.component.id ? step.target : step.source;
  const remote = map.nodes.find((n) => n.component.id === remoteId)!;
  const side = Math.sign(remote.x - node.x);
  let cache = endpointPorts.get(map);
  if (!cache) endpointPorts.set(map, (cache = new Map()));
  const key = JSON.stringify([node.component.id, side]);
  const cached = cache.get(key);
  if (cached) return cached.get(step) ?? 0;
  // 送り手・受け手を合わせ、相手の高さに沿った接続順を各辺で一度だけ計算する。
  const contacts = [...indexedSteps(map).bundles.values()]
    .map((bundle) => bundle.step)
    .filter((s) => {
      if (
        s.intent === 'block' ||
        (s.source !== node.component.id && s.target !== node.component.id)
      )
        return false;
      const source = map.nodes.find((n) => n.component.id === s.source)!;
      const target = map.nodes.find((n) => n.component.id === s.target)!;
      // 戻りの通路は下辺を使うため、左右の接続点の並べ替えには含めない。
      if (
        (s.perspective === 'process' || s.perspective === 'authentication') &&
        target.x <= source.x
      )
        return false;
      const other = s.source === node.component.id ? target : source;
      return Math.sign(other.x - node.x) === side;
    })
    .sort((a, b) => {
      const other = (s: AgreementStep) =>
        map.nodes.find(
          (n) => n.component.id === (s.source === node.component.id ? s.target : s.source),
        )!;
      return other(a).y + other(a).height / 2 - other(b).y - other(b).height / 2;
    });
  const badge = agreementNodeBadge(node);
  const badgeOnSide =
    tentative(node.component.facts) && node.badgeSide === (side < 0 ? 'left' : 'right');
  const limit = node.height / 2 - 7;
  const center = node.y + node.height / 2;
  const intervals = badgeOnSide
    ? [
        [-limit, badge.y - center - 3],
        [badge.y + badge.height - center + 3, limit],
      ]
    : [[-node.height * 0.35, node.height * 0.35]];
  const span = intervals.reduce((sum, [lo, hi]) => sum + hi - lo, 0);
  const ports = new Map(
    contacts.map((contact, i) => {
      let distance = ((i + 0.5) / contacts.length) * span;
      for (const [lo, hi] of intervals) {
        if (distance <= hi - lo) return [contact, lo + distance] as const;
        distance -= hi - lo;
      }
      return [contact, intervals.at(-1)![1]] as const;
    }),
  );
  cache.set(key, ports);
  return ports.get(step) ?? 0;
}
const compactPorts = new WeakMap<AgreementMap, Map<string, number>>();
function compactLeftPort(
  map: AgreementMap,
  step: AgreementStep,
  node: AgreementNode,
  role: 'source' | 'target',
): number {
  if (map.allowSharedSegments)
    return step.source === step.target
      ? node.height * (role === 'source' ? -0.25 : 0.25)
      : role === 'source'
        ? sourcePort(map, step, node)
        : 0;
  let ports = compactPorts.get(map);
  const key = (s: AgreementStep, r: string) =>
    JSON.stringify([node.component.id, agreementLineKey(s), r]);
  if (!ports) compactPorts.set(map, (ports = new Map()));
  if (!ports.has(key(step, role))) {
    const contacts = [...indexedSteps(map).bundles.values()].flatMap(({ step: s }) => {
      if (s.intent === 'block') return [];
      const a = map.nodes.find((n) => n.component.id === s.source)!,
        b = map.nodes.find((n) => n.component.id === s.target)!;
      if (b.y > a.y) return [];
      return [
        ...(a === node ? [{ s, role: 'source' }] : []),
        ...(b === node ? [{ s, role: 'target' }] : []),
      ];
    });
    contacts.forEach((c, i) =>
      ports!.set(key(c.s, c.role), ((i + 0.5) / contacts.length - 0.5) * node.height * 0.7),
    );
  }
  return ports.get(key(step, role)) ?? 0;
}
/** 上下辺も送り手・受け手・自己ループを合わせて接続点を分ける。 */
function verticalPort(
  map: AgreementMap,
  step: AgreementStep,
  node: AgreementNode,
  edge: 'top' | 'bottom',
): number {
  if (map.allowSharedSegments) {
    if (step.intent === 'block' || step.source === step.target || step.target === node.component.id)
      return 0;
    const target = map.nodes.find((n) => n.component.id === step.target)!;
    return map.width < 700 || (target.x === node.x && target.y > node.y)
      ? sourcePort(map, step, node)
      : 0;
  }
  let cache = endpointPorts.get(map);
  if (!cache) endpointPorts.set(map, (cache = new Map()));
  const key = JSON.stringify([node.component.id, edge]);
  let ports = cache.get(key);
  if (!ports) {
    const contacts = [...indexedSteps(map).bundles.values()].flatMap(({ step: s }) => {
      const a = map.nodes.find((n) => n.component.id === s.source)!,
        b = map.nodes.find((n) => n.component.id === s.target)!;
      let source: 'top' | 'bottom' | undefined, target: 'top' | 'bottom' | undefined;
      if (s.intent === 'block') {
        const kind =
          s.perspective === 'network'
            ? 'zone'
            : s.perspective === 'security'
              ? 'trustLevel'
              : undefined;
        const from = map.groups.find((g) => g.id === a.group),
          to = map.groups.find((g) => g.id === b.group);
        source =
          map.width < 700 &&
          b.y < a.y &&
          kind &&
          from &&
          to &&
          !from.undecided &&
          !to.undecided &&
          a.component.facts.find((f) => f.key === kind)?.value !==
            b.component.facts.find((f) => f.key === kind)?.value
            ? 'top'
            : 'bottom';
      } else if (map.width < 700) {
        if (b.y > a.y) {
          source = 'bottom';
          target = 'top';
        }
      } else if (a === b) target = 'bottom';
      else if (b.x === a.x && b.y > a.y) {
        source = 'bottom';
        target = 'top';
      } else if (b.x <= a.x && !(b.x < a.x && ['network', 'security'].includes(s.perspective))) {
        source = 'bottom';
        target = 'bottom';
      }
      return (a === node && source === edge) || (b === node && target === edge) ? [s] : [];
    });
    const maximum =
      edge === 'top' && node.badgeSide === 'top' && tentative(node.component.facts)
        ? Math.min(node.width * 0.35, node.width / 2 - 34)
        : node.width * 0.35;
    const minimum = -node.width * 0.35;
    const normal = contacts.filter((s) => s.source !== s.target || s.intent === 'block');
    ports = new Map(
      normal.map((s, i) => [
        s,
        normal.length === 1
          ? Math.min(0, maximum)
          : minimum + ((i + 0.5) / normal.length) * (maximum - minimum),
      ]),
    );
    // 自己ループは次の部品の中央へ続く縦線と一続きに見せない。
    for (const s of contacts)
      if (s.source === s.target && s.intent !== 'block') ports.set(s, node.width / 2 - 14);
    cache.set(key, ports);
  }
  return ports.get(step) ?? 0;
}
function sourcePort(map: AgreementMap, step: AgreementStep, node: AgreementNode): number {
  const remote = map.nodes.find((n) => n.component.id === step.target)!;
  if (map.width >= 700 && remote.x !== node.x && step.intent !== 'block')
    return endpointPort(map, step, node);
  const outgoing = indexedSteps(map).outgoing.get(step.source) ?? [];
  return outgoing.length > 1
    ? ((outgoing.indexOf(step) + 0.5) / outgoing.length - 0.5) *
        Math.min(node.width, node.height) *
        0.7
    : 0;
}
/** 番号を先に確保し、後の線が番号の枠を避ける。部品と経路は再生中に変えない。 */
function routesFor(map: AgreementMap): Map<string, AgreementLine> {
  const result = new Map<string, AgreementLine>();
  const labels: AgreementBox[] = [];
  const compact = map.width < 700;
  const leaderBox = (points: AgreementPoint[]): AgreementBox => ({
    x: Math.min(...points.map((p) => p.x)) - 1,
    y: Math.min(...points.map((p) => p.y)) - 1,
    width: Math.abs(points[1].x - points[0].x) + 2,
    height: Math.abs(points[1].y - points[0].y) + 2,
  });
  const nodeBadges = map.nodes.filter((n) => tentative(n.component.facts)).map(agreementNodeBadge);
  const headings = map.groups.map((g) => ({
    x: g.x + (g.headingInset ?? 10) - 2,
    y: g.y + 6,
    width: g.width - 2 * ((g.headingInset ?? 10) - 2),
    height: agreementHeading(g).lines.length * 19,
  }));
  // 後で描く戻り線の矢印も、先に置く札で覆わない。
  const arrowBoxes = [...indexedSteps(map).bundles.values()].flatMap(({ step }) => {
    if (step.intent === 'block') return [];
    const a = map.nodes.find((n) => n.component.id === step.source)!,
      b = map.nodes.find((n) => n.component.id === step.target)!;
    let point: AgreementPoint;
    if (compact)
      point =
        b.y > a.y
          ? { x: b.x + b.width / 2 + verticalPort(map, step, b, 'top'), y: b.y }
          : { x: b.x, y: b.y + b.height / 2 + compactLeftPort(map, step, b, 'target') };
    else if (b.x === a.x && b.y > a.y)
      point = { x: b.x + b.width / 2 + verticalPort(map, step, b, 'top'), y: b.y };
    else if (b.x < a.x && ['network', 'security'].includes(step.perspective))
      point = { x: b.x + b.width, y: b.y + b.height / 2 + endpointPort(map, step, b) };
    else if (b.x <= a.x)
      point = { x: b.x + b.width / 2 + verticalPort(map, step, b, 'bottom'), y: b.y + b.height };
    else point = { x: b.x, y: b.y + b.height / 2 + endpointPort(map, step, b) };
    return [{ x: point.x - 10, y: point.y - 10, width: 20, height: 20 }];
  });

  // 分岐の後続線も番号の候補から避け、先に置いた番号のために直接線が折れないようにする。
  const directLines = compact
    ? []
    : [...indexedSteps(map).bundles.values()].flatMap(({ step }) => {
        if (step.intent === 'block') return [];
        const a = map.nodes.find((n) => n.component.id === step.source)!,
          b = map.nodes.find((n) => n.component.id === step.target)!;
        if (b.x <= a.x) return [];
        const points = [
          { x: a.x + a.width, y: a.y + a.height / 2 + sourcePort(map, step, a) },
          { x: b.x, y: b.y + b.height / 2 + endpointPort(map, step, b) },
        ];
        if (map.nodes.some((n) => n !== a && n !== b && pathIntersects(points, n, 3))) return [];
        return [{ key: agreementLineKey(step), points }];
      });
  // 停止の番号を先に確保し、後から引く説明線に埋もれないようにする。
  const bundles = [...indexedSteps(map).bundles.values()].sort(
    (a, b) => Number(b.step.intent === 'block') - Number(a.step.intent === 'block'),
  );
  for (const { step, indexes } of bundles) {
    const index = indexes[0];
    const order = result.size;
    const key = agreementLineKey(step);
    if (result.has(key)) continue;
    const a = map.nodes.find((n) => n.component.id === step.source)!,
      b = map.nodes.find((n) => n.component.id === step.target)!;
    const provisional = indexes.some((i) => tentative(map.steps[i].facts));
    const badgeWidth = agreementReachableBadgeWidth(map.steps, indexes);
    const badgeHeight = provisional ? 56 : 26;
    const group = map.groups.find((g) => g.id === a.group),
      targetGroup = map.groups.find((g) => g.id === b.group);
    const kind =
      step.perspective === 'network'
        ? 'zone'
        : step.perspective === 'security'
          ? 'trustLevel'
          : undefined;
    const boundary =
      step.intent === 'block' &&
      !!kind &&
      !!group &&
      !group.undecided &&
      !!targetGroup &&
      !targetGroup.undecided &&
      a.component.facts.find((f) => f.key === kind)?.value !==
        b.component.facts.find((f) => f.key === kind)?.value;
    const forward = compact ? b.y > a.y : b.x > a.x;
    const port = sourcePort(map, step, a);
    let start: AgreementPoint = compact
      ? { x: a.x + a.width / 2 + verticalPort(map, step, a, 'bottom'), y: a.y + a.height }
      : { x: a.x + a.width, y: a.y + a.height / 2 + port };
    let end: AgreementPoint = compact
      ? { x: b.x + b.width / 2 + verticalPort(map, step, b, 'top'), y: b.y }
      : { x: b.x, y: b.y + b.height / 2 + endpointPort(map, step, b) };
    let boundarySide: AgreementLine['boundarySide'];
    const candidates: AgreementPoint[][] = [];
    if (step.intent === 'block') {
      const upward = compact && boundary && b.y < a.y;
      const peers =
        boundary && !map.allowSharedSegments
          ? bundles.filter(({ step: s }) => {
              if (s.intent !== 'block') return false;
              const from = map.nodes.find((n) => n.component.id === s.source)!,
                to = map.nodes.find((n) => n.component.id === s.target)!;
              const target = map.groups.find((g) => g.id === to.group);
              return (
                from.group === a.group &&
                to.group !== from.group &&
                target &&
                !target.undecided &&
                from.component.facts.find((f) => f.key === kind)?.value !==
                  to.component.facts.find((f) => f.key === kind)?.value &&
                Math.sign(compact ? to.y - from.y : to.x - from.x) ===
                  Math.sign(compact ? b.y - a.y : b.x - a.x)
              );
            })
          : [];
      const slot = peers.findIndex(({ step: s }) => agreementLineKey(s) === key),
        slots = peers.length;
      const sideCount = Math.ceil((slots - (slot % 2)) / 2);
      const sideDistance =
        2 + ((Math.floor(slot / 2) + 0.5) / sideCount) * ((group?.headingInset ?? 10) - 10);
      const stopX =
        boundary && slots > 1
          ? upward
            ? slot % 2
              ? group!.x + group!.width - sideDistance
              : group!.x + sideDistance
            : group!.x + 24 + ((slot + 0.5) / slots) * (group!.width - 48)
          : undefined;
      const lane = boundary
        ? upward
          ? group!.y + Math.max(28, agreementHeading(group!).lines.length * 19 + 9)
          : !compact && slots > 1
            ? group!.y + 76 + ((slot + 0.5) / slots) * Math.max(0, group!.height - 100)
            : group!.y + group!.height - 28
        : a.y + a.height + 40 + index * 3;
      start = {
        x: a.x + a.width / 2 + verticalPort(map, step, a, upward ? 'top' : 'bottom'),
        y: upward ? a.y : a.y + a.height,
      };
      boundarySide = boundary
        ? compact
          ? upward
            ? 'top'
            : 'bottom'
          : b.x > a.x
            ? 'right'
            : 'left'
        : undefined;
      // 上向きは見出しの左の余白を通し、下向きの停止印と位置を分ける。
      end = boundary
        ? compact
          ? {
              x: stopX ?? (upward ? group!.x + 4 : group!.x + group!.width - 24),
              y: upward ? group!.y : group!.y + group!.height,
            }
          : {
              x: boundarySide === 'right' ? group!.x + group!.width : group!.x,
              y: Math.min(lane, group!.y + group!.height - 24),
            }
        : { x: start.x + 56, y: lane };
      if (!boundary) {
        const exits = [
          [
            { x: a.x + a.width, y: a.y + a.height / 2 + port },
            { x: a.x + a.width + 80, y: a.y + a.height / 2 + port },
          ],
          [
            { x: a.x + a.width / 2 + verticalPort(map, step, a, 'bottom'), y: a.y + a.height },
            { x: a.x + a.width / 2 + verticalPort(map, step, a, 'bottom'), y: a.y + a.height + 60 },
          ],
          [
            { x: a.x, y: a.y + a.height / 2 + (map.allowSharedSegments ? 0 : port) },
            { x: a.x - 80, y: a.y + a.height / 2 + (map.allowSharedSegments ? 0 : port) },
          ],
          [
            { x: a.x + a.width / 2 + (map.allowSharedSegments ? 0 : port), y: a.y },
            { x: a.x + a.width / 2 + (map.allowSharedSegments ? 0 : port), y: a.y - 60 },
          ],
        ].flatMap(([from, to]) =>
          [0.6, 1, 1.5, 2].map((distance) => [
            from,
            { x: from.x + (to.x - from.x) * distance, y: from.y + (to.y - from.y) * distance },
          ]),
        );
        exits.sort(
          ([, p], [, q]) =>
            Math.hypot(p.x - b.x - b.width / 2, p.y - b.y - b.height / 2) -
            Math.hypot(q.x - b.x - b.width / 2, q.y - b.y - b.height / 2),
        );
        const exit = exits.find(
          ([, point]) =>
            point.x > 12 &&
            point.x < map.width - 12 &&
            point.y > 12 &&
            point.y < map.height - 12 &&
            !map.nodes.some((n) =>
              boxesIntersect({ x: point.x - 12, y: point.y - 12, width: 24, height: 24 }, n, 3),
            ) &&
            ![...labels, ...nodeBadges, ...headings].some((box) =>
              boxesIntersect({ x: point.x - 10, y: point.y - 10, width: 20, height: 20 }, box, 3),
            ),
        );
        if (exit) [start, end] = exit;
        candidates.push([start, end]);
      } else candidates.push([start, { x: start.x, y: lane }, { x: end.x, y: lane }, end]);
    } else if (!compact && a !== b && b.x === a.x && b.y > a.y) {
      start = { x: a.x + a.width / 2 + verticalPort(map, step, a, 'bottom'), y: a.y + a.height };
      end = { x: b.x + b.width / 2 + verticalPort(map, step, b, 'top'), y: b.y };
      candidates.push([start, end]);
    } else if (
      !compact &&
      a !== b &&
      b.x < a.x &&
      (step.perspective === 'network' || step.perspective === 'security')
    ) {
      start = { x: a.x, y: a.y + a.height / 2 + port };
      end = { x: b.x + b.width, y: b.y + b.height / 2 + endpointPort(map, step, b) };
      candidates.push([start, end]);
    } else if (a === b || !forward) {
      const lane = compact ? 30 + (order % 4) * 10 : map.height - 24 - order * 5;
      if (compact) {
        start = { x: a.x, y: a.y + a.height / 2 + compactLeftPort(map, step, a, 'source') };
        end = { x: b.x, y: b.y + b.height / 2 + compactLeftPort(map, step, b, 'target') };
        candidates.push([start, { x: lane, y: start.y }, { x: lane, y: end.y }, end]);
      } else {
        start = { x: a.x + a.width / 2 + verticalPort(map, step, a, 'bottom'), y: a.y + a.height };
        end = { x: b.x + b.width / 2 + verticalPort(map, step, b, 'bottom'), y: b.y + b.height };
        if (a === b) {
          start = {
            x: a.x + a.width,
            y: a.y + a.height / 2 + (map.allowSharedSegments ? 0 : port),
          };
          const bottom = a.y + a.height + 24;
          candidates.push([
            start,
            { x: start.x + 48, y: start.y },
            { x: start.x + 48, y: bottom },
            { x: end.x, y: bottom },
            end,
          ]);
        } else candidates.push([start, { x: start.x, y: lane }, { x: end.x, y: lane }, end]);
      }
    } else candidates.push([start, end]);
    const boundaryObstacles: AgreementBox[] = boundary
      ? [
          { x: -10, y: -10, width: group!.x + 7, height: map.height + 20 },
          { x: group!.x + group!.width + 3, y: -10, width: map.width, height: map.height + 20 },
          { x: -10, y: -10, width: map.width + 20, height: group!.y + 7 },
          { x: -10, y: group!.y + group!.height + 3, width: map.width + 20, height: map.height },
        ]
      : [];
    const obstacles = [
      ...map.nodes.filter((n) => n !== a && (n !== b || step.intent === 'block')),
      ...[...new Set([a, b])]
        .filter((n) => n !== b || step.intent !== 'block')
        .map((n) => ({ x: n.x + 3, y: n.y + 3, width: n.width - 6, height: n.height - 6 })),
      ...nodeBadges,
      ...headings,
      ...labels,
      ...[...result.values()].flatMap((line) => (line.leader ? [leaderBox(line.leader)] : [])),
      ...boundaryObstacles,
    ];
    const occupied = map.allowSharedSegments
      ? []
      : [...result.values()].flatMap((line) => segmentsOf(line.points));
    const routed = detour(start, end, obstacles, map, [a, b], occupied);
    if (routed) candidates.push(routed);
    let selected:
      | {
          points: AgreementPoint[];
          badge: AgreementBox;
          x: number;
          y: number;
          leader?: AgreementPoint[];
          statusTop?: boolean;
        }
      | undefined;
    for (const points of candidates) {
      if (!map.allowSharedSegments && hasSharedSegment(points, occupied)) continue;
      if (
        points.some(
          (point) =>
            point.x < 4 || point.y < 4 || point.x > map.width - 4 || point.y > map.height - 4,
        )
      )
        continue;
      if (obstacles.some((box) => pathIntersects(points, box, 3))) continue;
      const positions = points
        .slice(1)
        .flatMap((p, i) => {
          const from = points[i],
            length = Math.hypot(p.x - from.x, p.y - from.y),
            count = Math.floor(length / 4);
          return [0.5, ...Array.from({ length: count }, (_, j) => (j + 0.5) / count)]
            .map((t) => {
              return {
                x: from.x + (p.x - from.x) * t,
                y: from.y + (p.y - from.y) * t,
                score: Math.abs(t - 0.5) + i * 0.01,
                segment: i,
              };
            })
            .flatMap((p) => [
              { ...p, anchor: p },
              ...[28, -28, 44, -44].map((offset) => ({
                ...p,
                anchor: p,
                x: p.x + ((p.y - from.y) / (Math.hypot(p.x - from.x, p.y - from.y) || 1)) * offset,
                y: p.y - ((p.x - from.x) / (Math.hypot(p.x - from.x, p.y - from.y) || 1)) * offset,
                score: p.score + 1 + Math.abs(offset) / 100,
              })),
            ]);
        })
        .sort((a, b) => a.score - b.score);
      const position = positions
        .flatMap((p) =>
          provisional
            ? [
                { ...p, statusTop: false },
                { ...p, statusTop: true },
              ]
            : [{ ...p, statusTop: false }],
        )
        .find((p) => {
          const displaced = p.x !== p.anchor.x || p.y !== p.anchor.y;
          const connector = leaderBox([p.anchor, p]);
          const statusBox = {
            x: p.x - 15,
            y: p.y + (p.statusTop ? -43 : 15),
            width: 30,
            height: 28,
          };
          const box = {
            x: p.x - badgeWidth / 2 - 2,
            y: p.y - (p.statusTop ? 43 : 13),
            width: badgeWidth + 4,
            height: badgeHeight,
          };
          return (
            box.x >= 4 &&
            box.y >= 4 &&
            box.x + box.width <= map.width - 4 &&
            box.y + box.height <= map.height - 4 &&
            (!provisional ||
              (!pathIntersects(points, statusBox, 2) &&
                !pathIntersects([p.anchor, p], statusBox, 2))) &&
            !obstacles.some((n) => pathIntersects([p.anchor, p], n, 2)) &&
            !map.nodes.some((n) => pathIntersects([p.anchor, p], n, 2)) &&
            (!displaced ||
              (!points
                .slice(1)
                .some(
                  (point, j) =>
                    j !== p.segment && agreementSegmentIntersects(points[j], point, connector, 1),
                ) &&
                !pathIntersects(
                  [p.anchor, p],
                  { x: end.x - 10, y: end.y - 10, width: 20, height: 20 },
                  2,
                ) &&
                !arrowBoxes.some((box) => pathIntersects([p.anchor, p], box, 2)) &&
                !directLines.some(
                  (line) => line.key !== key && pathIntersects(line.points, connector, 1),
                ) &&
                ![...result.values()].some(
                  (line) =>
                    pathIntersects(line.points, connector, 1) ||
                    (line.leader && pathIntersects(line.leader, connector, 1)) ||
                    pathIntersects(
                      [p.anchor, p],
                      { x: line.endX - 10, y: line.endY - 10, width: 20, height: 20 },
                      2,
                    ),
                ))) &&
            !arrowBoxes.some((n) => boxesIntersect(box, n, 1)) &&
            !map.nodes.some((n) => boxesIntersect(box, n, 5)) &&
            ![...nodeBadges, ...headings].some((n) => boxesIntersect(box, n, 4)) &&
            !directLines.some((line) => line.key !== key && pathIntersects(line.points, box, 4)) &&
            !labels.some((other) => boxesIntersect(box, other, 5)) &&
            ![...result.values()].some(
              (line) =>
                pathIntersects(line.points, box, 4) ||
                (line.leader && pathIntersects(line.leader, box, 4)) ||
                boxesIntersect(
                  box,
                  { x: line.endX - 8, y: line.endY - 8, width: 16, height: 16 },
                  3,
                ),
            ) &&
            !boxesIntersect(box, { x: end.x - 9, y: end.y - 9, width: 18, height: 18 }, 3)
          );
        });
      if (position) {
        selected = {
          points,
          statusTop: position.statusTop,
          leader:
            position.x !== position.anchor.x || position.y !== position.anchor.y
              ? [position.anchor, { x: position.x, y: position.y }]
              : undefined,
          badge: {
            x: position.x - badgeWidth / 2 - 2,
            y: position.y - (position.statusTop ? 43 : 13),
            width: badgeWidth + 4,
            height: badgeHeight,
          },
          x: position.x,
          y: position.y,
        };
        break;
      }
    }
    if (!selected && !boundary) {
      // 短い接続や密な図では、番号を置ける通路を経由して線を引く。
      const positions: AgreementPoint[] = [];
      for (let y = 24; y < map.height - 32; y += 24)
        for (let x = 24; x < map.width - 24; x += 28) positions.push({ x, y });
      positions.sort(
        (p, q) =>
          Math.hypot(p.x - start.x, p.y - start.y) - Math.hypot(q.x - start.x, q.y - start.y),
      );
      for (const p of positions.flatMap((p) =>
        provisional
          ? [
              { ...p, statusTop: false },
              { ...p, statusTop: true },
            ]
          : [{ ...p, statusTop: false }],
      )) {
        const badge = {
          x: p.x - badgeWidth / 2 - 2,
          y: p.y - (p.statusTop ? 43 : 13),
          width: badgeWidth + 4,
          height: badgeHeight,
        };
        if (
          badge.x < 4 ||
          badge.y < 4 ||
          badge.x + badge.width > map.width - 4 ||
          badge.y + badge.height > map.height - 4 ||
          arrowBoxes.some((n) => boxesIntersect(badge, n, 1)) ||
          map.nodes.some((n) => boxesIntersect(badge, n, 5)) ||
          [...nodeBadges, ...headings].some((n) => boxesIntersect(badge, n, 4)) ||
          directLines.some((line) => line.key !== key && pathIntersects(line.points, badge, 4)) ||
          labels.some((n) => boxesIntersect(badge, n, 5)) ||
          [...result.values()].some(
            (line) =>
              pathIntersects(line.points, badge, 4) ||
              (line.leader && pathIntersects(line.leader, badge, 4)),
          ) ||
          boxesIntersect(badge, { x: end.x - 9, y: end.y - 9, width: 18, height: 18 }, 3)
        )
          continue;
        const first = detour(start, p, obstacles, map, [a], occupied);
        if (!first) continue;
        const last = detour(
          p,
          end,
          obstacles,
          map,
          [b],
          map.allowSharedSegments ? [] : [...occupied, ...segmentsOf(first)],
        );
        if (
          !last ||
          (!map.allowSharedSegments && hasSharedSegment([...first, ...last.slice(1)], occupied))
        )
          continue;
        if (
          provisional &&
          pathIntersects(
            [...first, ...last.slice(1)],
            { x: p.x - 15, y: p.y + (p.statusTop ? -43 : 15), width: 30, height: 28 },
            2,
          )
        )
          continue;
        selected = {
          points: [...first, ...last.slice(1)],
          badge,
          x: p.x,
          y: p.y,
          statusTop: p.statusTop,
        };
        break;
      }
    }
    if (!selected) throw new Error(`ステップ ${index + 1} の番号と線を重ねずに配置できません。`);
    const { points, badge, x, y, leader, statusTop } = selected;
    labels.push(badge);
    result.set(key, {
      d: points.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' '),
      points,
      leader,
      statusTop,
      badge,
      x,
      y,
      endX: end.x,
      endY: end.y,
      boundary,
      boundarySide,
    });
  }
  return result;
}
export function routeAgreement(
  map: AgreementMap,
  step: AgreementStep,
  _index: number,
): AgreementLine {
  let routes = routeCache.get(map);
  if (!routes) {
    try {
      routes = routesFor(map);
      if (map.allowSharedSegments) {
        const occupied: AgreementSegment[] = [];
        map.sharedSegments = false;
        for (const line of routes.values()) {
          if (hasSharedSegment(line.points, occupied)) map.sharedSegments = true;
          occupied.push(...segmentsOf(line.points));
        }
      }
    } catch (error) {
      routes = error instanceof Error ? error : new Error(String(error));
    }
    routeCache.set(map, routes);
  }
  if (routes instanceof Error) throw routes;
  return routes.get(agreementLineKey(step))!;
}
