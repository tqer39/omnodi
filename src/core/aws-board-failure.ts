import {
  boardAZs,
  boardNodes,
  boardRegions,
  boardRows,
  type AWSBoard,
  type BoardAZ,
  type BoardNode,
} from './aws-board.js';
import {
  flowFailure,
  flowStopImpacts,
  type FlowFailure,
  type FlowGraph,
  type StopImpact,
} from './flow-stops.js';

const azList = (az: BoardAZ): string[] =>
  az === 'both' ? ['a', 'c'] : az === 'all' ? ['a', 'b', 'c'] : [...az];
const inVPC = (n: BoardNode) => n.zone in boardRows;

/** 利用者から始まる処理の線だけを使う。複製の線は復旧の意図なので経路に数えない。 */
export function boardFlowGraph(board: AWSBoard): FlowGraph {
  return {
    entries: boardNodes(board)
      .filter((n) => n.kind === 'user')
      .map((n) => n.id),
    lines: board.diagram.connections
      .filter((e) => e.attributes.purpose !== 'replication')
      .map((e) => ({ id: e.id, source: e.source, target: e.target })),
  };
}

export interface BoardSinglePoints {
  marks: Map<string, StopImpact>;
  /** 距離が同じ往復の読み方で結果が分かれ、重いほうの印にした部品。 */
  split: Set<string>;
  /** 判断できないときの理由。 */
  unknown?: string;
  /** 経路上にあるが、AZ の配置が図にないため数えなかった VPC の外のサービス。 */
  outside: string[];
}
/**
 * 1 つの AZ にだけある VPC 内の部品を「1 か所」とみなし、線から止まる範囲を数える。
 * 複数の AZ にまたがる部品は、図の上では AZ ごとに冗長化された 1 枚として扱う。
 */
export function boardSinglePoints(board: AWSBoard): BoardSinglePoints {
  const nodes = boardNodes(board);
  const graph = boardFlowGraph(board);
  if (!graph.entries.length)
    return {
      marks: new Map(),
      split: new Set(),
      unknown: '利用者が図にないため、経路の入口が未定です',
      outside: [],
    };
  const analysis = flowStopImpacts(
    graph,
    nodes.filter((n) => inVPC(n) && azList(n.az).length === 1).map((n) => n.id),
  );
  if (!analysis.judged)
    return {
      marks: new Map(),
      split: new Set(),
      unknown: '利用者から先へつながる線がないため、経路が未定です',
      outside: [],
    };
  const used = flowFailure(graph, new Set()).remaining;
  const onPath = new Set(
    graph.lines.filter((l) => used.has(l.id)).flatMap((l) => [l.source, l.target]),
  );
  return {
    marks: analysis.impacts,
    split: analysis.split,
    outside: nodes.filter((n) => n.zone === 'service' && onPath.has(n.id)).map((n) => n.id),
  };
}

export interface BoardScenario {
  id: string;
  label: string;
  /** 要件の「耐えたい障害」の答えと一致する筋書き。 */
  required: boolean;
}
export function boardScenarios(board: AWSBoard): BoardScenario[] {
  const failure = board.requirements?.answers.failure ?? 0;
  const regions = boardRegions(board);
  const many = regions.length > 1;
  return [
    ...regions.flatMap((region, i) =>
      boardAZs(board, region.id).map((az) => ({
        id: `az:${az}:${region.id}`,
        label: `AZ ${az}${many ? `（${region.label}）` : ''} が止まる`,
        required: failure === 1 && i === 0,
      })),
    ),
    ...(many
      ? regions.map((region, i) => ({
          id: `region:${region.id}`,
          label: `${region.label} 全体が止まる`,
          required: failure === 2 && i === 0,
        }))
      : []),
    ...boardNodes(board)
      .filter((n) => n.kind !== 'user')
      .map((n) => ({ id: `node:${n.id}`, label: `${n.label} が止まる`, required: false })),
  ];
}

export interface BoardFailure extends FlowFailure {
  failed: Set<string>;
  /** 止まった AZ の分を失い、残りの AZ で続く部品。 */
  reduced: Set<string>;
  /** 止まった区画（AZ の列やリージョン）。 */
  zones: { region: string; az?: string }[];
}
export function boardFailure(board: AWSBoard, scenario: string): BoardFailure {
  // ID には ':' を含められるため、種類と AZ だけを先頭から切り出す。
  const type = scenario.slice(0, scenario.indexOf(':'));
  const rest = scenario.slice(type.length + 1);
  const [first, second] = type === 'az' ? [rest.slice(2), rest[0]] : [rest, ''];
  const nodes = boardNodes(board);
  const failed = new Set<string>(),
    reduced = new Set<string>();
  const zones: BoardFailure['zones'] = [];
  if (type === 'az' && boardRegions(board).some((r) => r.id === first)) {
    zones.push({ region: first, az: second });
    for (const n of nodes.filter((n) => n.region === first && inVPC(n))) {
      const azs = azList(n.az);
      if (!azs.includes(second)) continue;
      (azs.length === 1 ? failed : reduced).add(n.id);
    }
  } else if (type === 'region' && boardRegions(board).some((r) => r.id === first)) {
    zones.push({ region: first });
    for (const n of nodes.filter((n) => n.region === first && n.kind !== 'user')) failed.add(n.id);
  } else if (type === 'node' && nodes.some((n) => n.id === first)) failed.add(first);
  else throw new Error('止める区画か部品を選んでください。');
  return { ...flowFailure(boardFlowGraph(board), failed), failed, reduced, zones };
}

/**
 * AZ が止まった後に残る AZ。所属 AZ と線だけから数え、処理能力や切り替えの成否は読まない。
 * 残りのうち 1 つの AZ だけになっても、その AZ が止まった直後と同じ流れが続くものを数える。
 * 枠だけがあって部品を広げていない AZ や、一部の部品だけがある AZ は、残る AZ に数えない。
 * 流れがその区画の AZ を通らないか、線から判断できないときは undefined。
 */
export function boardRemainingAZs(
  board: AWSBoard,
  region: string,
  down: string,
): string[] | undefined {
  const graph = boardFlowGraph(board);
  const placed = boardNodes(board).filter((n) => n.region === region && inVPC(n));
  const passes = ({ remaining }: FlowFailure) =>
    graph.lines.some(
      (l) => remaining.has(l.id) && placed.some((n) => n.id === l.source || n.id === l.target),
    );
  if (!passes(flowFailure(graph, new Set()))) return undefined;
  const others = boardAZs(board, region).filter((az) => az !== down);
  const withOnly = (alive: string[]) =>
    flowFailure(
      graph,
      new Set(
        placed.filter((n) => !azList(n.az).some((az) => alive.includes(az))).map((n) => n.id),
      ),
    );
  const after = withOnly(others);
  if (after.outcome === 'stop') return [];
  return others.filter((az) => {
    const alone = withOnly([az]);
    // VPC の外を通る流れだけが続く図で、部品のない AZ を数えない。
    return (
      passes(alone) &&
      alone.outcome === after.outcome &&
      alone.paths === after.paths &&
      alone.lostPaths === after.lostPaths
    );
  });
}
