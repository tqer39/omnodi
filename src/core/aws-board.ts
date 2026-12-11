import type { Diagram, Resource } from './model.js';
import { parseDSL } from './parser.js';
import { serializeDSL } from './serialize.js';

export const boardKinds = {
  user: { label: '利用者', type: 'external.user', zone: 'external' },
  alb: { label: 'ALB', type: 'aws.alb', zone: 'public' },
  ecs: { label: 'ECS', type: 'aws.ecs', zone: 'application' },
  ec2: { label: 'EC2', type: 'aws.ec2', zone: 'application' },
  rds: { label: 'RDS', type: 'aws.rds', zone: 'data' },
  s3: { label: 'S3', type: 'aws.s3', zone: 'service' },
} as const;
export type BoardKind = keyof typeof boardKinds;
export const boardRows = { public: '公開', application: 'アプリ', data: 'データ' } as const;
export type BoardRow = keyof typeof boardRows;
export type BoardZone = BoardRow | 'external' | 'service';
export type BoardAZ = 'a' | 'c' | 'both';
export type BoardRule = 'rds-row' | 'compute-row' | 'alb-row' | 'single-az';
export interface BoardException {
  node: string;
  rule: BoardRule;
  reason: string;
  placement: string;
}
export interface AWSBoard {
  diagram: Diagram;
  mode: 'free' | 'wa';
  exceptions: BoardException[];
}
export interface BoardNode {
  id: string;
  kind: BoardKind;
  label: string;
  zone: BoardZone;
  az: BoardAZ;
  groups: string[];
}
export interface BoardIssue {
  node: string;
  rule: BoardRule;
  message: string;
  fix: string;
  placement: string;
}
export const boardMaxBytes = 2_000_000;
const boardParseLimits = {
  maxResources: 300,
  maxConnections: 200,
  maxViews: 300,
  allowAgreement: false,
};
const bytes = (s: string) => new TextEncoder().encode(s).length;
const resource = (
  id: string,
  type: string,
  label: string,
  parentId?: string,
  attributes: Resource['attributes'] = {},
): Resource => ({ id, type, label, ...(parentId ? { parentId } : {}), attributes });

export function emptyAWSBoard(): AWSBoard {
  return {
    mode: 'wa',
    exceptions: [],
    diagram: {
      version: 1,
      title: 'AWS 構成図',
      connections: [],
      views: [],
      diagnostics: [],
      resources: [
        resource('region', 'region', 'リージョン（未指定）'),
        resource('vpc', 'vpc', 'VPC', 'region'),
        ...Object.keys(boardRows).flatMap((row) =>
          ['a', 'c'].map((az) =>
            resource(`${row}_${az}`, 'subnet', `${boardRows[row as BoardRow]}・AZ ${az}`, 'vpc', {
              az,
              role: row,
              subnetType: row === 'public' ? 'public' : 'private',
            }),
          ),
        ),
        ...['入口', 'アプリ', 'DB', '監視'].map((label, i) =>
          resource(`sg${i + 1}`, 'sg', label, 'vpc', { members: [] }),
        ),
      ],
    },
  };
}
export const boardGroups = (board: AWSBoard) =>
  board.diagram.resources.filter((r) => r.type === 'sg');
export function boardNodes(board: AWSBoard): BoardNode[] {
  return board.diagram.resources.flatMap((r) => {
    const entry = Object.entries(boardKinds).find(([, definition]) => definition.type === r.type);
    if (!entry) return [];
    const [kind, definition] = entry as [BoardKind, (typeof boardKinds)[BoardKind]];
    const subnets = (Array.isArray(r.attributes.subnets) ? r.attributes.subnets : []).map((id) =>
      board.diagram.resources.find((s) => s.id === id)!,
    );
    const zone =
      definition.zone === 'external' || definition.zone === 'service'
        ? definition.zone
        : (subnets[0]?.attributes.role as BoardRow);
    return [
      {
        id: r.id,
        kind,
        label: r.label,
        zone,
        az: subnets.length === 2 ? 'both' : ((subnets[0]?.attributes.az as BoardAZ) ?? 'both'),
        groups: boardGroups(board)
          .filter(
            (g) =>
              (g.attributes.members as string[] | undefined)?.includes(r.id) ||
              (r.attributes.securityGroups as string[] | undefined)?.includes(g.id),
          )
          .map((g) => g.id),
      },
    ];
  });
}
export function canPlace(board: AWSBoard, kind: BoardKind, zone: BoardZone): boolean {
  const wanted = boardKinds[kind].zone;
  return wanted === 'external' || wanted === 'service'
    ? zone === wanted
    : zone in boardRows && (board.mode === 'free' || zone === wanted);
}
function placement(node: BoardNode): string {
  return `${node.zone}:${node.az}`;
}
export function boardIssues(board: AWSBoard, includeExcepted = false): BoardIssue[] {
  if (board.mode === 'free' && !includeExcepted) return [];
  const issues: BoardIssue[] = [];
  for (const node of boardNodes(board)) {
    if (!(node.zone in boardRows)) continue;
    const add = (rule: BoardRule, message: string, fix: string) =>
      issues.push({
        node: node.id,
        rule,
        message: `${node.label}：${message}`,
        fix,
        placement: placement(node),
      });
    if (node.kind === 'alb' && node.zone !== 'public')
      add('alb-row', '公開用のサブネットにありません', '公開の段に移す');
    if (node.kind === 'rds' && node.zone !== 'data')
      add('rds-row', 'データ用のサブネットにありません', 'データの段に移す');
    if ((node.kind === 'ecs' || node.kind === 'ec2') && node.zone !== 'application')
      add('compute-row', 'アプリ用のサブネットにありません', 'アプリの段に移す');
    if (node.az !== 'both') add('single-az', '1 つの AZ にしかありません', '2 つの AZ に広げる');
  }
  return includeExcepted
    ? issues
    : issues.filter(
        (i) =>
          !board.exceptions.some(
            (e) => e.node === i.node && e.rule === i.rule && e.placement === i.placement,
          ),
      );
}
function nextId(board: AWSBoard, prefix: string): string {
  const ids = new Set(
    [...board.diagram.resources, ...board.diagram.connections, ...board.diagram.views].map(
      (r) => r.id,
    ),
  );
  let i = 1;
  while (ids.has(`${prefix}${i}`)) i++;
  return `${prefix}${i}`;
}
function setPlacement(board: AWSBoard, id: string, zone: BoardZone, az: BoardAZ): void {
  const r = board.diagram.resources.find((r) => r.id === id)!;
  if (!(zone in boardRows)) return;
  r.attributes.subnets = (az === 'both' ? ['a', 'c'] : [az]).map(
    (a) =>
      board.diagram.resources.find(
        (s) => s.type === 'subnet' && s.attributes.role === zone && s.attributes.az === a,
      )!.id,
  );
}
export function validateAWSBoard(board: AWSBoard): void {
  if (!board || !['free', 'wa'].includes(board.mode) || !Array.isArray(board.exceptions))
    throw new Error('設計のモードか例外の形式が不正です。');
  const d = board.diagram;
  if (
    !d ||
    d.agreement ||
    d.resources.length > 300 ||
    d.connections.length > 200 ||
    d.views.length > 300
  )
    throw new Error(
      'この画面で扱える構成の範囲を超えています（部品・区画・SG 合計 300、線 200、ビュー 300 まで）。',
    );
  const parsed = parseDSL(serializeDSL(d));
  if (!parsed.diagram || parsed.diagnostics.some((d) => d.severity === 'error'))
    throw new Error('構成の参照か DSL が不正です。');
  const regions = d.resources.filter((r) => r.type === 'region');
  const vpcs = d.resources.filter((r) => r.type === 'vpc');
  if (regions.length !== 1 || vpcs.length !== 1 || vpcs[0].parentId !== regions[0].id)
    throw new Error(
      `リージョンが ${regions.length} つ、VPC が ${vpcs.length} つあります。この画面はリージョン 1 つの中の VPC 1 つを扱います。今の構成探索画面でなら開けます。`,
    );
  const subnets = d.resources.filter((r) => r.type === 'subnet');
  const regionName = [regions[0].label, regions[0].attributes.region]
    .filter((s) => typeof s === 'string')
    .join(' / ');
  if ([...regionName].length > 52 || [...vpcs[0].label].length > 40)
    throw new Error(
      '境界名が長いため、この画面の枠に収まりません。リージョンの表示は 52 文字、VPC 名は 40 文字までです。今の構成探索画面でなら開けます。',
    );
  if (
    subnets.length !== 6 ||
    Object.keys(boardRows).some((row) =>
      ['a', 'c'].some(
        (az) =>
          subnets.filter(
            (s) => s.parentId === vpcs[0].id && s.attributes.role === row && s.attributes.az === az,
          ).length !== 1,
      ),
    )
  )
    throw new Error(
      'サブネットの用途か AZ の対応が書かれていないか、この画面の範囲と異なります。公開・アプリ・データ（role=public/application/data）と論理 AZ a/c を各 1 つ指定してください。今の構成探索画面でなら開けます。',
    );
  const allowed = new Set([
    'region',
    'vpc',
    'subnet',
    'sg',
    ...Object.values(boardKinds).map((k) => k.type),
  ]);
  if (d.resources.some((r) => !allowed.has(r.type)))
    throw new Error(
      'この画面では利用者、ALB、ECS、EC2、RDS、S3 のみ扱います。既存の構成探索画面で開いてください。',
    );
  for (const n of boardNodes(board)) {
    const r = d.resources.find((r) => r.id === n.id)!;
    if (!n.label.trim() || [...n.label].length > 40)
      throw new Error('部品名は空白以外の 1〜40 文字にしてください。');
    if (boardKinds[n.kind].zone === 'external' || boardKinds[n.kind].zone === 'service') {
      if (
        r.attributes.subnets !== undefined ||
        (n.kind === 's3' ? r.parentId !== regions[0].id : r.parentId !== undefined)
      )
        throw new Error('利用者はリージョン外、S3 はリージョン内の VPC 外に置いてください。');
    } else {
      const refs = r.attributes.subnets;
      if (
        r.parentId !== vpcs[0].id ||
        !Array.isArray(refs) ||
        ![1, 2].includes(refs.length) ||
        new Set(refs).size !== refs.length ||
        refs.some((id) => !subnets.some((s) => s.id === id)) ||
        refs.some((id) => subnets.find((s) => s.id === id)!.attributes.role !== n.zone)
      )
        throw new Error('部品の所属先は同じ用途のサブネット 1 つか 2 つにしてください。');
    }
    if (n.groups.length > 4)
      throw new Error('部品に付ける SG は、印を読めるよう 4 つまでにしてください。');
  }
  const nodeIds = new Set(boardNodes(board).map((n) => n.id));
  const pairs = new Set<string>();
  for (const edge of d.connections) {
    const pair = `${edge.source}/${edge.target}`;
    if (
      !nodeIds.has(edge.source) ||
      !nodeIds.has(edge.target) ||
      edge.source === edge.target ||
      pairs.has(pair)
    )
      throw new Error('線は異なる部品同士を、同じ向きに 1 本ずつつないでください。');
    pairs.add(pair);
  }
  for (const g of boardGroups(board))
    if (
      !g.label.trim() ||
      [...g.label].length > 12 ||
      ((g.attributes.members ?? []) as string[]).some((id) => !nodeIds.has(id))
    )
      throw new Error('SG の名前は 1〜12 文字、所属先は図の部品にしてください。');
  const issueList = boardIssues(board, true);
  const keys = new Set<string>();
  for (const e of board.exceptions) {
    if (!e || typeof e !== 'object') throw new Error('例外の形式が不正です。');
    const key = `${e.node}/${e.rule}`;
    if (
      typeof e.reason !== 'string' ||
      Object.keys(e).some((key) => !['node', 'rule', 'reason', 'placement'].includes(key)) ||
      !e.reason.trim() ||
      e.reason.length > 1000 ||
      !issueList.some(
        (i) => i.node === e.node && i.rule === e.rule && i.placement === e.placement,
      ) ||
      keys.has(key)
    )
      throw new Error('例外は現在の違反と、1〜1000 文字の理由を指定してください。');
    keys.add(key);
  }
}
export function editAWSBoard(board: AWSBoard, edit: (draft: AWSBoard) => void): AWSBoard {
  const draft = structuredClone(board);
  edit(draft);
  const issues = boardIssues(draft, true);
  draft.exceptions = draft.exceptions.filter((e) =>
    issues.some((i) => i.node === e.node && i.rule === e.rule && i.placement === e.placement),
  );
  validateAWSBoard(draft);
  if (bytes(writeAWSBoard(draft)) > boardMaxBytes)
    throw new Error('設計ファイルは 2 MB 以下にしてください。元の図を保持しました。');
  return draft;
}
export function addBoardNode(
  board: AWSBoard,
  kind: BoardKind,
  zone: BoardZone,
  az: BoardAZ,
): AWSBoard {
  if (!canPlace(board, kind, zone)) throw new Error('このモードではその場所に置けません。');
  return editAWSBoard(board, (draft) => {
    const vpc = draft.diagram.resources.find((r) => r.type === 'vpc')!;
    const region = draft.diagram.resources.find((r) => r.type === 'region')!;
    const id = nextId(draft, kind);
    const nodes = boardNodes(draft),
      labels = new Set(nodes.map((n) => n.label));
    let ordinal = nodes.filter((n) => n.kind === kind).length + 1;
    let label = ordinal === 1 ? boardKinds[kind].label : `${boardKinds[kind].label} ${ordinal}`;
    while (labels.has(label)) label = `${boardKinds[kind].label} ${++ordinal}`;
    draft.diagram.resources.push(
      resource(
        id,
        boardKinds[kind].type,
        label,
        zone === 'external' ? undefined : zone === 'service' ? region.id : vpc.id,
      ),
    );
    setPlacement(draft, id, zone, az);
  });
}
export function moveBoardNode(board: AWSBoard, id: string, zone: BoardZone, az: BoardAZ): AWSBoard {
  const n = boardNodes(board).find((n) => n.id === id)!;
  if (!canPlace(board, n.kind, zone)) throw new Error('このモードではその場所へ移せません。');
  return editAWSBoard(board, (draft) => setPlacement(draft, id, zone, az));
}
export function fixBoardIssue(board: AWSBoard, issue: BoardIssue): AWSBoard {
  const n = boardNodes(board).find((n) => n.id === issue.node)!;
  return editAWSBoard(board, (draft) =>
    setPlacement(
      draft,
      n.id,
      issue.rule === 'alb-row'
        ? 'public'
        : issue.rule === 'rds-row'
          ? 'data'
          : issue.rule === 'compute-row'
            ? 'application'
            : n.zone,
      issue.rule === 'single-az' ? 'both' : n.az,
    ),
  );
}
export function exceptBoardIssue(board: AWSBoard, issue: BoardIssue, reason: string): AWSBoard {
  return editAWSBoard(board, (draft) => {
    draft.exceptions.push({
      node: issue.node,
      rule: issue.rule,
      placement: issue.placement,
      reason: reason.trim(),
    });
  });
}
export function connectBoardNodes(board: AWSBoard, source: string, target: string): AWSBoard {
  return editAWSBoard(board, (draft) => {
    draft.diagram.connections.push({
      id: nextId(draft, 'edge'),
      source,
      target,
      kind: 'traffic',
      attributes: {},
    });
  });
}
export function deleteBoardNode(board: AWSBoard, id: string): AWSBoard {
  return editAWSBoard(board, (draft) => {
    const parent = draft.diagram.resources.find((r) => r.id === id)?.parentId;
    // 子の SG は消さず、削除した部品の親へ戻して他の部品との関連を保つ。
    for (const child of draft.diagram.resources)
      if (child.type === 'sg' && child.parentId === id) child.parentId = parent;
    draft.diagram.resources = draft.diagram.resources.filter((r) => r.id !== id);
    const removed = draft.diagram.connections
      .filter((e) => e.source === id || e.target === id)
      .map((e) => e.id);
    removeEdges(draft, removed);
    for (const r of draft.diagram.resources) {
      for (const key of ['members', 'dependsOn'] as const)
        if (Array.isArray(r.attributes[key]))
          r.attributes[key] = (r.attributes[key] as string[]).filter((s) => s !== id);
      for (const key of ['logicalService', 'anchor'])
        if (r.attributes[key] === id) delete r.attributes[key];
    }
  });
}
function removeEdges(board: AWSBoard, ids: string[]): void {
  const routeKey = (e: AWSBoard['diagram']['connections'][number]) =>
    JSON.stringify([e.attributes.route, e.attributes.routeDirection ?? 'forward']);
  const affected = new Set(
    board.diagram.connections
      .filter((e) => ids.includes(e.id) && e.attributes.route !== undefined)
      .map(routeKey),
  );
  board.diagram.connections = board.diagram.connections.filter((e) => !ids.includes(e.id));
  // 削除で途切れた従来の route/step を、連続した処理として誤って残さない。
  for (const key of affected) {
    const path = board.diagram.connections
      .filter((e) => routeKey(e) === key)
      .sort((a, b) => Number(a.attributes.step) - Number(b.attributes.step));
    if (
      path.some((e, i) => e.attributes.step !== i + 1 || (i > 0 && path[i - 1].target !== e.source))
    )
      for (const e of path)
        for (const attr of ['route', 'step', 'routeDirection']) delete e.attributes[attr];
  }
  for (const r of board.diagram.resources)
    if (ids.includes(String(r.attributes.anchorEdge))) delete r.attributes.anchorEdge;
  for (const view of board.diagram.views) {
    if (view.routes) {
      view.routes = view.routes.filter((route) =>
        board.diagram.connections.some((e) => e.attributes.route === route),
      );
    }
    if (view.purposes) {
      view.purposes = view.purposes.filter((purpose) =>
        board.diagram.connections.some((e) => e.attributes.purpose === purpose),
      );
    }
  }
}
export function deleteBoardEdge(board: AWSBoard, id: string): AWSBoard {
  return editAWSBoard(board, (draft) => removeEdges(draft, [id]));
}
export function toggleBoardGroup(board: AWSBoard, id: string, group: string): AWSBoard {
  return editAWSBoard(board, (draft) => {
    const node = boardNodes(draft).find((n) => n.id === id)!;
    const attach = !node.groups.includes(group);
    const r = draft.diagram.resources.find((r) => r.id === id)!;
    r.attributes.securityGroups = node.groups.filter((g) => g !== group);
    if (attach) (r.attributes.securityGroups as string[]).push(group);
    for (const g of boardGroups(draft))
      if (Array.isArray(g.attributes.members))
        g.attributes.members = (g.attributes.members as string[]).filter((member) => member !== id);
  });
}
export function writeAWSBoard(board: AWSBoard): string {
  return JSON.stringify(
    {
      format: 'omnodi-aws-board-1',
      dsl: serializeDSL(board.diagram),
      mode: board.mode,
      exceptions: board.exceptions,
    },
    null,
    2,
  );
}
export function readAWSBoard(text: string, infra = false): AWSBoard {
  if (bytes(text) > boardMaxBytes) throw new Error('設計ファイルは 2 MB 以下にしてください。');
  let saved;
  if (infra) saved = { dsl: text, mode: 'free', exceptions: [] };
  else {
    try {
      saved = JSON.parse(text);
    } catch {
      throw new Error('JSON が壊れています。');
    }
    if (!saved || saved.format !== 'omnodi-aws-board-1' || typeof saved.dsl !== 'string')
      throw new Error('AWS 構成図の保存ファイルではありません。');
  }
  const parsed = parseDSL(saved.dsl, boardParseLimits);
  const limit = parsed.diagnostics.find((d) => d.code.startsWith('limit.'));
  if (limit) throw new Error(`${limit.message} この AWS 画面の読み込み上限です。`);
  if (!parsed.diagram || parsed.diagnostics.some((d) => d.severity === 'error'))
    throw new Error('DSL の構文か参照が不正です。');
  const board = { diagram: parsed.diagram, mode: saved.mode, exceptions: saved.exceptions };
  validateAWSBoard(board);
  if (bytes(writeAWSBoard(board)) > boardMaxBytes)
    throw new Error('保存する形式で 2 MB を超えるため開けません。');
  return board;
}
