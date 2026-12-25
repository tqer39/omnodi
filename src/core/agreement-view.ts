import {
  fallbackAgreement,
  routedAgreement,
  agreementClearance,
  agreementLanePitch,
} from './agreement-corridors.js';
import { stretchForSubtitles } from './agreement-stretch.js';
import { agreementRedundancies, type AgreementRedundancy } from './agreement-redundancy.js';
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
  instanceType: 'インスタンスの種類',
  memory: 'メモリ',
  timeout: 'タイムアウト',
  runtime: 'ランタイム',
  iamPermission: 'IAM の権限',
};
/** 認証の図の配置に使う、本人の確認かシステムの権限か。 */
export const authenticationKinds = ['identity', 'system'];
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
  instanceType: '動かす機械の大きさ',
  memory: '使える作業用の記憶の量',
  timeout: '待つ時間の上限',
  runtime: 'プログラムを動かす環境',
  iamPermission: 'AWS の中で操作してよいこと',
};
/** 「詳細」のために足した設定値の名前。既存の情報名は「くわしく」でも出る。 */
export const agreementParameterKeys = [
  'instanceType',
  'memory',
  'timeout',
  'runtime',
  'iamPermission',
];
/**
 * 「詳細」を選べる図か。アイコンか詳細用の設定値を書いた図だけに出し、
 * 書いていない既存の図にはボタンも文も足さない。
 */
export function hasAgreementParameters(agreement: Agreement): boolean {
  const facts = [
    ...agreement.components.flatMap((c) => c.facts),
    ...agreement.flows.flatMap((f) => f.chapters.flatMap((c) => c.steps.flatMap((s) => s.facts))),
  ];
  return (
    agreement.components.some((c) => c.icon) ||
    facts.some((f) => agreementParameterKeys.includes(f.key))
  );
}
/** 仮でも「許可済み」に見せない情報。 */
export const agreementPermissionKeys = ['permission', 'permissionScope', 'iamPermission'];
export function factText(fact?: AgreementFact): string {
  if (!fact || fact.state === 'undecided') return '未定';
  if (fact.state === 'tentative' && agreementPermissionKeys.includes(fact.key))
    return '許可が必要（仮）';
  const value = Array.isArray(fact.value) ? fact.value.join('、') : String(fact.value);
  if (
    (fact.key === 'zone' && (typeof fact.value !== 'string' || !fact.value.trim())) ||
    (fact.key === 'trustLevel' && !trustLabel(fact.value)) ||
    (fact.key === 'authenticationKind' && !authenticationKinds.includes(String(fact.value)))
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
/** 仮の許可を許可済みに見せず、候補として書かれた範囲も失わない。 */
export function agreementFactDetail(fact?: AgreementFact): string {
  const text = factText(fact);
  if (fact?.state !== 'tentative' || !agreementPermissionKeys.includes(fact.key)) return text;
  const value = Array.isArray(fact.value) ? fact.value.join('、') : String(fact.value ?? '');
  return value && value !== text ? `${text}：${value}` : text;
}
export const tentative = (facts: AgreementFact[]): boolean =>
  facts.some((f) => f.state === 'tentative');
const words = new Intl.Segmenter('ja', { granularity: 'word' });
const graphemes = new Intl.Segmenter('ja', { granularity: 'grapheme' });
// 英字は太字でも一文字幅を予約し、番号の幅だけを従来の見積もりで保つ。
const graphemeWidth = (s: string): number =>
  /\p{Extended_Pictographic}/u.test(s)
    ? 1.2
    : /^[\x20-\x7e]$/.test(s) && !/[A-Za-z@#%&]/.test(s)
      ? 0.6
      : 1;
/** 語の並び。辞書が「トーク｜ン」のように分けても、続くカタカナや英数字は一つの語にする。 */
const wordUnits = (text: string): string[] => {
  const units: string[] = [];
  for (const { segment } of words.segment(text)) {
    const joined = (units.at(-1) ?? '') + segment;
    if (units.length && /^(?:[ァ-ヺー]+|[A-Za-z0-9]+)$/.test(joined))
      units[units.length - 1] = joined;
    else units.push(segment);
  }
  return units;
};
// 行の先頭に置かない文字（閉じ括弧・読点など）と、行の末尾に置かない文字（開き括弧）。
const lineStartForbidden = /^[）」』】〕〉》)\]}｝、。，．：／]/;
const lineEndForbidden = /[（「『【〔〈《([{｛]$/;
export function agreementTextLines(text: string, size: number): string[] {
  const chars = [...graphemes.segment(text)].map((s) => s.segment);
  const lines: string[] = [];
  let line = '',
    width = 0;
  for (const char of chars) {
    const advance = graphemeWidth(char);
    if (line && width + advance > size) {
      // 閉じ括弧の前や開き括弧の後では改行せず、直前の語ごと次の行へ送る。
      // 語ごと送ると行が空になるか、送り先にも入らないときは、文字単位で送る。
      const carry = (kept: string[]): { kept: string; carried: string } | undefined => {
        let carried = '';
        while (
          kept.length &&
          (lineStartForbidden.test(carried + char) || lineEndForbidden.test(kept.at(-1)!))
        )
          carried = kept.pop()! + carried;
        return kept.length && agreementTextWidth(carried) + advance <= size
          ? { kept: kept.join(''), carried }
          : undefined;
      };
      const allowed = !lineStartForbidden.test(char) && !lineEndForbidden.test(line);
      const moved = allowed
        ? { kept: line, carried: '' }
        : (carry(wordUnits(line)) ?? carry([...graphemes.segment(line)].map((s) => s.segment)));
      // どちらでも送れないときだけ、その場で改行する。
      lines.push(moved?.kept ?? line);
      line = moved?.carried ?? '';
      width = agreementTextWidth(line);
    }
    line += char;
    width += advance;
  }
  if (line) lines.push(line);
  // 末尾の一文字だけを残すより、直前の語を同じ行へ移して読む単位を保つ。
  if (lines.length > 1 && [...graphemes.segment(lines.at(-1)!)].length === 1) {
    const joined = lines.at(-2)! + lines.at(-1)!;
    const last = wordUnits(joined).at(-1)!;
    const head = joined.slice(0, -last.length);
    if (head && last.length > 1 && agreementTextWidth(last) <= size)
      lines.splice(-2, 2, ...[head.trimEnd(), last].filter(Boolean));
  }
  return lines;
}
/** 文の幅が全行の幅を超え、折り返すまでもなく入らないか。1 文字が行の幅を超える狭い列では判断しない。 */
export const agreementTextOverflows = (text: string, columns: number, maxLines: number): boolean =>
  columns >= 2 && agreementTextWidth(text) > columns * maxLines + 1e-6;
/** 折り返しが語の途中に入るか。最後の行の終わりは、短縮していることもあるので見ない。 */
export function agreementSplitsWord(text: string, lines: string[]): boolean {
  const ends = new Set<number>();
  let end = 0;
  for (const unit of wordUnits(text)) ends.add((end += unit.length));
  let at = 0;
  return lines.slice(0, -1).some((line) => {
    // 行末で落とした空白の分だけ、元の文での位置を進める。
    at = text.indexOf(line, at) + line.length;
    return !ends.has(at);
  });
}
export function agreementTextWidth(text: string): number {
  return [...graphemes.segment(text)].reduce((sum, { segment }) => sum + graphemeWidth(segment), 0);
}
/**
 * 「詳細」の値の折り返し。空白・「：」・「／」・「、」の後と「（」の前だけで改行し、
 * 英字の識別子（dynamodb:PutItem など）や「（仮）」を途中で切らない。
 */
export function agreementWords(text: string): string[] {
  const words: string[] = [];
  let word = '';
  const flush = () => {
    if (word) words.push(word);
    word = '';
  };
  for (const { segment } of graphemes.segment(text)) {
    if (/^\s$/.test(segment)) {
      flush();
      words.push(' ');
      continue;
    }
    if (segment === '（' && word) flush();
    word += segment;
    // 配列の設定値は「、」で連結するので、その後でも折り返す。
    if (/^[：／、]$/.test(segment)) flush();
  }
  flush();
  return words;
}
/** 区切りの間で最も長い語の幅（文字数換算）。部品の幅の下限に使う。 */
export function agreementLongestWord(text: string): number {
  return Math.max(0, ...agreementWords(text).map(agreementTextWidth));
}
/**
 * 1 行に入らない語の分け方。英字の識別子は「:」「.」「-」「/」「_」の後か、大文字で始まる単語の前で分け、
 * dynamodb:BatchWriteItem を単語の途中で切らない。それでも入らない語だけを文字単位で分ける。
 * どちらの場合も、行を「、」で始めない。
 */
function splitLongWord(word: string, columns: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const piece of word.split(
    /(?<=[A-Za-z0-9][:.\-/_])(?=[A-Za-z0-9])|(?<=[a-z0-9])(?=[A-Z])/,
  )) {
    if (line && agreementTextWidth(line + piece) > columns) {
      lines.push(line);
      line = '';
    }
    line += piece;
    if (agreementTextWidth(line) <= columns) continue;
    const parts = agreementTextLines(line, columns);
    lines.push(...parts.slice(0, -1));
    line = parts.at(-1)!;
  }
  if (/^[、：／]/.test(line) && lines.length) {
    const before = [...graphemes.segment(lines.pop()!)].map((g) => g.segment);
    line = before.pop()! + line;
    if (before.length) lines.push(before.join(''));
  }
  if (line) lines.push(line);
  return lines;
}
export function agreementWordLines(text: string, columns: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of agreementWords(text)) {
    if (word === ' ' && !line) continue;
    // 行に残す語の間の空白も幅に含める。行末の空白だけは改行時に除く。
    if (line && word !== ' ' && agreementTextWidth(line + word) > columns) {
      lines.push(line.trimEnd());
      line = '';
    }
    // 1 語が幅を超えるときだけ、文字単位で分ける（配置は幅を広げてこれを避ける）。
    if (!line && agreementTextWidth(word) > columns) {
      const parts = splitLongWord(word, columns);
      lines.push(...parts.slice(0, -1));
      line = parts.at(-1)!;
      continue;
    }
    line += word;
  }
  if (line.trimEnd()) lines.push(line.trimEnd());
  return lines;
}
/** 語の切れ目で短縮し、仮の印は残す。 */
export function shortAgreementWords(
  text: string,
  columns: number,
  maxLines: number,
  provisional = false,
): string[] {
  const full = agreementWordLines(text, columns);
  if (full.length <= maxLines) return full;
  const suffix = provisional ? '（仮）' : '';
  const words = agreementWords(text);
  const fit = (head: string) => {
    const lines = agreementWordLines(head.trimEnd() + '…' + suffix, columns);
    return lines.length <= maxLines ? lines : undefined;
  };
  for (let count = words.length - 1; count > 0; count--) {
    const head = words.slice(0, count).join('');
    const lines = fit(head);
    if (!lines) continue;
    // 次の語が 1 行にも入らない長さ（切れ目のない値や URL）なら、語の途中でも入る所まで出す。
    const next = [...graphemes.segment(words[count])].map((g) => g.segment);
    if (agreementTextWidth(words[count]) > columns)
      for (let k = next.length - 1; k > 0; k--) {
        const longer = fit(head + next.slice(0, k).join(''));
        if (longer) return longer;
      }
    return lines;
  }
  return shortAgreementText(text, columns, maxLines, provisional);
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
  headingWidth?: number;
}
/** 区画名は省略せず、状態の印も含めて語の単位で折り返す。 */
export function agreementHeading(
  group: Pick<
    AgreementGroup,
    'label' | 'width' | 'tentative' | 'undecided' | 'headingInset' | 'headingWidth'
  >,
) {
  const columns = agreementHeadingColumns(group.width);
  const lines: string[] = [];
  let line = '';
  const provisional = group.label.endsWith('（仮）');
  const segments: string[] = [];
  let phrase = '';
  // 名詞の途中より、区切りや助詞の後を優先して意味のまとまりを保つ。
  for (const { segment } of words.segment(provisional ? group.label.slice(0, -3) : group.label)) {
    phrase += segment;
    if (
      /[:：、。]$/.test(segment) ||
      /^(は|が|を|に|へ|と|で|の|から|まで|より|も|や)$/.test(segment)
    ) {
      segments.push(phrase);
      phrase = '';
    }
  }
  if (phrase) segments.push(phrase);
  if (provisional) segments.push('（仮）');
  // 一つのまとまりが幅を超える場合も、まず語の境界で分ける。
  const fitted = segments.flatMap((segment) =>
    agreementTextWidth(segment) <= columns
      ? [segment]
      : [...words.segment(segment)].map(({ segment }) => segment),
  );
  for (const segment of fitted) {
    if (agreementTextWidth(line + segment) <= columns) {
      line += segment;
      continue;
    }
    if (line) lines.push(line);
    const pieces = agreementTextLines(segment, columns);
    lines.push(...pieces.slice(0, -1));
    line = pieces.at(-1) ?? '';
  }
  if (line) lines.push(line);
  return { text: group.label, lines };
}
/** 区画の中身を障害物にせず、枠の四辺だけを検査や注記配置で共有する。 */
export function agreementGroupBorders(groups: AgreementGroup[]): AgreementBox[] {
  return groups.flatMap((g) => [
    { x: g.x, y: g.y, width: 0, height: g.height },
    { x: g.x + g.width, y: g.y, width: 0, height: g.height },
    { x: g.x, y: g.y, width: g.width, height: 0 },
    { x: g.x, y: g.y + g.height, width: g.width, height: 0 },
  ]);
}
/** 見出しの空白部分まで塞がず、実際の文字を保護して出入口を確保する。 */
export function agreementHeadingBounds(g: AgreementGroup): AgreementBox {
  const lines = agreementHeading(g).lines;
  return {
    x: g.x + 8,
    y: g.y + 6,
    width: Math.min(
      g.width - 16,
      Math.max(0, ...lines.map((l) => Math.max([...l].length, agreementTextWidth(l)) * 14)) + 4,
    ),
    height: lines.length * 19,
  };
}

export interface AgreementMap {
  nodes: AgreementNode[];
  groups: AgreementGroup[];
  steps: AgreementStep[];
  width: number;
  height: number;
  corridors?: Map<string, AgreementLine>;
  /** 「詳細」の図。通路の格子でも部品の中の設定値が入る幅と高さを保つ。 */
  parameters?: boolean;
  /** 同じ区画の線を枠内に収める配置がなく、枠の外へ出ることを許した図。 */
  escapes?: boolean;
  /** 製品名の折り返しの分を、部品の大きさに含めて配置するか。 */
  subtitles?: boolean;
  /** 1 台あれば動く部品の組。「やさしく」で 1 つの箱にまとめられるよう、縦に隣り合わせて置く。 */
  redundant?: AgreementRedundancy[];
}

/** 組の部品の間。線を通さない幅にし、仮の印を部品の上に出すときだけ印の分を足す。 */
export const agreementStackGap = (members: AgreementComponent[]): number =>
  members.some((c) => tentative(c.facts)) ? 48 : 24;
/** 組の部品を続けて並べる。組がなければ元の順のまま。 */
export function agreementStacks<T>(
  items: T[],
  idOf: (item: T) => string,
  redundant: AgreementRedundancy[] = [],
): T[][] {
  const placed = new Set<T>();
  return items.flatMap((item) => {
    if (placed.has(item)) return [];
    const group = redundant.find((r) => r.members.includes(idOf(item)));
    const stack = group
      ? group.members.flatMap((id) => items.filter((other) => idOf(other) === id))
      : [item];
    for (const other of stack) placed.add(other);
    return [stack];
  });
}
/**
 * まとめた箱の範囲。部品が縦に隣り合い、間をほかの部品や線が通らないときだけ返す。
 * 線の端は部品の外側の辺に付いているので、箱でおおっても線と番号札は動かず隠れない。
 */
export function agreementStackBounds(
  map: AgreementMap,
  group: AgreementRedundancy,
): AgreementBox | undefined {
  const nodes = map.nodes
    .filter((n) => group.members.includes(n.component.id))
    .sort((a, b) => a.y - b.y);
  const first = nodes[0];
  if (nodes.length !== group.members.length) return undefined;
  if (nodes.some((n) => n.x !== first.x || n.width !== first.width || n.group !== first.group))
    return undefined;
  const last = nodes.at(-1)!;
  const box = {
    x: first.x,
    y: first.y,
    width: first.width,
    height: last.y + last.height - first.y,
  };
  const inner = { x: box.x + 1, y: box.y + 1, width: box.width - 2, height: box.height - 2 };
  if (map.nodes.some((n) => !nodes.includes(n) && boxesIntersect(n, box))) return undefined;
  return map.steps.every((step, i) => {
    const { points, badge, leader = [] } = routeAgreement(map, step, i);
    return (
      !boxesIntersect(badge, box) &&
      !pathIntersects(points, inner) &&
      !pathIntersects(leader, inner)
    );
  })
    ? box
    : undefined;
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

export const trust = ['external', 'public', 'internal', 'confidential'];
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

const agreementLayouts = new WeakMap<Agreement, Map<string, AgreementMap>>();

/** 図内で短くしても仮の印を残し、全文は別の説明に保持する。 */
export function shortAgreementText(
  text: string,
  columns: number,
  maxLines = 1,
  provisional = false,
): string[] {
  if (!agreementTextOverflows(text, columns, maxLines)) {
    const all = agreementTextLines(text, columns);
    if (all.length <= maxLines) return all;
  }
  const suffix = provisional ? (columns < 4 && maxLines === 1 ? '仮' : '（仮）') : '';
  const chars = [...new Intl.Segmenter('ja', { granularity: 'grapheme' }).segment(text)].map(
    (s) => s.segment,
  );
  let low = 0,
    // 最も狭い文字（0.6）で全行を埋めても入らない長さは、試さない。
    high = Math.min(chars.length - 1, Math.ceil((columns * maxLines) / 0.6));
  let result = ['…' + suffix];
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const lines = agreementTextLines(chars.slice(0, middle).join('') + '…' + suffix, columns);
    if (lines.length <= maxLines) {
      result = lines;
      low = middle + 1;
    } else high = middle - 1;
  }
  return result;
}
/** 「詳細」で部品の中に並べる設定値の上限。超えた分は図の下の全文に残す。 */
export const agreementParameterLimit = 6;
export const agreementIconSize = 28;
export const agreementIconGap = 6;
/** アイコンと名前の間も含めた高さ。どの詳しさでも、icon を書いた部品だけが高くなる。 */
export const agreementIconHeight = (component: AgreementComponent): number =>
  component.icon ? agreementIconSize + agreementIconGap : 0;
/** 「詳細」の列の間。線・番号札と、線のそばの注記（12 文字幅）が部品に挟まれずに入る幅。 */
export const agreementParameterColumnGap = 200;
const parameterLabel = (key: string): string =>
  Object.hasOwn(factLabels, key) ? factLabels[key] : key;
/** 「詳細」で部品の中に出す設定値。製品は名前の下に出すので除く。 */
export function agreementParameterFacts(component: AgreementComponent): AgreementFact[] {
  return component.facts.filter((f) => f.key !== 'product');
}
/** 「詳細」で語を切らずに部品を広げる上限の列数。20 文字の識別子と、続く「、」が入る。 */
export const agreementParameterMaxColumns = 21;
/** 「詳細」の文字の幅（文字数換算）。部品の幅から左右の余白を除いて求める。 */
const parameterColumns = (nodeWidth: number) => Math.max(2, Math.floor((nodeWidth - 16) / 14));
/** 設定値は 1 件 4 行まで語の切れ目で折り返し、入らない分だけ短縮して全文を図の下に残す。 */
export function agreementParameterRows(
  component: AgreementComponent,
  nodeWidth: number,
): { full: string; lines: string[]; tentative: boolean; shortened: boolean; undecided: boolean }[] {
  const columns = parameterColumns(nodeWidth);
  const facts = agreementParameterFacts(component);
  const rows = facts.slice(0, agreementParameterLimit).map((f) => {
    const full = `${parameterLabel(f.key)}：${agreementFactDetail(f)}`;
    const shortened = agreementWordLines(full, columns).length > 4;
    const lines = shortened
      ? shortAgreementWords(full, columns, 4, f.state === 'tentative')
      : agreementWordLines(full, columns);
    return {
      full,
      lines,
      tentative: f.state === 'tentative',
      shortened,
      undecided: f.state === 'undecided',
    };
  });
  const rest = facts.slice(agreementParameterLimit);
  if (rest.length)
    rows.push({
      full: rest.map((f) => `${parameterLabel(f.key)}：${agreementFactDetail(f)}`).join('／'),
      lines: [`ほか${rest.length}件`],
      tentative: tentative(rest),
      shortened: true,
      undecided: rest.every((f) => f.state === 'undecided'),
    });
  return rows;
}
/** 名前の下の行。製品が未定なら役割を出し、仮の製品は仮と分かる文にする。 */
export function agreementNodeSubtitle(component: AgreementComponent): string {
  const product = component.facts.find((f) => f.key === 'product');
  return product
    ? product.state === 'undecided'
      ? component.role
      : agreementFactDetail(product)
    : component.product || component.role;
}
// 名前の下の行（14px・標準の太さ）の幅の見積もり。英字は一文字幅より狭いので、字種ごとに分ける。
const subtitleWidth = (text: string): number =>
  [...graphemes.segment(text)].reduce(
    (sum, { segment }) =>
      sum +
      14 *
        (/^[mwMW@%]$/.test(segment)
          ? 0.9
          : /^[A-Z&#]$/.test(segment)
            ? 0.7
            : /^[\x21-\x7e]$/.test(segment)
              ? 0.62
              : segment === ' '
                ? 0.35
                : graphemeWidth(segment)),
    0,
  );
/** 部品の左右に残す余白。 */
const subtitleInset = 12;
/** 名前の下の行で、いちばん長い語が入る部品の幅。 */
export const agreementSubtitleWidth = (component: AgreementComponent): number =>
  Math.max(0, ...agreementWords(agreementNodeSubtitle(component)).map(subtitleWidth)) +
  subtitleInset;
/**
 * 名前の下の行。製品名は短縮せず、部品の幅に入らなければ語の切れ目で折り返す。
 * 切れ目のない長い語だけは、日本語の単語の境目で分ける。
 */
export function agreementSubtitleLines(component: AgreementComponent, nodeWidth: number): string[] {
  const limit = nodeWidth - subtitleInset;
  const pieces = agreementWords(agreementNodeSubtitle(component)).flatMap((word) => {
    if (subtitleWidth(word) <= limit) return [word];
    const parts: string[] = [];
    for (const segment of wordUnits(word))
      if (
        parts.length &&
        (lineStartForbidden.test(segment) || lineEndForbidden.test(parts.at(-1)!))
      )
        parts[parts.length - 1] += segment;
      else parts.push(segment);
    return parts.flatMap((part) =>
      subtitleWidth(part) <= limit ? [part] : agreementTextLines(part, limit / 14),
    );
  });
  const lines: string[] = [];
  let line = '';
  for (const piece of pieces) {
    if (line.trim() && piece !== ' ' && subtitleWidth(line + piece) > limit) {
      lines.push(line.trim());
      line = '';
    }
    line += piece;
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}
/** 2 行目からの補助行の分だけ部品を高くする。1 行なら今までの高さに収まる。 */
export const agreementSubtitleExtra = (component: AgreementComponent, nodeWidth: number): number =>
  Math.max(0, agreementSubtitleLines(component, nodeWidth).length - 1) * 18;
/** 「詳細」の製品名も短縮せず、語の切れ目で折り返す。 */
export function agreementParameterSubtitle(component: AgreementComponent, nodeWidth: number) {
  const full = agreementNodeSubtitle(component);
  const columns = parameterColumns(nodeWidth);
  return { full, lines: agreementWordLines(full, columns) };
}
/**
 * 「詳細」の部品の幅。どの語も途中で切らない幅を下限にし、
 * 製品名と設定値が 1 行に入る幅（上限 300）まで広げる。
 */
export function agreementParameterWidth(component: AgreementComponent, base: number): number {
  const texts = [
    agreementNodeSubtitle(component),
    ...agreementParameterFacts(component)
      .slice(0, agreementParameterLimit)
      .map((f) => `${parameterLabel(f.key)}：${agreementFactDetail(f)}`),
  ];
  // 文字の列数は parameterColumns で整数に切り捨てるので、幅も整数の列数で取り、
  // 小数の幅を持つ識別子（例: 15.6 列）を 1 行に収める。
  const width = (columns: number) => Math.ceil(columns) * 14 + 18;
  // 語の幅で広げるのは上限まで。それより長い語（切れ目のない日本語や URL）は文字単位で折り返す。
  const minimum = width(
    Math.min(agreementParameterMaxColumns, Math.max(...texts.map(agreementLongestWord))),
  );
  const preferred = Math.min(300, width(Math.max(...texts.map(agreementTextWidth))));
  return Math.max(base, minimum, preferred);
}
/**
 * 「詳細」の部品の中身（アイコン・名前・製品・設定値）の高さ。
 * 配置と描画が同じ値を使い、文字を 14px より小さくせず部品のほうを高くする。
 */
export function agreementParameterBlock(
  component: AgreementComponent,
  labelLines: number,
  fontSize: number,
  nodeWidth: number,
): { icon: number; label: number; subtitle: number; height: number } {
  const lines = agreementParameterRows(component, nodeWidth).reduce(
    (sum, row) => sum + row.lines.length,
    0,
  );
  const icon = agreementIconHeight(component);
  const label = labelLines * (fontSize + 5);
  const subtitle = agreementParameterSubtitle(component, nodeWidth).lines.length * 18;
  return { icon, label, subtitle, height: 10 + icon + label + subtitle + 2 + lines * 18 + 10 };
}

/**
 * 図の配置。「やさしく」「くわしく」「アプリの処理」は同じ配置を使い、切り替えても図を動かさない。
 * 部品の大きさは、いちばん多く書く段階（製品名を出す「くわしく」）に合わせる。
 */
export function layoutAgreement(
  agreement: Agreement,
  chapter: AgreementChapter,
  perspective: AgreementPerspective,
  compact = false,
  parameters = false,
): AgreementMap {
  const layout = (redundant: AgreementRedundancy[]) =>
    layoutWith(agreement, chapter, perspective, compact, parameters, redundant);
  // この観点に全員が出る組だけを、隣り合わせて置く。
  const shown = new Set(agreementParticipants(agreement, chapter, perspective).map((c) => c.id));
  const redundant = agreementRedundancies(chapter, agreement.components).filter((group) =>
    group.members.every((id) => shown.has(id)),
  );
  if (!redundant.length) return layout([]);
  // 組を積むために、図を横へ広げたり、斜めの線や枠内の線を崩したりしない。
  const diagonal = perspective === 'process' || perspective === 'authentication';
  let plain: AgreementMap | undefined;
  const stack = (groups: AgreementRedundancy[]): AgreementMap | undefined => {
    let map: AgreementMap;
    try {
      map = layout(groups);
    } catch {
      // 組を積むと間隔を保てない図は、積まない配置で示す。
      return;
    }
    if (map.width <= (compact ? 392 : 960) && !map.escapes && !(diagonal && map.corridors))
      return map;
    plain ??= layout([]);
    return map.width > plain.width ||
      (map.escapes && !plain.escapes) ||
      (diagonal && map.corridors && !plain.corridors)
      ? undefined
      : map;
  };
  let map = stack(redundant);
  // すべての組を積めなければ、積める組だけを積む。線が多い図は、探索を繰り返さない。
  const lines = new Set(
    chapter.steps.filter((s) => s.perspective === perspective).map(agreementLineKey),
  );
  if (!map && redundant.length > 1 && lines.size <= 16)
    for (const group of redundant) {
      map = stack(redundant.filter((g) => g !== group)) ?? stack([group]);
      if (map) break;
    }
  map ??= plain ?? layout([]);
  // 積まなかった組も、注記と点検では組として扱う。
  map.redundant = redundant;
  return map;
}
function layoutWith(
  agreement: Agreement,
  chapter: AgreementChapter,
  perspective: AgreementPerspective,
  compact: boolean,
  parameters: boolean,
  redundant: AgreementRedundancy[],
): AgreementMap {
  const arrange = (subtitles: boolean) =>
    arrangeAgreement(agreement, chapter, perspective, compact, parameters, subtitles, redundant);
  if (parameters) return arrange(true);
  const plain = arrange(false);
  // 直接つなぐ配置のままで製品名が入るなら、それを使う。
  if (!plain.corridors) {
    const direct = arrange(true);
    // 製品名を入れると枠の外へ出る線が増えるなら、枠内の配置を保って部品の行だけを広げる。
    if (!direct.corridors && (plain.escapes || !direct.escapes)) return direct;
  }
  return stretchForSubtitles(plain) ?? arrange(true);
}
/** 直接経路を保てる図を残し、間隔が足りなければ二次元の通路を予約する。 */
function arrangeAgreement(
  agreement: Agreement,
  chapter: AgreementChapter,
  perspective: AgreementPerspective,
  compact: boolean,
  parameters: boolean,
  subtitles: boolean,
  redundant: AgreementRedundancy[],
): AgreementMap {
  // 章・幅を選び直しても重い配置を繰り返さない。入力の変更と呼び出し側の変更は分離する。
  const key = JSON.stringify([
    perspective,
    compact,
    parameters,
    subtitles,
    redundant.map((g) => g.members),
    agreement.components,
    chapter,
  ]);
  let layouts = agreementLayouts.get(agreement);
  const cached = layouts?.get(key);
  if (cached) return structuredClone(cached);
  const columns = (detailed: boolean, named: boolean) =>
    layoutAgreementColumns(
      agreement,
      chapter,
      perspective,
      compact,
      new Set(),
      detailed,
      named,
      redundant,
    );
  const base = columns(parameters, subtitles);
  const ids = new Set(base.nodes.map((n) => n.component.id));
  if (base.steps.some((s) => !ids.has(s.source) || !ids.has(s.target))) return base;
  // 「詳細」は通常の図と同じ配置の方式を使い、部品の幅と文字の大きさを通常より小さくしない。
  const plain = parameters ? columns(false, false) : undefined;
  const direct = (escapes?: true) =>
    plain && !directAgreement({ ...plain, escapes }, perspective)
      ? undefined
      : directAgreement({ ...base, escapes }, perspective);
  const kept = direct();
  if (kept) return kept;
  // 同じ区画の線を枠内に収める配置がなければ、枠の外へ出ることを許す。
  // 横へ広がる退避配置は、線が少し枠の外へ出る図より読みにくいため、最後に使う。
  const expanded =
    routedAgreement(base) ??
    (base.groups.length
      ? (direct(true) ?? routedAgreement({ ...base, escapes: true }))
      : undefined) ??
    fallbackAgreement(base);
  if (agreementSpacingViolations(expanded).length)
    throw new Error('必要な間隔を保つ配置を作れませんでした。');
  if (!layouts) {
    layouts = new Map();
    agreementLayouts.set(agreement, layouts);
  }
  if (layouts.size >= 16) layouts.delete(layouts.keys().next().value!);
  layouts.set(key, structuredClone(expanded));
  return expanded;
}

/** 短い直接経路で間隔を保てる図だけを返す。 */
function directAgreement(
  map: AgreementMap,
  perspective: AgreementPerspective,
): AgreementMap | undefined {
  // 十二文字程度の短い名前も、狭い列へ押し込まず幅を広げて読む。
  const narrowName = map.nodes.some(
    (n) =>
      agreementTextWidth(n.component.label) <= 12 &&
      agreementTextLines(n.component.label, (n.width - 16) / n.fontSize).length > 1,
  );
  if (narrowName) return;
  try {
    if (
      agreementSpacingViolations(map).length ||
      (['network', 'security'].includes(perspective) &&
        !map.steps.every((s, i) => {
          const points = routeAgreement(map, s, i).points;
          return points.slice(1).every((p, j) => p.x === points[j].x || p.y === points[j].y);
        }))
    )
      return;
    // 組の間を線が通る配置では、まとめた箱が線を隠してしまう。
    if (map.redundant?.some((group) => !agreementStackBounds(map, group))) return;
    if (map.groups.length) return map;
    const lines = [
      ...new Map(
        map.steps.map((s, i) => [agreementLineKey(s), routeAgreement(map, s, i)]),
      ).values(),
    ];
    const height = Math.max(
      180,
      ...map.nodes.map((n) => n.y + n.height + 24),
      ...lines.flatMap((r) => [
        r.badge.y + r.badge.height + 24,
        ...r.points.map((p) => p.y + 24),
        ...(r.leader?.map((p) => p.y + 24) ?? []),
      ]),
    );
    const trimmed = { ...map, height };
    const routes = routeCache.get(map);
    if (routes) routeCache.set(trimmed, routes);
    return trimmed;
  } catch {
    // 短い直接経路が収まらなければ、線の本数から通路を割り当てる。
    return;
  }
}

/** 同じ区画の部品どうしの線・番号札・引き出し線が、区画の枠の外へ出た手順の番号（0 始まり）。 */
export function agreementEscapedSteps(map: AgreementMap): number[] {
  return map.steps.flatMap((step, i) => {
    const group = (id: string) => map.nodes.find((n) => n.component.id === id)!.group;
    if (step.intent === 'block' || group(step.source) !== group(step.target)) return [];
    const frame = map.groups.find((g) => g.id === group(step.source));
    if (!frame) return [];
    const { points, badge, leader = [] } = routeAgreement(map, step, i);
    const corners = [
      ...points,
      ...leader,
      badge,
      { x: badge.x + badge.width, y: badge.y + badge.height },
    ];
    return corners.some(
      (p) =>
        p.x < frame.x ||
        p.y < frame.y ||
        p.x > frame.x + frame.width ||
        p.y > frame.y + frame.height,
    )
      ? [i]
      : [];
  });
}

/** 名前の高さで収まらない区画だけを、元の順番を保つ二つの縦列へ分ける。 */
function layoutAgreementColumns(
  agreement: Agreement,
  chapter: AgreementChapter,
  perspective: AgreementPerspective,
  compact: boolean,
  folded: ReadonlySet<string>,
  parameters = false,
  subtitles = true,
  redundant: AgreementRedundancy[] = [],
): AgreementMap {
  let width = compact ? 392 : 960;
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
        column.reduce(
          (sum, c) => sum + (contactHeights.get(c.id) ?? 34) + agreementIconHeight(c),
          0,
        ) > bodyLimit
          ? [
              column.slice(0, Math.ceil(column.length / 2)),
              column.slice(Math.ceil(column.length / 2)),
            ]
          : [column],
      );
    if (entries.reduce((sum, entry) => sum + entry.columns.length, 0) === previousCount) break;
  }
  for (const entry of redundant.length ? entries : [])
    entry.columns = entry.columns.map((column) =>
      agreementStacks(column, (c) => c.id, redundant).flat(),
    );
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
  // 「詳細」は語を切らない幅まで部品を広げ、列の間も線・番号札・注記が入る分だけ空ける。
  // 足りなければ図を横に広げ、縮めて合わせることはしない。
  let compactNode = 248;
  // 文字の大きさは広げる前の幅で決め、やさしく・くわしくより小さくしない。
  const fontWidths = [...nodeWidths];
  if (parameters) {
    flat.forEach(({ members }, i) => {
      nodeWidths[i] = Math.max(
        ...members.map((c) => agreementParameterWidth(c, compact ? 248 : nodeWidths[i])),
      );
    });
    if (compact) {
      compactNode = Math.max(...nodeWidths);
      nodeWidths.fill(compactNode);
      width = compactNode + 144;
    } else {
      flat.forEach((_, i) => {
        widths[i] = Math.max(widths[i], nodeWidths[i] + agreementParameterColumnGap);
      });
      width = Math.max(width, 32 + widths.reduce((sum, value) => sum + value, 0));
    }
  }
  const nodeFonts = new Map<string, number>();
  flat.forEach(({ members }, i) =>
    members.forEach((c) => {
      const fit = (fontWidths[i] - 18) / agreementTextWidth(c.label);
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
      heights.set(
        c.id,
        Math.max(base, font + (lines - 1) * (font + 5) + subGap + 3) +
          agreementIconHeight(c) +
          (subtitles ? agreementSubtitleExtra(c, nodeWidths[i]) : 0),
      );
      if (parameters)
        heights.set(
          c.id,
          Math.max(
            heights.get(c.id)!,
            agreementParameterBlock(c, lines, font, nodeWidths[i]).height,
          ),
        );
    }),
  );
  const entryWidths = new Map<(typeof entries)[number], number>();
  let offset = 0;
  for (const entry of entries) {
    entryWidths.set(
      entry,
      compact
        ? compactNode + 96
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
  // 組の部品の間は、線が通らない幅まで詰める。
  const gapAfter = (members: AgreementComponent[], i: number, gap: number) => {
    const group = redundant.find((r) => r.members.includes(members[i].id));
    return group?.members.includes(members[i + 1]?.id)
      ? Math.min(gap, agreementStackGap([members[i], members[i + 1]]))
      : gap;
  };
  const contentHeight = (members: AgreementComponent[], gap: number) =>
    sumHeight(members) +
    members.slice(0, -1).reduce((sum, _, i) => sum + gapAfter(members, i, gap), 0);
  // 「詳細」は 1 画面に収める詰め方をせず、上下にも通常の間隔を空ける。
  let gap = shortRows && !parameters ? 3 : 48,
    padding = shortRows ? 34 : 134,
    topPadding = shortRows ? 20 : 48,
    inset = shortRows ? 40 : 120;
  // 1280×720 の固定枠（61vh）で、余白による縮小だけで名前が 14px を割らないようにする。
  const maxHeight = parameters
    ? Infinity
    : Math.floor((438 * Math.min(...nodeFonts.values())) / 14);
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
  // 狭い図の「詳細」は、線の横に設定値の注記を置ける分だけ部品の間を広げる。
  const compactGap = parameters ? 150 : 86;
  const height = compact
    ? components.reduce((sum, c) => sum + heights.get(c.id)! + compactGap, 0) +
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
      ? entry.columns.flat().reduce((sum, c) => sum + heights.get(c.id)! + compactGap, 0) +
        headerHeight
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
      for (const [i, component] of members.entries()) {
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
        y += nodeHeight + gapAfter(members, i, gap);
        if (compact) top += nodeHeight + gapAfter(members, i, compactGap);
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
  return {
    nodes,
    groups,
    steps,
    width,
    height,
    subtitles,
    ...(parameters ? { parameters } : {}),
    ...(redundant.length ? { redundant } : {}),
  };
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
  // 経路探索中に大量に呼ぶため、軸ごとの一時配列を作らない。
  const dx = b.x - a.x,
    dy = b.y - a.y;
  if (dx === 0) {
    if (a.x <= left || a.x >= right) return false;
  } else {
    const first = (left - a.x) / dx,
      last = (right - a.x) / dx;
    lo = Math.max(lo, Math.min(first, last));
    hi = Math.min(hi, Math.max(first, last));
  }
  if (dy === 0) {
    if (a.y <= top || a.y >= bottom) return false;
  } else {
    const first = (top - a.y) / dy,
      last = (bottom - a.y) / dy;
    lo = Math.max(lo, Math.min(first, last));
    hi = Math.min(hi, Math.max(first, last));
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

interface StepBundle {
  step: AgreementStep;
  indexes: number[];
}
const stepIndexes = new WeakMap<
  AgreementMap,
  { bundles: Map<string, StepBundle>; outgoing: Map<string, AgreementStep[]> }
>();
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
    x: g.x + 8,
    y: g.y + 6,
    width: g.width - 16,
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
      const peers = boundary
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
            { x: a.x, y: a.y + a.height / 2 + port },
            { x: a.x - 80, y: a.y + a.height / 2 + port },
          ],
          [
            { x: a.x + a.width / 2 + port, y: a.y },
            { x: a.x + a.width / 2 + port, y: a.y - 60 },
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
            y: a.y + a.height / 2 + port,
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
    const occupied = [...result.values()].flatMap((line) => segmentsOf(line.points));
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
      if (hasSharedSegment(points, occupied)) continue;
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
  if (map.corridors) return map.corridors.get(agreementLineKey(step))!;
  let routes = routeCache.get(map);
  if (!routes) {
    try {
      routes = routesFor(map);
    } catch (error) {
      routes = error instanceof Error ? error : new Error(String(error));
    }
    routeCache.set(map, routes);
  }
  if (routes instanceof Error) throw routes;
  return routes.get(agreementLineKey(step))!;
}

/** 関係する区画の出入口は横切れるが、枠に沿う線と無関係な区画への侵入は避ける。 */
export function agreementGroupSegmentAllowed(
  groups: AgreementGroup[],
  sourceGroup: string,
  targetGroup: string | undefined,
  a: AgreementPoint,
  b: AgreementPoint,
  allowApproach = false,
): boolean {
  const gap = agreementClearance + 4;
  for (const g of groups) {
    if (!agreementSegmentIntersects(a, b, g, gap)) continue;
    if (g.id !== sourceGroup && g.id !== targetGroup) return false;
    for (const edge of agreementGroupBorders([g])) {
      if (!agreementSegmentIntersects(a, b, edge, gap)) continue;
      const vertical = edge.width === 0;
      // 探索中の短い格子辺は出入口へ接近できる。完成後は連結済みの線分で横断を検査する。
      if (allowApproach && (vertical ? a.y === b.y : a.x === b.x)) continue;
      const before = vertical ? a.x - edge.x : a.y - edge.y;
      const after = vertical ? b.x - edge.x : b.y - edge.y;
      if (Math.abs(before - after) < 1e-6 || before * after > 0) return false;
      const t = before / (before - after);
      const cross = vertical ? a.y + (b.y - a.y) * t : a.x + (b.x - a.x) * t;
      const start = vertical ? edge.y : edge.x;
      const extent = vertical ? edge.height : edge.width;
      if (cross < start || cross > start + extent) return false;
    }
  }
  return true;
}

/** 同じ部品の接続口を除き、別の線の端と曲がり角を接して見せない。 */
export function agreementVerticesSeparated(
  nodes: AgreementNode[],
  first: AgreementPoint[],
  second: AgreementPoint[],
): boolean {
  const on = (p: AgreementPoint, n: AgreementNode) =>
    ((Math.abs(p.x - n.x) < 1e-6 || Math.abs(p.x - n.x - n.width) < 1e-6) &&
      p.y >= n.y &&
      p.y <= n.y + n.height) ||
    ((Math.abs(p.y - n.y) < 1e-6 || Math.abs(p.y - n.y - n.height) < 1e-6) &&
      p.x >= n.x &&
      p.x <= n.x + n.width);
  return first.every((a) =>
    second.every(
      (b) =>
        Math.hypot(a.x - b.x, a.y - b.y) >= agreementLanePitch - 1e-6 ||
        nodes.some((n) => on(a, n) && on(b, n)),
    ),
  );
}

/** 自分の区画でも、出た後に中を通り抜けて再び出る経路は許さない。 */
export function agreementRegionPassageAllowed(
  map: AgreementMap,
  step: AgreementStep,
  points: AgreementPoint[],
): boolean {
  const source = map.nodes.find((n) => n.component.id === step.source)!.group;
  const target =
    step.intent === 'block'
      ? undefined
      : map.nodes.find((n) => n.component.id === step.target)!.group;
  return map.groups.every((g) => {
    if (g.id !== source && g.id !== target) return true;
    const states: boolean[] = [];
    for (const [i, b] of points.slice(1).entries()) {
      const a = points[i],
        dx = b.x - a.x,
        dy = b.y - a.y;
      const cuts = [
        0,
        1,
        ...(dx ? [(g.x - a.x) / dx, (g.x + g.width - a.x) / dx] : []),
        ...(dy ? [(g.y - a.y) / dy, (g.y + g.height - a.y) / dy] : []),
      ]
        .filter((t) => t >= 0 && t <= 1)
        .sort((a, b) => a - b);
      for (let j = 1; j < cuts.length; j++) {
        if (cuts[j] - cuts[j - 1] < 1e-6) continue;
        const t = (cuts[j] + cuts[j - 1]) / 2,
          x = a.x + dx * t,
          y = a.y + dy * t;
        const inside =
          x > g.x + 1e-6 && x < g.x + g.width - 1e-6 && y > g.y + 1e-6 && y < g.y + g.height - 1e-6;
        if (states.at(-1) !== inside) states.push(inside);
      }
    }
    return g.id === source && g.id === target
      ? map.escapes
        ? states.length <= 3
        : states.length <= 1 && states[0] !== false
      : states.length <= 2 && (g.id === source ? states[0] !== false : states.at(-1) !== false);
  });
}

/** 固定経路の空きを検査する。端点に接続する区間と、自分の線上の札は除く。 */
export function agreementSpacingViolations(map: AgreementMap): string[] {
  const steps = [...new Map(map.steps.map((s) => [agreementLineKey(s), s])).values()];
  const lines = steps.map((s) => routeAgreement(map, s, 0));
  const errors: string[] = [];
  const leaves = (node: AgreementBox, p: AgreementPoint, q: AgreementPoint) =>
    (Math.abs(p.x - node.x) < 1e-6 && q.x < p.x && p.y >= node.y && p.y <= node.y + node.height) ||
    (Math.abs(p.x - node.x - node.width) < 1e-6 &&
      q.x > p.x &&
      p.y >= node.y &&
      p.y <= node.y + node.height) ||
    (Math.abs(p.y - node.y) < 1e-6 && q.y < p.y && p.x >= node.x && p.x <= node.x + node.width) ||
    (Math.abs(p.y - node.y - node.height) < 1e-6 &&
      q.y > p.y &&
      p.x >= node.x &&
      p.x <= node.x + node.width);
  const nodeBadges = map.nodes.filter((n) => tentative(n.component.facts)).map(agreementNodeBadge);
  const headings = map.groups.map(agreementHeadingBounds);
  for (const heading of headings)
    for (const node of map.nodes)
      if (boxesIntersect(heading, node, agreementClearance)) errors.push('区画名と部品の間隔');
  for (const [i, line] of lines.entries()) {
    const start = line.points[0],
      end = line.points.at(-1)!;
    const after = line.points.find((p) => Math.hypot(p.x - start.x, p.y - start.y) > 1e-6),
      before = [...line.points].reverse().find((p) => Math.hypot(p.x - end.x, p.y - end.y) > 1e-6);
    const source = map.nodes.find((n) => n.component.id === steps[i].source)!,
      target = map.nodes.find((n) => n.component.id === steps[i].target)!;
    if (!after || !leaves(source, start, after)) errors.push('送り手の外側への接続');
    if (steps[i].intent !== 'block' && (!before || !leaves(target, end, before)))
      errors.push('受け手の外側からの接続');
    if (
      line.points.some(
        (p) =>
          !Number.isFinite(p.x) ||
          !Number.isFinite(p.y) ||
          p.x < 4 ||
          p.y < 4 ||
          p.x > map.width - 4 ||
          p.y > map.height - 4,
      )
    )
      errors.push('線が図の外');
    if (line.leader?.some((p) => p.x < 4 || p.y < 4 || p.x > map.width - 4 || p.y > map.height - 4))
      errors.push('引き出し線が図の外');
    const b = line.badge;
    if (b.x < 4 || b.y < 4 || b.x + b.width > map.width - 4 || b.y + b.height > map.height - 4)
      errors.push('札が図の外');
    for (const mark of nodeBadges)
      if (boxesIntersect(b, mark, agreementClearance)) errors.push('番号札と部品の仮印の間隔');
  }

  const stops = lines.flatMap((line, i) =>
    steps[i].intent === 'block'
      ? [{ x: line.endX - 9, y: line.endY - 9, width: 18, height: 18 }]
      : [],
  );
  for (const [i, stop] of stops.entries()) {
    for (const other of stops.slice(i + 1))
      if (boxesIntersect(stop, other, agreementClearance)) errors.push('停止印どうしの間隔');
    for (const line of lines)
      if (boxesIntersect(stop, line.badge, agreementClearance)) errors.push('停止印と番号札の間隔');
    for (const node of map.nodes)
      if (boxesIntersect(stop, node, agreementClearance)) errors.push('停止印と部品の間隔');
  }

  const segments = lines.flatMap((line, owner) => [
    ...line.points.slice(1).map((b, i) => ({ a: line.points[i], b, owner, i })),
    ...(line.leader ? [{ a: line.leader[0], b: line.leader[1], owner, i: -1 }] : []),
  ]);
  const tentativeKeys = new Set(map.steps.filter((s) => tentative(s.facts)).map(agreementLineKey));
  for (const [i, line] of lines.entries()) {
    if (!agreementRegionPassageAllowed(map, steps[i], line.points)) errors.push('区画への再進入');
    for (const other of lines.slice(i + 1))
      if (!agreementVerticesSeparated(map.nodes, line.points, other.points))
        errors.push('別の線の端と曲がり角の間隔');
  }
  for (const [owner, line] of lines.entries()) {
    if (line.leader) {
      const [a, b] = line.leader;
      const box = {
        x: Math.min(a.x, b.x) - 0.01,
        y: Math.min(a.y, b.y) - 0.01,
        width: Math.abs(a.x - b.x) + 0.02,
        height: Math.abs(a.y - b.y) + 0.02,
      };
      for (const other of lines)
        if (
          other !== line &&
          other.points
            .slice(1)
            .some((p, i) => agreementSegmentIntersects(other.points[i], p, box, 0))
        )
          errors.push('引き出し線と別の線の交差');
    }
    if (tentativeKeys.has(agreementLineKey(steps[owner]))) {
      const box = {
        x: line.x - 15,
        y: line.y + (line.statusTop ? -43 : 15),
        width: 30,
        height: 28,
      };
      if (
        line.points.slice(1).some((p, i) => agreementSegmentIntersects(line.points[i], p, box, 4))
      )
        errors.push('仮の文字と自分の線の交差');
    }
  }
  for (const [i, s] of segments.entries()) {
    const dx = s.b.x - s.a.x,
      dy = s.b.y - s.a.y,
      length = Math.hypot(dx, dy);
    if (!length) continue;
    for (const t of segments.slice(i + 1)) {
      const tx = t.b.x - t.a.x,
        ty = t.b.y - t.a.y;
      if (Math.abs(dx * ty - dy * tx) > 1e-6) continue;
      const project = (p: AgreementPoint) => ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / length;
      const overlap =
        Math.min(length, Math.max(project(t.a), project(t.b))) -
        Math.max(0, Math.min(project(t.a), project(t.b)));
      const distance = Math.abs(dx * (t.a.y - s.a.y) - dy * (t.a.x - s.a.x)) / length;
      if (overlap > 1e-6 && distance < agreementLanePitch - 1e-6) errors.push('平行線の間隔');
    }
    const source = map.nodes.find((n) => n.component.id === steps[s.owner].source)!;
    const target = map.nodes.find((n) => n.component.id === steps[s.owner].target)!;
    if (
      !agreementGroupSegmentAllowed(
        map.groups,
        source.group,
        steps[s.owner].intent === 'block' ? undefined : target.group,
        s.a,
        s.b,
      )
    )
      errors.push('線と区画枠の間隔');
    for (const node of map.nodes) {
      if (
        (s.i === 0 && steps[s.owner].source === node.component.id) ||
        (s.i === lines[s.owner].points.length - 2 &&
          steps[s.owner].intent !== 'block' &&
          steps[s.owner].target === node.component.id)
      )
        continue;
      if (agreementSegmentIntersects(s.a, s.b, node, agreementClearance + 4))
        errors.push('線と部品の間隔');
    }
    for (const node of map.nodes.filter((n) => tentative(n.component.facts))) {
      if (agreementSegmentIntersects(s.a, s.b, agreementNodeBadge(node), agreementClearance + 4))
        errors.push('線と仮印の間隔');
    }

    for (const heading of headings)
      if (agreementSegmentIntersects(s.a, s.b, heading, agreementClearance + 4))
        errors.push('線と見出しの間隔');
    for (const [j, line] of lines.entries())
      if (
        j !== s.owner &&
        steps[j].intent === 'block' &&
        agreementSegmentIntersects(
          s.a,
          s.b,
          { x: line.endX - 9, y: line.endY - 9, width: 18, height: 18 },
          agreementClearance + 4,
        )
      )
        errors.push('線と停止印の間隔');
    for (const [j, line] of lines.entries())
      if (j !== s.owner && agreementSegmentIntersects(s.a, s.b, line.badge, agreementClearance + 4))
        errors.push('線と札の間隔');
  }
  for (const [i, line] of lines.entries()) {
    for (const other of lines.slice(i + 1))
      if (boxesIntersect(line.badge, other.badge, agreementClearance))
        errors.push('札どうしの間隔');
    for (const node of map.nodes)
      if (boxesIntersect(line.badge, node, agreementClearance)) errors.push('札と部品の間隔');
    for (const edge of agreementGroupBorders(map.groups))
      if (boxesIntersect(line.badge, edge, agreementClearance + 4)) errors.push('札と区画枠の間隔');
  }
  return errors;
}
