import { boardNodes, type AWSBoard, type BoardKind, type BoardNode } from './aws-board.js';
import { boardFlowGraph } from './aws-board-failure.js';
import {
  checkStatusLabels,
  inspectionScopeLine,
  inspectionSummaryLine,
  type CheckResult,
  type InspectionReport,
} from './inspection.js';
import type {
  Agreement,
  AgreementChapter,
  AgreementComponent,
  AgreementStep,
  Resource,
} from './model.js';
import { securityRules } from './security.js';

/**
 * 部品の種類。compute は乗っ取られうる部品（1 台と数える）、pass は素通りする部品（数えない）。
 * relay は処理を動かさないと分かるが、通り抜けられるかが図から分からない部品。
 */
export type AttackKind = 'compute' | 'pass' | 'relay' | 'unknown';
export interface AttackPart {
  id: string;
  label: string;
  kind: AttackKind;
  entry: boolean;
  /** 機密データの部品。 */
  target: boolean;
}
export interface AttackLine {
  source: string;
  target: string;
  /** 「1 台で届く」の根拠にできる線。処理の流れと認証だけにある線は、届くとみなす側でだけ使う。 */
  sure: boolean;
  /** 認証の観点だけにある線。本人確認の相手なので、機密データの受け渡しとはみなさない。 */
  authOnly: boolean;
  /** 許可が仮の手順を含む線。ほかの手順があっても、許可済みに見せない。 */
  tentative: boolean;
}
/** 合意用の図と AWS 構成図で共通の入力。 */
export interface AttackGraph {
  parts: AttackPart[];
  lines: AttackLine[];
  /** 止める設計がある組。値が文字列なら、止まるとはみなせない理由。 */
  blocks: Map<string, true | string>;
  /** 外から届くかもしれないが、入口かどうかが書かれていない部品。 */
  maybeEntries: string[];
  /** 止まる所を、手順ではなく SG の規則から読んだか。理由の文だけに使う。 */
  fromRules?: true;
}
/** 図の一部の線だけで問題なしになるときに、残りの線も足して確かめる図。 */
export interface WholeGraph {
  graph: AttackGraph;
  /** 足した線の組ごとの理由。経路に使われたものを出す。 */
  why: Map<string, string>;
  /** 使われた線の理由がないときの文。 */
  reason: string;
}
export interface AttackStep {
  id: string;
  /** 乗っ取る部品か。 */
  taken: boolean;
  /** 前の部品との関係。reverse は機密データから受ける線、assumed は図に線のない近道。 */
  via?: 'line' | 'reverse' | 'assumed';
}
export interface AttackReach {
  target: string;
  status: CheckResult['status'];
  /** 経路で乗っ取る台数。問題なしのときと、経路をたどれないときは undefined。 */
  count?: number;
  route: AttackStep[];
  /** 止めると書かれていない組（送り手、受け手）。 */
  missing: [string, string][];
  /** 判断できない理由。 */
  reasons: string[];
  tentative: boolean;
  /** 種類や受け渡しがどうであっても、これより少なくならない台数。届く経路がなければ undefined。 */
  least?: number;
  /** 種類の分からない部品を 1 台と数えたときの台数。問題なしのときだけ付く。 */
  most?: number;
  /** 1 台で届くとみなす、描いた線で外から着ける部品。2 つの図で足がかりの増減を比べる。 */
  footholds?: string[];
  /** 線がなくても外や別の部品から届くかもしれない所。名前を変えても変わらない見分けから、文を引く。 */
  openings?: Map<string, string>;
}

/** 経路を、描いた線の向きの組に分ける。 */
const routePairs = (route: AttackStep[]) =>
  route
    .slice(1)
    .map((step, i) =>
      step.via === 'reverse'
        ? { via: step.via, source: step.id, target: route[i].id }
        : { via: step.via!, source: route[i].id, target: step.id },
    );
/** ID には ':' や '/' を含められるため、区切りに使えない文字でつなぐ。 */
const pairKey = (source: string, target: string) => `${source}\n${target}`;

interface Mode {
  /** 止めると書いていない所へは、乗っ取った部品から届くとみなす。 */
  assume: boolean;
  /** 種類の分からない部品の扱い。either は、素通りと乗っ取りの低いほうを取る。 */
  unknown: 'stop' | 'take' | 'either';
  /** 処理の部品が、受けた機密データをその先へ渡すとみなす。 */
  handed?: true;
}
/** 図に書かれた線と種類だけで言えること。 */
const proven: Mode = { assume: false, unknown: 'stop' };
/** 書かれていない所は届くとみなし、種類の分からない部品は 1 台と数える。表示する台数に使う。 */
const assumed: Mode = { assume: true, unknown: 'take' };
/** 種類の分からない部品がどちらでも、これより少ない台数にはならない下限。 */
const lowest: Mode = { assume: true, unknown: 'either' };
/** 下限に、処理の部品をまたぐデータの受け渡しを足したもの。問題なしにする前に確かめる。 */
const handed: Mode = { ...lowest, handed: true };

const isFree = (part: AttackPart, mode: Mode) =>
  part.entry ||
  part.kind === 'pass' ||
  (part.kind === 'relay' && mode.unknown !== 'stop') ||
  (part.kind === 'unknown' && mode.unknown === 'either');
const isTakeable = (part: AttackPart, mode: Mode) =>
  !part.entry && (part.kind === 'compute' || (part.kind === 'unknown' && mode.unknown !== 'stop'));

interface Index {
  parts: Map<string, AttackPart>;
  out: Map<string, AttackLine[]>;
  into: Map<string, AttackLine[]>;
}
function indexOf(graph: AttackGraph): Index {
  const out = new Map<string, AttackLine[]>();
  const into = new Map<string, AttackLine[]>();
  const push = (map: Map<string, AttackLine[]>, id: string, line: AttackLine) => {
    const list = map.get(id);
    if (list) list.push(line);
    else map.set(id, [line]);
  };
  for (const line of graph.lines) {
    push(out, line.source, line);
    push(into, line.target, line);
  }
  return { parts: new Map(graph.parts.map((p) => [p.id, p])), out, into };
}
const usable = (lines: AttackLine[] | undefined, mode: Mode) =>
  (lines ?? []).filter((l) => mode.assume || l.sure);
const isBlocked = (graph: AttackGraph, source: string, target: string) =>
  graph.blocks.get(pairKey(source, target)) === true;

interface Visit {
  count: number;
  from?: { id: string; taken: boolean; via: 'line' | 'assumed' };
}
/**
 * 入口から各部品へ着くまでに乗っ取る台数を、少ない順に広げて求める。
 * 外から最初の部品までは描いた線だけをたどり、近道は乗っ取った部品からだけ使う。
 * 一度着いた部品は近道の候補から外すので、部品どうしの全組み合わせは見ない。
 */
function spread(graph: AttackGraph, index: Index, mode: Mode): Map<string, Visit> {
  const visits = new Map<string, Visit>();
  const rest = new Set(graph.parts.map((p) => p.id));
  let taken: string[] = [];
  for (let count = 0; count === 0 || taken.length; count++) {
    const queue = taken.map((id) => ({ id, taken: true }));
    taken = [];
    const arrive = (id: string, from?: Visit['from']) => {
      if (!rest.delete(id)) return;
      visits.set(id, { count, ...(from ? { from } : {}) });
      const part = index.parts.get(id)!;
      if (isFree(part, mode)) queue.push({ id, taken: false });
      if (isTakeable(part, mode)) taken.push(id);
    };
    if (count === 0) for (const part of graph.parts) if (part.entry) arrive(part.id);
    for (let at = 0; at < queue.length; at++) {
      const from = queue[at];
      for (const line of usable(index.out.get(from.id), mode))
        arrive(line.target, { ...from, via: 'line' });
      if (from.taken && mode.assume)
        for (const id of rest)
          if (!isBlocked(graph, from.id, id)) arrive(id, { ...from, via: 'assumed' });
    }
  }
  return visits;
}
/**
 * 機密データの部品から、描いた線でデータが渡る先と、その渡し元。素通りする部品の先まで見る。
 * handed では処理の部品の先もたどる。処理の部品から機密データへ向かう線は、読み書きの向きが
 * 図から分からないため、その部品から出る線では、応答も含めて機密データが渡るとみなす。
 * 機密データへの線がある素通りや中継の部品も、同じ理由で機密データを持つとみなす。
 */
function receivers(index: Index, target: string, mode: Mode): Map<string, string> {
  const from = new Map<string, string>();
  const queue = [target];
  const follow = (at: number) => {
    for (; at < queue.length; at++)
      for (const line of usable(index.out.get(queue[at]), mode)) {
        const id = line.target;
        if (id === target || (from.has(id) && !readers.delete(id))) continue;
        if (!from.has(id)) from.set(id, queue[at]);
        const part = index.parts.get(id)!;
        if (!part.entry && (mode.handed || isFree(part, mode))) queue.push(id);
      }
  };
  // 機密データへ読みに行くだけで、データを受ける線がまだない部品。
  const readers = new Set<string>();
  follow(0);
  if (!mode.handed) return from;
  const next = queue.length;
  const doors = gateways(index, target, mode);
  // 素通りや中継の部品から機密データへの線も、書いた向きだけでは、データを受けていないとは言えない。
  for (const door of doors)
    if (door !== target && !from.has(door)) {
      from.set(door, target);
      queue.push(door);
    }
  for (const door of doors)
    for (const read of usable(index.into.get(door), mode)) {
      const reader = index.parts.get(read.source)!;
      if (read.authOnly || !isTakeable(reader, mode) || reader.id === target) continue;
      for (const put of usable(index.out.get(reader.id), mode)) {
        if (put.authOnly || put.target === target) continue;
        if (from.has(put.target) && !readers.delete(put.target)) continue;
        if (!from.has(reader.id)) {
          from.set(reader.id, target);
          readers.add(reader.id);
        }
        if (!from.has(put.target)) from.set(put.target, reader.id);
        if (!index.parts.get(put.target)!.entry) queue.push(put.target);
      }
    }
  follow(next);
  return from;
}
/** 描いた線と素通りする部品だけで機密データに着く部品。機密データ自身も含む。 */
function gateways(index: Index, target: string, mode: Mode): Set<string> {
  const found = new Set([target]);
  for (const id of found)
    for (const line of usable(index.into.get(id), mode)) {
      const part = index.parts.get(line.source)!;
      if (!part.entry && isFree(part, mode)) found.add(line.source);
    }
  return found;
}
interface Found {
  count: number;
  route: AttackStep[];
}
function routeTo(
  index: Index,
  visits: Map<string, Visit>,
  target: string,
  mode: Mode,
): Found | undefined {
  const back = (id: string, taken: boolean): AttackStep[] => {
    const steps: AttackStep[] = [];
    for (let at: AttackStep | undefined = { id, taken }; at;) {
      const from: Visit['from'] = visits.get(at.id)!.from;
      steps.unshift(from ? { ...at, via: from.via } : at);
      at = from && { id: from.id, taken: from.taken };
    }
    return steps;
  };
  const direct = visits.get(target);
  const received = receivers(index, target, mode);
  let holder: { id: string; taken: boolean; count: number } | undefined;
  for (const id of received.keys()) {
    const visit = visits.get(id);
    const part = index.parts.get(id)!;
    if (!visit) continue;
    // 素通りや中継の部品は、着いただけでデータを読めるかが分からないので、根拠にはせず、届くとみなす。
    const free = part.entry || (mode.assume && isFree(part, mode));
    if (!free && !isTakeable(part, mode)) continue;
    const count = visit.count + (free ? 0 : 1);
    if (!holder || count < holder.count) holder = { id, taken: !free, count };
  }
  if (holder && (!direct || holder.count < direct.count)) {
    const route = back(holder.id, holder.taken);
    for (let id = received.get(holder.id)!; ; id = received.get(id)!) {
      route.push({ id, taken: false, via: 'reverse' });
      if (id === target) return { count: holder.count, route };
    }
  }
  return direct && { count: direct.count, route: back(target, false) };
}

const nameList = (labels: string[]) =>
  labels.length > 5
    ? `${labels.slice(0, 5).join('、')}、ほか ${labels.length - 5} か所`
    : labels.join('、');

/**
 * 機密データの部品ごとに、入口から届くまでに乗っ取る台数を判定する。
 * whole は、ほかの章の線なども足した図。元の図だけで問題なしになるときに確かめる。
 */
export function attackReaches(graph: AttackGraph, whole?: WholeGraph): AttackReach[] {
  const index = indexOf(graph);
  const label = (id: string) => index.parts.get(id)!.label;
  const visits = new Map(
    [proven, assumed, lowest].map((mode) => [mode, spread(graph, index, mode)]),
  );
  // 受け渡しの有無は、部品に着くまでの台数を変えない。
  visits.set(handed, visits.get(lowest)!);
  const find = (target: string, mode: Mode) => routeTo(index, visits.get(mode)!, target, mode);
  const entries = graph.parts.filter((p) => p.entry).map((p) => p.id);
  const started = entries.some((id) => index.out.has(id));
  const wholeIndex = whole && indexOf(whole.graph);
  const wholeVisits = whole && spread(whole.graph, wholeIndex!, lowest);
  const least = (target: string): number | undefined => {
    const counts = [
      find(target, lowest),
      find(target, handed),
      whole && routeTo(wholeIndex!, wholeVisits!, target, handed),
    ].flatMap((f) => (f ? [f.count] : []));
    // 入口かもしれない部品があれば、乗っ取らずに届く可能性が残る。
    if (graph.maybeEntries.length) return 0;
    return counts.length ? Math.min(...counts) : undefined;
  };

  const footholds = (target: string): string[] => {
    const holders = receivers(index, target, handed);
    // 素通りや中継の部品を経て届く先も、機密データと同じに数える。
    const goals = gateways(index, target, lowest);
    for (const id of holders.keys()) {
      const part = index.parts.get(id)!;
      if (!part.entry && isFree(part, lowest)) goals.add(id);
    }
    return graph.parts
      .filter(
        (p) =>
          isTakeable(p, assumed) &&
          visits.get(lowest)!.get(p.id)?.count === 0 &&
          (holders.has(p.id) ||
            [...goals].some((goal) => !isBlocked(graph, p.id, goal)) ||
            (index.out.get(p.id) ?? []).some((l) => goals.has(l.target))),
      )
      .map((p) => p.id);
  };
  /** 経路のとなり合う部品の組。機密データから受ける線は、向きを戻して返す。 */
  const linesOf = (route: AttackStep[]) =>
    routePairs(route).flatMap((p) =>
      p.via === 'assumed'
        ? []
        : (index.out.get(p.source) ?? []).filter((l) => l.target === p.target),
    );
  const missingFor = (target: string, routes: AttackStep[][]): [string, string][] => {
    const goals = gateways(index, target, assumed);
    const holders = receivers(index, target, assumed);
    // 機密データが渡った素通りや中継の部品も、止める相手に数える。
    for (const id of holders.keys()) {
      const part = index.parts.get(id)!;
      if (!part.entry && isFree(part, assumed)) goals.add(id);
    }
    const missing = new Map<string, [string, string]>();
    const add = (source: string, to: string) => {
      if (source !== to && !isBlocked(graph, source, to))
        missing.set(pairKey(source, to), [source, to]);
    };
    for (const { id, entry } of graph.parts) {
      const visit = visits.get(assumed)!.get(id);
      if (entry) {
        if (!(index.out.get(id) ?? []).some((l) => l.target === target)) add(id, target);
      } else if (
        visit?.count === 0 &&
        id !== target &&
        isTakeable(index.parts.get(id)!, assumed) &&
        // 描いた線ですでに届く部品には、止める設計を足しても台数が変わらない。
        !holders.has(id) &&
        !(index.out.get(id) ?? []).some((l) => goals.has(l.target))
      )
        for (const goal of goals) add(id, goal);
    }
    for (const route of routes)
      for (const pair of routePairs(route))
        if (pair.via === 'assumed') add(pair.source, pair.target);
    return [...missing.values()];
  };

  return graph.parts
    .filter((p) => p.target)
    .map(({ id: target }): AttackReach => {
      const base = { target, missing: [] as [string, string][], reasons: [] as string[] };
      if (!entries.length)
        return {
          ...base,
          status: 'unknown',
          route: [],
          reasons: ['外からの入口が図に書かれていないため、経路の入口が未定です'],
          tentative: false,
        };
      const sure = find(target, proven);
      if (sure && sure.count <= 1)
        return {
          ...base,
          status: 'fail',
          ...sure,
          least: least(target),
          footholds: footholds(target),
          tentative: linesOf(sure.route).some((l) => l.tentative),
        };
      const shown = find(target, assumed);
      const low = find(target, lowest);
      const passedOn = find(target, handed);
      // 表示する経路があればその理由だけを出し、なければ下限の経路の理由を出す。
      const close = [shown, low, passedOn].find((f) => !!f && f.count <= 1);
      const routes = close ? [close.route] : [];
      const missing = missingFor(target, routes);
      const reasons: string[] = [];
      if (!started) reasons.push('入口から先へつながる線がないため、経路が未定です');
      // 止める手順がない組と、書いてあっても止まるとみなせない組を、理由ごとにまとめる。
      const unstopped = new Map<string | undefined, string[]>([[undefined, []]]);
      for (const [source, to] of missing) {
        const why = graph.blocks.get(pairKey(source, to)) as string | undefined;
        unstopped.set(why, [...(unstopped.get(why) ?? []), `${label(source)} → ${label(to)}`]);
      }
      for (const [why, list] of unstopped)
        if (list.length)
          reasons.push(
            !why
              ? `${nameList(list)} を止めると書かれていない`
              : graph.fromRules
                ? `${nameList(list)} は、${why}ため止まるとみなさない`
                : `${nameList(list)} を止める手順は、${why}ため止まるとみなさない`,
          );
      const passed = new Set(
        routes.flatMap((r) => r.map((s) => s.id)).filter((id) => id !== target),
      );
      const named = (kind: AttackKind) =>
        nameList(
          [...passed]
            .filter((id) => {
              const part = index.parts.get(id)!;
              return !part.entry && part.kind === kind;
            })
            .map(label),
        );
      if (named('unknown'))
        reasons.push(`${named('unknown')} は種類が書かれていないため、処理を動かす部品とみなした`);
      if (named('relay')) reasons.push(`${named('relay')} を通り抜けられるかは図から分からない`);
      if (close) {
        const { route } = close;
        const back = route.findIndex((s) => s.via === 'reverse');
        const meeting = back > 0 ? route[back - 1] : undefined;
        if (meeting && !meeting.taken) {
          const part = index.parts.get(meeting.id)!;
          if (!part.entry && part.kind === 'pass')
            reasons.push(`${part.label} に渡った機密データを受け取れるかは図から分からない`);
        }
        const handing = route
          .filter(
            (s) =>
              s.via === 'reverse' &&
              s.id !== target &&
              (['compute', 'unknown'].includes(index.parts.get(s.id)!.kind) ||
                // 線の向きだけではデータが出ると言えない、素通りの部品。
                (close === passedOn && index.parts.get(s.id)!.kind === 'pass')),
          )
          .map((s) => label(s.id));
        if (handing.length)
          reasons.push(`${nameList(handing)} が機密データをその先へ渡すかは図から分からない`);
      }
      const unsure = [
        ...new Set(
          routes
            .flatMap(linesOf)
            .filter((l) => !l.sure)
            .map((l) => `${label(l.source)} → ${label(l.target)}`),
        ),
      ];
      if (unsure.length)
        reasons.push(`${nameList(unsure)} の線は、処理の流れか認証の観点にしかない`);
      if (graph.maybeEntries.length)
        reasons.push(
          `${nameList(graph.maybeEntries.map(label))} は、どこからも受けない送り手で、外からの入口かもしれない`,
        );
      if (!reasons.length && whole) {
        const joined = routeTo(wholeIndex!, wholeVisits!, target, handed);
        if (joined && joined.count <= 1) {
          const used = routePairs(joined.route).flatMap(
            (l) => whole.why.get(pairKey(l.source, l.target)) ?? [],
          );
          reasons.push(...(used.length ? new Set(used) : [whole.reason]));
        }
      }
      // 理由を数え漏らしても、2 台以上と言えない図を問題なしにしない。
      if (!reasons.length && close) reasons.push('2 台以上になる根拠が図にない');
      return {
        ...base,
        status: reasons.length ? 'unknown' : 'pass',
        least: least(target),
        ...(reasons.length || !shown ? {} : { most: shown.count }),
        ...(shown && shown.count <= 1 ? { count: shown.count, route: shown.route } : { route: [] }),
        missing,
        reasons,
        tentative: !!shown && shown.count <= 1 && linesOf(shown.route).some((l) => l.tentative),
      };
    });
}

const countText = (count: number | undefined, sure: boolean): string =>
  count === undefined
    ? '2 台以上とは判断できない'
    : `${count ? `${count} 台で` : '乗っ取らなくても'}届く${sure ? '' : 'とみなす'}`;
/** 経路の 1 行。［ ］が乗っ取る部品、← は機密データから受ける線。 */
export function attackRouteText(route: AttackStep[], label: (id: string) => string): string {
  return route
    .map((step, i) => {
      const name = step.taken ? `［${label(step.id)}］` : label(step.id);
      return `${i ? (step.via === 'reverse' ? ' ← ' : ' → ') : ''}${name}`;
    })
    .join('');
}
/** 表の 1 行。CLI の 1 行も同じ文から作り、画面と食い違わせない。 */
export interface AttackRow {
  target: string;
  label: string;
  status: CheckResult['status'];
  result: string;
  route: string;
  unclear: string[];
}
export const reachText = (reach: AttackReach): string =>
  reach.status === 'pass'
    ? '図の設計では 2 台以上'
    : countText(reach.count, reach.status === 'fail');
const routeText = (reach: AttackReach, label: (id: string) => string): string =>
  reach.route.length
    ? `${attackRouteText(reach.route, label)}${reach.tentative ? '。経路に「許可が必要（仮）」の手順を含む' : ''}`
    : '';
const tentativeTrust = (names: string[]): string[] =>
  names.length ? [`信頼の段階が仮の部品：${names.join('、')}`] : [];
function reachResult(
  reach: AttackReach,
  id: string,
  where: string,
  label: (id: string) => string,
  /** 信頼の段階が仮の、入口と機密データの部品。 */
  tentative: string[] = [],
  chapter?: string,
  rules?: BoardStops,
): CheckResult {
  const route = routeText(reach, label);
  return {
    id,
    label: `${label(reach.target)}に届くまでの台数${where}`,
    group: 'other',
    status: reach.status,
    note: [
      reachText(reach),
      ...(reach.status === 'pass' ? [] : reach.reasons),
      ...(route ? [`経路：${route}`] : []),
      ...tentativeTrust(tentative),
      ...(rules ? rulesText(rules, reach, label) : []),
    ].join('。'),
    components: [
      ...new Set([reach.target, ...reach.route.map((s) => s.id), ...reach.missing.flat()]),
    ],
    details: {
      ...(chapter === undefined ? {} : { chapter }),
      target: reach.target,
      ...(reach.count === undefined ? {} : { count: reach.count }),
      route: reach.route.map(({ id, taken, via }) => ({
        component: id,
        taken,
        ...(via ? { via } : {}),
      })),
      missingBlocks: reach.missing.map(([from, to]) => ({ from, to })),
      tentative: reach.tentative || tentative.length > 0,
      ...(rules?.groups.some((g) => g.ingress)
        ? {
            securityGroups: rules.groups,
            ruleBlocks: rules.stopped.map((from) => ({ from, to: reach.target })),
          }
        : {}),
    },
  };
}

const computeIcons = ['aws.ec2', 'aws.ecs', 'aws.eks', 'aws.lambda', 'aws.beanstalk-environment'];
const passIcons = ['aws.alb', 'aws.api-gateway', 'aws.cloudfront'];
function componentKind(component: AgreementComponent): AttackKind {
  const runs = component.facts.some((f) => f.key === 'runtime' && f.state !== 'undecided');
  if (component.icon === undefined) return runs ? 'compute' : 'unknown';
  if (computeIcons.includes(component.icon)) return 'compute';
  // 処理を動かさないアイコンと runtime が食い違うときは、どちらとも決めない。
  if (runs) return 'unknown';
  return passIcons.includes(component.icon) ? 'pass' : 'relay';
}
const trustOf = (component: AgreementComponent): string | undefined => {
  const fact = component.facts.find((f) => f.key === 'trustLevel');
  return fact &&
    fact.state !== 'undecided' &&
    ['external', 'public', 'internal', 'confidential'].includes(String(fact.value))
    ? String(fact.value)
    : undefined;
};
/** 止まるとみなせない理由。図の設計として決まっている手順だけを、止まる所に数える。 */
const weakBlock = (step: AgreementStep): string | undefined =>
  step.branch || step.decision
    ? '分岐の結果で変わる'
    : step.facts.some((f) => f.state !== 'confirmed')
      ? '仮か未定の情報がある'
      : undefined;

function agreementGraph(components: AgreementComponent[], steps: AgreementStep[]): AttackGraph {
  const lines = new Map<string, AttackLine>();
  const blocks = new Map<string, true | string>();
  for (const step of steps) {
    if (step.source === step.target) continue;
    const key = pairKey(step.source, step.target);
    const enforced = step.perspective === 'network' || step.perspective === 'security';
    if (step.intent === 'allow') {
      const tentative = step.facts.some(
        (f) =>
          f.state === 'tentative' &&
          ['permission', 'permissionScope', 'iamPermission'].includes(f.key),
      );
      const known = lines.get(key);
      lines.set(key, {
        source: step.source,
        target: step.target,
        sure: enforced || !!known?.sure,
        authOnly: step.perspective === 'authentication' && (known?.authOnly ?? true),
        tentative: tentative || !!known?.tentative,
      });
    } else if (enforced && blocks.get(key) !== true) blocks.set(key, weakBlock(step) ?? true);
  }
  // 通す手順がどの観点かにあれば、止める手順があっても線のほうを使う。
  for (const key of lines.keys()) blocks.delete(key);
  const received = new Set([...lines.values()].map((l) => l.target));
  const parts = components.map((c): AttackPart => {
    const trust = trustOf(c);
    return {
      id: c.id,
      label: c.label,
      kind: componentKind(c),
      entry: trust === 'external',
      target: trust === 'confidential',
    };
  });
  const senders = new Set([...lines.values()].map((l) => l.source));
  return {
    parts,
    lines: [...lines.values()],
    blocks,
    maybeEntries: parts
      .filter((p) => !p.entry && !p.target && senders.has(p.id) && !received.has(p.id))
      .map((p) => p.id),
  };
}
/** 合意用の設計の 1 つの章を判定する。 */
export function agreementAttackReaches(
  agreement: Agreement,
  chapter: AgreementChapter,
): AttackReach[] {
  const graph = agreementGraph(
    agreement.components.filter((c) => chapter.components.includes(c.id)),
    chapter.steps,
  );
  const chapters = agreement.flows.flatMap((f) => f.chapters);
  if (chapters.length < 2) return attackReaches(graph);
  const whole = agreementGraph(
    agreement.components,
    chapters.flatMap((c) => c.steps),
  );
  // 止まる所は、この章に書いた設計だけを使う。ほかの章で通す組は、上で外れている。
  const open = new Set(whole.lines.map((l) => pairKey(l.source, l.target)));
  whole.blocks = new Map([...graph.blocks].filter(([key]) => !open.has(key)));
  return attackReaches(graph, {
    graph: whole,
    why: new Map(),
    reason: 'ほかの章の線をつなぐと、2 台以上とは言えない',
  });
}

export const agreementAttackUnread = ['図にない入口', 'ソフトの弱点'];
// 部品名の改行で、結果の行が増えたように見せない。
const oneLine = (text: string) => text.replace(/[\p{Cc}\u2028\u2029]/gu, ' ');
const withAttack = (
  report: InspectionReport,
  unread: string[],
  results: CheckResult[],
): InspectionReport => ({
  ...report,
  mode: `${report.mode}・乗っ取りの届き方`,
  unread: [...report.unread, ...unread],
  results: [
    ...report.results,
    ...results.map((r) => ({
      ...r,
      label: oneLine(r.label),
      ...(r.note === undefined ? {} : { note: oneLine(r.note) }),
    })),
  ],
});
/** 1 つの章の判定。機密データごとの結果と、機密や段階が書かれていないという項目を分けて返す。 */
export function chapterAttack(agreement: Agreement, chapter: AgreementChapter) {
  const label = (id: string) => agreement.components.find((c) => c.id === id)?.label ?? id;
  const where = `（章「${chapter.label}」）`;
  const components = agreement.components.filter((c) => chapter.components.includes(c.id));
  const missing = (
    id: string,
    name: string,
    note: string,
    related: AgreementComponent[] = [],
  ): CheckResult => ({
    id: `${id}:${chapter.id}`,
    label: `${name}${where}`,
    group: 'other',
    status: 'unknown',
    note,
    components: related.map((c) => c.id),
    details: { chapter: chapter.id },
  });
  if (!components.some((c) => trustOf(c) === 'confidential'))
    return {
      reaches: [],
      others: [
        missing(
          'attack',
          '機密データに届くまでの台数',
          '機密の部品が未定（信頼の段階が「機密」の部品がない）',
        ),
      ],
    };
  const untrusted = components.filter((c) => trustOf(c) === undefined);
  return {
    reaches: agreementAttackReaches(agreement, chapter).map((reach) => {
      const tentative = components
        .filter(
          (c) =>
            (c.id === reach.target || trustOf(c) === 'external') &&
            c.facts.some((f) => f.key === 'trustLevel' && f.state === 'tentative'),
        )
        .map((c) => c.label);
      return {
        reach,
        result: reachResult(
          reach,
          `attack:${chapter.id}:${reach.target}`,
          where,
          label,
          tentative,
          chapter.id,
        ),
        row: {
          target: reach.target,
          label: oneLine(label(reach.target)),
          status: reach.status,
          result: reachText(reach),
          route: oneLine(routeText(reach, label)),
          unclear: [
            ...(reach.status === 'pass' ? [] : reach.reasons),
            ...tentativeTrust(tentative),
          ].map(oneLine),
        } satisfies AttackRow,
      };
    }),
    others: untrusted.length
      ? [
          missing(
            'attack-trust',
            '信頼の段階が書かれていない部品',
            `${untrusted.map((c) => c.label).join('、')}：入口か機密データかが図にない`,
            untrusted,
          ),
        ]
      : [],
  };
}
/** 点検の結果に「乗っ取りの届き方」を足す。選んだときだけ呼び、元の結果は変えない。 */
export function addAgreementAttack(
  report: InspectionReport,
  agreement: Agreement,
  chapterId?: string,
): InspectionReport {
  const results = agreement.flows
    .flatMap((f) => f.chapters)
    .filter((c) => chapterId === undefined || c.id === chapterId)
    .flatMap((chapter): CheckResult[] => {
      const { reaches, others } = chapterAttack(agreement, chapter);
      return [...reaches.map((r) => r.result), ...others];
    });
  return withAttack(report, agreementAttackUnread, results);
}

/** 図に付ける印。▲/△ と取り違えないよう、記号も文字も分ける。 */
export interface AttackMark {
  kind: 'reached' | 'assumed' | 'foothold';
  text: string;
}
/** 図に線のある、経路の 1 区間。向きは描いた線の向き。 */
export interface AttackSegment {
  source: string;
  target: string;
}
export interface AgreementAttackView {
  report: InspectionReport;
  rows: AttackRow[];
  /** 機密や段階が書かれていないなど、機密データごとの行にならない項目。 */
  others: CheckResult[];
  /** 機密データの部品がほかの経路の足がかりにもなるときは、印を 2 つ持つ。 */
  marks: Map<string, AttackMark[]>;
  segments: AttackSegment[];
}
/** 合意用の図の画面と書き出しに使う、1 つの章の結果。 */
export function agreementAttackView(
  agreement: Agreement,
  chapter: AgreementChapter,
): AgreementAttackView {
  const { reaches, others } = chapterAttack(agreement, chapter);
  const marks = new Map<string, AttackMark[]>();
  for (const { reach } of reaches)
    if (reach.status !== 'pass')
      marks.set(reach.target, [
        reach.status === 'fail'
          ? { kind: 'reached', text: `◆ ${reachText(reach)}` }
          : { kind: 'assumed', text: `◇ ${reachText(reach)}` },
      ]);
  // 線だけで届く経路に 1 つでも入っていれば言い切り、みなした経路だけなら「とみなす」を付ける。
  const footholds = new Map<string, boolean>();
  for (const { reach } of reaches)
    for (const { id, taken } of reach.route)
      if (taken) footholds.set(id, reach.status === 'fail' || !!footholds.get(id));
  for (const [id, sure] of footholds)
    marks.set(id, [
      ...(marks.get(id) ?? []),
      { kind: 'foothold', text: `● 乗っ取られると機密に届く${sure ? '' : 'とみなす'}` },
    ]);
  const segments = new Map<string, AttackSegment>();
  for (const { reach } of reaches)
    for (const { via, source, target } of routePairs(reach.route))
      if (via !== 'assumed') segments.set(pairKey(source, target), { source, target });
  return {
    report: withAttack(
      { mode: '合意用の図', unread: ['IAM の中身', '実際の設定', '通信の成立'], results: [] },
      agreementAttackUnread,
      [...reaches.map((r) => r.result), ...others],
    ),
    rows: reaches.map((r) => r.row),
    others: others.map((r) => ({ ...r, label: oneLine(r.label), note: oneLine(r.note ?? '') })),
    marks,
    segments: [...segments.values()],
  };
}

/** 印の読み方と、図に出せなかった印と線。画面と SVG で同じ文を出す。 */
export function attackLegend(
  view: AgreementAttackView,
  label: (id: string) => string,
  /** この観点の図に出ている部品か。 */
  shown: (id: string) => boolean,
  /** この観点の図に線がある区間か。 */
  drawn: (segment: AttackSegment) => boolean,
): string[] {
  const kinds = new Set([...view.marks.values()].flat().map((m) => m.kind));
  const outside = [...view.marks].filter(([id]) => !shown(id));
  const missing = view.segments.filter((s) => !drawn(s));
  return [
    inspectionScopeLine(view.report),
    inspectionSummaryLine(view.report),
    ...view.others.map((r) => `${checkStatusLabels[r.status]}：${r.label}：${r.note}`),
    ...(kinds.has('reached')
      ? ['◆（太枠と左右の太い帯）：図の線だけで、乗っ取りが 1 台以下で届く機密データ']
      : []),
    ...(kinds.has('assumed')
      ? [
          '◇（太枠と左右の細い線）：止めると書かれていない所は届くとみなすなど、図からは 2 台以上と判断できない機密データ',
        ]
      : []),
    ...(kinds.has('foothold')
      ? [
          '●（太枠と左の帯）：表の経路で乗っ取る部品。◇ の機密データへの経路だけにあるなら「とみなす」を付ける。経路は機密データごとに 1 つだけ示す',
        ]
      : []),
    ...(view.segments.length > missing.length
      ? ['太線と大きい矢じり：表の経路のうち、図に描いた線']
      : []),
    ...(outside.length
      ? [
          `この観点の図に出ていない部品の印：${outside.map(([id, marks]) => `${label(id)}（${marks.map((m) => m.text).join('・')}）`).join('、')}`,
        ]
      : []),
    ...(missing.length
      ? [
          `この観点の図に線がない経路：${missing.map((s) => `${label(s.source)} → ${label(s.target)}`).join('、')}`,
        ]
      : []),
  ].map(oneLine);
}
export const attackTableHeadings = ['機密データ', '結果', '経路', '分からないところ'] as const;
export const attackTableNote =
  '［ ］が乗っ取る部品、← は機密データから受ける線です。図の設計から数えた台数で、実際の通信や権限は確かめていません。';
/** 表の 1 行のセル。空のままにせず、ないことを書く。 */
export const attackCells = (row: AttackRow): string[][] => [
  [row.label],
  [row.result],
  [row.route || '示せる経路なし'],
  row.unclear.length ? row.unclear : ['なし'],
];

const boardAttackKinds: Partial<Record<BoardKind, AttackKind>> = {
  ecs: 'compute',
  ec2: 'compute',
  alb: 'pass',
};
/** 機密データを置くことがあるが、置くかどうかが図にない部品。 */
const boardUndecidedData: BoardKind[] = ['s3', 'vault', 'lockedvault', 'secrets'];
/** 機密データの部品に付いた SG の、受信の規則と、そこから止まるとみなした送り手。 */
interface BoardStops {
  /** ingress がないものは、規則が書かれていない SG。 */
  groups: { id: string; label: string; ingress?: string[] }[];
  /** 止まるとみなす送り手の ID。 */
  stopped: string[];
  /** 止まるとみなせない送り手と、その理由。 */
  open: Map<string, string>;
}
const ingressOf = (group: Resource) =>
  group.attributes.ingress === undefined
    ? undefined
    : securityRules(group)
        .filter((r) => r.direction === '受信')
        .map((r) => r.rule);
/** 読めなかったことや推測が残る宣言は、止まる根拠にしない。 */
const uncertain = (r: Resource) =>
  !!r.unresolved?.length || ['inferred', 'unknown'].includes(String(r.attributes.evidence));
const groupLabel = (r: Resource) => `SG「${r.label}」`;
/**
 * 部品への受信の規則が、送り手を言い切れない理由。言い切れるときは undefined。
 * SG は許可の足し算なので、付いた SG が 1 つでも分からなければ、誰から届くかは言えない。
 */
function rulesGap(
  board: AWSBoard,
  node: BoardNode,
  groupName: (r: Resource) => string = groupLabel,
): string | undefined {
  const nodes = boardNodes(board);
  const resources = new Map(board.diagram.resources.map((r) => [r.id, r]));
  const vpcOf = (id: string | undefined): string | undefined => {
    for (let at = id && resources.get(id); at; at = at.parentId && resources.get(at.parentId))
      if (at.type === 'vpc') return at.id;
    return undefined;
  };
  if (uncertain(resources.get(node.id)!)) return `${node.label} に読めていない情報か推測がある`;
  if (!node.groups.length) return `${node.label} の SG が図にない`;
  for (const id of node.groups) {
    const group = resources.get(id)!;
    const ingress = ingressOf(group);
    if (uncertain(group)) return `${groupName(group)}に読めていない情報か推測がある`;
    if (![undefined, vpcOf(node.id)].includes(vpcOf(id)))
      return `${groupName(group)}が別の VPC にある`;
    // 空の一覧も、まだ書いていないだけかもしれないので、すべて止める設計とは読まない。
    if (!ingress?.length) return `${groupName(group)}に受信の規則が書かれていない`;
    if (ingress.some((r) => !r.group)) return `${groupName(group)}が CIDR を許可している`;
    for (const { group: peer } of ingress) {
      const allowed = resources.get(peer!)!;
      if (uncertain(allowed)) return `許可した ${groupName(allowed)}に読めていない情報か推測がある`;
      // 使い手が図にない SG は、外に開いた踏み台などに付いているかもしれない。
      if (
        !nodes.some(
          (n) => n.groups.includes(peer!) && (boardAttackKinds[n.kind] || n.kind === 'rds'),
        )
      )
        return `許可した ${groupName(allowed)}を使う部品が図にない`;
    }
  }
  return undefined;
}
/**
 * 機密データの部品へ、乗っ取った部品や利用者から直接届くのを、SG の受信の規則が止めるか。
 * 止まるとみなすのは、付いた SG がすべて規則を持ち、相手がどれも sg:ID で、送り手がその SG に入っていないときだけ。
 * SG は許可の足し算なので、1 つでも中身が分からなければ止まるとは言えない。ポートは読まず、許可があれば届くとみなす。
 */
function boardStops(board: AWSBoard, target: string): BoardStops {
  const nodes = boardNodes(board);
  const resources = new Map(board.diagram.resources.map((r) => [r.id, r]));
  const node = nodes.find((n) => n.id === target)!;
  const groups = node.groups.map((id) => resources.get(id)!);
  const rules = groups.map((group) => ({ group, ingress: ingressOf(group) }));
  const allowed = new Set(rules.flatMap((r) => r.ingress ?? []).flatMap((r) => r.group ?? []));
  const permitted = (n: (typeof nodes)[number]) => n.groups.find((id) => allowed.has(id));
  const stops: BoardStops = {
    groups: rules.map(({ group, ingress }) => ({
      id: group.id,
      label: group.label,
      ...(ingress ? { ingress: ingress.map((r) => `${r.protocol} ${r.port} ${r.peer}`) } : {}),
    })),
    stopped: [],
    open: new Map(),
  };
  // 規則が 1 つも書かれていなければ、今までどおり「止めると書かれていない」とする。
  if (!rules.some((r) => r.ingress)) return stops;
  const whole = (): string | undefined => {
    const gap = rulesGap(board, node);
    if (gap) return gap;
    // 素通りする部品は外から直接使えるので、規則で許されていれば、外からの通信が止まるとは言えない。
    const door = nodes.find((n) => boardAttackKinds[n.kind] === 'pass' && permitted(n));
    if (door) return `素通りする ${door.label} の SG を許可している`;
    // 図の線を通さない規則は、線か規則のどちらかが実際と違う。
    const drawn = nodes.find(
      (n) =>
        boardAttackKinds[n.kind] === 'compute' &&
        !permitted(n) &&
        board.diagram.connections.some((e) => e.source === n.id && e.target === target),
    );
    return drawn && `${drawn.label} からの線が図にあるのに、許可した SG に入っていない`;
  };
  const why = whole();
  // 規則が止めていても、図に線があれば線のほうを使う。
  const lines = boardFlowGraph(board).lines.filter((l) => l.target === target);
  for (const n of nodes) {
    if (lines.some((l) => l.source === n.id)) continue;
    const entry = n.kind === 'user';
    if (!entry && boardAttackKinds[n.kind] !== 'compute') continue;
    const group = permitted(n);
    const reason =
      why ??
      (group
        ? `許可した ${groupLabel(resources.get(group)!)}に ${n.label} が入っている`
        : uncertain(resources.get(n.id)!)
          ? `${n.label} に読めていない情報か推測がある`
          : !entry && !n.groups.length
            ? `${n.label} の SG が図にない`
            : undefined);
    if (reason) stops.open.set(n.id, reason);
    else stops.stopped.push(n.id);
  }
  return stops;
}
/** 結果の理由に添える、読んだ規則の文。 */
function rulesText(
  { groups, stopped }: BoardStops,
  reach: AttackReach,
  label: (id: string) => string,
): string[] {
  if (!groups.some((g) => g.ingress)) return [];
  const rules = groups.map(({ label: name, ingress }) => {
    const more = (ingress?.length ?? 0) - 5;
    return `SG「${name}」は ${ingress?.length ? `${ingress.slice(0, 5).join('、')}${more > 0 ? `、ほか ${more} 件` : ''}` : '規則なし'}`;
  });
  return [
    `読んだ SG の受信の規則：${rules.join('／')}`,
    ...(stopped.length && reach.status !== 'fail'
      ? [
          `この規則で止まるとみなした通信：${nameList(stopped.map((id) => `${label(id)} → ${label(reach.target)}`))}`,
        ]
      : []),
  ];
}

const boardStopsOf = (board: AWSBoard) =>
  new Map(
    boardNodes(board)
      .filter((n) => n.kind === 'rds')
      .map((n) => [n.id, boardStops(board, n.id)]),
  );
export function boardAttackReaches(
  board: AWSBoard,
  stops: Map<string, BoardStops> = boardStopsOf(board),
): AttackReach[] {
  const nodes = boardNodes(board);
  const resources = new Map(board.diagram.resources.map((r) => [r.id, r]));
  const lines = boardFlowGraph(board).lines.map(({ source, target }): AttackLine => ({
    source,
    target,
    sure: true,
    tentative: false,
    authOnly: false,
  }));
  const blocks: AttackGraph['blocks'] = new Map();
  for (const [target, { stopped, open }] of stops) {
    for (const id of stopped) blocks.set(pairKey(id, target), true);
    for (const [id, why] of open) blocks.set(pairKey(id, target), why);
  }
  // WAF と KMS は通信の送り手ではないので、入口にも、入口からの受け取りにも数えない。
  const flows = lines.filter(
    (l) => !['waf', 'kms'].includes(nodes.find((n) => n.id === l.source)!.kind),
  );
  const graph: AttackGraph = {
    parts: nodes.map((n) => ({
      id: n.id,
      label: n.label,
      kind: boardAttackKinds[n.kind] ?? 'relay',
      entry: n.kind === 'user',
      target: n.kind === 'rds',
    })),
    lines,
    blocks,
    maybeEntries: nodes
      .filter(
        (n) =>
          n.kind !== 'user' &&
          n.kind !== 'rds' &&
          flows.some((l) => l.source === n.id) &&
          !flows.some((l) => l.target === n.id),
      )
      .map((n) => n.id),
    fromRules: true,
  };
  // 図の線だけでは問題なしになるときに足して確かめる線。規則と複製の線は、描いた通信とは扱わない。
  const extra = new Map<string, { source: string; target: string; why: string; id: string }>();
  const drawn = new Set(lines.map((l) => pairKey(l.source, l.target)));
  // id は、部品や SG の名前を変えても変わらない、理由の見分け。
  const add = (source: string, target: string, why: string, id: string) => {
    const key = pairKey(source, target);
    if (source !== target && !drawn.has(key) && !extra.has(key))
      extra.set(key, { source, target, why, id });
  };
  const label = (id: string) => nodes.find((n) => n.id === id)!.label;
  // 写した先にも同じ機密データがある。
  for (const { source, target, attributes } of board.diagram.connections)
    if (attributes.purpose === 'replication')
      add(
        source,
        target,
        `${label(source)} → ${label(target)} の複製の線の先にも機密データがあり、2 台以上とは言えない`,
        `replication ${pairKey(source, target)}`,
      );
  const entries = nodes.filter((n) => n.kind === 'user');
  const gaps = new Map<string, { why: string; id: string }>();
  for (const node of nodes) {
    if (!boardAttackKinds[node.kind] && node.kind !== 'rds') continue;
    const gap = rulesGap(board, node);
    if (gap) {
      const why = `${node.label} は、${gap}ため、外からの入口かもしれない`;
      const id = `gap ${node.id} ${rulesGap(board, { ...node, label: '' }, (r) => r.id)}`;
      gaps.set(node.id, { why, id });
      // RDS も含める。開いた RDS に、ほかの RDS のデータが写っているかもしれない。
      for (const entry of entries) add(entry.id, node.id, why, id);
    }
    const peers = node.groups.flatMap((id) =>
      (ingressOf(resources.get(id)!) ?? []).flatMap((r) => r.group ?? []),
    );
    for (const from of nodes)
      if (from.groups.some((id) => peers.includes(id)))
        add(
          from.id,
          node.id,
          `${from.label} → ${node.label} は、線がないのに SG が許可していて、2 台以上とは言えない`,
          `rule ${pairKey(from.id, node.id)}`,
        );
  }
  const open = new Map(blocks);
  for (const key of extra.keys()) open.delete(key);
  const reaches = attackReaches(graph, {
    graph: {
      ...graph,
      lines: [
        ...lines,
        ...[...extra.values()].map(({ source, target }): AttackLine => ({
          source,
          target,
          sure: false,
          tentative: false,
          authOnly: false,
        })),
      ],
      blocks: open,
    },
    why: new Map([...extra].map(([key, { why }]) => [key, why])),
    reason: '線のない経路を足すと、2 台以上とは言えない',
  });
  // ほかの RDS の規則は、この RDS に届くかとは別に示す。
  const shared = [...extra.values()].filter((l) => !stops.has(l.target));
  return reaches.map((reach) => ({
    ...reach,
    openings: new Map(
      [
        ...shared,
        ...[...extra.values()].filter((l) => l.target === reach.target),
        ...(gaps.has(reach.target) ? [gaps.get(reach.target)!] : []),
      ].map(({ id, why }) => [id, why]),
    ),
  }));
}
export const boardAttackUnread = ['SG の送信の規則（egress）とポート', ...agreementAttackUnread];
/** AWS 構成図の判定。RDS ごとの結果と、RDS がない・機密か分からないという項目を分けて返す。 */
export function boardAttack(board: AWSBoard) {
  const nodes = boardNodes(board);
  const label = (id: string) => nodes.find((n) => n.id === id)?.label ?? id;
  const stops = boardStopsOf(board);
  const undecided = nodes.filter((n) => boardUndecidedData.includes(n.kind));
  const reaches = boardAttackReaches(board, stops).map((reach) => ({
    reach,
    result: reachResult(
      reach,
      `attack:${reach.target}`,
      '',
      label,
      [],
      undefined,
      stops.get(reach.target),
    ),
  }));
  const others: CheckResult[] = [
    ...(reaches.length
      ? []
      : [
          {
            id: 'attack',
            label: '機密データに届くまでの台数',
            group: 'other' as const,
            status: 'unknown' as const,
            note: '機密データの部品（RDS）が図にない',
          },
        ]),
    ...(undecided.length
      ? [
          {
            id: 'attack-data',
            label: '機密データを置くかが分からない部品',
            group: 'other' as const,
            status: 'unknown' as const,
            note: `${undecided.map((n) => n.label).join('、')}：機密かどうかが図にない`,
            components: undecided.map((n) => n.id),
          },
        ]
      : []),
  ];
  return { reaches, others };
}
export function addBoardAttack(report: InspectionReport, board: AWSBoard): InspectionReport {
  const { reaches, others } = boardAttack(board);
  return withAttack(report, boardAttackUnread, [...reaches.map((r) => r.result), ...others]);
}
