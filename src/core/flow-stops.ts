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

/**
 * 戻りの線（応答や最初への戻り）を外し、入口から先へ進む線だけを残す。
 * 戻りとみなすのは、受け手から送り手へ戻れる輪の中で、入口からの最短の段数が減る線だけにする。
 * 近道と長い経路が同じ終点へ合流する図で、長い経路の最後の線を外さないため。
 * 段数は書き順によらないため、線の書き順で結果は変わらない。
 */
function forwardLines(graph: FlowGraph): FlowLine[] {
  const depth = new Map(graph.entries.map((id) => [id, 0]));
  const queue = [...graph.entries];
  while (queue.length) {
    const id = queue.shift()!;
    for (const line of graph.lines)
      if (line.source === id && !depth.has(line.target)) {
        depth.set(line.target, depth.get(id)! + 1);
        queue.push(line.target);
      }
  }
  return graph.lines.filter(
    (l) =>
      l.source !== l.target &&
      depth.has(l.source) &&
      !(
        depth.get(l.target)! < depth.get(l.source)! &&
        reach([l.target], graph.lines, new Set()).has(l.source)
      ),
  );
}
function reach(entries: string[], lines: FlowLine[], removed: Set<string>): Set<string> {
  const seen = new Set(entries.filter((e) => !removed.has(e)));
  const queue = [...seen];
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
/** 入口から届く終点。終点ごとに 1 本の経路として数える。 */
function ends(graph: FlowGraph, lines: FlowLine[]): string[] {
  const reached = reach(graph.entries, lines, new Set());
  return [...reached].filter(
    (id) => !graph.entries.includes(id) && !lines.some((l) => l.source === id),
  );
}

export interface FlowAnalysis {
  /** 入口から終点までの経路の数。0 なら線から判断できない。 */
  paths: number;
  impacts: Map<string, StopImpact>;
}
export function flowStopImpacts(graph: FlowGraph, candidates: Iterable<string>): FlowAnalysis {
  const lines = forwardLines(graph);
  const targets = ends(graph, lines);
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
  const lines = forwardLines(graph);
  const targets = ends(graph, lines);
  const blocked = new Set(
    graph.lines.filter((l) => failed.has(l.source) || failed.has(l.target)).map((l) => l.id),
  );
  const reached = reach(graph.entries, lines, failed);
  const alive = targets.filter((t) => reached.has(t));
  // 届く終点から逆にたどれる線だけを、残る経路として強調する。
  const back = new Set(alive);
  for (let size = -1; size !== back.size;) {
    size = back.size;
    for (const l of lines)
      if (back.has(l.target) && reached.has(l.source) && !failed.has(l.source)) back.add(l.source);
  }
  const remaining = new Set(
    lines
      .filter((l) => !blocked.has(l.id) && reached.has(l.source) && back.has(l.target))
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
