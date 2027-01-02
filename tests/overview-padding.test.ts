import assert from 'node:assert/strict';
import test from 'node:test';
import { getViewportForBounds, type Rect, type Viewport } from '@xyflow/react';
import { overviewPadding, type Area, type OverviewInput } from '../src/viewer/overview-padding.js';

const box = (x: number, y: number, width = 100, height = 100): Rect => ({ x, y, width, height });
const boundsOf = (boxes: Rect[]): Rect => {
  const left = Math.min(...boxes.map((item) => item.x));
  const top = Math.min(...boxes.map((item) => item.y));
  const right = Math.max(...boxes.map((item) => item.x + item.width));
  const bottom = Math.max(...boxes.map((item) => item.y + item.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
};
const input = (boxes: Rect[], rest: Partial<OverviewInput> = {}): OverviewInput => ({
  padding: '6.14%',
  width: 800,
  height: 600,
  bounds: boundsOf(boxes),
  boxes,
  // 右下に 155×100、端から 15px。
  map: { left: 630, top: 485, right: 785, bottom: 585 },
  minZoom: 0.05,
  maxZoom: 2.5,
  ...rest,
});
const viewportOf = (value: OverviewInput, padding: ReturnType<typeof overviewPadding>) =>
  getViewportForBounds(
    value.bounds,
    value.width,
    value.height,
    value.minZoom,
    value.maxZoom,
    padding,
  );
/** 縮小地図との隙間。重なるときは負になる。 */
const clearance = (item: Rect, viewport: Viewport, map: Area) => {
  const left = viewport.x + item.x * viewport.zoom;
  const top = viewport.y + item.y * viewport.zoom;
  return Math.max(
    map.left - (left + item.width * viewport.zoom),
    left - map.right,
    map.top - (top + item.height * viewport.zoom),
    top - map.bottom,
  );
};
const minClearance = (value: OverviewInput, viewport: Viewport) =>
  Math.min(...value.boxes.map((item) => clearance(item, viewport, value.map)));

/**
 * 図を左上に寄せて倍率を細かく変えて試し、どの部品も縮小地図から 8px 以上離れる一番大きい倍率を返す。
 * 図が最小倍率でも余白の内側に収まらないときと、見つからないときは undefined。
 */
const bestSampledZoom = (value: OverviewInput) => {
  const ratio = parseFloat(value.padding) / 100;
  const left = Math.floor(value.width * ratio);
  const top = Math.floor(value.height * ratio);
  const fit = Math.min(
    (value.width - 2 * left) / value.bounds.width,
    (value.height - 2 * top) / value.bounds.height,
    value.maxZoom,
  );
  if (fit < value.minZoom) return undefined;
  const steps = 400;
  for (let step = 0; step <= steps; step++) {
    const zoom = fit - ((fit - value.minZoom) * step) / steps;
    const viewport = { x: left - value.bounds.x * zoom, y: top - value.bounds.y * zoom, zoom };
    if (minClearance(value, viewport) >= 8) return zoom;
  }
  return undefined;
};

test('縮小地図にかからない図は、今までの余白のまま全体表示する', () => {
  const value = input([box(0, 0), box(600, 0), box(0, 300)]);
  assert.equal(overviewPadding(value), '6.14%');
});

test('縦に長い図で右下の部品がかかるときは、左上に寄せ、倍率を保ったまま 8px 以上離す', () => {
  const boxes = Array.from({ length: 10 }, (_, index) => [
    box(0, index * 100, 120, 60),
    box(900, index * 100, 120, 60),
  ]).flat();
  const value = input(boxes);
  const before = viewportOf(value, value.padding);
  assert.ok(minClearance(value, before) < 0);
  const padding = overviewPadding(value);
  assert.equal(typeof padding, 'object');
  const after = viewportOf(value, padding);
  // ライブラリが余白を整数に切り捨てても、隙間は 1px までしか減らない。
  assert.ok(minClearance(value, after) >= 7, String(minClearance(value, after)));
  assert.ok(Math.abs(after.zoom - before.zoom) < 0.001);
});

test('最小倍率で収まらない大きい図は、今まで重ならないなら動かさない（レビューの反例）', () => {
  const value = input([box(0, 0), box(19900, 19900), box(11620, 8980)]);
  const before = viewportOf(value, value.padding);
  assert.ok(minClearance(value, before) > 0);
  assert.equal(overviewPadding(value), '6.14%');
});

test('最小倍率で収まらない大きい図は、重なっていても寄せずに今の全体表示のままにする', () => {
  const value = input([box(0, 0), box(19900, 19900), box(15000, 14000)]);
  assert.ok(minClearance(value, viewportOf(value, value.padding)) < 0);
  assert.equal(overviewPadding(value), '6.14%');
});

test('図の外枠では縮小地図の手前に収まらなくても、部品が避けられるなら寄せる（レビューの反例）', () => {
  const value = input([box(0, 9900), box(12400, 0), box(10600, 8600)]);
  const before = viewportOf(value, value.padding);
  assert.ok(minClearance(value, before) < 0);
  const padding = overviewPadding(value);
  assert.equal(typeof padding, 'object');
  const after = viewportOf(value, padding);
  assert.ok(minClearance(value, after) >= 7, String(minClearance(value, after)));
  assert.ok(Math.abs(after.zoom - before.zoom) < 0.001);
});

test('部品がちょうど縮小地図の手前に接する倍率を、計算の誤差で落とさない（レビューの反例）', () => {
  const boxes = [
    box(2298, 2563, 236, 170),
    box(2912, 1127, 152, 258),
    box(466, 799, 278, 115),
    box(2710, 725, 230, 268),
    box(308, 2502, 167, 184),
    box(2389, 323, 126, 326),
  ];
  const value = input(boxes, {
    padding: '2.83%',
    width: 571,
    height: 450,
    map: { left: 401, top: 335, right: 556, bottom: 435 },
  });
  assert.ok(minClearance(value, viewportOf(value, value.padding)) < 0);
  const after = viewportOf(value, overviewPadding(value));
  assert.ok(minClearance(value, after) >= 7, String(minClearance(value, after)));
  // 接する倍率は 377/2226 ≒ 0.16936。余白の丸めで 1px 分だけ小さくなってよい。
  assert.ok(after.zoom > 0.169, String(after.zoom));
});

test('ある部品は倍率を上げるとかからなくなり、別の部品が上の倍率を妨げるときも、左の辺に接する倍率を選ぶ', () => {
  // 縮小地図の位置は、関数の境界を調べるための合成。右下の部品は倍率 0.2 ではかかり、0.528 ではかからない。
  const value = input([box(0, 0), box(900, 900), box(200, 400)], {
    map: { left: 200, top: 200, right: 355, bottom: 300 },
  });
  assert.ok(minClearance(value, viewportOf(value, value.padding)) < 0);
  const after = viewportOf(value, overviewPadding(value));
  assert.ok(minClearance(value, after) >= 7, String(minClearance(value, after)));
  // 接する倍率は約 0.4767。余白の丸めで 1px 分だけ小さくなってよい。
  assert.ok(after.zoom > 0.475 && after.zoom <= 0.4767, String(after.zoom));
});

test('縮小地図の上の辺に接する倍率も選ぶ', () => {
  // 上の例の縦と横を入れ替えた配置。
  const value = input([box(0, 0), box(900, 900), box(400, 200)], {
    width: 600,
    height: 800,
    map: { left: 200, top: 200, right: 300, bottom: 355 },
  });
  assert.ok(minClearance(value, viewportOf(value, value.padding)) < 0);
  const after = viewportOf(value, overviewPadding(value));
  assert.ok(minClearance(value, after) >= 7, String(minClearance(value, after)));
  assert.ok(after.zoom > 0.475 && after.zoom <= 0.4767, String(after.zoom));
});

test('最小倍率で収まっても、探す範囲のどの倍率でもかかるときは、今の全体表示のままにする', () => {
  // 探す範囲は 0.05〜約 0.05014 で、左上に寄せても右下の部品がずっと縮小地図にかかる。
  const value = input([box(0, 0), box(13900, 9900)]);
  assert.ok(minClearance(value, viewportOf(value, value.padding)) < 0);
  assert.equal(overviewPadding(value), '6.14%');
});

test('縮小地図が画面を覆うほど小さい画面では、今の全体表示のままにする', () => {
  const value = input([box(0, 0)], {
    width: 100,
    height: 80,
    map: { left: -55, top: -20, right: 100, bottom: 80 },
  });
  assert.equal(overviewPadding(value), '6.14%');
});

test('いろいろな配置で、寄せた結果は必ず縮小地図から離れ、かからない図は動かさない', () => {
  let seed = 1;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let moved = 0;
  for (let round = 0; round < 500; round++) {
    const scale = [1, 5, 40][round % 3];
    const boxes = Array.from({ length: 1 + Math.floor(random() * 12) }, () =>
      box(
        Math.round(random() * 1500 * scale),
        Math.round(random() * 1200 * scale),
        40 + Math.round(random() * 260),
        30 + Math.round(random() * 150),
      ),
    );
    const width = 300 + Math.round(random() * 1200);
    const height = 250 + Math.round(random() * 700);
    const value = input(boxes, {
      width,
      height,
      padding: round % 2 ? '2.83%' : '6.14%',
      map: { left: width - 170, top: height - 115, right: width - 15, bottom: height - 15 },
    });
    const padding = overviewPadding(value);
    const before = viewportOf(value, value.padding);
    if (minClearance(value, before) > 0) {
      assert.equal(padding, value.padding);
      continue;
    }
    const best = bestSampledZoom(value);
    if (typeof padding === 'object') {
      moved++;
      const after = viewportOf(value, padding);
      assert.ok(minClearance(value, after) >= 7, `${round}: ${minClearance(value, after)}`);
      assert.ok(after.zoom <= before.zoom + 1e-9);
      // 余白の丸めで縮む分（画面で 1px）を除き、細かく試して見つかる倍率より小さくしない。
      const rounding = 1 / Math.min(value.bounds.width, value.bounds.height);
      assert.ok(after.zoom >= (best ?? 0) - rounding - 1e-9, `${round}: ${after.zoom} < ${best}`);
    } else assert.equal(best, undefined, `${round}: 寄せられるのに寄せていない`);
  }
  // 寄せる場合も十分に試している。
  assert.ok(moved > 20, String(moved));
});
