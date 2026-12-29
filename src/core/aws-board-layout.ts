import {
  boardNodes,
  boardRegions,
  boardAZs,
  type BoardAZ,
  boardRows,
  type AWSBoard,
  type BoardNode,
  type BoardZone,
} from './aws-board.js';

export interface BoardBox {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface BoardCell extends BoardBox {
  zone: BoardZone;
  az: BoardAZ;
  region: string;
}
type Point = [number, number];
export interface BoardPath {
  id: string;
  points: Point[];
  d: string;
}
export interface BoardLayout {
  width: number;
  height: number;
  boxes: Map<string, BoardBox>;
  cells: BoardCell[];
  paths: BoardPath[];
  header: { regionLines: string[]; vpcLines: string[]; vpcY: number; azY: number };
  regions: (BoardBox & {
    id: string;
    label: string[];
    vpcLabel: string[];
    vpcY: number;
    azY: number;
    azs: ('a' | 'b' | 'c')[];
    compact: boolean;
  })[];
  frameXs: number[];
}
const split = (text: string, count: number) =>
  Array.from({ length: Math.ceil([...text].length / count) }, (_, i) =>
    [...text].slice(i * count, (i + 1) * count).join(''),
  );
export const boardLabelLines = (label: string, width: number) =>
  split(label, Math.floor((width - 16) / 16));
/** 止まる部品の印を付けるときは、名前を押しのけず印の行を足す。 */
export const boardMarkHeight = 24;
type MarkRows = ReadonlyMap<string, number>;
const nodeHeight = (node: BoardNode, width: number, marked?: MarkRows) =>
  (marked?.get(node.id) ?? 0) * boardMarkHeight +
  Math.max(
    64,
    Math.ceil(
      (boardLabelLines(node.label, width).length * 18 +
        (node.groups.length ? 20 : 0) +
        (node.state ? 24 : 0) +
        8) /
        8,
    ) * 8,
  );

/** 文字を縮めず、短い名前の部品を一画面で説明できる密度にする。印の行は集合ごとに 1 行ずつ足す。 */
export function layoutAWSBoard(
  board: AWSBoard,
  ...marks: (ReadonlySet<string> | undefined)[]
): BoardLayout {
  const marked = new Map<string, number>();
  for (const id of marks.flatMap((set) => [...(set ?? [])]))
    marked.set(id, (marked.get(id) ?? 0) + 1);
  if (!marked.size) return layoutBoard(board, 48);
  // 印のために間隔を詰めない。印なしの図と同じ間隔で収まらなければ表示を変えない。
  let gap = 48;
  try {
    layoutBoard(board, 48, undefined, false);
  } catch {
    gap = 16;
  }
  try {
    return layoutBoard(board, gap, marked, false);
  } catch {
    throw new Error(
      '印の行を足すと部品の間隔を保ったまま表示できる高さを超えるため、印を付けませんでした。',
    );
  }
}

function layoutBoard(board: AWSBoard, gap: number, marked?: MarkRows, shrink = true): BoardLayout {
  const nodes = boardNodes(board),
    boxes = new Map<string, BoardBox>(),
    cells: BoardCell[] = [];
  const regions = boardRegions(board),
    primary = regions[0];
  const azs = boardAZs(board, primary.id);
  const extra = (azs.length - 2) * 200,
    // 見出しが長くても、リージョン間の線が右側を回れる余白を確保する。
    width = 720 + extra + (regions.length === 2 ? 128 : 0);
  const regionLines = split(
    [primary.label, primary.attributes.region].filter((s) => typeof s === 'string').join(' / '),
    48,
  );
  const vpc = board.diagram.resources.find((r) => r.type === 'vpc' && r.parentId === primary.id)!;
  const vpcLines = split(vpc.label, 38);
  const vpcY = 16 + regionLines.length * 16,
    azY = vpcY + vpcLines.length * 16 + 16;
  const frames: BoardLayout['regions'] = [];
  let top = azY + 8;
  for (const zone of Object.keys(boardRows)) {
    const counts = new Map(azs.map((az) => [az, 0]));
    for (const node of nodes.filter((n) => n.zone === zone && n.region === primary.id)) {
      const belongs =
        node.az === 'both' ? ['a', 'c'] : node.az === 'all' ? ['a', 'b', 'c'] : [...node.az];
      const indices = belongs.map((az) => azs.indexOf(az as 'a' | 'b' | 'c'));
      const first = Math.min(...indices),
        last = Math.max(...indices);
      const span = azs.slice(first, last + 1);
      const nodeWidth = 160 + (last - first) * 200;
      const height = nodeHeight(node, nodeWidth, marked) + (azs.length === 3 ? 24 : 0),
        slot = Math.max(...span.map((az) => counts.get(az)!));
      boxes.set(node.id, { x: 192 + first * 200, y: top + 8 + slot, width: nodeWidth, height });
      for (const az of span) counts.set(az, slot + height + gap);
    }
    const height = Math.max(64, ...counts.values()) + 16;
    azs.forEach((az, i) =>
      cells.push({
        zone: zone as BoardZone,
        az,
        region: primary.id,
        x: 184 + i * 200,
        y: top,
        width: 176,
        height,
      }),
    );
    top += height + 16;
  }
  for (const zone of ['external', 'service'] as const) {
    let y = azY + 16;
    for (const node of nodes.filter(
      (n) => n.zone === zone && (zone === 'external' || n.region === primary.id),
    )) {
      const height = nodeHeight(node, 96, marked);
      boxes.set(node.id, { x: zone === 'external' ? 8 : 616 + extra, y, width: 96, height });
      y += height + gap;
    }
    cells.push({
      zone,
      az: 'both',
      region: primary.id,
      x: zone === 'external' ? 0 : 608 + extra,
      y: azY + 8,
      width: 104,
      height: Math.max(80, y - azY - 8),
    });
  }
  const primaryBottom = Math.max(top + 8, ...cells.map((c) => c.y + c.height + 16));
  frames.push({
    id: primary.id,
    x: 112,
    y: 8,
    width: 600 + extra,
    height: primaryBottom - 16,
    label: regionLines,
    vpcLabel: vpcLines,
    vpcY,
    azY,
    azs,
    compact: false,
  });
  let height = primaryBottom;
  if (regions[1]) {
    const region = regions[1],
      y = primaryBottom + 48;
    const labels = split(
      [region.label, region.attributes.region].filter((s) => typeof s === 'string').join(' / '),
      48,
    );
    const secondVpc = board.diagram.resources.find(
      (r) => r.type === 'vpc' && r.parentId === region.id,
    )!;
    const vpcLabels = split(secondVpc.label, 38);
    const bodyY = y + 40 + labels.length * 16 + vpcLabels.length * 16;
    const compactWidth = extra ? 160 : 120;
    const compactStep = extra ? 200 : 168;
    const compactStart = extra ? 192 : 128;
    let bottom = bodyY;
    // 復旧先は文字を縮めず、段を横並びの帯にして高さを抑える。
    const slotHeight =
      Math.max(
        96,
        ...nodes
          .filter((n) => n.region === region.id)
          .map((n) => nodeHeight(n, n.zone === 'service' ? 96 : compactWidth, marked) + 48),
      ) + gap;
    for (const [i, zone] of (['public', 'application', 'data', 'service'] as const).entries()) {
      const x = zone === 'service' ? 616 + extra : compactStart + i * compactStep;
      const items = nodes.filter((n) => n.region === region.id && n.zone === zone);
      const cellHeight = 32 + Math.max(1, items.length) * slotHeight;
      items.forEach((node, j) =>
        boxes.set(node.id, {
          x,
          y: bodyY + 32 + j * slotHeight,
          width: zone === 'service' ? 96 : compactWidth,
          height: nodeHeight(node, zone === 'service' ? 96 : compactWidth, marked) + 48,
        }),
      );
      cells.push({
        zone,
        az: boardAZs(board, region.id).length === 3 ? 'all' : 'both',
        region: region.id,
        x: x - 8,
        y: bodyY,
        width: zone === 'service' ? 104 : compactWidth + 16,
        height: cellHeight,
      });
      bottom = Math.max(bottom, bodyY + cellHeight + 16);
    }
    frames.push({
      id: region.id,
      x: 112,
      y,
      width: 600 + extra,
      height: bottom - y,
      label: labels,
      vpcLabel: vpcLabels,
      vpcY: y + 16 + labels.length * 16,
      azY: bodyY - 8,
      azs: boardAZs(board, region.id),
      compact: true,
    });
    height = bottom + 16;
  }
  if (height > 8192) {
    if (gap > 16 && shrink) return layoutBoard(board, 16, marked);
    throw new Error(
      '部品を重ねずに表示できる高さ（8192px）を超えるため、変更を反映しませんでした。',
    );
  }
  const layout: BoardLayout = {
    width,
    height,
    boxes,
    cells,
    paths: [],
    header: { regionLines, vpcLines, vpcY, azY },
    regions: frames,
    frameXs: [
      104,
      112,
      120,
      ...azs.flatMap((_, i) => [184 + i * 200, 360 + i * 200]),
      600 + extra,
      608 + extra,
      712 + extra,
    ],
  };
  routePaths(board, layout);
  return layout;
}

class Queue {
  data: [number, number][] = [];
  push(value: [number, number]): void {
    const a = this.data;
    a.push(value);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= value[0]) break;
      a[i] = a[p];
      i = p;
    }
    a[i] = value;
  }
  pop(): [number, number] | undefined {
    const a = this.data,
      root = a[0],
      last = a.pop();
    if (!last || !a.length) return root;
    let i = 0;
    while (i * 2 + 1 < a.length) {
      let c = i * 2 + 1;
      if (c + 1 < a.length && a[c + 1][0] < a[c][0]) c++;
      if (a[c][0] >= last[0]) break;
      a[i] = a[c];
      i = c;
    }
    a[i] = last;
    return root;
  }
}
type Face = 'top' | 'bottom' | 'left' | 'right';
interface Port {
  point: Point;
  face: Face;
}
const normals: Record<Face, Point> = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };
const segmentKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);

function routePaths(board: AWSBoard, layout: BoardLayout): void {
  const cols = layout.width / 8 + 1,
    rows = Math.ceil(layout.height / 8) + 1,
    size = cols * rows;
  const encode = ([x, y]: Point) => (y / 8) * cols + x / 8;
  const decode = (i: number): Point => [(i % cols) * 8, Math.floor(i / cols) * 8];
  const blocked = new Uint8Array(size);
  for (const box of layout.boxes.values())
    for (let y = box.y / 8; y <= (box.y + box.height) / 8; y++)
      for (let x = box.x / 8; x <= (box.x + box.width) / 8; x++) blocked[y * cols + x] = 1;
  // 左の行見出しを通信線で横切らないよう、文字の領域も避ける。
  for (const cell of layout.cells.filter((c) => c.az === 'a'))
    for (let y = cell.y / 8 + 1; y <= cell.y / 8 + 4; y++)
      for (let x = 16; x <= 22; x++) blocked[y * cols + x] = 1;
  for (const frame of layout.regions) {
    const headingRight = Math.max(
      128 +
        Math.max(
          ...frame.label.map((line) => [...line].length * 12),
          ...frame.vpcLabel.map((line) => [...line].length * 12),
        ),
      frame.compact ? 512 : 312 + (frame.azs.length - 1) * 200,
    );
    for (let y = frame.y / 8 + 1; y <= Math.ceil(frame.azY / 8); y++)
      for (let x = 16; x <= Math.ceil(headingRight / 8); x++) blocked[y * cols + x] = 1;
  }
  for (const cell of layout.cells.filter((c) => c.region !== layout.regions[0].id)) {
    const label =
      cell.zone in boardRows ? boardRows[cell.zone as keyof typeof boardRows] : 'VPC の外';
    // 帯全体を塞がず、実際の見出しの領域を避けて左右の経路を残す。
    for (let y = cell.y / 8; y <= cell.y / 8 + 3; y++)
      for (let x = cell.x / 8 + 1; x <= Math.ceil((cell.x + 8 + label.length * 12) / 8); x++)
        blocked[y * cols + x] = 1;
  }
  const used = new Set<string>(),
    usedPoints = new Set<number>(),
    heads = new Set<number>();
  const ports = new Map<string, Point[]>();
  let expansions = 0;
  const frameXs = layout.frameXs;
  const nearFrame = (a: number, b: number) =>
    a % cols === b % cols && frameXs.some((x) => Math.abs((a % cols) * 8 - x) < 8);
  const inGrid = (i: number) => i >= cols && i < size - cols && i % cols > 0 && i % cols < cols - 1;
  const freePort = (id: string, p: Point) =>
    !(ports.get(id) ?? []).some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 16);
  const extend = (p: Port, distance: number): Point => [
    p.point[0] + normals[p.face][0] * distance,
    p.point[1] + normals[p.face][1] * distance,
  ];
  const corridor = (p: Port, distance: number) =>
    Array.from({ length: distance / 8 + 1 }, (_, i) => encode(extend(p, i * 8)));
  function candidates(id: string, other: string): Port[] {
    const a = layout.boxes.get(id)!,
      b = layout.boxes.get(other)!;
    const dx = b.x + b.width / 2 - a.x - a.width / 2,
      dy = b.y + b.height / 2 - a.y - a.height / 2;
    const preferred: Face =
      Math.abs(dy) > Math.abs(dx) ? (dy > 0 ? 'bottom' : 'top') : dx > 0 ? 'right' : 'left';
    const perpendicular: Face[] =
      preferred === 'top' || preferred === 'bottom'
        ? dx > 0
          ? ['right', 'left']
          : ['left', 'right']
        : dy > 0
          ? ['bottom', 'top']
          : ['top', 'bottom'];
    const opposite: Record<Face, Face> = {
      top: 'bottom',
      bottom: 'top',
      left: 'right',
      right: 'left',
    };
    const faces = [preferred, ...perpendicular, opposite[preferred]];
    return faces.flatMap((face) => {
      const vertical = face === 'top' || face === 'bottom';
      const low = vertical ? a.x : a.y,
        length = vertical ? a.width : a.height;
      const otherLow = vertical ? b.x : b.y,
        otherLength = vertical ? b.width : b.height;
      const overlapLow = Math.max(low + 16, otherLow + 16),
        overlapHigh = Math.min(low + length - 16, otherLow + otherLength - 16);
      const center =
        Math.round(
          (overlapLow <= overlapHigh ? (overlapLow + overlapHigh) / 2 : low + length / 2) / 8,
        ) * 8;
      const step = vertical ? 8 : 16;
      const values = Array.from(
        { length: Math.max(0, Math.floor((length - 32) / step) + 1) },
        (_, i) => low + 16 + i * step,
      ).sort((x, y) => Math.abs(x - center) - Math.abs(y - center) || x - y);
      return values
        .map((value): Port => ({
          face,
          point: vertical
            ? [value, face === 'top' ? a.y : a.y + a.height]
            : [face === 'left' ? a.x : a.x + a.width, value],
        }))
        .filter(
          (p) =>
            freePort(id, p.point) &&
            (normals[p.face][0] !== 0 || !frameXs.some((x) => Math.abs(p.point[0] - x) < 8)),
        );
    });
  }
  function direct(s: Port, t: Port): number[] | undefined {
    const a = s.point,
      b = t.point;
    if (a[0] !== b[0] && a[1] !== b[1]) return;
    const dx = Math.sign(b[0] - a[0]),
      dy = Math.sign(b[1] - a[1]);
    if (
      normals[s.face][0] !== dx ||
      normals[s.face][1] !== dy ||
      normals[t.face][0] !== -dx ||
      normals[t.face][1] !== -dy
    )
      return;
    const length = (Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1])) / 8;
    expansions += length + 1;
    if (expansions > 250_000)
      throw new Error(
        '線の経路計算が大きすぎるため、変更を反映しませんでした。元の図を保持しました。',
      );
    const ids = Array.from({ length: length + 1 }, (_, i) =>
      encode([a[0] + dx * i * 8, a[1] + dy * i * 8]),
    );
    if (
      ids.some(
        (id, i) =>
          (i > 0 && i < ids.length - 1 && (blocked[id] || heads.has(id))) ||
          (i > 0 && (used.has(segmentKey(ids[i - 1], id)) || nearFrame(ids[i - 1], id))),
      )
    )
      return;
    if (ids.slice(-4).some((id) => usedPoints.has(id))) return;
    return ids;
  }
  function search(
    sources: Port[],
    targets: Port[],
  ): { ids: number[]; s: Port; t: Port } | undefined {
    if (!sources.length || !targets.length) return;
    const ends = new Map(targets.map((t) => [encode(extend(t, 16)), t]));
    const approach = new Set(targets.flatMap((t) => corridor(t, 16).slice(0, -1)));
    const cost = new Float64Array(size).fill(Infinity),
      previous = new Int32Array(size).fill(-1),
      visited = new Uint8Array(size);
    const starts = new Map<number, Port>();
    const open = new Queue();
    const xs = [...ends.keys()].map((i) => i % cols),
      ys = [...ends.keys()].map((i) => Math.floor(i / cols));
    const minX = Math.min(...xs),
      maxX = Math.max(...xs),
      minY = Math.min(...ys),
      maxY = Math.max(...ys);
    const estimate = (i: number) =>
      Math.max(0, minX - (i % cols), (i % cols) - maxX) +
      Math.max(0, minY - Math.floor(i / cols), Math.floor(i / cols) - maxY);
    // 面ごとの先頭候補だけで探索を使い切らず、全ての接続口から一度に探す。
    for (const s of sources) {
      const from = encode(extend(s, 8));
      if (approach.has(from) && !ends.has(from)) continue;
      if (starts.has(from)) continue;
      starts.set(from, s);
      cost[from] = 0;
      open.push([estimate(from), from]);
    }
    while (open.data.length) {
      const [, current] = open.pop()!;
      if (visited[current]) continue;
      visited[current] = 1;
      if (++expansions > 250_000)
        throw new Error(
          '線の経路計算が大きすぎるため、変更を反映しませんでした。線や部品を減らしてください。元の図を保持しました。',
        );
      const t = ends.get(current);
      if (t) {
        const middle = [current];
        while (previous[middle.at(-1)!] >= 0) middle.push(previous[middle.at(-1)!]);
        middle.reverse();
        const s = starts.get(middle[0])!;
        return { ids: [encode(s.point), ...middle, ...corridor(t, 16).reverse().slice(1)], s, t };
      }
      const x = current % cols;
      for (const next of [
        x > 1 ? current - 1 : -1,
        x < cols - 2 ? current + 1 : -1,
        current - cols,
        current + cols,
      ]) {
        if (
          !inGrid(next) ||
          blocked[next] ||
          heads.has(next) ||
          (approach.has(next) && !ends.has(next)) ||
          used.has(segmentKey(current, next)) ||
          nearFrame(current, next)
        )
          continue;
        const bend =
          previous[current] >= 0 && current - previous[current] !== next - current ? 0.4 : 0;
        const candidate = cost[current] + 1 + bend;
        if (candidate >= cost[next]) continue;
        cost[next] = candidate;
        previous[next] = current;
        open.push([candidate + estimate(next), next]);
      }
    }
  }
  for (const edge of board.diagram.connections) {
    const sources = candidates(edge.source, edge.target),
      targets = candidates(edge.target, edge.source);
    let result: number[] | undefined, chosenS: Port | undefined, chosenT: Port | undefined;
    // まず障害物のない直線を探し、既存の経路は動かさずに接続口を変える。
    for (const s of sources) {
      for (const t of targets) {
        const ids = direct(s, t);
        if (ids) {
          result = ids;
          chosenS = s;
          chosenT = t;
          break;
        }
      }
      if (result) break;
    }
    if (!result) {
      const viableS = sources.filter((p) => {
        const out = encode(extend(p, 8));
        return (
          inGrid(out) &&
          !blocked[out] &&
          !heads.has(out) &&
          !used.has(segmentKey(encode(p.point), out))
        );
      });
      const viableT = targets.filter((p) =>
        corridor(p, 16).every(
          (id, i) =>
            inGrid(id) && (i === 0 || !blocked[id]) && !heads.has(id) && !usedPoints.has(id),
        ),
      );
      const found = search(viableS, viableT);
      if (found) {
        result = found.ids;
        chosenS = found.s;
        chosenT = found.t;
      }
    }
    if (!result || !chosenS || !chosenT)
      throw new Error(
        '部品や既存の線を避けてつなぐ余白がありません。部品を別の段・AZ に動かすか、線を減らしてください。元の図を保持しました。',
      );
    for (let i = 1; i < result.length; i++) used.add(segmentKey(result[i - 1], result[i]));
    result.forEach((id) => usedPoints.add(id));
    result.slice(-4).forEach((id) => heads.add(id));
    for (const [id, p] of [
      [edge.source, chosenS.point],
      [edge.target, chosenT.point],
    ] as [string, Point][])
      ports.set(id, [...(ports.get(id) ?? []), p]);
    const points = result.map(decode);
    const corners = points.filter(
      (p, i) =>
        i === 0 ||
        i === points.length - 1 ||
        (points[i - 1][0] === p[0]) !== (points[i + 1][0] === p[0]),
    );
    layout.paths.push({
      id: edge.id,
      points,
      d: corners.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join(' '),
    });
  }
}
