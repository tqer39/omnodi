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
import { boardFailure, boardRemainingAZs, boardSinglePoints } from './aws-board-failure.js';
import {
  flowOutcomeLabels,
  splitReadingNote,
  stopImpactLabels,
  type FlowOutcome,
  type StopImpact,
} from './flow-stops.js';
import {
  boardUnread,
  domesticCheck,
  outsideServicesCheck,
  type CheckResult,
} from './inspection.js';
import type { Resource } from './model.js';

/** only は片方の図にしかない項目。良し悪しを比べられないので、終了コードに数えない。 */
export type CompareStatus = 'worse' | 'unknown' | 'better' | 'excepted' | 'same' | 'only';
export const compareStatusLabels: Record<CompareStatus, string> = {
  worse: '悪くなった',
  unknown: '判断できない',
  better: '良くなった',
  // 図は直っていないので、良くなったとは分ける。
  excepted: '例外にした',
  same: '変わらない',
  only: '片方の図だけ',
};
export interface CompareItem {
  id: string;
  label: string;
  status: CompareStatus;
  before: string;
  after: string;
  /** 増えた・減ったものの名前や、判断できない理由。 */
  notes: string[];
}
export interface BoardChange {
  type: 'part' | 'line' | 'frame' | 'group';
  /** 図の強調に使う ID。片方にしかなければ、もう片方は undefined。 */
  before?: string;
  after?: string;
  label: string;
  change: 'add' | 'remove' | 'modify';
  details: string[];
}
export interface BoardComparison {
  scope: string;
  items: CompareItem[];
  changes: BoardChange[];
}

const absentBefore = '修正前の図にない';
const absentAfter = '修正後の図にない';
const changeLabels = { add: '追加', remove: '削除', modify: '変更' } as const;
const typeLabels = { part: '部品', line: '線', frame: '枠', group: 'SG' } as const;

/** リージョンは ID が違っても、主・復旧先の位置で対応させる。 */
const regionKey = (board: AWSBoard, id: string | undefined) =>
  `region#${boardRegions(board).findIndex((r) => r.id === id)}`;
const partKey = (node: BoardNode) => `${node.id}/${node.kind}`;
const azText = (node: BoardNode) =>
  node.az === 'both' ? 'a/c' : node.az === 'all' ? 'a/b/c' : [...node.az].join('/');
/** 手で直した JSON でも、項目の書いた順の違いは違いに数えない。 */
const stable = (value: unknown) =>
  JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );

/** 同じ名前のものがあれば、ID を添えて区別する。 */
const labelWithId = (items: { id: string; label: string }[], id: string) => {
  const label = items.find((n) => n.id === id)!.label;
  return items.filter((n) => n.label === label).length > 1 ? `${label}（${id}）` : label;
};

interface Entry {
  type: BoardChange['type'];
  id: string;
  label: string;
  /** 親の枠の追加・削除だけで分かる枠。片方にしかなくても、別の違いとして数えない。 */
  implied?: true;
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
      label: `${name(edge.source)} → ${name(edge.target)}`,
      fields: new Map([['種類', edge.kind], ...attributeFields(edge.attributes, [])]),
    });
  return entries;
}
function boardChanges(before: AWSBoard, after: AWSBoard): BoardChange[] {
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
  const changes: BoardChange[] = [];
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
      issues: new Map(active.map((i) => [key(i), i.message])),
      excepted: new Map(excepted.map((i) => [key(i), i.message])),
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
      ...added.map(
        ([key, message]) =>
          `${a.excepted.has(key) ? '例外を取り消した違反' : '増えた違反'}：${message}`,
      ),
      ...excepted.map(([, message]) => `例外にした違反（図には残っている）：${message}`),
      ...solved.map(([, message]) => `なくなった違反：${message}`),
    ],
  };
}

const impactWeight = (impact: StopImpact | undefined) =>
  impact === 'stop' ? 2 : impact === 'partial' ? 1 : 0;
function pointItem(before: AWSBoard, after: AWSBoard): CompareItem {
  const read = (board: AWSBoard) => {
    const points = boardSinglePoints(board);
    const count = (impact: StopImpact) =>
      [...points.marks.values()].filter((v) => v === impact).length;
    return {
      points,
      marks: new Map(
        boardNodes(board).map((n, _, nodes) => [
          partKey(n),
          { label: labelWithId(nodes, n.id), impact: points.marks.get(n.id) },
        ]),
      ),
      text: points.unknown
        ? '判断できない'
        : `${stopImpactLabels.stop.mark} ${count('stop')} 件・${stopImpactLabels.partial.mark} ${count('partial')} 件`,
    };
  };
  const [a, b] = [read(before), read(after)];
  const item = { id: 'single-point', label: '1 か所で止まる部品', before: a.text, after: b.text };
  const unknown = [
    ...(a.points.unknown ? [`修正前：${a.points.unknown}`] : []),
    ...(b.points.unknown ? [`修正後：${b.points.unknown}`] : []),
  ];
  if (unknown.length) return { ...item, status: 'unknown', notes: unknown };
  const text = (impact: StopImpact | undefined) =>
    impact ? `${stopImpactLabels[impact].mark}${stopImpactLabels[impact].text}` : '印なし';
  let worse = false,
    better = false;
  const notes = [...new Set([...a.marks.keys(), ...b.marks.keys()])].flatMap((key) => {
    const [x, y] = [a.marks.get(key), b.marks.get(key)];
    const step = impactWeight(y?.impact) - impactWeight(x?.impact);
    if (!step) return [];
    if (step > 0) worse = true;
    else better = true;
    return [
      `${(y ?? x)!.label}：${x ? text(x.impact) : absentBefore} → ${y ? text(y.impact) : absentAfter}`,
    ];
  });
  if (a.points.split.size || b.points.split.size) notes.push(splitReadingNote);
  return { ...item, status: worse ? 'worse' : better ? 'better' : 'same', notes };
}

const outcomeWeight: Record<FlowOutcome, number> = { ok: 0, degraded: 1, stop: 2 };
function scenarioItems(before: AWSBoard, after: AWSBoard): CompareItem[] {
  const boards = [before, after];
  const count = Math.max(...boards.map((b) => boardRegions(b).length));
  const items: CompareItem[] = [];
  for (let index = 0; index < count; index++) {
    const regions = boards.map((b) => boardRegions(b).at(index));
    const suffix = count > 1 ? `（${(regions[1] ?? regions[0])!.label}）` : '';
    const add = (id: string, label: string, scenario: (region: string) => string, az?: string) => {
      const present = boards.map((board, i) => {
        const region = regions[i];
        return region && (!az || boardAZs(board, region.id).some((a) => a === az))
          ? { board, region: region.id }
          : undefined;
      });
      const results = present.map((p) => p && boardFailure(p.board, scenario(p.region)));
      const [x, y] = results;
      const missing = [absentBefore, absentAfter];
      const texts = results.map((r, i) =>
        r ? (r.outcome ? flowOutcomeLabels[r.outcome] : '判断できない') : missing[i],
      );
      const unknown = results.some((r) => r && !r.outcome);
      const step =
        x?.outcome && y?.outcome ? outcomeWeight[y.outcome] - outcomeWeight[x.outcome] : 0;
      items.push({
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
      });
      if (!az || unknown) return;
      const rest = present.map((p) => p && boardRemainingAZs(p.board, p.region, az));
      if (!rest[0] && !rest[1]) return;
      const [r, s] = rest;
      items.push({
        id: `${id}:remaining`,
        label: `${label} が止まった後に残る AZ`,
        before: remainingText(r, present[0] ? undefined : absentBefore),
        after: remainingText(s, present[1] ? undefined : absentAfter),
        status:
          !present[0] || !present[1]
            ? 'only'
            : !r || !s
              ? 'unknown'
              : s.length < r.length
                ? 'worse'
                : s.length > r.length
                  ? 'better'
                  : 'same',
        notes:
          present[0] && present[1] && (!r || !s)
            ? ['片方の図の流れが AZ に置いた部品を通らないため、数を比べられない']
            : [],
      });
    };
    for (const az of ['a', 'b', 'c'])
      if (boards.some((b, i) => regions[i] && boardAZs(b, regions[i].id).some((a) => a === az)))
        add(`az:${index}:${az}`, `AZ ${az}${suffix}`, (region) => `az:${az}:${region}`, az);
    if (count > 1)
      add(
        `region:${index}`,
        `${(regions[1] ?? regions[0])!.label} 全体`,
        (region) => `region:${region}`,
      );
  }
  return items;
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
export function compareAWSBoards(before: AWSBoard, after: AWSBoard): BoardComparison {
  const mode = (board: AWSBoard) =>
    `${board.mode === 'wa' ? 'Well-Architected' : 'フリー'}${board.requirements ? '（要件あり）' : ''}`;
  const modes = [mode(before), mode(after)];
  return {
    scope: `比べた範囲：AWS 構成図・${modes[0] === modes[1] ? modes[0] : `修正前 ${modes[0]}・修正後 ${modes[1]}`}／部品・線・枠・SG の違い、違反、1 か所で止まる部品、AZ とリージョンの障害／読まなかったもの：${boardUnread.join('、')}`,
    items: [
      issueItem(before, after, false, (b) => b.mode === 'wa'),
      ...(before.requirements || after.requirements
        ? [issueItem(before, after, true, (b) => !!b.requirements)]
        : []),
      pointItem(before, after),
      ...unknownItems(before, after),
      ...scenarioItems(before, after),
    ],
    changes: boardChanges(before, after),
  };
}
/** inspect と数字の意味をそろえる。悪くなった項目があれば、判断できない項目より先に知らせる。 */
export function comparisonExitCode(comparison: BoardComparison): 0 | 2 | 3 {
  const has = (status: CompareStatus) => comparison.items.some((i) => i.status === status);
  return has('worse') ? 2 : has('unknown') ? 3 : 0;
}
export function comparisonLines(comparison: BoardComparison): string[] {
  const { items, changes } = comparison;
  const count = (status: CompareStatus) => items.filter((i) => i.status === status).length;
  return [
    comparison.scope,
    (['worse', 'unknown', 'better', 'excepted', 'same', 'only'] as const)
      .map((status) => `${compareStatusLabels[status]} ${count(status)} 項目`)
      .join('・'),
    ...items.flatMap((i) => [
      `${compareStatusLabels[i.status]}：${i.label}：${i.before} → ${i.after}`,
      ...i.notes.map((note) => `  ${note}`),
    ]),
    changes.length ? `図の違い ${changes.length} 件` : '図の違いはありません',
    ...changes.map(
      (c) =>
        `  ${changeLabels[c.change]}：${typeLabels[c.type]} ${c.label}${c.details.length ? `（${c.details.join('、')}）` : ''}`,
    ),
  ];
}
