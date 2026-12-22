import type { AgreementFact } from './model.js';
import type { AgreementMap, AgreementBox, AgreementPoint } from './agreement-view.js';
import {
  factText,
  agreementNodeBadge,
  agreementHeading,
  agreementLineKey,
  agreementSegmentIntersects,
  agreementTextLines,
  routeAgreement,
  tentative,
} from './agreement-view.js';

/** 仮の許可を許可済みに見せず、候補として書かれた範囲も失わない。 */
export function agreementFactDetail(fact?: AgreementFact): string {
  const text = factText(fact);
  if (fact?.state !== 'tentative' || !['permission', 'permissionScope'].includes(fact.key))
    return text;
  const value = Array.isArray(fact.value) ? fact.value.join('、') : String(fact.value ?? '');
  return value && value !== text ? `${text}：${value}` : text;
}

export interface AgreementAnnotationRequest {
  id: string;
  text: string;
  fullText?: string;
  provisional: boolean;
  anchor: AgreementPoint;
  bounds?: AgreementBox;
  maxLines?: number;
  /** 図の座標での文字の大きさ。縮小表示でも画面上の大きさを保つときだけ指定する。 */
  fontSize?: number;
  /** 止まる部品の印の注記なら、その部品の ID。手順の ID とは別に種類を示す。 */
  point?: string;
  /** 部品・番号札・線・ほかの注記との空き。省略時は 4。 */
  gap?: number;
}
export interface AgreementAnnotation extends AgreementBox {
  id: string;
  text: string;
  fullText?: string;
  lines: string[];
  provisional: boolean;
  fontSize?: number;
  point?: string;
  shortened: boolean;
}
const overlaps = (a: AgreementBox, b: AgreementBox, gap = 4) =>
  a.x < b.x + b.width + gap &&
  a.x + a.width + gap > b.x &&
  a.y < b.y + b.height + gap &&
  a.y + a.height + gap > b.y;
/** 図内で短くしても仮の印を残し、全文は別の説明に保持する。 */
export function shortAgreementText(
  text: string,
  columns: number,
  maxLines = 1,
  provisional = false,
): string[] {
  if (agreementTextLines(text, columns).length <= maxLines)
    return agreementTextLines(text, columns);
  const suffix = provisional ? (columns < 4 && maxLines === 1 ? '仮' : '（仮）') : '';
  const chars = [...new Intl.Segmenter('ja', { granularity: 'grapheme' }).segment(text)].map(
    (s) => s.segment,
  );
  let low = 0,
    high = chars.length - 1;
  let result = ['…' + suffix];
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const lines = agreementTextLines(chars.slice(0, middle).join('') + '…' + suffix, columns);
    if (lines.length <= maxLines) {
      result = lines;
      low = middle + 1;
    } else high = middle - 1;
  }
  return result;
}
/** 再生の線は固定し、注記だけを既存の図形と交差しない空きへ置く。 */
export function agreementAnnotations(
  map: AgreementMap,
  requests: AgreementAnnotationRequest[],
  extraObstacles: AgreementBox[] = [],
): AgreementAnnotation[] {
  if (!requests.length) return [];
  const routes = [
    ...new Map(map.steps.map((s, i) => [agreementLineKey(s), routeAgreement(map, s, i)])).values(),
  ];
  const boxes: AgreementBox[] = [
    ...extraObstacles,
    ...map.nodes,
    ...routes.map((r) => r.badge),
    ...routes.map((r) => ({ x: r.endX - 11, y: r.endY - 11, width: 22, height: 22 })),
    ...map.groups.map((g) => ({
      x: g.x + (g.headingInset ?? 10) - 2,
      y: g.y + 6,
      width: (g.headingWidth ?? g.width) - 2 * ((g.headingInset ?? 10) - 2),
      height: agreementHeading(g).lines.length * 19,
    })),
    ...map.nodes.filter((n) => tentative(n.component.facts)).map(agreementNodeBadge),
  ];
  const result: AgreementAnnotation[] = [];
  const budget = Math.max(32, Math.min(1024, Math.floor(8192 / requests.length)));
  for (const request of requests) {
    const size = request.fontSize ?? 14;
    const gap = request.gap ?? 4;
    const columns = request.bounds
      ? Math.min(12, Math.max(2, Math.floor((request.bounds.width - 10) / size)))
      : 12;
    const lines = shortAgreementText(
      request.text,
      columns,
      request.maxLines ?? 3,
      request.provisional,
    );
    const width = Math.min(
      columns * size + 10,
      Math.max(30, ...lines.map((l) => [...l].length * size + 10)),
    );
    const height = lines.length * (size + 4) + 8;
    const region = request.bounds ?? { x: 8, y: 8, width: map.width - 16, height: map.height - 16 };
    const candidates: AgreementBox[] = [];
    // 図の面積ではなく一定数の近傍だけを試す。置けない全文は呼び出し側の一覧へ残す。
    const seen = new Set<string>();
    const cx = Math.max(
      region.x,
      Math.min(region.x + region.width - width, request.anchor.x - width / 2),
    );
    const cy = Math.max(
      region.y,
      Math.min(region.y + region.height - height, request.anchor.y - height / 2),
    );
    const add = (dx: number, dy: number) => {
      if (candidates.length >= budget) return;
      const x = cx + dx,
        y = cy + dy,
        key = `${x},${y}`;
      if (
        x < region.x ||
        y < region.y ||
        x + width > region.x + region.width ||
        y + height > region.y + region.height ||
        seen.has(key)
      )
        return;
      seen.add(key);
      candidates.push({ x, y, width, height });
    };
    const absolute = (x: number, y: number) => add(x - cx, y - cy);
    for (const x of [region.x, region.x + region.width - width, cx])
      for (const y of [region.y, region.y + region.height - height, cy]) absolute(x, y);
    for (const obstacle of boxes) {
      for (const x of [obstacle.x - width - 8, obstacle.x + obstacle.width + 8, cx])
        for (const y of [obstacle.y - height - 8, obstacle.y + obstacle.height + 8, cy])
          absolute(x, y);
    }
    for (let radius = 0; radius <= 256 && candidates.length < budget; radius += 8) {
      for (let offset = -radius; offset <= radius; offset += 8) {
        add(offset, -radius);
        add(offset, radius);
        add(-radius, offset);
        add(radius, offset);
      }
    }
    candidates.sort(
      (a, b) =>
        Math.hypot(a.x + a.width / 2 - request.anchor.x, a.y + a.height / 2 - request.anchor.y) -
        Math.hypot(b.x + b.width / 2 - request.anchor.x, b.y + b.height / 2 - request.anchor.y),
    );
    const free = candidates.find(
      (box) =>
        (!request.bounds ||
          (box.x >= request.bounds.x &&
            box.y >= request.bounds.y &&
            box.x + box.width <= request.bounds.x + request.bounds.width &&
            box.y + box.height <= request.bounds.y + request.bounds.height)) &&
        !boxes.some((b) => overlaps(box, b, Math.max(gap, (b as { gap?: number }).gap ?? 4))) &&
        !routes.some((route) =>
          [route.points, ...(route.leader ? [route.leader] : [])].some((points) =>
            points.slice(1).some((p, i) => agreementSegmentIntersects(points[i], p, box, gap)),
          ),
        ),
    );
    if (free) {
      const label = {
        ...free,
        id: request.id,
        text: request.text,
        fullText: request.fullText,
        provisional: request.provisional,
        shortened: agreementTextLines(request.text, columns).length > (request.maxLines ?? 3),
        lines,
        ...(request.fontSize ? { fontSize: request.fontSize } : {}),
        ...(request.point === undefined ? {} : { point: request.point }),
        ...(request.gap === undefined ? {} : { gap: request.gap }),
      };
      result.push(label);
      boxes.push(label);
    }
  }
  return result;
}
