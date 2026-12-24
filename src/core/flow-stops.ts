/**
 * 図の線だけから、部品が止まったときに届かなくなる経路を数える。
 * 通信の成立や実際の冗長構成は読まず、値も補わない。
 */
export interface FlowLine {
  id: string;
  source: string;
  target: string;
}
export interface FlowGraph {
  /** 流れが始まる部品。ここは止まる対象として数えない。 */
  entries: string[];
  lines: FlowLine[];
}
/** stop：どの経路も通れなくなる。partial：一部の経路だけが止まり、別の経路で続く。 */
export type StopImpact = 'stop' | 'partial';
export type FlowOutcome = 'stop' | 'degraded' | 'ok';

/** 自分へ戻る線は、どこへも進まないので経路に入れない。 */
function movingLines(graph: FlowGraph): FlowLine[] {
  return graph.lines.filter((l) => l.source !== l.target);
}
/** starts から 1 本以上の線をたどって届く部品。removed の部品は通らない。 */
function reach(starts: string[], lines: FlowLine[], removed: Set<string>): Set<string> {
  const seen = new Set<string>();
  const queue = starts.filter((s) => !removed.has(s));
  while (queue.length) {
    const id = queue.shift()!;
    for (const line of lines)
      if (line.source === id && !removed.has(line.target) && !seen.has(line.target)) {
        seen.add(line.target);
        queue.push(line.target);
      }
  }
  return seen;
}
/** 入口から線の数で測った距離。届かない部品は含まない。 */
function distances(entry: string, lines: FlowLine[]): Map<string, number> {
  const dist = new Map([[entry, 0]]);
  const queue = [entry];
  while (queue.length) {
    const id = queue.shift()!;
    for (const line of lines)
      if (line.source === id && !dist.has(line.target)) {
        dist.set(line.target, dist.get(id)! + 1);
        queue.push(line.target);
      }
  }
  return dist;
}
/** 入口ごとの元の終点。止めた後に届くかは、終点ごとにその入口から調べる。 */
export interface FlowEnd {
  entry: string;
  id: string;
}
/**
 * 距離が同じ部品どうしの往復の読み方。線だけでは、対等なやり取り（peer：どちらの線も応答とみなす）と、
 * 片方がもう片方へ中継する呼び出し（relay：どちらも応答とみなさない）を区別できない。
 * 両方で判定して重いほうを出す。結果が同じときは、終点へ続く線をより多く含む peer の経路を示す。
 */
const readings = ['peer', 'relay'] as const;
type Reading = (typeof readings)[number];
/**
 * 何も止めていない図で決まる元の終点。入口ごとに決める。
 * 往復のうち、入口から線の数で測った距離が近い部品へ向かう線を応答とみなす。距離が同じときは reading に従う。
 * 応答を除いた線で先へ進むと、行き止まりか、出口のない輪（外へ出る線のない強連結成分）で終わる。
 * 行き止まりの部品と、輪の部品すべてを終点とする。輪のどこを止めても、少なくともその部品へ届かなくなる。
 * 線の書き順は使わない。入口へ戻るだけの流れは、その入口へ戻ることを終点とする。
 */
function originalEnds(graph: FlowGraph, lines: FlowLine[], reading: Reading): FlowEnd[] {
  const pairs = new Set(lines.map((l) => JSON.stringify([l.source, l.target])));
  return graph.entries.flatMap((entry) => {
    const dist = distances(entry, lines);
    const forward = lines.filter((l) => {
      if (!dist.has(l.source)) return false;
      const step = dist.get(l.target)! - dist.get(l.source)!;
      const back = step < 0 || (step === 0 && reading === 'peer');
      return !(back && pairs.has(JSON.stringify([l.target, l.source])));
    });
    const ahead = new Map([...dist.keys()].map((id) => [id, reach([id], forward, new Set())]));
    // 先にあるどの部品からも戻って来られるなら、そこから外へは出られない。行き止まりは先に何もない。
    const ends = [...ahead].filter(
      ([id, next]) =>
        !graph.entries.includes(id) &&
        !next.has(entry) &&
        [...next].every((other) => ahead.get(other)!.has(id)),
    );
    if (ends.length) return ends.map(([id]) => ({ entry, id }));
    return reach([entry], lines, new Set()).has(entry) ? [{ entry, id: entry }] : [];
  });
}

export interface FlowAnalysis {
  /** 判定に使える終点があるか。false なら線から判断できない。 */
  judged: boolean;
  /** 部品ごとの影響。距離が同じ往復の読み方で分かれるときは、重いほう。 */
  impacts: Map<string, StopImpact>;
  /** 距離が同じ往復の読み方で結果が分かれた部品。 */
  split: Set<string>;
}
/** 止めた後の結果。終点がなければ判断できないので undefined。 */
const outcomeOf = (all: number, alive: number): FlowOutcome | undefined =>
  !all ? undefined : !alive ? 'stop' : alive < all ? 'degraded' : 'ok';
const outcomeWeight = (outcome: FlowOutcome | undefined) =>
  outcome ? { ok: 1, degraded: 2, stop: 3 }[outcome] : 0;
/** 止めた部品を通らずに、それぞれの入口から届く終点。 */
function aliveEnds(ends: FlowEnd[], lines: FlowLine[], removed: Set<string>): FlowEnd[] {
  const reached = new Map<string, Set<string>>();
  return ends.filter((end) => {
    if (removed.has(end.entry)) return false;
    if (!reached.has(end.entry)) reached.set(end.entry, reach([end.entry], lines, removed));
    return reached.get(end.entry)!.has(end.id);
  });
}
export function flowStopImpacts(graph: FlowGraph, candidates: Iterable<string>): FlowAnalysis {
  const lines = movingLines(graph);
  const targets = readings.map((r) => originalEnds(graph, lines, r)).filter((t) => t.length);
  const impacts = new Map<string, StopImpact>();
  const split = new Set<string>();
  for (const id of candidates) {
    if (graph.entries.includes(id)) continue;
    const outcomes = targets.map((t) =>
      outcomeOf(t.length, aliveEnds(t, lines, new Set([id])).length),
    );
    if (outcomes.includes('stop')) impacts.set(id, 'stop');
    else if (outcomes.includes('degraded')) impacts.set(id, 'partial');
    if (new Set(outcomes).size > 1) split.add(id);
  }
  return { judged: targets.length > 0, impacts, split };
}

/** 書いた順の手順の列。分岐があれば、結果ごとに 1 本の列にする。 */
export interface StepFlows {
  /** 流れが始まる部品。入口ごとに 1 つの流れとして判定する。 */
  entries: string[];
  routes: FlowLine[][];
  /** 入口を決めるまでに数えた、たどる量。判定の上限に合わせて数える。 */
  spent?: number;
}
export interface FlowImpact {
  impact: StopImpact;
  /** その影響が出る流れの入口。 */
  flows: string[];
}
/** 流れ（入口）ごとの、部品を止めたときの結果。 */
export interface FlowOutcomes {
  entry: string;
  /** 終点へ続く経路に出る部品だけを持つ。入口は止める対象ではないので含めない。 */
  parts: Map<string, FlowOutcome>;
}
/**
 * その流れでたどれる手順と、手順ごとの次の手順。手順 i（受け手 v）の次に進めるのは、
 * v から始まる、より後に書かれた手順のうち、間にこの流れでたどれる手順が v へ着いていないものだけ。
 * つまり、各手順は、その送り手へ最後に着いた、この流れでたどれる手順から続く。
 * 別の流れの手順が v へ着いても区切りにしない。手順の数に比例する時間で決まる。
 */
function stepTransitions(route: FlowLine[], entry: string): Map<number, number[]> {
  const next = new Map<number, number[]>();
  const lastArrival = new Map<string, number>();
  route.forEach((step, m) => {
    const from = lastArrival.get(step.source);
    if (step.source !== entry && from === undefined) return;
    if (from !== undefined) next.get(from)!.push(m);
    next.set(m, []);
    lastArrival.set(step.target, m);
  });
  return next;
}
/** 入口から書いた順にたどって着く部品。入口の補いに使う。自分への手順は数えない。 */
export function stepReached(route: FlowLine[], entry: string): Set<string> {
  const moving = route.filter((l) => l.source !== l.target);
  return new Set([...stepTransitions(moving, entry).keys()].map((i) => moving[i].target));
}
/**
 * 入口から書いた順に進んで着く終点と、終点までの経路にある手順。
 * 終点は、どの手順の送り手にもならない部品か、往復してこの流れの入口へ戻った所。
 * 終点ごとに、そこへ着くどの経路にも出る部品（止めるとその終点へ届かなくなる部品）を返す。
 * 各手順はひとつ前の手順 1 つから続き、入口から始まる手順は直接たどれるので、経路は手順の木の
 * 根（入口から始まる手順）からの道筋になる。部品を止めた後に届く手順は、道筋にその部品が出ない手順だけ。
 */
function stepPaths(
  route: FlowLine[],
  entry: string,
  budget: { used: number; limit: number },
): { ends: Map<string, Set<string>>; steps: number[] } | undefined {
  // 手順を順に見る走査も、終点からのさかのぼりと同じ上限に数える。
  budget.used += route.length;
  if (budget.used > budget.limit) return undefined;
  const next = stepTransitions(route, entry);
  const parent = new Map<number, number>();
  for (const [from, list] of next) for (const m of list) parent.set(m, from);
  const senders = new Set(route.map((l) => l.source));
  const end = (i: number) => route[i].target === entry || !senders.has(route[i].target);
  // 次の手順はいつも後に書かれているので、後ろから 1 度たどれば終点へ続く手順が決まる。
  const onPath = new Set<number>();
  for (const i of [...next.keys()].sort((x, y) => y - x))
    if (end(i) || next.get(i)!.some((m) => onPath.has(m))) onPath.add(i);
  const ends = new Map<string, Set<string>>();
  for (const i of next.keys()) {
    if (!end(i)) continue;
    const parts = new Set<string>();
    // 入口から始まる手順は、前の手順を通らずに直接たどれるので、そこで道筋の根とする。
    for (let j: number | undefined = i; j !== undefined;) {
      if (++budget.used > budget.limit) return undefined;
      parts.add(route[j].source).add(route[j].target);
      j = route[j].source === entry ? undefined : parent.get(j);
    }
    const known = ends.get(route[i].target);
    ends.set(route[i].target, known ? new Set([...known].filter((id) => parts.has(id))) : parts);
  }
  return { ends, steps: [...onPath].sort((x, y) => x - y) };
}
/**
 * たどる手順の数の上限。入口ごと・分岐の列ごとに手順を順に見る走査と、終点からのさかのぼりを合わせて数える。
 * 手順が長く、入口や分岐の列も多い図で固まらないよう、超えたら一部の列だけで判定せず、判断できないとする。
 * 入口ごとに別の往復 100 組と判定 8 個（約 1,100 万）を判定でき、超える図も 1 秒かからず打ち切れる値にする。
 */
export const stepWalkLimit = 20_000_000;
/**
 * 流れ（入口）ごとに、部品を止めると、その流れのどの終点にも届かなくなれば全体停止、
 * 届かなくなる終点が一部だけなら一部停止とする。分岐の結果ごとの終点は別に数える。
 * 部品が複数の流れに出るときは重いほうの影響と、その影響が出る流れを返す。
 * 終点までたどれない入口は消さずに unreached に返す。上限を超えたら tooLarge を返す。
 */
export function stepFlowImpacts(
  input: StepFlows,
  limit = stepWalkLimit,
): {
  flows: string[];
  unreached: string[];
  impacts: Map<string, FlowImpact>;
  outcomes: FlowOutcomes[];
  tooLarge?: true;
} {
  const flows: string[] = [];
  const unreached: string[] = [];
  const impacts = new Map<string, FlowImpact>();
  const outcomes: FlowOutcomes[] = [];
  // 自分への手順はどこへも進まず、入口への帰着にもしない。
  const routes = input.routes.map((route) => route.filter((l) => l.source !== l.target));
  const budget = { used: input.spent ?? 0, limit };
  for (const entry of input.entries) {
    const found = routes.map((route) => stepPaths(route, entry, budget));
    if (found.some((p) => !p))
      return { flows: [], unreached: [], impacts: new Map(), outcomes: [], tooLarge: true };
    const paths = found as NonNullable<(typeof found)[number]>[];
    const all = paths.reduce((sum, p) => sum + p.ends.size, 0);
    if (!all) {
      unreached.push(entry);
      continue;
    }
    flows.push(entry);
    // 部品ごとに、止めると届かなくなる終点（分岐の結果ごとに別に数える）の数。
    const lostEnds = new Map<string, number>();
    for (const p of paths)
      for (const parts of p.ends.values())
        for (const id of parts) lostEnds.set(id, (lostEnds.get(id) ?? 0) + 1);
    const parts = new Set(
      routes.flatMap((route, r) =>
        paths[r].steps.flatMap((i) => [route[i].source, route[i].target]),
      ),
    );
    const results = new Map<string, FlowOutcome>();
    outcomes.push({ entry, parts: results });
    for (const id of parts) {
      // 入口を外すのは、その入口が起点の流れだけ。別の流れの入口でも、この流れの途中なら止まる対象として数える。
      if (id === entry) continue;
      const lost = lostEnds.get(id) ?? 0;
      results.set(id, outcomeOf(all, all - lost)!);
      if (!lost) continue;
      const impact: StopImpact = lost === all ? 'stop' : 'partial';
      const known = impacts.get(id);
      if (!known || (known.impact === 'partial' && impact === 'stop'))
        impacts.set(id, { impact, flows: [entry] });
      else if (known.impact === impact) known.flows.push(entry);
    }
  }
  return { flows, unreached, impacts, outcomes };
}

export interface FlowFailure {
  /** undefined は、入口から終点までの線がなく判断できないことを示す。 */
  outcome?: FlowOutcome;
  paths: number;
  lostPaths: number;
  /** 届かなくなった終点と、その入口。 */
  lost: FlowEnd[];
  /** 止まった部品に触れる線と、止まる前は入口から終点まで通れたのに通れなくなった線。 */
  blocked: Set<string>;
  /** 止まった後も入口から終点まで通れる線。 */
  remaining: Set<string>;
  /** 距離が同じ往復の読み方で結果が分かれ、重いほうを示しているか。 */
  split: boolean;
}
function readFailure(
  graph: FlowGraph,
  failed: Set<string>,
  reading: Reading,
): Omit<FlowFailure, 'split'> {
  const lines = movingLines(graph);
  const targets = originalEnds(graph, lines, reading);
  const blocked = new Set(
    graph.lines.filter((l) => failed.has(l.source) || failed.has(l.target)).map((l) => l.id),
  );
  const alive = aliveEnds(targets, lines, failed);
  const living = new Set(alive);
  // 入口ごとに、届く終点から逆にたどれる線だけを、残る経路として強調する。
  const remaining = new Set<string>();
  for (const entry of new Set(alive.map((e) => e.entry))) {
    const from = new Set([entry, ...reach([entry], lines, failed)]);
    const back = new Set(alive.filter((e) => e.entry === entry).map((e) => e.id));
    for (let size = -1; size !== back.size;) {
      size = back.size;
      for (const l of lines)
        if (back.has(l.target) && from.has(l.source) && !failed.has(l.source)) back.add(l.source);
    }
    for (const l of lines)
      if (!blocked.has(l.id) && from.has(l.source) && back.has(l.target)) remaining.add(l.id);
  }
  // 止まった部品に触れていなくても、止まる前に通れて今は通れない線は、通れない線として示す。
  if (failed.size)
    for (const id of readFailure(graph, new Set(), reading).remaining)
      if (!remaining.has(id)) blocked.add(id);
  return {
    outcome: outcomeOf(targets.length, alive.length),
    paths: targets.length,
    lostPaths: targets.length - alive.length,
    lost: targets.filter((end) => !living.has(end)),
    blocked,
    remaining,
  };
}
/** 距離が同じ往復を両方の読み方で判定し、重いほうの結果と、その読み方での経路を返す。 */
export function flowFailure(graph: FlowGraph, failed: Set<string>): FlowFailure {
  const [peer, relay] = readings.map((r) => readFailure(graph, failed, r));
  return {
    ...(outcomeWeight(relay.outcome) > outcomeWeight(peer.outcome) ? relay : peer),
    split: !!peer.outcome && !!relay.outcome && peer.outcome !== relay.outcome,
  };
}

/** 読み方で結果が分かれたときに添える 1 行。 */
export const splitReadingNote =
  '入口からの距離が同じ部品どうしの往復を、対等なやり取りと読むか中継と読むかで結果が分かれるため、重いほうを示しています';
export const stopImpactLabels: Record<StopImpact, { mark: string; text: string; detail: string }> =
  {
    stop: {
      mark: '▲',
      text: '止まると全体停止',
      detail: 'この部品が 1 か所止まると、図の線のどの経路も終点まで届きません',
    },
    partial: {
      mark: '△',
      text: '止まると一部停止',
      detail: 'この部品が止まると、一部の経路だけが止まり、別の経路で続きます',
    },
  };
export const flowOutcomeLabels: Record<FlowOutcome, string> = {
  stop: '止まる',
  degraded: '機能を落として続く',
  ok: '問題なく続く',
};
