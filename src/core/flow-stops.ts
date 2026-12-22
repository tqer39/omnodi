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
/**
 * 何も止めていない図で決まる元の終点。
 * 入口から届き、どこへも線が出ない部品（行き止まり）を終点とする。
 * 行き止まりに届かない往復だけの流れは、その入口へ戻ることを終点とする。
 */
function originalEnds(graph: FlowGraph, lines: FlowLine[]): string[] {
  const sinks = [...reach(graph.entries, lines, new Set())].filter(
    (id) => !graph.entries.includes(id) && !lines.some((l) => l.source === id),
  );
  const returns = graph.entries.filter((entry) => {
    const reached = reach([entry], lines, new Set());
    return reached.has(entry) && !sinks.some((id) => reached.has(id));
  });
  return [...sinks, ...returns];
}

export interface FlowAnalysis {
  /** 入口から終点までの経路の数。0 なら線から判断できない。 */
  paths: number;
  impacts: Map<string, StopImpact>;
}
export function flowStopImpacts(graph: FlowGraph, candidates: Iterable<string>): FlowAnalysis {
  const lines = movingLines(graph);
  const targets = originalEnds(graph, lines);
  const impacts = new Map<string, StopImpact>();
  if (!targets.length) return { paths: 0, impacts };
  for (const id of candidates) {
    if (graph.entries.includes(id)) continue;
    const reached = reach(graph.entries, lines, new Set([id]));
    const lost = targets.filter((t) => !reached.has(t)).length;
    if (lost === targets.length) impacts.set(id, 'stop');
    else if (lost) impacts.set(id, 'partial');
  }
  return { paths: targets.length, impacts };
}

/** 書いた順の手順の列。分岐があれば、結果ごとに 1 本の列にする。 */
export interface StepFlows {
  /** 流れが始まる部品。入口ごとに 1 つの流れとして判定する。 */
  entries: string[];
  routes: FlowLine[][];
}
export interface FlowImpact {
  impact: StopImpact;
  /** その影響が出る流れの入口。 */
  flows: string[];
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
 * 止めた部品に触れる手順は通れない。
 */
function stepPaths(
  route: FlowLine[],
  entry: string,
  removed?: string,
): { ends: Set<string>; steps: number[] } {
  const next = stepTransitions(route, entry);
  const usable = (i: number) => route[i].source !== removed && route[i].target !== removed;
  const forward = new Set<number>();
  const queue = [...next.keys()].filter((i) => route[i].source === entry && usable(i));
  for (const i of queue) forward.add(i);
  while (queue.length)
    for (const m of next.get(queue.shift()!)!)
      if (usable(m) && !forward.has(m)) {
        forward.add(m);
        queue.push(m);
      }
  const end = (i: number) =>
    route[i].target === entry || !route.some((l) => l.source === route[i].target);
  // 次の手順はいつも後に書かれているので、後ろから 1 度たどれば終点へ続く手順が決まる。
  const onPath = new Set<number>();
  for (const i of [...forward].sort((x, y) => y - x))
    if (end(i) || next.get(i)!.some((m) => onPath.has(m))) onPath.add(i);
  return {
    ends: new Set([...forward].filter(end).map((i) => route[i].target)),
    steps: [...onPath].sort((x, y) => x - y),
  };
}
/**
 * 流れ（入口）ごとに、部品を止めると、その流れのどの終点にも届かなくなれば全体停止、
 * 届かなくなる終点が一部だけなら一部停止とする。分岐の結果ごとの終点は別に数える。
 * 部品が複数の流れに出るときは重いほうの影響と、その影響が出る流れを返す。
 * 終点までたどれない入口は消さずに unreached に返す。
 */
export function stepFlowImpacts(input: StepFlows): {
  flows: string[];
  unreached: string[];
  impacts: Map<string, FlowImpact>;
} {
  const flows: string[] = [];
  const unreached: string[] = [];
  const impacts = new Map<string, FlowImpact>();
  // 自分への手順はどこへも進まず、入口への帰着にもしない。
  const routes = input.routes.map((route) => route.filter((l) => l.source !== l.target));
  const ends = (entry: string, removed?: string) =>
    routes.flatMap((route, r) =>
      [...stepPaths(route, entry, removed).ends].map((id) => `${r}:${id}`),
    );
  for (const entry of input.entries) {
    const all = ends(entry);
    if (!all.length) {
      unreached.push(entry);
      continue;
    }
    flows.push(entry);
    const parts = new Set(
      routes.flatMap((route) =>
        stepPaths(route, entry).steps.flatMap((i) => [route[i].source, route[i].target]),
      ),
    );
    for (const id of parts) {
      if (input.entries.includes(id)) continue;
      const left = new Set(ends(entry, id));
      const lost = all.filter((e) => !left.has(e)).length;
      if (!lost) continue;
      const impact: StopImpact = lost === all.length ? 'stop' : 'partial';
      const known = impacts.get(id);
      if (!known || (known.impact === 'partial' && impact === 'stop'))
        impacts.set(id, { impact, flows: [entry] });
      else if (known.impact === impact) known.flows.push(entry);
    }
  }
  return { flows, unreached, impacts };
}

export interface FlowFailure {
  /** undefined は、入口から終点までの線がなく判断できないことを示す。 */
  outcome?: FlowOutcome;
  paths: number;
  lostPaths: number;
  /** 止まった部品に触れる線。 */
  blocked: Set<string>;
  /** 止まった後も入口から終点まで通れる線。 */
  remaining: Set<string>;
}
export function flowFailure(graph: FlowGraph, failed: Set<string>): FlowFailure {
  const lines = movingLines(graph);
  const targets = originalEnds(graph, lines);
  const blocked = new Set(
    graph.lines.filter((l) => failed.has(l.source) || failed.has(l.target)).map((l) => l.id),
  );
  const reached = reach(graph.entries, lines, failed);
  const alive = targets.filter((t) => reached.has(t));
  // 届く終点から逆にたどれる線だけを、残る経路として強調する。
  const from = new Set([...graph.entries.filter((e) => !failed.has(e)), ...reached]);
  const back = new Set(alive);
  for (let size = -1; size !== back.size;) {
    size = back.size;
    for (const l of lines)
      if (back.has(l.target) && from.has(l.source) && !failed.has(l.source)) back.add(l.source);
  }
  const remaining = new Set(
    lines
      .filter((l) => !blocked.has(l.id) && from.has(l.source) && back.has(l.target))
      .map((l) => l.id),
  );
  const lostPaths = targets.length - alive.length;
  return {
    ...(targets.length
      ? { outcome: lostPaths === targets.length ? 'stop' : lostPaths ? 'degraded' : 'ok' }
      : {}),
    paths: targets.length,
    lostPaths,
    blocked,
    remaining,
  };
}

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
