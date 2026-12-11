import {
  boardNodes,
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
  az: 'a' | 'c' | 'both';
}
export interface BoardPath {
  id: string;
  points: [number, number][];
  d: string;
}
export interface BoardLayout {
  width: number;
  height: number;
  boxes: Map<string, BoardBox>;
  cells: BoardCell[];
  paths: BoardPath[];
}

/** 各部品に別の段を割り当て、AZ を跨ぐ実体は同じ段の横長の 1 枚にする。 */
export function layoutAWSBoard(board: AWSBoard): BoardLayout {
  const nodes = boardNodes(board);
  const boxes = new Map<string, BoardBox>();
  const cells: BoardCell[] = [];
  let top = 80;
  for (const zone of Object.keys(boardRows)) {
    const counts = { a: 0, c: 0 };
    const row = nodes.filter((n) => n.zone === zone);
    const nodeHeight = (n: BoardNode) =>
      Math.ceil(
        (24 +
          Math.ceil([...n.label].length / Math.floor(((n.az === 'both' ? 544 : 240) - 24) / 16)) *
            18 +
          (n.groups.length ? 26 : 0)) /
          8,
      ) * 8;
    const slots = row.map((n) => {
      const slot = n.az === 'both' ? Math.max(counts.a, counts.c) : counts[n.az];
      const next = slot + Math.max(64, nodeHeight(n)) + 32;
      if (n.az === 'both') counts.a = counts.c = next;
      else counts[n.az] = next;
      return slot;
    });
    const height = Math.max(96, counts.a, counts.c) + 40;
    for (const [i, node] of row.entries())
      boxes.set(node.id, {
        x: node.az === 'c' ? 584 : 280,
        y: top + 40 + slots[i],
        width: node.az === 'both' ? 544 : 240,
        height: Math.max(64, nodeHeight(node)),
      });
    cells.push(
      { zone: zone as BoardZone, az: 'a', x: 264, y: top, width: 272, height },
      { zone: zone as BoardZone, az: 'c', x: 568, y: top, width: 272, height },
    );
    top += height + 24;
  }
  for (const zone of ['external', 'service'] as const) {
    const group = nodes.filter((n) => n.zone === zone);
    let y = 120;
    group.forEach((n) => {
      const height = Math.max(
        64,
        Math.ceil((24 + Math.ceil([...n.label].length / 7) * 18 + (n.groups.length ? 26 : 0)) / 8) *
          8,
      );
      boxes.set(n.id, { x: zone === 'external' ? 16 : 944, y, width: 144, height });
      y += height + 32;
    });
    cells.push({
      zone,
      az: 'both',
      x: zone === 'external' ? 8 : 936,
      y: 80,
      width: 160,
      height: Math.max(136, y - 80),
    });
  }
  const height = Math.max(top + 32, ...cells.map((c) => c.y + c.height + 32));
  if (height > 8192)
    throw new Error(
      '部品を重ねずに表示できる高さ（8192px）を超えるため、変更を反映しませんでした。',
    );
  const layout: BoardLayout = { width: 1120, height, boxes, cells, paths: [] };
  routePaths(board, layout, nodes);
  return layout;
}

type Point = [number, number];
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
function routePaths(board: AWSBoard, layout: BoardLayout, nodes: BoardNode[]): void {
  const step = 8,
    cols = layout.width / step + 1,
    rows = Math.ceil(layout.height / step) + 1;
  const blocked = new Uint8Array(cols * rows);
  for (const box of layout.boxes.values())
    for (let y = box.y / step; y <= (box.y + box.height) / step; y++)
      for (let x = box.x / step; x <= (box.x + box.width) / step; x++) blocked[y * cols + x] = 1;
  const used = new Set<string>();
  let expansions = 0;
  const ports = new Map<string, number>();
  const key = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  function port(id: string, other: string): Point[] {
    const a = layout.boxes.get(id)!,
      b = layout.boxes.get(other)!;
    const dx = b.x + b.width / 2 - a.x - a.width / 2,
      dy = b.y + b.height / 2 - a.y - a.height / 2;
    const face =
      Math.abs(dy) > Math.abs(dx) ? (dy > 0 ? 'bottom' : 'top') : dx > 0 ? 'right' : 'left';
    const count = ports.get(`${id}:${face}`) ?? 0;
    ports.set(`${id}:${face}`, count + 1);
    const delta = (count % 2 ? 1 : -1) * Math.ceil(count / 2) * 8;
    if (
      face === 'top' || face === 'bottom'
        ? Math.abs(delta) >= a.width / 2 - 8
        : Math.abs(delta) >= a.height / 2 - 8
    )
      throw new Error(
        '接続口がいっぱいです。線を消してからつないでください。元の図を保持しました。',
      );
    const x = Math.round((a.x + a.width / 2 + delta) / step) * step;
    const y = Math.round((a.y + a.height / 2 + delta) / step) * step;
    if (face === 'top')
      return [
        [x, a.y],
        [x, a.y - step],
      ];
    if (face === 'bottom')
      return [
        [x, a.y + a.height],
        [x, a.y + a.height + step],
      ];
    if (face === 'left')
      return [
        [a.x, y],
        [a.x - step, y],
      ];
    return [
      [a.x + a.width, y],
      [a.x + a.width + step, y],
    ];
  }
  for (const edge of board.diagram.connections) {
    if (!nodes.some((n) => n.id === edge.source) || !nodes.some((n) => n.id === edge.target))
      continue;
    const [source, start] = port(edge.source, edge.target),
      [target, end] = port(edge.target, edge.source);
    const encode = (p: Point) => (p[1] / step) * cols + p[0] / step;
    const decode = (id: number): Point => [(id % cols) * step, Math.floor(id / cols) * step];
    const from = encode(start),
      to = encode(end);
    const cost = new Float64Array(cols * rows).fill(Infinity),
      previous = new Int32Array(cols * rows).fill(-1);
    const open = new Queue();
    const visited = new Uint8Array(cols * rows);
    cost[from] = 0;
    open.push([0, from]);
    while (open.data.length) {
      const [, current] = open.pop()!;
      if (current === to) break;
      if (visited[current]) continue;
      visited[current] = 1;
      if (++expansions > 250_000)
        throw new Error(
          '線の経路計算が大きすぎるため、変更を反映しませんでした。線や部品を減らしてください。元の図を保持しました。',
        );
      const x = current % cols,
        y = Math.floor(current / cols);
      for (const next of [
        x > 1 ? current - 1 : -1,
        x < cols - 2 ? current + 1 : -1,
        y > 1 ? current - cols : -1,
        y < rows - 2 ? current + cols : -1,
      ]) {
        if (next < 0 || blocked[next] || used.has(key(current, next))) continue;
        const bend =
          previous[current] >= 0 && current - previous[current] !== next - current ? 0.25 : 0;
        const candidate = cost[current] + 1 + bend;
        if (candidate >= cost[next]) continue;
        cost[next] = candidate;
        previous[next] = current;
        const [nx, ny] = decode(next);
        open.push([candidate + Math.abs(nx - end[0]) / step + Math.abs(ny - end[1]) / step, next]);
      }
    }
    if (!Number.isFinite(cost[to]))
      throw new Error(
        '部品や既存の線を避けてつなぐ余白がありません。配置か線を見直してください。元の図を保持しました。',
      );
    const ids = [to];
    while (ids[ids.length - 1] !== from) ids.push(previous[ids[ids.length - 1]]);
    ids.reverse();
    for (let i = 1; i < ids.length; i++) used.add(key(ids[i - 1], ids[i]));
    used.add(key(encode(source), from));
    used.add(key(encode(target), to));
    const points = [source, ...ids.map(decode), target];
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
