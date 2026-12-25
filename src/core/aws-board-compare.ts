import {
  boardAZs,
  boardGroups,
  boardIssues,
  boardNodes,
  boardRegions,
  boardRows,
  boardStates,
  type AWSBoard,
  type BoardIssue,
  type BoardNode,
} from './aws-board.js';
import {
  boardFailure,
  boardRemainingAZs,
  boardSinglePoints,
  type BoardFailure,
} from './aws-board-failure.js';
import { flowOutcomeLabels, splitReadingNote, type FlowOutcome } from './flow-stops.js';
import {
  boardUnread,
  domesticCheck,
  issueComponents,
  outsideServicesCheck,
  type CheckResult,
} from './inspection.js';
import type { Resource } from './model.js';
import {
  absentAfter,
  absentBefore,
  labelWithId,
  pointItem,
  stable,
  type CompareChange,
  type CompareItem,
  type Comparison,
  type MarkedParts,
} from './comparison.js';

/** リージョンは ID が違っても、主・復旧先の位置で対応させる。 */
const regionKey = (board: AWSBoard, id: string | undefined) =>
  `region#${boardRegions(board).findIndex((r) => r.id === id)}`;
const partKey = (node: BoardNode) => `${node.id}/${node.kind}`;
const azText = (node: BoardNode) =>
  node.az === 'both' ? 'a/c' : node.az === 'all' ? 'a/b/c' : [...node.az].join('/');
interface Entry {
  type: CompareChange['type'];
  id: string;
  label: string;
  /** 親の枠の追加・削除だけで分かる枠。片方にしかなくても、別の違いとして数えない。 */
  implied?: true;
  /** 部品そのものか、線の両端の部品。枠と SG では付けない。 */
  components?: string[];
  /** 見出しと値。値が違うものだけを変更として示す。 */
  fields: Map<string, string>;
}
const attributeFields = (attributes: Resource['attributes'], skip: string[]) =>
  Object.entries(attributes)
    .filter(([key]) => !skip.includes(key))
    .map(([key, value]): [string, string] => [
      `属性 ${key}`,
      typeof value === 'string' ? value : JSON.stringify(value),
    ]);
/** 図の要素を、2 つの図で同じものを指す鍵に並べ直す。後から足した区画の ID は連番なので使わない。 */
function boardEntries(board: AWSBoard): Map<string, Entry> {
  const entries = new Map<string, Entry>();
  const nodes = boardNodes(board);
  const resources = board.diagram.resources;
  const name = (id: string) => labelWithId(nodes, id);
  const groups = boardGroups(board);
  for (const region of boardRegions(board)) {
    const key = regionKey(board, region.id);
    entries.set(key, {
      type: 'frame',
      id: region.id,
      label: region.label,
      fields: new Map([
        ['名前', region.label],
        ['AZ', boardAZs(board, region.id).join('/')],
        ...attributeFields(region.attributes, []),
      ]),
    });
    const vpc = resources.find((r) => r.type === 'vpc' && r.parentId === region.id)!;
    entries.set(`${key}/vpc`, {
      type: 'frame',
      id: vpc.id,
      label: vpc.label,
      implied: true,
      fields: new Map([['名前', vpc.label], ...attributeFields(vpc.attributes, [])]),
    });
    for (const subnet of resources.filter((r) => r.type === 'subnet' && r.parentId === vpc.id))
      entries.set(`${key}/${String(subnet.attributes.role)}/${String(subnet.attributes.az)}`, {
        type: 'frame',
        id: subnet.id,
        label: subnet.label,
        implied: true,
        fields: new Map([
          ['名前', subnet.label],
          ...attributeFields(subnet.attributes, ['az', 'role']),
        ]),
      });
  }
  for (const group of groups)
    entries.set(`sg/${group.id}`, {
      type: 'group',
      id: group.id,
      label: group.label,
      // 所属先は部品の側で比べる。
      fields: new Map([['名前', group.label], ...attributeFields(group.attributes, ['members'])]),
    });
  for (const node of nodes) {
    const attributes = resources.find((r) => r.id === node.id)!.attributes;
    entries.set(`part/${partKey(node)}`, {
      type: 'part',
      id: node.id,
      components: [node.id],
      label: name(node.id),
      fields: new Map([
        ['名前', node.label],
        ...(node.zone === 'external'
          ? []
          : ([['リージョン', regionKey(board, node.region)]] as [string, string][])),
        ...(node.zone in boardRows
          ? ([
              ['サブネットの用途', boardRows[node.zone as keyof typeof boardRows]],
              ['所属 AZ', azText(node)],
            ] as [string, string][])
          : []),
        ['状態', node.state ? boardStates[node.state] : ''],
        // 同じ名前の SG を区別できるよう ID で比べ、名前は表示のときに付ける。
        ['SG', [...node.groups].sort().join(' ')],
        ...attributeFields(attributes, [
          'subnets',
          'securityGroups',
          ...(node.state ? ['role'] : []),
        ]),
      ]),
    });
  }
  for (const edge of board.diagram.connections)
    entries.set(`line/${edge.source}/${edge.target}`, {
      type: 'line',
      id: edge.id,
      components: [...new Set([edge.source, edge.target])],
      label: `${name(edge.source)} → ${name(edge.target)}`,
      fields: new Map([['種類', edge.kind], ...attributeFields(edge.attributes, [])]),
    });
  return entries;
}
function boardChanges(before: AWSBoard, after: AWSBoard): CompareChange[] {
  const [old, next] = [boardEntries(before), boardEntries(after)];
  const shown = (board: AWSBoard, field: string, value: string) => {
    if (!value) return '（なし）';
    if (field === 'リージョン') return boardRegions(board)[Number(value.split('#')[1])].label;
    if (field === 'SG')
      return value
        .split(' ')
        .map((id) => labelWithId(boardGroups(board), id))
        .join('、');
    return value;
  };
  const changes: CompareChange[] = [];
  for (const key of new Set([...old.keys(), ...next.keys()])) {
    const [a, b] = [old.get(key), next.get(key)];
    if (a && b) {
      const details = [...new Set([...a.fields.keys(), ...b.fields.keys()])].flatMap((field) => {
        const [x, y] = [a.fields.get(field) ?? '', b.fields.get(field) ?? ''];
        return x === y ? [] : [`${field} ${shown(before, field, x)} → ${shown(after, field, y)}`];
      });
      if (details.length)
        changes.push({
          type: b.type,
          before: a.id,
          after: b.id,
          label: b.label,
          change: 'modify',
          details,
          ...(b.components ? { components: b.components } : {}),
        });
    } else {
      const entry = (a ?? b)!;
      if (entry.implied) continue;
      changes.push({
        type: entry.type,
        ...(a ? { before: a.id } : { after: entry.id }),
        label: entry.label,
        change: a ? 'remove' : 'add',
        details: entry.fields.has('所属 AZ') ? [`所属 AZ ${entry.fields.get('所属 AZ')}`] : [],
        ...(entry.components ? { components: entry.components } : {}),
      });
    }
  }
  return changes;
}

const levelRule = (issue: BoardIssue) => /^(level|security)-/.test(issue.rule);
/** 違反を件数だけでなく 1 つずつ対応させ、1 件直して別の 1 件を増やした図を「変わらない」としない。 */
function issueItem(
  before: AWSBoard,
  after: AWSBoard,
  level: boolean,
  inScope: (board: AWSBoard) => boolean,
): CompareItem {
  const read = (board: AWSBoard) => {
    const all = (excepted: boolean) =>
      boardIssues(board, excepted).filter((i) => levelRule(i) === level);
    const active = inScope(board) ? all(false) : [];
    const nodes = boardNodes(board);
    const key = (issue: BoardIssue) => {
      const node = nodes.find((n) => n.id === issue.node);
      const region = boardRegions(board).find(
        (r) => issue.node === r.id || issue.node === `immutable-${r.id}`,
      );
      return `${issue.rule}/${node ? partKey(node) : region ? regionKey(board, region.id) : issue.node}`;
    };
    const excepted = inScope(board)
      ? all(true).filter((i) =>
          board.exceptions.some(
            (e) => e.node === i.node && e.rule === i.rule && e.placement === i.placement,
          ),
        )
      : [];
    return {
      issues: new Map(active.map((i) => [key(i), i])),
      excepted: new Map(excepted.map((i) => [key(i), i])),
      text: inScope(board)
        ? `${active.length} 件${excepted.length ? `（ほかに例外 ${excepted.length} 件）` : ''}`
        : level
          ? '要件がない'
          : '点検しない（フリー）',
    };
  };
  const [a, b] = [read(before), read(after)];
  const item = {
    id: level ? 'level' : 'placement',
    label: level ? '勧めた水準との差' : '配置の違反',
    before: a.text,
    after: b.text,
  };
  if (!inScope(before) || !inScope(after))
    return { ...item, status: 'unknown', notes: ['両方の図を同じ点検で比べられない'] };
  if (
    level &&
    stable(before.requirements!.recommendation) !== stable(after.requirements!.recommendation)
  )
    return { ...item, status: 'unknown', notes: ['要件から勧めた水準が 2 つの図で違う'] };
  const added = [...b.issues].filter(([key]) => !a.issues.has(key));
  const solved = [...a.issues].filter(([key]) => !b.issues.has(key) && !b.excepted.has(key));
  const excepted = [...b.excepted].filter(([key]) => !a.excepted.has(key));
  // 例外は配置や枠と組で効くので、取り消していなくても、部品の移動やリージョンの追加で効かなくなる。
  const cause = (key: string, issue: BoardIssue) => {
    const old = a.excepted.get(key);
    return !old
      ? '増えた違反'
      : old.placement === issue.placement
        ? '例外を取り消した違反'
        : '図が変わり、例外が効かなくなった違反';
  };
  return {
    ...item,
    status: added.length
      ? 'worse'
      : solved.length
        ? 'better'
        : excepted.length
          ? 'excepted'
          : 'same',
    notes: [
      ...added.map(([key, issue]) => `${cause(key, issue)}：${issue.message}`),
      ...excepted.map(([, issue]) => `例外にした違反（図には残っている）：${issue.message}`),
      ...solved.map(([, issue]) => `なくなった違反：${issue.message}`),
    ],
    components: [
      ...new Set([
        ...issueComponents(
          after,
          [...added, ...excepted].map(([, issue]) => issue),
        ),
        ...issueComponents(
          before,
          solved.map(([, issue]) => issue),
        ),
      ]),
    ],
  };
}

function boardPointItem(before: AWSBoard, after: AWSBoard): CompareItem {
  const points = [before, after].map(boardSinglePoints);
  const [a, b] = [before, after].map((board, i): MarkedParts => ({
    parts: new Map(
      boardNodes(board).map((n, _, nodes) => [
        partKey(n),
        { id: n.id, label: labelWithId(nodes, n.id), impact: points[i].marks.get(n.id) },
      ]),
    ),
    unknown: points[i].unknown,
  }));
  const item = pointItem(a, b);
  if (item.status !== 'unknown' && points.some((p) => p.split.size))
    item.notes.push(splitReadingNote);
  return item;
}

const outcomeWeight: Record<FlowOutcome, number> = { ok: 0, degraded: 1, stop: 2 };
type Failures = [BoardFailure | undefined, BoardFailure | undefined];
/** 図にない AZ や部品は undefined で受け、「問題なく続く」とは言わない。 */
function outcomeItem(id: string, label: string, results: Failures): CompareItem {
  const [x, y] = results;
  const missing = [absentBefore, absentAfter];
  const texts = results.map((r, i) =>
    r ? (r.outcome ? flowOutcomeLabels[r.outcome] : '判断できない') : missing[i],
  );
  const unknown = results.some((r) => r && !r.outcome);
  const step = x?.outcome && y?.outcome ? outcomeWeight[y.outcome] - outcomeWeight[x.outcome] : 0;
  return {
    id,
    label: `${label} が止まったら`,
    before: texts[0],
    after: texts[1],
    status: unknown
      ? 'unknown'
      : !x || !y
        ? 'only'
        : step > 0
          ? 'worse'
          : step < 0
            ? 'better'
            : 'same',
    notes: [
      ...(unknown ? ['利用者から終点までの線が図にない'] : []),
      ...(x?.split || y?.split ? [splitReadingNote] : []),
    ],
  };
}
export interface CompareScenario {
  /** 止める区画か部品の名前。 */
  label: string;
  item: CompareItem;
  type: 'zone' | 'part';
  before?: BoardFailure;
  after?: BoardFailure;
}
/** 2 つの図に同時に当てる障害。部品と区画の対応は、図の違いと同じ鍵で決める。 */
export function compareScenarios(before: AWSBoard, after: AWSBoard): CompareScenario[] {
  const boards = [before, after];
  const count = Math.max(...boards.map((b) => boardRegions(b).length));
  const found: CompareScenario[] = [];
  const add = (
    type: CompareScenario['type'],
    id: string,
    label: string,
    targets: (string | undefined)[],
  ) => {
    const [x, y] = targets.map((t, i) =>
      t === undefined ? undefined : boardFailure(boards[i], t),
    );
    found.push({ label, item: outcomeItem(id, label, [x, y]), type, before: x, after: y });
  };
  for (let index = 0; index < count; index++) {
    const regions = boards.map((b) => boardRegions(b).at(index));
    const name = (regions[1] ?? regions[0])!.label;
    for (const az of ['a', 'b', 'c'] as const) {
      const targets = regions.map((r, i) =>
        r && (boardAZs(boards[i], r.id) as string[]).includes(az) ? `az:${az}:${r.id}` : undefined,
      );
      if (targets.some((t) => t !== undefined))
        add('zone', `az:${index}:${az}`, `AZ ${az}${count > 1 ? `（${name}）` : ''}`, targets);
    }
    if (count > 1)
      add(
        'zone',
        `region:${index}`,
        `${name} 全体`,
        regions.map((r) => r && `region:${r.id}`),
      );
  }
  const parts = boards.map((b) => {
    const nodes = boardNodes(b);
    return new Map(
      nodes
        .filter((n) => n.kind !== 'user')
        .map((n) => [partKey(n), { id: n.id, label: labelWithId(nodes, n.id) }]),
    );
  });
  for (const key of new Set([...parts[1].keys(), ...parts[0].keys()])) {
    const targets = parts.map((p) => p.get(key));
    add(
      'part',
      `part:${key}`,
      (targets[1] ?? targets[0])!.label,
      targets.map((t) => t && `node:${t.id}`),
    );
  }
  return found;
}
/** AZ が止まった後に残る AZ の数。どちらの流れも AZ を通らなければ項目にしない。 */
function remainingItem(boards: AWSBoard[], scenario: CompareScenario): CompareItem[] {
  const { item, before, after } = scenario;
  const failures = [before, after];
  const zone = (before ?? after)!.zones[0];
  if (!zone?.az || item.status === 'unknown') return [];
  const [r, s] = failures.map(
    (f, i) => f && boardRemainingAZs(boards[i], f.zones[0].region, f.zones[0].az!),
  );
  if (!r && !s) return [];
  return [
    {
      id: `${item.id}:remaining`,
      label: `${scenario.label} が止まった後に残る AZ`,
      before: remainingText(r, before ? undefined : absentBefore),
      after: remainingText(s, after ? undefined : absentAfter),
      status:
        !before || !after
          ? 'only'
          : !r || !s
            ? 'unknown'
            : s.length < r.length
              ? 'worse'
              : s.length > r.length
                ? 'better'
                : 'same',
      notes:
        before && after && (!r || !s)
          ? ['片方の図の流れが AZ に置いた部品を通らないため、数を比べられない']
          : [],
    },
  ];
}
function scenarioItems(before: AWSBoard, after: AWSBoard): CompareItem[] {
  return compareScenarios(before, after)
    .filter((s) => s.type === 'zone')
    .flatMap((s) => [s.item, ...remainingItem([before, after], s)]);
}
const remainingText = (azs: string[] | undefined, absent?: string) =>
  absent ??
  (!azs ? '流れが AZ を通らない' : azs.length ? `${azs.length} つ（${azs.join('・')}）` : 'なし');

/** 点検で判断できない項目は、2 つの図で同じでも「変わらない」とは言わない。 */
function unknownItems(before: AWSBoard, after: AWSBoard): CompareItem[] {
  const boards = [before, after];
  const item = (
    checks: (CheckResult | undefined)[],
    absent: (board: AWSBoard) => string,
  ): CompareItem[] => {
    const found = checks[1] ?? checks[0];
    if (!found) return [];
    const [x, y] = checks.map((c, i) => (c ? '判断できない' : absent(boards[i])));
    return [
      {
        id: found.id,
        label: found.label,
        status: 'unknown',
        before: x,
        after: y,
        notes: checks.flatMap((c, i) => (c ? [`${i ? '修正後' : '修正前'}：${c.note}`] : [])),
        components: [...new Set(checks.flatMap((c) => c?.components ?? []))],
      },
    ];
  };
  const points = boards.map(boardSinglePoints);
  return [
    ...item(
      boards.map((b, i) => outsideServicesCheck(b, points[i])),
      (b) => (points[boards.indexOf(b)].unknown ? '経路が未定' : '経路上にない'),
    ),
    ...item(boards.map(domesticCheck), (b) => (b.requirements ? '決まりはない' : '要件がない')),
  ];
}

/** 2 つの図の違いを計算する。図は書き換えず、値も補わない。 */
export function compareAWSBoards(before: AWSBoard, after: AWSBoard): Comparison {
  const mode = (board: AWSBoard) =>
    `${board.mode === 'wa' ? 'Well-Architected' : 'フリー'}${board.requirements ? '（要件あり）' : ''}`;
  const modes = [mode(before), mode(after)];
  return {
    unread: boardUnread,
    scope: `比べた範囲：AWS 構成図・${modes[0] === modes[1] ? modes[0] : `修正前 ${modes[0]}・修正後 ${modes[1]}`}／部品・線・枠・SG の違い、違反、1 か所で止まる部品、AZ とリージョンの障害／読まなかったもの：${boardUnread.join('、')}`,
    items: [
      issueItem(before, after, false, (b) => b.mode === 'wa'),
      ...(before.requirements || after.requirements
        ? [issueItem(before, after, true, (b) => !!b.requirements)]
        : []),
      boardPointItem(before, after),
      ...unknownItems(before, after),
      ...scenarioItems(before, after),
    ],
    changes: boardChanges(before, after),
  };
}
