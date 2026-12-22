import type { AgreementMap, AgreementLine, AgreementPoint } from './agreement-view.js';
import {
  agreementLineKey,
  agreementReachableBadgeWidth,
  agreementTextLines,
  tentative,
} from './agreement-view.js';

/** 線の太さを含む空きを16px以上にする。平行線の中心は24px離す。 */
export const agreementClearance = 16;
export const agreementLanePitch = 24;

/** 各接続点の行と各線束の縦通路を先に予約し、経路の探索をしない。 */
export function corridorAgreement(base: AgreementMap): AgreementMap {
  const bundles = [...new Map(base.steps.map((s) => [agreementLineKey(s), s])).entries()];
  const indexes = new Map<string, number[]>();
  base.steps.forEach((s, i) => {
    const key = agreementLineKey(s);
    const list = indexes.get(key) ?? [];
    list.push(i);
    indexes.set(key, list);
  });
  const widths = new Map(
    bundles.map(([key]) => [key, agreementReachableBadgeWidth(base.steps, indexes.get(key)!)]),
  );
  const statuses = new Map(
    bundles.map(([key]) => [key, indexes.get(key)!.some((i) => tentative(base.steps[i].facts))]),
  );
  const badgeWidth = Math.max(22, ...widths.values());
  const contacts = new Map(base.nodes.map((n) => [n.component.id, [] as string[]]));
  for (const [key, step] of bundles) {
    contacts.get(step.source)!.push(`${key}:source`);
    if (step.intent !== 'block') contacts.get(step.target)!.push(`${key}:target`);
  }
  const port = new Map<string, number>();
  const nodes: AgreementMap['nodes'] = [];
  const groups: AgreementMap['groups'] = [];
  const nodeX = 40,
    nodeWidth = 320;
  const badgeX = nodeX + nodeWidth + 24 + badgeWidth / 2;
  const stopStart = nodeX + nodeWidth + 24 + badgeWidth + 32;
  const laneStart = stopStart + bundles.filter(([, s]) => s.intent === 'block').length * 40 + 48;
  let stopIndex = 0;
  let top = 16;
  const layoutGroups = base.groups.length
    ? base.groups
    : [{ id: '', label: '', x: 0, y: 0, width: 0, height: 0, tentative: false, undecided: true }];
  for (const group of layoutGroups) {
    const groupTop = top;
    top += base.groups.length ? 144 : 32;
    for (const node of base.nodes.filter((n) => n.group === group.id)) {
      const entries = contacts.get(node.component.id)!;
      const rows = entries.map((key) => ({
        key,
        below: key.endsWith(':source') && statuses.get(key.slice(0, -7)) ? 48 : 16,
      }));
      const requiredHeight = rows.reduce((sum, row) => sum + 16 + row.below + 24, 48);
      const height = Math.max(
        96,
        requiredHeight,
        agreementTextLines(node.component.label, (nodeWidth - 16) / 24).length * 29 + 40,
      );
      const n = {
        ...node,
        x: nodeX,
        y: top,
        width: nodeWidth,
        height,
        fontSize: 24,
        badgeSide: 'top' as const,
      };
      let cursor = top + 24;
      for (const row of rows) {
        port.set(row.key, cursor + 16);
        cursor += 16 + row.below + 24;
      }
      nodes.push(n);
      top += height + 96;
    }
    groups.push({
      ...group,
      x: 16,
      y: groupTop,
      width: laneStart - 40,
      height: top - groupTop,
      headingInset: undefined,
      headingWidth: stopStart - 40,
    });
    top += 32;
  }
  const corridors = new Map<string, AgreementLine>();
  bundles.forEach(([key, step], i) => {
    const source = nodes.find((n) => n.component.id === step.source)!;
    const target = nodes.find((n) => n.component.id === step.target)!;
    const group = groups.find((g) => g.id === source.group)!;
    const sourceY = port.get(`${key}:source`)!;
    const targetY = port.get(`${key}:target`)!;
    const lane = laneStart + i * agreementLanePitch;
    const kind =
      step.perspective === 'network'
        ? 'zone'
        : step.perspective === 'security'
          ? 'trustLevel'
          : undefined;
    const other = groups.find((g) => g.id === target.group)!;
    const boundary =
      step.intent === 'block' &&
      !!kind &&
      source.group !== target.group &&
      !group.undecided &&
      !other.undecided &&
      source.component.facts.find((f) => f.key === kind)?.value !==
        target.component.facts.find((f) => f.key === kind)?.value;
    const stopLane = stopStart + (step.intent === 'block' ? stopIndex++ : 0) * 40;
    const upward = target.y < source.y;
    const end =
      step.intent === 'block'
        ? {
            x: stopLane,
            y: boundary
              ? upward
                ? group.y
                : group.y + group.height
              : upward
                ? source.y - 40
                : source.y + source.height + 40,
          }
        : { x: target.x + target.width, y: targetY };
    const points: AgreementPoint[] =
      step.intent === 'block'
        ? [{ x: source.x + source.width, y: sourceY }, { x: stopLane, y: sourceY }, end]
        : [
            { x: source.x + source.width, y: sourceY },
            { x: lane, y: sourceY },
            { x: lane, y: targetY },
            end,
          ];
    const width = widths.get(key)!;
    corridors.set(key, {
      points,
      d: points.map((p, j) => `${j ? 'L' : 'M'} ${p.x} ${p.y}`).join(' '),
      x: badgeX,
      y: sourceY,
      badge: {
        x: badgeX - width / 2 - 2,
        y: sourceY - 13,
        width: width + 4,
        height: statuses.get(key) ? 58 : 26,
      },
      endX: end.x,
      endY: end.y,
      boundary,
      boundarySide: boundary ? (upward ? 'top' : 'bottom') : undefined,
    });
  });
  return {
    nodes,
    groups: base.groups.length ? groups : [],
    steps: base.steps,
    width: laneStart + bundles.length * agreementLanePitch + 24,
    height: Math.max(420, top),
    corridors,
  };
}
