import { getViewportForBounds, type Rect, type Viewport } from '@xyflow/react';

/** 表示領域の左上を原点にした、縮小地図の位置。 */
export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface OverviewInput {
  /** 今までの全体表示の余白。 */
  padding: `${number}%`;
  width: number;
  height: number;
  /** 全体表示で収める範囲。 */
  bounds: Rect;
  /** 縮小地図に隠れてはいけない箱。 */
  boxes: Rect[];
  map: Area;
  minZoom: number;
  maxZoom: number;
}
type Sides = { top: number; right: number; bottom: number; left: number };

/** 縮小地図と部品の間に空ける幅。 */
const gap = 8;

const overlaps = (box: Rect, viewport: Viewport, area: Area) => {
  const left = viewport.x + box.x * viewport.zoom;
  const top = viewport.y + box.y * viewport.zoom;
  return (
    left < area.right &&
    left + box.width * viewport.zoom > area.left &&
    top < area.bottom &&
    top + box.height * viewport.zoom > area.top
  );
};

/**
 * 縮小地図は右下に重ねて出るので、全体表示で部品がその下に隠れるときは、図を左上に寄せ、
 * どの部品も縮小地図にかからない範囲で一番大きく映す余白を返す。余白を一辺ごと広げるより縮みが小さい。
 * かからないとき、また寄せても避けられないとき（図が最小倍率でも収まらない、縮小地図が画面を覆う）は、
 * 今までの余白をそのまま返す。
 */
export function overviewPadding(input: OverviewInput): OverviewInput['padding'] | Sides {
  const { padding, width, height, bounds, boxes, map, minZoom, maxZoom } = input;
  const ratio = parseFloat(padding) / 100;
  const base = {
    top: Math.floor(height * ratio),
    right: Math.floor(width * ratio),
    bottom: Math.floor(height * ratio),
    left: Math.floor(width * ratio),
  };
  const view = (sides: Sides) =>
    getViewportForBounds(bounds, width, height, minZoom, maxZoom, sides);
  const hidden = (viewport: Viewport) => boxes.some((box) => overlaps(box, viewport, map));
  if (!hidden(view(base))) return padding;
  // 左上に寄せて倍率 z で映すとき、図がちょうど余白の内側に収まる一番大きい倍率。
  // これを超えると図が画面からはみ出すので、探す範囲の上限にする。
  const fit = Math.min(
    (width - base.left - base.right) / bounds.width,
    (height - base.top - base.bottom) / bounds.height,
    maxZoom,
  );
  const area = {
    left: map.left - gap,
    top: map.top - gap,
    right: map.right + gap,
    bottom: map.bottom + gap,
  };
  // 図の右端か下端が縮小地図の手前で止まる倍率なら、どの部品もかからない。
  const safe = Math.min(
    fit,
    Math.max((area.left - base.left) / bounds.width, (area.top - base.top) / bounds.height),
  );
  if (safe < minZoom) return padding;
  // 部品ごとに、縮小地図にかかる倍率は開いた区間になる。その下端と、探す範囲の両端を候補にし、
  // 大きい方から、どの部品もかからない最初の倍率を選ぶ。
  const at = (zoom: number): Viewport => ({
    x: base.left - bounds.x * zoom,
    y: base.top - bounds.y * zoom,
    zoom,
  });
  const starts = boxes.map((box) =>
    Math.max(
      (area.left - base.left) / (box.x + box.width - bounds.x),
      (area.top - base.top) / (box.y + box.height - bounds.y),
    ),
  );
  const zoom = [fit, safe, ...starts]
    .filter((value) => value >= safe && value <= fit)
    .sort((a, b) => b - a)
    .find((value) => !boxes.some((box) => overlaps(box, at(value), area)));
  if (zoom === undefined) return padding;
  // ライブラリは余白を整数に切り捨てるので、切り上げて渡し、倍率が求めた値を超えないようにする。
  const sides = {
    top: base.top,
    left: base.left,
    right: Math.ceil(width - base.left - bounds.width * zoom),
    bottom: Math.ceil(height - base.top - bounds.height * zoom),
  };
  // 丸めた後の実際の位置でも、どの部品もかからないことを確かめる。
  return hidden(view(sides)) ? padding : sides;
}
