import type {
  AgreementLine,
  AgreementMap,
  AgreementNode,
  AgreementPoint,
} from './agreement-view.js';
import {
  agreementIconHeight,
  agreementSpacingViolations,
  agreementSubtitleExtra,
  agreementSubtitleWidth,
  agreementTextLines,
} from './agreement-view.js';

type Axis = 'x' | 'y';
const unit = 12;
const roundUp = (value: number) => Math.ceil(value / unit) * unit;

/** 名前の下の製品名を、語を途中で切らずに出すのに足りない長さ。 */
function shortage(map: AgreementMap, n: AgreementNode, axis: Axis): number {
  // 直接つなぐ配置の幅は、名前の長さと画面の幅から決めた列に合わせたままにする。
  if (axis === 'x')
    return map.corridors
      ? Math.max(0, roundUp(Math.min(180, agreementSubtitleWidth(n.component))) - n.width)
      : 0;
  const extra = agreementSubtitleExtra(n.component, n.width);
  if (!extra) return 0;
  const lines = agreementTextLines(n.component.label, (n.width - 16) / n.fontSize).length;
  const height = lines * (n.fontSize + 5) + 24 + agreementIconHeight(n.component) + extra;
  return Math.max(0, roundUp(height) - n.height);
}

/**
 * 図を cut の位置で切り、その先を amount だけずらす。切った位置をまたぐ部品・区画・線は、その分だけ伸ばす。
 * 斜めの線は角度を変えず、切った位置に縦か横の短い線を挟む。
 */
function insertSpace(map: AgreementMap, axis: Axis, cut: number, amount: number): AgreementMap {
  const size = axis === 'x' ? 'width' : 'height';
  const move = (value: number) => (value > cut ? value + amount : value);
  const point = (p: AgreementPoint): AgreementPoint => ({ ...p, [axis]: move(p[axis]) });
  const stretch = <T extends { x: number; y: number; width: number; height: number }>(
    box: T,
  ): T => ({
    ...box,
    [axis]: move(box[axis]),
    [size]: move(box[axis] + box[size]) - move(box[axis]),
  });
  const line = (r: AgreementLine): AgreementLine => {
    const points = r.points.flatMap((p, i) => {
      const before = r.points[i - 1];
      if (!before || before[axis] > cut === p[axis] > cut) return [point(p)];
      const t = (cut - before[axis]) / (p[axis] - before[axis]);
      const near = {
        x: before.x + (p.x - before.x) * t,
        y: before.y + (p.y - before.y) * t,
      };
      const far = { ...near, [axis]: cut + amount };
      const straight = axis === 'x' ? before.y === p.y : before.x === p.x;
      if (straight) return [point(p)];
      return [...(before[axis] > cut ? [far, near] : [near, far]), point(p)];
    });
    // 札は大きさを変えず、番号の中心と同じだけ動かす。
    const center = point({ x: r.x, y: r.y });
    const end = point({ x: r.endX, y: r.endY });
    return {
      ...r,
      points,
      d: points.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' '),
      ...center,
      badge: { ...r.badge, x: r.badge.x + center.x - r.x, y: r.badge.y + center.y - r.y },
      ...(r.leader ? { leader: r.leader.map(point) } : {}),
      endX: end.x,
      endY: end.y,
    };
  };
  return {
    ...map,
    nodes: map.nodes.map(stretch),
    groups: map.groups.map(stretch),
    [size]: map[size] + amount,
    ...(map.corridors
      ? { corridors: new Map([...map.corridors].map(([key, r]) => [key, line(r)])) }
      : {}),
  };
}

/**
 * 製品名なしで決めた配置を保ったまま、製品名が入る大きさまで部品を広げる。
 * 部品の大きさを変えて経路を探し直すと、製品名 1 つで図全体が組み替わるため。
 * 線の間隔を保って広げられる位置がなければ undefined を返す。
 */
export function stretchForSubtitles(base: AgreementMap): AgreementMap | undefined {
  if (!base.nodes.length) return base;
  let map = base;
  for (const axis of ['x', 'y'] as const) {
    const size = axis === 'x' ? 'width' : 'height';
    for (;;) {
      const needs = map.nodes.map((n) => ({ n, amount: shortage(map, n, axis) }));
      const { n, amount } = needs.reduce((a, b) => (b.amount > a.amount ? b : a));
      if (!amount) break;
      // 線の口や曲がり角は 12px の格子にあるので、その間で切る。
      let next: AgreementMap | undefined;
      for (let cut = n[axis] + n[size] - 3; !next && cut > n[axis]; cut -= 6) {
        const candidate = insertSpace(map, axis, cut, amount);
        if (!agreementSpacingViolations(candidate).length) next = candidate;
      }
      if (!next) return undefined;
      map = next;
    }
  }
  return map;
}
