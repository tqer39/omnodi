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
    if (minClearance(value, before) > 0) assert.equal(padding, value.padding);
    else if (typeof padding === 'object') {
      moved++;
      const after = viewportOf(value, padding);
      assert.ok(minClearance(value, after) >= 7, `${round}: ${minClearance(value, after)}`);
      assert.ok(after.zoom <= before.zoom + 1e-9);
    }
  }
  // 寄せる場合も十分に試している。
  assert.ok(moved > 20, String(moved));
});
