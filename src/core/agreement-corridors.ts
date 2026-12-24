import { assignedAgreement } from './agreement-assigned.js';
import type {
  AgreementMap,
  AgreementLine,
  AgreementPoint,
  AgreementBox,
} from './agreement-view.js';
import {
  agreementLineKey,
  agreementIconHeight,
  agreementSubtitleExtra,
  agreementSubtitleWidth,
  agreementParameterBlock,
  agreementParameterColumnGap,
  agreementParameterWidth,
  agreementReachableBadgeWidth,
  agreementStackGap,
  agreementStacks,
  agreementTextLines,
  agreementTextWidth,
  agreementNodeBadge,
  agreementSegmentIntersects,
  agreementSpacingViolations,
  agreementGroupSegmentAllowed,
  agreementHeading,
  agreementRegionPassageAllowed,
  agreementHeadingBounds,
  agreementGroupBorders,
  agreementVerticesSeparated,
  tentative,
} from './agreement-view.js';

export const agreementClearance = 16;
export const agreementLanePitch = 24;
const unit = 12;
// 枠の外側に複数の24px通路を残し、隣の区画の縁へ押し付けない。
const regionMargin = agreementLanePitch * 2 + unit;
const regionSeparation = agreementLanePitch * 3;
/** 隣接する格子辺の候補を分類する。0は交差検査が必要、1は部品内、2は空き。 */
export function agreementGridOccupancy(
  width: number,
  height: number,
  boxes: AgreementBox[],
): (from: number, to: number, direction: number) => 0 | 1 | 2 {
  const nx = Math.floor(width / unit) + 1,
    ny = Math.floor(height / unit) + 1;
  // 小さな矩形はセルの中だけを横切り得るため、従来の線分検査へ戻す。
  if (boxes.some((r) => r.width + 40 <= unit || r.height + 40 <= unit)) return () => 0;
  const occupied = new Uint8Array(nx * ny);
  for (const r of boxes) {
    const left = Math.max(0, Math.floor((r.x - 20) / unit) + 1),
      right = Math.min(nx - 1, Math.ceil((r.x + r.width + 20) / unit) - 1);
    const top = Math.max(0, Math.floor((r.y - 20) / unit) + 1),
      bottom = Math.min(ny - 1, Math.ceil((r.y + r.height + 20) / unit) - 1);
    if (left > right) continue;
    for (let y = top; y <= bottom; y++) occupied.fill(1, y * nx + left, y * nx + right + 1);
  }
  const dx = [0, 0, 0, 0, -1, 1, -1, 1];
  return (from, to, direction) => {
    if (occupied[from] || occupied[to]) return 1;
    // 斜めの辺だけは、残る二つの角の近くを実際の線分で確かめる。
    if (direction >= 4 && (occupied[from + dx[direction]] || occupied[to - dx[direction]]))
      return 0;
    return 2;
  };
}
const overlap = (a: AgreementBox, b: AgreementBox, gap = 0) =>
  a.x < b.x + b.width + gap &&
  a.x + a.width > b.x - gap &&
  a.y < b.y + b.height + gap &&
  a.y + a.height > b.y - gap;
const hits = (a: AgreementPoint, b: AgreementPoint, box: AgreementBox, gap = 20) =>
  agreementSegmentIntersects(a, b, box, gap);
function parallel(
  a: AgreementPoint,
  b: AgreementPoint,
  c: AgreementPoint,
  d: AgreementPoint,
): boolean {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    length2 = dx * dx + dy * dy;
  if (!length2 || Math.abs(dx * (d.y - c.y) - dy * (d.x - c.x)) > 1e-6) return false;
  const first = (c.x - a.x) * dx + (c.y - a.y) * dy,
    last = (d.x - a.x) * dx + (d.y - a.y) * dy;
  if (Math.min(length2, Math.max(first, last)) - Math.max(0, Math.min(first, last)) <= 1e-6)
    return false;
  const cross = dx * (c.y - a.y) - dy * (c.x - a.x);
  return cross * cross < (agreementLanePitch - 1e-6) ** 2 * length2;
}

function compact(points: AgreementPoint[]): AgreementPoint[] {
  const result: AgreementPoint[] = [];
  for (const p of points) {
    if (result.at(-1)?.x === p.x && result.at(-1)?.y === p.y) continue;
    while (result.length > 1) {
      const a = result.at(-2)!,
        b = result.at(-1)!;
      if (
        (b.x - a.x) * (p.y - b.y) !== (b.y - a.y) * (p.x - b.x) ||
        (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y) < 0
      )
        break;
      result.pop();
    }
    result.push(p);
  }
  return result;
}
function grid(
  base: AgreementMap,
  width: number,
  expansion = 0,
  regionGap = regionSeparation,
  variant = 0,
  // 区画の左右の枠と部品の間に足す通路の数。
  sideLanes = 0,
): AgreementMap {
  const grouped = base.groups.length
    ? base.groups
    : [{ id: '', label: '', x: 0, y: 0, width: 0, height: 0, tentative: false, undecided: true }];
  const entries = grouped.map((g) => {
    const nodes = base.nodes.filter((n) => n.group === g.id);
    const cells = agreementStacks(nodes, (n) => n.component.id, base.redundant).length;
    return { g, nodes: variant === 2 ? nodes.reverse() : nodes, cells };
  });
  const regional = base.groups.length > 0;
  const outerMargin = regionMargin + Math.min(2, expansion) * agreementLanePitch;
  const inset = agreementLanePitch * (1 + (regional ? sideLanes : 0));
  const preferredGap = 96 + expansion * agreementLanePitch;
  const regionCapacity = 3 * 180 + 2 * preferredGap + 48 <= width - outerMargin * 2 ? 3 : 2;
  // 外へつながる密な区画は二列にし、中央の部品も横から出入りできるようにする。
  const slots = entries
    .map((e) =>
      regional
        ? Math.min(
            e.cells > 6 &&
              base.steps.some(
                (s) =>
                  e.nodes.some((n) => n.component.id === s.source) !==
                  e.nodes.some((n) => n.component.id === s.target),
              )
              ? 2
              : regionCapacity,
            Math.ceil(e.cells / 2),
          )
        : Math.ceil(e.cells / (e.cells > 10 ? 3 : 2)),
    )
    .map((count) => (variant === 1 ? Math.max(1, count - 1) : count));
  const columns = Math.min(
    regional ? regionCapacity : 6,
    Math.max(
      2,
      slots.reduce((a, b) => a + b, 0),
    ),
  );
  const nodeWidth = Math.max(
    84,
    // 名前の下の製品名を語の途中で切らない幅まで広げる。
    base.subtitles
      ? Math.ceil(
          Math.min(180, Math.max(...base.nodes.map((n) => agreementSubtitleWidth(n.component)))) /
            unit,
        ) * unit
      : 0,
    Math.min(
      regional ? 180 : columns >= 6 ? 84 : columns === 5 ? 108 : columns === 4 ? 144 : 180,
      Math.floor((width - 96 - (columns - 1) * 60) / columns / unit) * unit,
    ),
  );
  const maxGap = Math.max(
    regional ? 96 : 48,
    Math.floor(
      (regional
        ? (width - outerMargin * 2 - 48 - columns * nodeWidth) / Math.max(1, columns - 1)
        : (width - 96 - columns * nodeWidth - Math.max(0, entries.length - 1) * 24) /
          Math.max(1, columns - 1)) / unit,
    ) * unit,
  );
  // 「詳細」は語を切らない幅まで部品を広げ、列の間も線・番号札・注記が入る分だけ空ける。
  // 図は横に広がり、画面では縦横にスクロールして読む。
  const parameterWidth = base.parameters
    ? Math.ceil(
        Math.max(...base.nodes.map((n) => agreementParameterWidth(n.component, nodeWidth))) / unit,
      ) * unit
    : nodeWidth;
  const cell = base.parameters
    ? parameterWidth +
      Math.ceil(
        Math.max(agreementParameterColumnGap, regional ? preferredGap : 60 + expansion * 24) / unit,
      ) *
        unit
    : nodeWidth + Math.min(regional ? preferredGap : 60 + expansion * 24, maxGap);
  const regionWidths = slots.map((count) =>
    regional ? parameterWidth + (count - 1) * cell + inset * 2 : count * cell,
  );
  const bands: number[][] = [[]];
  let occupied = 0,
    occupiedWidth = 0;
  entries.forEach((_, i) => {
    if (
      occupied &&
      (occupied + slots[i] > columns ||
        (regional && occupiedWidth + regionGap + regionWidths[i] > width - outerMargin * 2))
    ) {
      bands.push([]);
      occupied = 0;
      occupiedWidth = 0;
    }
    occupiedWidth += (bands.at(-1)!.length ? regionGap : 0) + regionWidths[i];
    bands.at(-1)!.push(i);
    occupied += slots[i];
  });
  // 「詳細」は上下の間にも、線のそばの注記（数行）が部品に挟まれずに入る分を空ける。
  const gap =
    72 +
    Math.ceil(new Set(base.steps.map(agreementLineKey)).size / 3) * 12 +
    expansion * 24 +
    (base.parameters ? 72 : 0);
  const nodes: AgreementMap['nodes'] = [],
    groups: AgreementMap['groups'] = [];
  let top = regional ? outerMargin + agreementLanePitch : 24;
  for (const band of bands) {
    let left = regional ? outerMargin + inset : 48;
    let bottom = top;
    for (const index of band) {
      const { g, nodes: members } = entries[index];
      const count = slots[index],
        headingWidth = regionWidths[index],
        headingInset = 10,
        headingHeight =
          agreementHeading({ ...g, width: headingWidth, headingWidth, headingInset }).lines.length *
          19,
        header =
          Math.ceil(
            Math.max(
              base.groups.length
                ? members.some((n) => n.component.facts.some((f) => f.key === 'zoneReason'))
                  ? 144
                  : 84
                : 48,
              base.groups.length ? headingHeight + 48 : 48,
            ) / unit,
          ) *
            unit +
          expansion * 24;
      const fonts = members.map((n) =>
        Math.min(
          24,
          Math.max(14, (nodeWidth - 16) / Math.min(7, agreementTextWidth(n.component.label))),
        ),
      );
      const sizes = members.map((n, i) => {
        const lines = agreementTextLines(
          n.component.label,
          (parameterWidth - 16) / fonts[i],
        ).length;
        const parameter = base.parameters
          ? agreementParameterBlock(n.component, lines, fonts[i], parameterWidth).height
          : 0;
        return Math.max(
          48,
          Math.ceil(
            Math.max(
              lines * (fonts[i] + 5) +
                24 +
                agreementIconHeight(n.component) +
                (base.subtitles ? agreementSubtitleExtra(n.component, parameterWidth) : 0),
              parameter,
            ) / unit,
          ) * unit,
        );
      });
      // 1 台あれば動く組は、1 つのますに縦に積む。
      const stacks = agreementStacks(
        members.map((n, i) => ({ n, size: sizes[i], font: fonts[i] })),
        (item) => item.n.component.id,
        base.redundant,
      );
      const stackGap = (stack: (typeof stacks)[number]) =>
        agreementStackGap(stack.map((item) => item.n.component));
      const rowHeight = Math.max(
        36,
        ...stacks.map(
          (stack) =>
            stack.reduce((sum, item) => sum + item.size, 0) + (stack.length - 1) * stackGap(stack),
        ),
      );
      const incoming = stacks.map(
        (stack) =>
          new Set(
            base.steps
              .filter((s) => stack.some((item) => item.n.component.id === s.target))
              .map(agreementLineKey),
          ).size,
      );
      const hub = incoming.findIndex((n) => n >= 8),
        positions = stacks.map((_, i) => i);
      if (hub >= 0) {
        const center =
          Math.floor((Math.ceil(stacks.length / count) - 1) / 2) * count +
          Math.floor((count - 1) / 2);
        [positions[hub], positions[center]] = [positions[center], positions[hub]];
      }
      stacks.forEach((stack, i) => {
        let y = top + header + Math.floor(positions[i] / count) * (rowHeight + gap);
        for (const { n, size, font } of stack) {
          nodes.push({
            ...n,
            x: left + (positions[i] % count) * cell,
            y,
            width: parameterWidth,
            height: size,
            fontSize: font,
            badgeSide: 'top',
          });
          y += size + stackGap(stack);
        }
      });
      const rowCount = Math.ceil(stacks.length / count);
      const height =
        header +
        rowCount * rowHeight +
        (rowCount - 1) * gap +
        (regional ? (base.steps.some((s) => tentative(s.facts)) ? 120 : 72) : 36);
      groups.push({
        ...g,
        x: left - (regional ? inset : 12),
        y: top - (regional ? 24 : 12),
        width: regionWidths[index],
        height: height + (regional ? 24 : 12),
        headingWidth,
        headingInset,
      });
      bottom = Math.max(bottom, top + height);
      left += regionWidths[index] + (regional ? regionGap : 24);
    }
    const upperGroups = new Set(
      bands
        .slice(0, bands.indexOf(band) + 1)
        .flat()
        .map((i) => entries[i].g.id),
    );
    const crossing = new Set(
      base.steps
        .filter((s) => {
          const a = base.nodes.find((n) => n.component.id === s.source)!.group,
            b = base.nodes.find((n) => n.component.id === s.target)!.group;
          return s.intent !== 'block' && upperGroups.has(a) !== upperGroups.has(b);
        })
        .map(agreementLineKey),
    ).size;
    top =
      bottom +
      (regional
        ? Math.max(regionSeparation, base.steps.some((s) => tentative(s.facts)) ? 108 : 0) +
          Math.max(0, crossing - 1) * agreementLanePitch +
          agreementLanePitch
        : 72);
  }
  return {
    nodes,
    groups: base.groups.length ? groups : [],
    steps: base.steps,
    escapes: base.escapes,
    ...(base.redundant ? { redundant: base.redundant } : {}),
    // 「詳細」は列の間を広げるので、区画の右の枠まで図に入れる。
    width: Math.max(
      width,
      ...nodes.map((n) => n.x + n.width + 48),
      ...((base.parameters || sideLanes) && base.groups.length
        ? groups.map((g) => g.x + g.width + 24)
        : []),
    ),
    height: Math.max(312, top - 48),
  };
}

/** 線ごとに専用の通路を割り当てる、横に長い退避配置。 */
export function fallbackAgreement(base: AgreementMap): AgreementMap {
  const map = grid(base, 960, 0, corridorGap(base));
  if (map.redundant)
    try {
      return assignedAgreement(map, map.redundant);
    } catch {
      // 組を縦に積むと間隔を保てない図は、1 台ずつ離して置く。
    }
  return assignedAgreement(map);
}

function corridorGap(base: AgreementMap): number {
  const grouped = lineBundles(base);
  return Math.max(
    regionSeparation,
    ...[...grouped.values()].map(
      (indexes) =>
        Math.ceil((agreementReachableBadgeWidth(base.steps, indexes) + 48) / unit) * unit,
    ),
  );
}

function lineBundles(base: AgreementMap): Map<string, number[]> {
  const grouped = new Map<string, number[]>();
  base.steps.forEach((s, i) => {
    const key = agreementLineKey(s);
    grouped.set(key, [...(grouped.get(key) ?? []), i]);
  });
  return grouped;
}

/**
 * 内容に合う箱を二次元に置き、有限の格子で空いている行・列の通路を使う配置。
 * 予算内に見つからなければ、横へ広がる退避配置にせず undefined を返す。
 */
export function routedAgreement(base: AgreementMap): AgreementMap | undefined {
  const bundleCount = lineBundles(base).size;
  const regionGap = corridorGap(base);
  // 束が多いと格子の候補検査が増えるため、初めから本数で決まる通路へ割り当てる。
  if (bundleCount > 32) return;
  const tentativeBundles = new Set(
    base.steps.filter((s) => tentative(s.facts)).map(agreementLineKey),
  ).size;
  const start = Math.max(
    bundleCount > 16 ? 4 : 0,
    tentativeBundles > 2 ? Math.ceil(tentativeBundles / 3) : 0,
  );
  const groupOf = new Map(base.nodes.map((n) => [n.component.id, n.group]));
  const internal =
    !base.escapes &&
    base.groups.length > 0 &&
    base.steps.some((s) => s.intent !== 'block' && groupOf.get(s.source) === groupOf.get(s.target));
  // 横へ広がる退避配置の前に、列を減らして行を足す配置を試す。それでも通らなければ、
  // 最後に区画内の部品の順を逆にした配置も試す。記述順と列数を保つ配置を優先する。
  // どの配置も同じ間隔の検査で確かめる。
  const attempts = [
    ...Array.from({ length: 4 }, (_, i) => [start + i, 0]),
    ...Array.from({ length: 4 }, (_, i) => [start + i, 1]),
    ...Array.from({ length: Math.max(0, 8 - start) }, (_, i) => [start + 4 + i, 0]),
    ...Array.from({ length: 4 }, (_, i) => [start + i, 2]),
  ].filter(([expansion]) => expansion < 12);
  // 枠の内側へ通路を足す配置は、同じ広がりのまま区画内の線だけが通らなかったときに試す。
  // 探索の予算は別に持ち、通路を足さない配置の分を先に使い切って退避配置へ落とさない。
  const order = attempts.flatMap(([expansion, variant]) =>
    (internal ? [0, 1, 2] : [0]).map((sideLanes) => [expansion, variant, sideLanes]),
  );
  const budgets = {
    plain: { remaining: 240_000, stuckInside: false },
    laned: { remaining: 80_000, stuckInside: false },
  };
  let stuckInside = false;
  for (const [expansion, variant, sideLanes] of order) {
    if (sideLanes && !stuckInside) continue;
    const budget = sideLanes ? budgets.laned : budgets.plain;
    if (budget.remaining <= 0) continue;
    const crowded = bundleCount > 16;
    const original = grid(
      base,
      crowded ? 960 + expansion * 96 : 960,
      expansion,
      regionGap,
      variant,
      sideLanes,
    );
    const map = {
      ...original,
      width: original.width,
      height: original.height + Math.max(120, base.steps.length * 4) + expansion * 48,
    };
    const routes = routeGrid(map, budget);
    stuckInside = !routes && budget.stuckInside;
    if (routes) {
      const height = Math.max(
        312,
        ...map.nodes.map((n) => n.y + n.height + 24),
        ...map.groups.map((g) => g.y + g.height + 24),
        ...[...routes.values()].flatMap((r) => [
          r.badge.y + r.badge.height + 24,
          ...r.points.map((p) => p.y + 24),
          ...(r.leader?.map((p) => p.y + 24) ?? []),
        ]),
      );
      const ready = { ...map, height, corridors: routes };
      const violations = agreementSpacingViolations(ready);
      if (!violations.length) return ready;
    }
  }
  return;
}

function routeGrid(
  map: AgreementMap,
  // stuckInside は、通らなかった線が同じ区画の中どうしの線だったかを返す。
  budget: { remaining: number; stuckInside: boolean },
): Map<string, AgreementLine> | undefined {
  const nx = Math.floor(map.width / unit) + 1,
    ny = Math.floor(map.height / unit) + 1;
  const locations: (AgreementPoint | undefined)[] = new Array(nx * ny);
  // 同じ格子点を何度も訪れるため、座標の作り直しを避ける。返す経路は別に複製する。
  const point = (id: number): AgreementPoint =>
    locations[id] ?? (locations[id] = { x: (id % nx) * unit, y: Math.floor(id / nx) * unit });
  const id = (p: AgreementPoint) => Math.round(p.y / unit) * nx + Math.round(p.x / unit);
  const inside = (p: AgreementPoint) =>
    p.x >= 12 && p.y >= 12 && p.x <= map.width - 12 && p.y <= map.height - 12;
  const headings = map.groups.map(agreementHeadingBounds);
  const frames = agreementGroupBorders(map.groups);
  const nodeMarks = map.nodes.filter((n) => tentative(n.component.facts)).map(agreementNodeBadge);
  // 仮の印の分だけ広げた組の間にも線を通さない。周りの空き 20px を含めて間がふさがる大きさにする。
  const seams = (map.redundant ?? []).flatMap((group) => {
    const members = map.nodes
      .filter((n) => group.members.includes(n.component.id))
      .sort((a, b) => a.y - b.y);
    return members.slice(1).flatMap((n, i) => {
      const top = members[i].y + members[i].height;
      return n.y - top > 40
        ? [{ x: n.x + 20, y: top + 20, width: n.width - 40, height: n.y - top - 40 }]
        : [];
    });
  });
  const fixed = [...map.nodes, ...headings, ...nodeMarks, ...seams];
  const result = new Map<string, AgreementLine>();
  const vertices: AgreementPoint[] = [];
  const vertexCache = new Map<string, boolean>();
  const separated = (points: AgreementPoint[]) =>
    points.every((p) => {
      const key = `${p.x},${p.y}`;
      let allowed = vertexCache.get(key);
      if (allowed === undefined) {
        allowed = agreementVerticesSeparated(map.nodes, [p], vertices);
        vertexCache.set(key, allowed);
      }
      return allowed;
    });
  const segments: { a: AgreementPoint; b: AgreementPoint }[] = [];
  const labels: AgreementBox[] = [];
  const leaderBoxes: AgreementBox[] = [];

  const bundles = new Map<string, { step: (typeof map.steps)[number]; indexes: number[] }>();
  map.steps.forEach((step, i) => {
    const key = agreementLineKey(step);
    const bundle = bundles.get(key) ?? { step, indexes: [] };
    bundle.indexes.push(i);
    bundles.set(key, bundle);
  });
  const widths = new Map(
    [...bundles].map(([key, b]) => [key, agreementReachableBadgeWidth(map.steps, b.indexes)]),
  );
  const incoming = new Map<string, number>();
  for (const { step } of bundles.values())
    incoming.set(step.target, (incoming.get(step.target) ?? 0) + 1);
  const ordered = [...bundles].sort(
    (a, b) =>
      Number(neighbors(b[1].step.source, b[1].step.target)) -
        Number(neighbors(a[1].step.source, a[1].step.target)) ||
      widths.get(b[0])! - widths.get(a[0])! ||
      (Math.max(incoming.get(a[1].step.target)!, incoming.get(b[1].step.target)!) >= 8
        ? incoming.get(b[1].step.target)! - incoming.get(a[1].step.target)!
        : 0),
  );
  function neighbors(source: string, target: string): boolean {
    if (source === target) return false;
    const a = map.nodes.find((n) => n.component.id === source)!,
      b = map.nodes.find((n) => n.component.id === target)!;
    const horizontal = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) >= 24;
    const vertical = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) >= 24;
    return (
      (horizontal || vertical) &&
      !map.nodes.some(
        (n) =>
          n !== a &&
          n !== b &&
          overlap(n, {
            x: Math.min(a.x, b.x),
            y: Math.min(a.y, b.y),
            width: Math.abs(a.x - b.x) + Math.min(a.width, b.width),
            height: Math.abs(a.y - b.y) + Math.min(a.height, b.height),
          }),
      )
    );
  }
  const cache = new Map<number, boolean>(),
    fixedCache = new Map<number, boolean>();
  const directionCache = new Map<number, typeof segments>();
  const existingParallel = (a: AgreementPoint, b: AgreementPoint): boolean => {
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const direction =
      Math.max(Math.abs(dx), Math.abs(dy)) < 1
        ? 4
        : dx === 0
          ? 0
          : dy === 0
            ? 1
            : dx === dy
              ? 2
              : dx === -dy
                ? 3
                : 4;
    let candidates = directionCache.get(direction);
    if (!candidates) {
      // 1px以上の線分だけ単位方向で広めに取り出し、短い問い合わせは全件を検査する。
      const x = direction === 0 ? 0 : 1,
        y = direction === 1 ? 0 : direction === 3 ? -1 : 1;
      candidates =
        direction === 4
          ? segments
          : segments.filter((s) => Math.abs(x * (s.b.y - s.a.y) - y * (s.b.x - s.a.x)) <= 1e-6);
      directionCache.set(direction, candidates);
    }
    for (const s of candidates) if (parallel(a, b, s.a, s.b)) return true;
    return false;
  };
  // 格子の隣接辺は配列で記録し、向きを逆にした同じ辺も再検査しない。
  const occupancy = agreementGridOccupancy(map.width, map.height, fixed);
  const fixedGrid = new Uint8Array(nx * ny * 8),
    freeGrid = new Uint8Array(nx * ny * 8);
  const reverseDirection = [1, 0, 3, 2, 7, 6, 5, 4];
  const invalidate = (): void => {
    // 線を一本確定するたび、予約した端・曲がり角に対する判定もやり直す。
    vertexCache.clear();
    cache.clear();
    freeGrid.fill(0);
    directionCache.clear();
  };
  let activeBoundary: AgreementBox | undefined;
  let sourceGroup = '',
    targetGroup: string | undefined;
  const groupAllowed = (a: AgreementPoint, b: AgreementPoint) =>
    agreementGroupSegmentAllowed(map.groups, sourceGroup, targetGroup, a, b, true);
  const orthogonal = ['network', 'security'].includes(map.steps[0]?.perspective);
  const within = (p: AgreementPoint) =>
    !activeBoundary ||
    (p.x >= activeBoundary.x &&
      p.x <= activeBoundary.x + activeBoundary.width &&
      p.y >= activeBoundary.y &&
      p.y <= activeBoundary.y + activeBoundary.height);
  const fixedAllowed = (a: AgreementPoint, b: AgreementPoint): boolean => {
    if (!inside(a) || !inside(b)) return false;
    for (const r of fixed) if (hits(a, b, r)) return false;
    return true;
  };
  const changingAllowed = (a: AgreementPoint, b: AgreementPoint): boolean => {
    for (const r of labels) if (hits(a, b, r)) return false;
    for (const r of leaderBoxes) if (hits(a, b, r, 1)) return false;
    return !existingParallel(a, b);
  };
  // 区画の上枠から最上段の部品の手前までは、外から来た線が区画名をよけて上の口へ回り込める。
  // 区画名そのものは fixed の障害物として避ける。
  const headingBands = map.groups.map((g) => ({
    x: g.x,
    y: g.y,
    width: g.width,
    height:
      Math.min(...map.nodes.filter((n) => n.group === g.id).map((n) => n.y)) -
      agreementLanePitch -
      g.y,
  }));
  const inBand = (a: AgreementPoint, b: AgreementPoint) =>
    headingBands.some(
      (r) =>
        r.height >= 0 &&
        [a, b].every(
          // 左右の枠は含めない。帯から横へ出て同じ区画へ入り直す線を作らないため。
          (p) => p.x > r.x && p.x < r.x + r.width && p.y >= r.y && p.y <= r.y + r.height,
        ),
    );
  const extraAllowed = (a: AgreementPoint, b: AgreementPoint, extra: AgreementBox[]): boolean => {
    if (!within(a) || !within(b) || !groupAllowed(a, b)) return false;
    if (
      externalTransit &&
      !inBand(a, b) &&
      map.groups.some(
        (g) =>
          [sourceGroup, targetGroup].includes(g.id) &&
          hits(
            a,
            b,
            { x: g.x + 0.1, y: g.y + 0.1, width: g.width - 0.2, height: g.height - 0.2 },
            0,
          ),
      )
    )
      return false;
    for (const r of extra) if (hits(a, b, r)) return false;
    return true;
  };
  const allowed = (a: AgreementPoint, b: AgreementPoint, extra: AgreementBox[] = []) => {
    const key = id(a) * (nx * ny) + id(b);
    let free = cache.get(key);
    if (free === undefined) {
      let basic = fixedCache.get(key);
      if (basic === undefined) {
        basic = fixedAllowed(a, b);
        fixedCache.set(key, basic);
      }
      free = basic && changingAllowed(a, b);
      cache.set(key, free);
    }
    return free && extraAllowed(a, b, extra);
  };
  const gridAllowed = (
    from: number,
    to: number,
    direction: number,
    a: AgreementPoint,
    b: AgreementPoint,
    extra: AgreementBox[],
  ): boolean => {
    const key = from * 8 + direction,
      reverse = to * 8 + reverseDirection[direction];
    let state = freeGrid[key];
    if (!state) {
      let basic = fixedGrid[key];
      if (!basic) {
        const occupancyState = occupancy(from, to, direction);
        basic =
          occupancyState === 1
            ? 1
            : occupancyState === 2
              ? inside(a) && inside(b)
                ? 2
                : 1
              : fixedAllowed(a, b)
                ? 2
                : 1;
        fixedGrid[key] = fixedGrid[reverse] = basic;
      }
      state = basic === 2 && changingAllowed(a, b) ? 2 : 1;
      freeGrid[key] = freeGrid[reverse] = state;
    }
    return state === 2 && extraAllowed(a, b, extra);
  };
  type Port = { end: AgreementPoint; out: AgreementPoint };
  let externalTransit = false;
  const ports = (n: AgreementMap['nodes'][number]): Port[] => {
    const list: Port[] = [];
    for (let x = n.x + 12; x < n.x + n.width; x += 24) {
      list.push(
        { end: { x, y: n.y }, out: { x, y: n.y - 24 } },
        { end: { x, y: n.y + n.height }, out: { x, y: n.y + n.height + 24 } },
      );
    }
    for (let y = n.y + 12; y < n.y + n.height; y += 24) {
      list.push(
        { end: { x: n.x, y }, out: { x: n.x - 24, y } },
        { end: { x: n.x + n.width, y }, out: { x: n.x + n.width + 48, y } },
      );
    }
    if (!orthogonal && !externalTransit)
      for (const p of [...list]) {
        if (p.end.y === p.out.y) {
          list.push(
            { end: p.end, out: { x: p.out.x, y: p.out.y - 24 } },
            { end: p.end, out: { x: p.out.x, y: p.out.y + 24 } },
          );
        } else
          list.push(
            { end: p.end, out: { x: p.out.x - 24, y: p.out.y } },
            { end: p.end, out: { x: p.out.x + 24, y: p.out.y } },
          );
      }
    if (!orthogonal && !externalTransit && n.height >= 36) {
      const y = n.y + 24;
      list.push(
        { end: { x: n.x, y }, out: { x: n.x - 24, y: y + 24 } },
        { end: { x: n.x + n.width, y }, out: { x: n.x + n.width + 48, y: y + 24 } },
      );
    }
    if (externalTransit) {
      const g = map.groups.find((g) => g.id === n.group);
      if (g)
        for (const p of list) {
          const out = { ...p.out };
          if (out.x < p.end.x) out.x = Math.min(out.x, g.x - 36);
          if (out.x > p.end.x) out.x = Math.max(out.x, g.x + g.width + 36);
          if (out.y < p.end.y) out.y = Math.min(out.y, g.y - 36);
          if (out.y > p.end.y) out.y = Math.max(out.y, g.y + g.height + 36);
          // 左上の区画名を横切る口は延ばさず、区画名の下で曲がって出入りさせる。
          if (!headings.some((h) => hits(p.end, out, h))) p.out = out;
        }
    }
    if (activeBoundary && !map.escapes) {
      // 右の口は48px先で曲がる。枠までにその幅がなければ、左の口と同じ24px先で曲げる。
      const right = activeBoundary.x + activeBoundary.width - agreementLanePitch;
      for (const p of list)
        if (p.end.x === n.x + n.width && p.out.x > right)
          p.out = { ...p.out, x: p.end.x + agreementLanePitch };
    }
    return list.filter(
      (p) =>
        inside(p.out) &&
        within(p.out) &&
        groupAllowed(p.end, p.out) &&
        separated([p.end]) &&
        !leaderBoxes.some((r) => hits(p.end, p.out, r, 1)) &&
        ![...fixed.filter((b) => b !== n), ...labels].some((r) => hits(p.end, p.out, r)) &&
        !existingParallel(p.end, p.out),
    );
  };
  const search = (
    starts: Port[],
    targets: Port[],
    extra: AgreementBox[],
  ): AgreementPoint[] | undefined => {
    const goal = new Map(targets.map((p) => [id(p.out), p]));
    if (!starts.length || !targets.length) return;
    const cost = new Float64Array(nx * ny);
    cost.fill(Infinity);
    const prev = new Int32Array(nx * ny);
    prev.fill(-1);
    const source = new Map<number, Port>();
    const root = new Int32Array(nx * ny);
    const queue: { id: number; cost: number; score: number }[] = [];
    const push = (item: (typeof queue)[number]) => {
      queue.push(item);
      let i = queue.length - 1;
      while (i) {
        const p = (i - 1) >> 1;
        if (queue[p].score <= item.score) break;
        queue[i] = queue[p];
        i = p;
      }
      queue[i] = item;
    };
    const pop = () => {
      const first = queue[0],
        last = queue.pop()!;
      if (queue.length) {
        let i = 0;
        while (i * 2 + 1 < queue.length) {
          let c = i * 2 + 1;
          if (c + 1 < queue.length && queue[c + 1].score < queue[c].score) c++;
          if (queue[c].score >= last.score) break;
          queue[i] = queue[c];
          i = c;
        }
        queue[i] = last;
      }
      return first;
    };
    const bounds = {
      left: Math.min(...targets.map((t) => t.out.x)),
      right: Math.max(...targets.map((t) => t.out.x)),
      top: Math.min(...targets.map((t) => t.out.y)),
      bottom: Math.max(...targets.map((t) => t.out.y)),
    };
    const heuristic = (p: AgreementPoint) =>
      1.2 *
      Math.hypot(
        Math.max(0, bounds.left - p.x, p.x - bounds.right),
        Math.max(0, bounds.top - p.y, p.y - bounds.bottom),
      );
    for (const port of starts) {
      const at = id(port.out);
      if (!within(port.end) || !within(port.out) || extra.some((b) => hits(port.end, port.out, b)))
        continue;
      const approach = Math.hypot(port.end.x - port.out.x, port.end.y - port.out.y);
      cost[at] = approach;
      source.set(at, port);
      root[at] = at;
      push({ id: at, cost: approach, score: approach + heuristic(port.out) });
    }
    let chain: AgreementPoint[] = [];
    const append = (x: number, y: number) => {
      const last = chain.at(-1),
        before = chain.at(-2);
      if (
        last &&
        before &&
        (last.x - before.x) * (y - last.y) === (last.y - before.y) * (x - last.x) &&
        (last.x - before.x) * (x - last.x) + (last.y - before.y) * (y - last.y) >= 0
      ) {
        last.x = x;
        last.y = y;
      } else chain.push({ x, y });
    };
    const selfHits = (a: AgreementPoint, b: AgreementPoint) => {
      for (let i = 1; i < chain.length; i++)
        if (parallel(a, b, chain[i - 1], chain[i])) return true;
      return false;
    };
    const neighbors = orthogonal
      ? [-1, 1, -nx, nx]
      : [-1, 1, -nx, nx, -nx - 1, -nx + 1, nx - 1, nx + 1];
    let visits = 0;
    while (queue.length && visits++ < 6000 && budget.remaining-- > 0) {
      const current = pop();
      if (current.cost !== cost[current.id]) continue;
      const p = point(current.id);
      chain = [];
      let at = current.id,
        hops = 0;
      while (at >= 0 && hops++ < 10000) {
        append((at % nx) * unit, Math.floor(at / nx) * unit);
        if (prev[at] < 0) {
          const end = source.get(at)!.end;
          append(end.x, end.y);
          break;
        }
        at = prev[at];
      }
      chain.reverse();
      const target = goal.get(current.id);
      if (
        target &&
        (source.get(root[current.id])!.end.x !== target.end.x ||
          source.get(root[current.id])!.end.y !== target.end.y) &&
        groupAllowed(target.out, target.end) &&
        !extra.some((b) => hits(target.end, target.out, b)) &&
        !existingParallel(target.end, target.out) &&
        !leaderBoxes.some((r) => hits(target.end, target.out, r, 1)) &&
        separated(compact([...chain, target.end])) &&
        !selfHits(target.out, target.end)
      ) {
        const points = [target.end];
        let at = current.id;
        while (at >= 0) {
          points.push(point(at));
          if (prev[at] < 0) {
            points.push(source.get(at)!.end);
            break;
          }
          at = prev[at];
        }
        return points.reverse();
      }
      for (let direction = 0; direction < neighbors.length; direction++) {
        const next = current.id + neighbors[direction];
        if (next < 0 || next >= cost.length) continue;
        const q = point(next);
        if (
          Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y)) !== unit ||
          !gridAllowed(current.id, next, direction, p, q, extra) ||
          selfHits(p, q)
        )
          continue;
        const before =
          prev[current.id] >= 0 ? point(prev[current.id]) : source.get(root[current.id])!.end;
        const bend = (p.x - before.x) * (q.y - p.y) !== (p.y - before.y) * (q.x - p.x);
        if (bend && !separated([p])) continue;
        const value = current.cost + Math.hypot(p.x - q.x, p.y - q.y) + (bend ? 24 : 0);
        if (value >= cost[next]) continue;
        cost[next] = value;
        prev[next] = current.id;
        root[next] = root[current.id];
        push({ id: next, cost: value, score: value + heuristic(q) });
      }
    }
  };
  for (const [key, { step, indexes }] of ordered) {
    activeBoundary = undefined;
    invalidate();
    const source = map.nodes.find((n) => n.component.id === step.source)!,
      target = map.nodes.find((n) => n.component.id === step.target)!;
    sourceGroup = source.group;
    targetGroup = step.intent === 'block' ? undefined : target.group;
    externalTransit = step.intent !== 'block' && source.group !== target.group;
    // 同じ区画の部品どうしの線は枠の外へ回さない。外へ出ると、区画をまたぐ通信に見える。
    const internal = !map.escapes && step.intent !== 'block' && source.group === target.group;
    if (internal) activeBoundary = map.groups.find((g) => g.id === source.group);
    let from = ports(source).filter(
        (p) =>
          ![...result.values()].some(
            (r) => Math.hypot(r.points[0].x - p.end.x, r.points[0].y - p.end.y) < 10,
          ),
      ),
      to = ports(target).filter(
        (p) =>
          ![...result.values()].some((r) => Math.hypot(r.endX - p.end.x, r.endY - p.end.y) < 10),
      );
    if (source === target) {
      from = from.filter((p) => p.end.x === source.x + source.width || p.end.y === source.y);
      to = to.filter((p) => p.end.x === target.x || p.end.y === target.y + target.height);
    }
    let boundary = false;
    const sides = new Map<string, 'top' | 'bottom' | 'left' | 'right'>();
    if (step.intent === 'block') {
      const group = map.groups.find((g) => g.id === source.group),
        other = map.groups.find((g) => g.id === target.group);
      boundary =
        !!group &&
        !!other &&
        group.id !== other.id &&
        !group.undecided &&
        !other.undecided &&
        ['network', 'security'].includes(step.perspective) &&
        source.component.facts.find(
          (f) => f.key === (step.perspective === 'network' ? 'zone' : 'trustLevel'),
        )?.value !==
          target.component.facts.find(
            (f) => f.key === (step.perspective === 'network' ? 'zone' : 'trustLevel'),
          )?.value;
      // 同じ区画の別の部品へ向けて止める線も区画の外へ出さない。外へ出ると区画への再進入になる。
      // 自分自身への停止は区画の外で止まってもよいため、制限しない。
      activeBoundary =
        boundary || (group && group.id === other?.id && !group.undecided && source !== target)
          ? group
          : undefined;
      const candidates: Port[] = [];
      const dx = target.x + target.width / 2 - source.x - source.width / 2,
        dy = target.y + target.height / 2 - source.y - source.height / 2;
      const usable = (p: Port) => {
        const box = { x: p.end.x - 9, y: p.end.y - 9, width: 18, height: 18 };
        return (
          inside(p.end) &&
          (p.out.x === p.end.x && p.out.y === p.end.y
            ? agreementGroupSegmentAllowed(map.groups, source.group, undefined, p.out, p.end)
            : groupAllowed(p.out, p.end)) &&
          ![...fixed, ...labels].some((r) => overlap(box, r, 16)) &&
          !segments.some((s) => hits(s.a, s.b, box)) &&
          !fixed.some((r) => hits(p.end, p.out, r))
        );
      };
      if (boundary) {
        const primary =
          Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'top' : 'bottom';
        // 受け手の方向の辺が区画名や他の線でふさがれていれば、もう一方の軸の辺で止める。
        const secondary =
          primary === 'left' || primary === 'right'
            ? dy < 0
              ? 'top'
              : 'bottom'
            : dx < 0
              ? 'left'
              : 'right';
        const box = group!;
        for (const side of [primary, secondary] as const) {
          const sideCandidates: Port[] = [];
          if (side === 'top' || side === 'bottom')
            for (let x = box.x + 12; x < box.x + box.width; x += 12) {
              const y = side === 'top' ? box.y : box.y + box.height;
              sideCandidates.push({
                end: { x, y },
                out: { x, y: y + (side === 'top' ? 24 : -24) },
              });
              sides.set(`${x},${y}`, side);
            }
          else
            for (let y = box.y + 12; y < box.y + box.height; y += 12) {
              const x = side === 'left' ? box.x : box.x + box.width;
              sideCandidates.push({
                end: { x, y },
                out: { x: x + (side === 'left' ? 24 : -24), y },
              });
              sides.set(`${x},${y}`, side);
            }
          to = sideCandidates.filter(usable);
          if (to.length) break;
        }
      } else {
        for (let y = 24; y < map.height - 24; y += 24)
          for (let x = 24; x < map.width - 24; x += 24) {
            const sx = x - source.x - source.width / 2,
              sy = y - source.y - source.height / 2;
            if (
              Math.hypot(sx, sy) < 200 &&
              (source === target
                ? sy > source.height / 2 + 60 || sx < -source.width / 2 - 60
                : sx * dx + sy * dy > 0)
            )
              candidates.push({ end: { x, y }, out: { x, y } });
          }
        to = candidates.filter(usable);
      }
    }
    if (!from.length || !to.length) {
      budget.stuckInside = internal;
      return;
    }
    const width = widths.get(key)!,
      status = indexes.some((i) => tentative(map.steps[i].facts));
    const leaves = (n: AgreementBox, p: AgreementPoint, q: AgreementPoint) =>
      (p.x === n.x && q.x < p.x) ||
      (p.x === n.x + n.width && q.x > p.x) ||
      (p.y === n.y && q.y < p.y) ||
      (p.y === n.y + n.height && q.y > p.y);
    const direct =
      step.intent !== 'block' && source !== target
        ? from
            .flatMap((a) =>
              to
                .filter((b) => leaves(source, a.end, b.end) && leaves(target, b.end, a.end))
                .map((b) => [a.end, b.end]),
            )
            .filter(
              ([a, b]) =>
                (a.x === b.x || a.y === b.y) &&
                groupAllowed(a, b) &&
                !fixed.filter((n) => n !== source && n !== target).some((n) => hits(a, b, n)) &&
                changingAllowed(a, b) &&
                separated([a, b]),
            )
            .sort(
              (a, b) =>
                Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) -
                Math.hypot(b[0].x - b[1].x, b[0].y - b[1].y),
            )[0]
        : undefined;
    let routed = false;
    for (const straight of direct ? [true, false] : [false]) {
      const path = straight ? direct : search(from, to, []);
      if (!path) {
        continue;
      }
      let points = compact(path);
      const ownStops =
        step.intent === 'block'
          ? [{ x: points.at(-1)!.x - 9, y: points.at(-1)!.y - 9, width: 18, height: 18 }]
          : [];
      let found:
        | { badge: AgreementBox; x: number; y: number; leader?: AgreementPoint[] }
        | undefined;
      for (let i = 1; i < points.length && !found; i++) {
        const a = points[i - 1],
          b = points[i];
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        // 短い区間では決まった割合の点がどれも空きを満たさないことがあるため、
        // 中央に近い順に 6px 刻みでも探す。
        const fine = Array.from(
          { length: Math.max(0, Math.floor(length / 6) - 1) },
          (_, k) => ((k + 1) * 6) / length,
        ).sort((p, q) => Math.abs(p - 0.5) - Math.abs(q - 0.5));
        for (const t of [0.5, 1 / 3, 2 / 3, 0.25, 0.75, ...fine]) {
          const x = a.x + (b.x - a.x) * t,
            y = a.y + (b.y - a.y) * t;
          const badge = {
            x: x - width / 2 - 2,
            y: y - 13,
            width: width + 4,
            height: status ? 58 : 26,
          };
          if (
            badge.x < 4 ||
            badge.y < 4 ||
            badge.x + badge.width > map.width - 4 ||
            badge.y + badge.height > map.height - 4
          )
            continue;
          if (
            frames.some((r) => overlap(badge, r, 20)) ||
            [...fixed, ...labels, ...leaderBoxes].some((r) => overlap(badge, r, 16)) ||
            ownStops.some((r) => overlap(badge, r, 16)) ||
            segments.some((s) => hits(s.a, s.b, badge)) ||
            (status &&
              points
                .slice(1)
                .some((p, j) =>
                  hits(points[j], p, { x: x - 15, y: y + 15, width: 30, height: 28 }, 4),
                )) ||
            points.slice(1).some((p, j) => j !== i - 1 && hits(points[j], p, badge, 4))
          )
            continue;
          found = { badge, x, y };
          break;
        }
      }
      if (!found && (!orthogonal || status)) {
        // 全候補を作って距離順に並べず、同じ優先順で最初の空きを選ぶ。
        leader: for (const distance of [28, 44, 60, 84, 108])
          for (let i = 1; i < points.length; i++)
            for (const t of [0.5, 0.25, 0.75]) {
              const a = points[i - 1],
                b = points[i],
                anchor = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
              for (const offset of [distance, -distance])
                for (const axis of ['x', 'y'] as const) {
                  const center = { ...anchor, [axis]: anchor[axis] + offset };
                  const { x, y } = center;
                  const badge = {
                    x: x - width / 2 - 2,
                    y: y - 13,
                    width: width + 4,
                    height: status ? 58 : 26,
                  };
                  if (
                    badge.x < 4 ||
                    badge.y < 4 ||
                    badge.x + badge.width > map.width - 4 ||
                    badge.y + badge.height > map.height - 4
                  )
                    continue;
                  const corridor = {
                    x: Math.min(x, anchor.x) - 0.1,
                    y: Math.min(y, anchor.y) - 0.1,
                    width: Math.abs(x - anchor.x) + 0.2,
                    height: Math.abs(y - anchor.y) + 0.2,
                  };
                  if (
                    !groupAllowed(anchor, center) ||
                    (internal && !within(center)) ||
                    frames.some((r) => overlap(badge, r, 20)) ||
                    [...fixed, ...labels].some(
                      (r) => overlap(badge, r, 16) || hits(anchor, center, r),
                    ) ||
                    ownStops.some((r) => overlap(badge, r, 16)) ||
                    segments.some(
                      (s) =>
                        hits(s.a, s.b, badge) ||
                        hits(s.a, s.b, corridor, 0) ||
                        parallel(anchor, center, s.a, s.b),
                    )
                  )
                    continue;
                  if (
                    status &&
                    hits(anchor, center, { x: x - 15, y: y + 15, width: 30, height: 28 }, 4)
                  )
                    continue;
                  if (
                    points
                      .slice(1)
                      .some(
                        (p, j) =>
                          hits(points[j], p, badge, 4) ||
                          parallel(anchor, center, points[j], p) ||
                          (j !== i - 1 && hits(points[j], p, corridor, 0)),
                      )
                  )
                    continue;
                  const tip = points.at(-1)!;
                  if (
                    hits(anchor, center, { x: tip.x - 10, y: tip.y - 10, width: 20, height: 20 }, 1)
                  )
                    continue;
                  found = { badge, x, y, leader: [anchor, center] };
                  break leader;
                }
            }
      }
      // 直結で札を置けなければ、札を通す専用の迂回より先に通常の経路を試す。
      if (!found && !straight) {
        // 停止線は受け手まで行かないため、送り手と最も近い止まり位置の中間に札を探す。
        const center = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
        const stop =
          step.intent === 'block'
            ? to.reduce((best, p) =>
                Math.hypot(p.end.x - center.x, p.end.y - center.y) <
                Math.hypot(best.end.x - center.x, best.end.y - center.y)
                  ? p
                  : best,
              ).end
            : undefined;
        const anchor = stop
          ? { x: (center.x + stop.x) / 2, y: (center.y + stop.y) / 2 }
          : {
              x: (source.x + target.x + source.width) / 2,
              y: (source.y + target.y + source.height) / 2,
            };
        const candidates: { badge: AgreementBox; x: number; y: number }[] = [];
        for (let y = 24; y < map.height - 24; y += unit)
          for (let x = 24; x < map.width - 24; x += unit) {
            const badge = {
              x: x - width / 2 - 2,
              y: y - 13,
              width: width + 4,
              height: status ? 58 : 26,
            };
            if (
              badge.x < 4 ||
              badge.y < 4 ||
              badge.x + badge.width > map.width - 4 ||
              badge.y + badge.height > map.height - 4
            )
              continue;
            candidates.push({ badge, x, y });
          }
        candidates.sort(
          (a, b) =>
            Math.abs(a.x - anchor.x) +
            Math.abs(a.y - anchor.y) -
            Math.abs(b.x - anchor.x) -
            Math.abs(b.y - anchor.y),
        );
        // 使うのは近い空き24個だけなので、重い交差検査は距離順に必要な分だけ行う。
        let attempts = 0;
        for (const candidate of candidates) {
          const { x, y, badge } = candidate;
          if (
            frames.some((r) => overlap(badge, r, 20)) ||
            [...fixed, ...labels, ...leaderBoxes].some((r) => overlap(badge, r, 16)) ||
            ownStops.some((r) => overlap(badge, r, 16)) ||
            segments.some((s) => hits(s.a, s.b, badge))
          )
            continue;
          if (attempts++ === 24) break;
          const half = Math.ceil((width / 2 + 24) / unit) * unit;
          let left = { x: x - half, y },
            right = { x: x + half, y };
          if (target.x < source.x) [left, right] = [right, left];
          if (!allowed(left, right)) continue;
          const first = search(from, [{ end: left, out: left }], [badge]);
          if (!first) continue;
          const size = segments.length;
          compact(first)
            .slice(1)
            .forEach((p, i) => segments.push({ a: compact(first)[i], b: p }));
          segments.push({ a: left, b: right });
          invalidate();
          const second = search([{ end: right, out: right }], to, [badge]);
          segments.length = size;
          invalidate();
          if (!second) continue;
          const candidatePoints = compact([...first, right, ...second]);
          if (!separated(candidatePoints)) continue;
          // 札を先に決めた経路は、後から決まる停止印と区画の出入りもここで確かめる。
          const stop = candidatePoints.at(-1)!;
          if (
            (step.intent === 'block' &&
              overlap(badge, { x: stop.x - 9, y: stop.y - 9, width: 18, height: 18 }, 16)) ||
            !agreementRegionPassageAllowed(map, step, candidatePoints)
          )
            continue;
          points = candidatePoints;
          found = candidate;
          break;
        }
      }
      if (!found) {
        continue;
      }
      result.set(key, {
        points: points.map((p) => ({ x: p.x, y: p.y })),
        d: points.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' '),
        ...found,
        endX: points.at(-1)!.x,
        endY: points.at(-1)!.y,
        boundary,
        boundarySide: sides.get(`${points.at(-1)!.x},${points.at(-1)!.y}`),
      });
      vertices.push(...points);
      if (step.intent === 'block')
        labels.push({ x: points.at(-1)!.x - 9, y: points.at(-1)!.y - 9, width: 18, height: 18 });
      labels.push(found.badge);
      if (found.leader) {
        const [a, b] = found.leader;
        segments.push({ a, b });
        leaderBoxes.push({
          x: Math.min(a.x, b.x) - 0.1,
          y: Math.min(a.y, b.y) - 0.1,
          width: Math.abs(b.x - a.x) + 0.2,
          height: Math.abs(b.y - a.y) + 0.2,
        });
      }
      invalidate();
      points.slice(1).forEach((p, i) => segments.push({ a: points[i], b: p }));
      invalidate();
      routed = true;
      break;
    }
    if (!routed) {
      budget.stuckInside = internal;
      return;
    }
  }

  return result;
}
