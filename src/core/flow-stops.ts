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
