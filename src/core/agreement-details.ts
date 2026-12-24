import type { AgreementMap, AgreementBox, AgreementPoint } from './agreement-view.js';
import {
  agreementNodeBadge,
  agreementHeading,
  agreementGroupBorders,
  agreementLineKey,
  agreementSegmentIntersects,
  agreementSplitsWord,
  agreementTextLines,
  agreementTextOverflows,
  routeAgreement,
  shortAgreementText,
  shortAgreementWords,
  agreementWordLines,
  agreementLongestWord,
  agreementParameterMaxColumns,
  tentative,
} from './agreement-view.js';

export { agreementFactDetail, shortAgreementText } from './agreement-view.js';

export interface AgreementAnnotationRequest {
  id: string;
  text: string;
  fullText?: string;
  provisional: boolean;
  anchor: AgreementPoint;
  bounds?: AgreementBox;
  maxLines?: number;
  /** 区画の指定がない注記の 1 行の文字数。狭い図で線の横の空きに収めるときに使う。 */
  columns?: number;
  /** 線から離れた場所に置いて取り違えないよう、置ける範囲を札からの距離で限る。 */
  maxDistance?: number;
  /** 語の途中で改行しない（「詳細」）。最も長い語が入る幅まで注記を広げる。 */
  words?: boolean;
  /** 周りの描画との外側の縁どうしの空き（「詳細」は 16）。省くと gap の余白で置く。 */
  clearance?: number;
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
  shortened: boolean;
  fontSize?: number;
  point?: string;
}
const overlaps = (a: AgreementBox, b: AgreementBox, gap = 4) =>
  a.x < b.x + b.width + gap &&
  a.x + a.width + gap > b.x &&
  a.y < b.y + b.height + gap &&
  a.y + a.height + gap > b.y;
/**
 * 配置の箱は線や枠の中心で測るため、空きには描いた太さの半分を足す。
 * 注記の枠 0.25、選択中の線と部品の枠 1.5、区画名の縁取り 3 のうち大きいほうを合わせて 4 とする。
 */
export const agreementStrokeAllowance = 4;
type WrappedAnnotation = { lines: string[]; shortened: boolean };
type WrapAnnotation = (request: AgreementAnnotationRequest, columns: number) => WrappedAnnotation;
/** 再生の線は固定し、注記だけを既存の図形と交差しない空きへ置く。 */
export function agreementAnnotations(
  map: AgreementMap,
  requests: AgreementAnnotationRequest[],
  extraObstacles: AgreementBox[] = [],
): AgreementAnnotation[] {
  if (!requests.length) return [];
  // 同じ文の折り返しと短縮は重いので、幅の選び方と 2 回の配置で使い回す。
  const wrapped = new Map<string, WrappedAnnotation>();
  const wrap: WrapAnnotation = (request, columns) => {
    const { text, words = false, provisional, maxLines = 3 } = request;
    const key = JSON.stringify([text, columns, words, provisional, maxLines]);
    let found = wrapped.get(key);
    if (!found) {
      const long = !words && agreementTextOverflows(text, columns, maxLines);
      const all = long ? [] : (words ? agreementWordLines : agreementTextLines)(text, columns);
      const shortened = long || all.length > maxLines;
      const lines = shortened
        ? (words ? shortAgreementWords : shortAgreementText)(text, columns, maxLines, provisional)
        : all;
      found = { lines, shortened };
      wrapped.set(key, found);
    }
    return found;
  };
  const widths = requests.map((request) => annotationWidths(request, wrap));
  const widened = placeAnnotations(map, requests, extraObstacles, widths, wrap);
  if (widened.length === requests.length || widths.every((w) => w[0] === 0)) return widened;
  // 語を割らないために広げた注記が、ほかの注記の場所を奪うなら、いつもの幅から試す。
  const usual = placeAnnotations(
    map,
    requests,
    extraObstacles,
    widths.map((w) => [...w].sort((a, b) => a - b)),
    wrap,
  );
  return usual.length > widened.length ? usual : widened;
}
/**
 * 線の注記で試す幅を、いつもの 12 文字に足す文字数で返す。語を途中で分けず全文が入る幅、分けて全文が入る幅、
 * 語を分けずに短縮する幅、いつもの幅の順で、それぞれ狭いほうから並べる。
 */
function annotationWidths(request: AgreementAnnotationRequest, wrap: WrapAnnotation): number[] {
  if (request.words || request.bounds || request.columns || request.fontSize !== undefined)
    return [0];
  const extras = [0, 1, 2, 3, 4];
  const intact = (extra: number) =>
    !agreementSplitsWord(request.text, wrap(request, 12 + extra).lines);
  const full = extras.filter((extra) => !wrap(request, 12 + extra).shortened);
  const widths = full.length
    ? [...full.filter(intact), ...full.filter((extra) => !intact(extra))]
    : [extras.find(intact) ?? 0];
  return widths.includes(0) ? widths : [...widths, 0];
}
function placeAnnotations(
  map: AgreementMap,
  requests: AgreementAnnotationRequest[],
  extraObstacles: AgreementBox[],
  widths: number[][],
  wrap: WrapAnnotation,
): AgreementAnnotation[] {
  const routes = [
    ...new Map(map.steps.map((s, i) => [agreementLineKey(s), routeAgreement(map, s, i)])).values(),
  ];
  const boxes: (AgreementBox & { gap?: number })[] = [
    ...extraObstacles,
    ...map.nodes,
    ...routes.map((r) => r.badge),
    ...routes.map((r) => ({ x: r.endX - 11, y: r.endY - 11, width: 22, height: 22 })),
    ...agreementGroupBorders(map.groups),
    ...map.groups.map((g) => ({
      x: g.x + 8,
      y: g.y + 6,
      width: g.width - 16,
      height: agreementHeading(g).lines.length * 19,
    })),
    ...map.nodes.filter((n) => tentative(n.component.facts)).map(agreementNodeBadge),
  ];
  const result: AgreementAnnotation[] = [];
  const budget = Math.max(32, Math.min(1024, Math.floor(8192 / requests.length)));
  const place = (request: AgreementAnnotationRequest, extraColumns: number): boolean => {
    const size = request.fontSize ?? 14;
    const gap =
      request.clearance === undefined
        ? (request.gap ?? 4)
        : request.clearance + agreementStrokeAllowance;
    const fitted = request.bounds
      ? Math.min(12, Math.max(2, Math.floor((request.bounds.width - 10) / size)))
      : (request.columns ?? 12);
    const columns = request.words
      ? Math.max(
          fitted,
          Math.min(agreementParameterMaxColumns, Math.ceil(agreementLongestWord(request.text))),
        )
      : fitted + extraColumns;
    const { lines, shortened } = wrap(request, columns);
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
      // 障害物から外す刻みを空きに合わせるのは「詳細」の依頼だけにし、ほかは main と同じ 8px で探す。
      const step = request.clearance === undefined ? 8 : gap;
      for (const x of [obstacle.x - width - step, obstacle.x + obstacle.width + step, cx])
        for (const y of [obstacle.y - height - step, obstacle.y + obstacle.height + step, cy])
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
        (request.maxDistance === undefined ||
          Math.hypot(
            box.x + box.width / 2 - request.anchor.x,
            box.y + box.height / 2 - request.anchor.y,
          ) <= request.maxDistance) &&
        (!request.bounds ||
          (box.x >= request.bounds.x &&
            box.y >= request.bounds.y &&
            box.x + box.width <= request.bounds.x + request.bounds.width &&
            box.y + box.height <= request.bounds.y + request.bounds.height)) &&
        !boxes.some((b) => overlaps(box, b, Math.max(gap, b.gap ?? 4))) &&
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
        shortened,
        lines,
        ...(request.fontSize ? { fontSize: request.fontSize } : {}),
        ...(request.point === undefined ? {} : { point: request.point }),
        ...(request.gap === undefined ? {} : { gap: request.gap }),
      };
      result.push(label);
      // 後から置く注記にも、この注記が求める空きを守らせる。
      boxes.push({ ...label, gap });
    }
    return !!free;
  };
  requests.forEach((request, i) => widths[i].some((extra) => place(request, extra)));
  return result;
}
