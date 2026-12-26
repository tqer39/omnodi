import type {
  AgreementGroup,
  AgreementLine,
  AgreementMap,
  AgreementNode,
  AgreementPoint,
} from './agreement-view.js';
import {
  agreementHeading,
  agreementLineKey,
  agreementReachableBadgeWidth,
  agreementSpacingViolations,
  agreementStackGap,
  agreementStacks,
  tentative,
} from './agreement-view.js';

const unit = 12;
const pitch = 24;
/** 線・札・停止印と、区画の枠や通路との間に取る幅。停止印の半分と 20px の空きが入る。 */
const margin = 36;
const columnGap = 48;
const roundUp = (value: number) => Math.ceil(value / unit) * unit;

interface Bundle {
  key: string;
  step: AgreementMap['steps'][number];
  badgeWidth: number;
  tentative: boolean;
  boundary: boolean;
  internal: boolean;
}
/** 部品の口から横へ出る 1 本の行。どの行にも線の端は 1 つだけ置く。 */
interface Row {
  bundle: Bundle;
  end: 'source' | 'target';
  node: AgreementNode;
  x: number;
  y: number;
  /** 積んだ組は上下の辺が隣の部品でふさがるので、右の辺から直接出入りする。 */
  side?: boolean;
}

/**
 * 探索で収まらない密な図の配置。区画を縦に積み、部品を 2 列に置く。
 * 線は部品の下から出て上から入り、1 本ずつ別の行で右の縦の通路へつなぐ。
 * 通路は上下の範囲が重ならない線どうしで使い回すので、幅は線の本数に比例しない。
 * 1 台あれば動く組は 1 段を使って縦に積み、右の列を空けて横から線をつなぐ。
 */
export function assignedAgreement(base: AgreementMap): AgreementMap {
  const groupOf = new Map(base.nodes.map((n) => [n.component.id, n.group]));
  const bundles = lineBundles(base);
  const outgoing = (n: AgreementNode) => bundles.filter((b) => b.step.source === n.component.id);
  const incoming = (n: AgreementNode) =>
    bundles.filter((b) => b.step.target === n.component.id && b.step.intent !== 'block');
  // 上の辺は、右上に出る仮の印を避けた幅だけを口に使う。入り切らない分は下の辺へ回す。
  const topPorts = (width: number) => Math.max(0, Math.floor((width - 72) / pitch) + 1);
  const bottomPorts = (width: number) => Math.floor((width - 24) / pitch) + 1;
  const fitted = (n: AgreementNode) => {
    let width = roundUp(n.width);
    while (
      outgoing(n).length + Math.max(0, incoming(n).length - topPorts(width)) >
      bottomPorts(width)
    )
      width += pitch;
    return width;
  };

  const grouping: AgreementGroup[] = base.groups.length
    ? base.groups
    : [{ id: '', label: '', x: 0, y: 0, width: 0, height: 0, tentative: false, undecided: true }];
  const regional = base.groups.length > 0;
  const cells = grouping
    .map((group) => {
      const tiers: { nodes: AgreementNode[]; stacked: boolean }[] = [];
      const members = base.nodes.filter((n) => !regional || n.group === group.id);
      for (const stack of agreementStacks(members, (n) => n.component.id, base.redundant)) {
        const stacked = stack.length > 1;
        const nodes = stack.map((n): AgreementNode => ({
          ...n,
          width: stacked ? roundUp(n.width) : fitted(n),
          badgeSide: 'top',
        }));
        const last = tiers.at(-1);
        if (!stacked && last && !last.stacked && last.nodes.length === 1) last.nodes.push(...nodes);
        else tiers.push({ nodes, stacked });
      }
      return { group, tiers };
    })
    .filter((c) => c.tiers.length);
  const columnWidth = [0, 1].map((column) =>
    Math.max(
      0,
      ...cells
        .flatMap((c) => c.tiers)
        .flatMap((t) => (t.stacked ? (column ? [] : t.nodes) : t.nodes.slice(column, column + 1)))
        .map((n) => n.width),
    ),
  );
  const left = regional ? pitch + margin : pitch;
  const columnX = [left, left + columnWidth[0] + columnGap];
  const contentRight = columnWidth[1] ? columnX[1] + columnWidth[1] : left + columnWidth[0];

  const rows: Row[] = [];
  const badgeX = (row: Row) => row.x + pitch + row.bundle.badgeWidth / 2;
  // 札と停止印のある行は、上下の線とほかの札から 16px 以上離れるように間を広げる。
  const above = (row: Row) => (row.end === 'source' ? 13 : 0);
  const below = (row: Row) => (row.end === 'source' ? (row.bundle.tentative ? 45 : 13) : 0);
  const step = (upper: Row | undefined, lower: Row) =>
    upper ? Math.max(pitch, roundUp(below(upper) + above(lower) + 20)) : 0;

  const groups: AgreementGroup[] = [];
  let top = pitch;
  for (const { group, tiers } of cells) {
    const headingWidth = contentRight - left + margin;
    const heading = agreementHeading({ ...group, width: headingWidth }).lines.length * 19;
    let y = top + (regional ? roundUp(heading + 6 + 20) : 0);
    let previous: Row | undefined;
    const place = (row: Row) => {
      y += step(previous, row);
      row.y = y;
      previous = row;
      rows.push(row);
    };
    for (const [i, { nodes: tier, stacked }] of tiers.entries()) {
      if (stacked) {
        // 最初の部品の上に出る仮の印と、前の段の線・札との間を空ける。
        y += previous ? roundUp(below(previous) + 44) : pitch;
        previous = undefined;
        for (const [j, node] of tier.entries()) {
          if (j) y += agreementStackGap(tier.map((n) => n.component));
          node.x = columnX[0];
          node.y = y;
          let at = y + pitch;
          const connect = (bundle: Bundle, end: Row['end']) => {
            const row: Row = { bundle, end, node, x: node.x + node.width, y: at, side: true };
            if (previous) row.y = Math.max(at, previous.y + step(previous, row));
            at = row.y;
            previous = row;
            rows.push(row);
          };
          for (const b of incoming(node)) connect(b, 'target');
          for (const b of outgoing(node)) connect(b, 'source');
          node.height = Math.max(roundUp(node.height), at + pitch - y);
          y += node.height;
        }
        y += margin + (previous ? pitch : 0);
        previous = undefined;
        continue;
      }
      const ports = tier.map((node, column) => {
        node.x = columnX[column];
        const into = incoming(node),
          out = outgoing(node);
        const row = (bundle: Bundle, end: Row['end'], slot: number): Row => ({
          bundle,
          end,
          node,
          x: node.x + 12 + slot * pitch,
          y: 0,
        });
        const count = topPorts(node.width);
        const upper = into.slice(0, count);
        const spilled = into.slice(count);
        return {
          upper: upper.map((b, slot) => row(b, 'target', slot)),
          lower: [
            ...out.map((b, slot) => row(b, 'source', slot)),
            ...spilled.map((b, slot) => row(b, 'target', out.length + slot)),
          ],
        };
      });
      // 左の列の線は、右の列の口より外側の行を通す。同じ部品では右の口ほど部品に近い行を使う。
      for (const { upper } of ports) for (const row of upper) place(row);
      // 仮の印は部品の上へ 24px 出るので、すぐ上の行から 20px 以上空ける。
      y += previous
        ? Math.max(48, roundUp(below(previous) + 44))
        : tier.some((n) => tentative(n.component.facts))
          ? 24
          : 0;
      for (const node of tier) node.y = y;
      y += roundUp(Math.max(...tier.map((n) => n.height)));
      const lower = [...ports].reverse().flatMap((p) => [...p.lower].reverse());
      if (lower.length) y += margin;
      previous = undefined;
      for (const row of lower) place(row);
      // 次の段の行がないときも、段の間に同じ空きを残す。
      if (!lower.length && i + 1 < tiers.length) y += margin;
    }
    y += Math.max(margin, previous ? roundUp(below(previous) + 24) : 0);
    groups.push({
      ...group,
      x: pitch,
      y: top,
      width: 0,
      height: y - top,
      headingWidth,
      headingInset: 10,
    });
    top = y + columnGap;
  }

  const rowOf = (bundle: Bundle, end: Row['end']) =>
    rows.find((r) => r.bundle === bundle && r.end === end)!;
  const stopX = (row: Row) => roundUp(badgeX(row) + row.bundle.badgeWidth / 2 + 30);
  const innerStart = roundUp(
    Math.max(
      contentRight + pitch,
      ...rows
        .filter((r) => r.end === 'source')
        .map((r) =>
          r.bundle.step.intent === 'block' && !r.bundle.boundary
            ? stopX(r) + margin
            : badgeX(r) + r.bundle.badgeWidth / 2 + pitch,
        ),
    ),
  );
  const crossing = bundles.filter((b) => b.step.intent !== 'block');
  const span = (b: Bundle): [number, number] => {
    const [a, z] = [rowOf(b, 'source').y, rowOf(b, 'target').y];
    return [Math.min(a, z), Math.max(a, z)];
  };
  const inner = lanes(
    crossing.filter((b) => b.internal),
    span,
  );
  const frameRight = innerStart + Math.max(0, inner.count - 1) * pitch + margin;
  const outer = lanes(
    crossing.filter((b) => !b.internal),
    span,
  );
  const outerStart = frameRight + margin;
  const width = Math.max(312, outer.count ? outerStart + outer.count * pitch : frameRight + pitch);
  for (const g of groups) g.width = frameRight - g.x;

  // 処理の流れと認証は斜めの線で描く観点なので、口の近くの角を斜めにする。
  const diagonal = !['network', 'security'].includes(base.steps[0]?.perspective);
  const port = (row: Row): AgreementPoint[] => {
    const { node, x, y } = row;
    if (row.side) return [{ x, y }];
    const up = y < node.y;
    const end = { x, y: up ? node.y : node.y + node.height };
    return diagonal ? [end, { x, y: y + (up ? 12 : -12) }, { x: x + 12, y }] : [end, { x, y }];
  };
  const corridors = new Map<string, AgreementLine>();
  for (const bundle of bundles) {
    const source = rowOf(bundle, 'source');
    const points = port(source);
    if (bundle.step.intent === 'block')
      points.push({ x: bundle.boundary ? frameRight : stopX(source), y: source.y });
    else {
      const target = rowOf(bundle, 'target');
      const lane = bundle.internal
        ? innerStart + inner.of.get(bundle)! * pitch
        : outerStart + outer.of.get(bundle)! * pitch;
      points.push({ x: lane, y: source.y }, { x: lane, y: target.y }, ...port(target).reverse());
    }
    const end = points.at(-1)!;
    const x = badgeX(source);
    corridors.set(bundle.key, {
      points,
      d: points.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' '),
      x,
      y: source.y,
      badge: {
        x: x - bundle.badgeWidth / 2,
        y: source.y - 13,
        width: bundle.badgeWidth,
        height: bundle.tentative ? 58 : 26,
      },
      endX: end.x,
      endY: end.y,
      boundary: bundle.boundary,
      boundarySide: bundle.boundary ? 'right' : undefined,
    });
  }
  const placed = new Map(
    cells
      .flatMap((c) => c.tiers)
      .flatMap((t) => t.nodes)
      .map((n) => [n.component.id, n]),
  );
  const map: AgreementMap = {
    ...base,
    // 描く順と読み上げの順は元の図のまま変えない。
    nodes: base.nodes.map((n) => placed.get(n.component.id)!),
    groups: regional ? groups : [],
    width,
    height: Math.max(312, top - columnGap + pitch),
    corridors,
  };
  const violations = agreementSpacingViolations(map);
  if (violations.length)
    throw new Error(
      `割り当てた通路の間隔を保てませんでした: ${[...new Set(violations)].join('、')}`,
    );
  return map;

  function lineBundles({ steps, groups }: AgreementMap): Bundle[] {
    const indexes = new Map<string, number[]>();
    steps.forEach((s, i) => {
      const key = agreementLineKey(s);
      indexes.set(key, [...(indexes.get(key) ?? []), i]);
    });
    return [...indexes].map(([key, members]) => {
      const s = steps[members[0]];
      const [from, to] = [s.source, s.target].map((id) =>
        groups.find((g) => g.id === groupOf.get(id)),
      );
      const factKey = s.perspective === 'network' ? 'zone' : 'trustLevel';
      const [a, b] = [s.source, s.target].map(
        (id) =>
          base.nodes
            .find((n) => n.component.id === id)!
            .component.facts.find((f) => f.key === factKey)?.value,
      );
      return {
        key,
        step: s,
        badgeWidth: agreementReachableBadgeWidth(steps, members) + 4,
        tentative: members.some((i) => tentative(steps[i].facts)),
        internal: from === to,
        boundary:
          s.intent === 'block' &&
          !!from &&
          !!to &&
          from !== to &&
          !from.undecided &&
          !to.undecided &&
          ['network', 'security'].includes(s.perspective) &&
          a !== b,
      };
    });
  }
}

/** 上下の範囲が重ならない線に同じ通路を使い回し、必要な通路の数を最小にする。 */
function lanes(bundles: Bundle[], span: (b: Bundle) => [number, number]) {
  const of = new Map<Bundle, number>();
  const bottoms: number[] = [];
  const spans = bundles.map((b) => ({ b, range: span(b) }));
  for (const { b, range } of spans.sort((a, z) => a.range[0] - z.range[0])) {
    const free = bottoms.findIndex((bottom) => bottom < range[0]);
    const lane = free < 0 ? bottoms.length : free;
    bottoms[lane] = range[1];
    of.set(b, lane);
  }
  return { of, count: bottoms.length };
}
