import type { AgreementRedundancy } from './agreement-redundancy.js';
import type { AgreementMap, AgreementLine, AgreementNode } from './agreement-view.js';
import {
  agreementLineKey,
  agreementReachableBadgeWidth,
  agreementSpacingViolations,
  agreementHeading,
  agreementStackGap,
  agreementStacks,
  tentative,
} from './agreement-view.js';

/** 探索で収まらない密な図は、部品の両側に束ごとの通路を先に確保する。 */
export function assignedAgreement(
  base: AgreementMap,
  redundant?: AgreementRedundancy[],
): AgreementMap {
  const bundles = new Map<string, { indexes: number[]; source: string; target: string }>();
  base.steps.forEach((s, i) => {
    const key = agreementLineKey(s),
      prior = bundles.get(key);
    if (prior) prior.indexes.push(i);
    else bundles.set(key, { indexes: [i], source: s.source, target: s.target });
  });
  const entries = [...bundles.entries()];
  const badgeWidth = Math.max(
    30,
    ...entries.map(([, b]) => agreementReachableBadgeWidth(base.steps, b.indexes) + 4),
  );
  // 札は縦線の脇へ置くため、その幅と左右の空きを含めて一本ずつ予約する。
  const pitch = badgeWidth * 2 + 96,
    // 線上の共有札はレールの左右へ広がるため、区画の縁にも札半分の幅を予約する。
    margin = Math.max(72, badgeWidth / 2 + 24);
  const grouping = base.groups.length
    ? base.groups
    : [{ id: '', label: '', x: 0, y: 0, width: 0, height: 0, tentative: false, undecided: true }];
  const nodes: AgreementNode[] = [],
    groups: AgreementMap['groups'] = [];
  const rails = new Map<string, { source: number; target: number }>();
  entries.forEach(([key]) => rails.set(key, { source: 0, target: 0 }));
  const degree = new Map<string, number>();
  for (const [, b] of entries)
    for (const id of [b.source, b.target]) degree.set(id, (degree.get(id) ?? 0) + 1);
  const fanHeight = 48 + Math.max(1, ...degree.values()) * 24;
  const headingTop = Math.max(
    144,
    ...grouping.map((g) => 72 + agreementHeading(g).lines.length * 19),
  );
  let left = 48;
  for (const g of grouping) {
    const members = base.nodes.filter((n) => !base.groups.length || n.group === g.id);
    if (!members.length) continue;
    const stacks = agreementStacks(members, (n) => n.component.id, redundant);
    const columns = stacks.length > 1 ? 2 : 1;
    const leftEnds: { key: string; end: 'source' | 'target' }[] = [],
      rightEnds: typeof leftEnds = [];
    for (const [i, stack] of stacks.entries()) {
      const side = i % columns === 0 && columns === 2 ? leftEnds : rightEnds;
      for (const n of stack)
        for (const [key, b] of entries) {
          if (b.source === n.component.id) side.push({ key, end: 'source' });
          if (b.target === n.component.id) side.push({ key, end: 'target' });
        }
    }
    const contentX = left + margin + leftEnds.length * pitch;
    const cellWidth = Math.max(180, ...members.map((n) => n.width)) + 72;
    const stackGap = (stack: AgreementNode[]) => agreementStackGap(stack.map((n) => n.component));
    const rowHeight =
      Math.max(
        60,
        ...stacks.map(
          (stack) =>
            stack.reduce((sum, n) => sum + n.height, 0) + (stack.length - 1) * stackGap(stack),
        ),
      ) +
      fanHeight +
      96;
    stacks.forEach((stack, i) => {
      let y = headingTop + Math.floor(i / columns) * rowHeight;
      for (const n of stack) {
        nodes.push({
          ...n,
          x: contentX + (i % columns) * cellWidth,
          y,
          badgeSide: 'top',
        });
        y += n.height + stackGap(stack);
      }
    });
    leftEnds.forEach((r, i) => {
      rails.get(r.key)![r.end] = left + margin + i * pitch;
    });
    const rightStart = contentX + columns * cellWidth;
    rightEnds.forEach((r, i) => {
      rails.get(r.key)![r.end] = rightStart + i * pitch;
    });
    const width = rightStart + rightEnds.length * pitch + margin - left;
    if (base.groups.length)
      groups.push({
        ...g,
        x: left,
        y: 24,
        width,
        height: 0,
        headingWidth: width,
        headingInset: 10,
      });
    left += width + 48;
  }
  // 元の幅で行数を測ると、退避時に細くなった区画の長い見出しが部品へかぶる。
  const headingShift =
    Math.max(headingTop, ...groups.map((g) => 72 + agreementHeading(g).lines.length * 19)) -
    headingTop;
  nodes.forEach((n) => (n.y += headingShift));
  const bottom = Math.max(204, ...nodes.map((n) => n.y + n.height)) + fanHeight;
  // 区画を横切る共通通路は全ての枠より下へ出し、区画内には関係する縦線だけを残す。
  const separated = groups.length > 1;
  const frameBottom = bottom + 180 + entries.length * 48;
  const trackStart = separated ? frameBottom + 180 : bottom + 180;
  const height = trackStart + entries.length * 48 + 72;
  groups.forEach((g) => (g.height = separated ? frameBottom - g.y : height - 48));
  const width = left + 48,
    routes = new Map<string, AgreementLine>();
  const contacts = new Map<string, number>();
  entries.forEach(([key, b], i) => {
    const step = base.steps[b.indexes[0]],
      source = nodes.find((n) => n.component.id === b.source)!,
      target = nodes.find((n) => n.component.id === b.target)!;
    const rail = rails.get(key)!;
    const exit = (n: AgreementNode, x: number, incoming = false) => {
      const end = {
        x: x < n.x ? n.x : n.x + n.width,
        y: n.y + n.height - (incoming ? 12 : 24),
      };
      const slot = contacts.get(n.component.id) ?? 0;
      contacts.set(n.component.id, slot + 1);
      // 同じ端点から分かれる区間も、出口では24pxずつ離した行へ扇状に開く。
      return { end, out: { x, y: end.y + 48 + slot * 24 } };
    };
    const a = exit(source, rail.source),
      z = exit(target, rail.target, true),
      group = groups.find((g) => g.id === source.group),
      other = groups.find((g) => g.id === target.group),
      // 同じ区画の部品どうしの線は、枠の下の共通通路へ出さず区画の中で折り返す。
      y = separated && group === other ? bottom + 144 + i * 48 : trackStart + i * 48;
    const factKey = step.perspective === 'network' ? 'zone' : 'trustLevel';
    const boundary =
      step.intent === 'block' &&
      !!group &&
      !!other &&
      group.id !== other.id &&
      !group.undecided &&
      !other.undecided &&
      ['network', 'security'].includes(step.perspective) &&
      source.component.facts.find((f) => f.key === factKey)?.value !==
        target.component.facts.find((f) => f.key === factKey)?.value;
    const side = boundary ? (other!.x > group!.x ? 'right' : 'left') : undefined;
    const end =
      step.intent === 'block'
        ? {
            x: boundary
              ? side === 'right'
                ? group!.x + group!.width
                : group!.x
              : rail.source + 36,
            // 境界を特定できない停止も送り手の区画内に置き、区画を越えた到達に見せない。
            y: boundary || separated ? bottom + 144 + i * 48 : y,
          }
        : z.end;
    const points =
      step.intent === 'block'
        ? [a.end, a.out, { x: rail.source, y: end.y }, end]
        : [a.end, a.out, { x: rail.source, y }, { x: rail.target, y }, z.out, z.end];
    const reserved = agreementReachableBadgeWidth(base.steps, b.indexes) + 4;
    const status = b.indexes.some((j) => tentative(base.steps[j].facts));
    const badgeX = rail.source + (status ? reserved / 2 + 24 : 0),
      labelY = bottom + 60;
    routes.set(key, {
      points,
      d: points.map((p, j) => `${j ? 'L' : 'M'} ${p.x} ${p.y}`).join(' '),
      x: badgeX,
      y: labelY,
      badge: {
        x: badgeX - reserved / 2,
        y: labelY - 13,
        width: reserved,
        height: status ? 58 : 26,
      },
      ...(status
        ? {
            leader: [
              { x: rail.source, y: labelY },
              { x: badgeX, y: labelY },
            ],
          }
        : {}),
      endX: end.x,
      endY: end.y,
      boundary,
      boundarySide: side,
    });
  });
  const map = { ...base, nodes, groups, width, height, corridors: routes };
  const violations = agreementSpacingViolations(map);
  if (violations.length)
    throw new Error(
      `割り当てた通路の間隔を保てませんでした: ${[...new Set(violations)].join('、')}`,
    );
  return map;
}
