import test from 'node:test';
import assert from 'node:assert/strict';
import { agreementGridOccupancy } from '../src/core/agreement-corridors.js';
import { agreementSegmentIntersects } from '../src/core/agreement-view.js';

test('格子の空き判定は角・小数・狭い矩形でも線分検査と矛盾せず、逆向きにも一致する', () => {
  const directions = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ];
  const reverse = [1, 0, 3, 2, 7, 6, 5, 4];
  const cases = [
    [],
    [{ x: 30, y: 30, width: 48, height: 48 }],
    [{ x: 30.5, y: 27.25, width: 52.5, height: 48.5 }],
    [
      { x: 20, y: 20, width: 36, height: 36 },
      { x: 80, y: 68, width: 24, height: 48 },
    ],
    [{ x: 44, y: 44, width: -28, height: -28 }],
    [{ x: 44, y: 44, width: -27.9, height: -27.9 }],
    [{ x: -30.5, y: -24.25, width: 48, height: 48 }],
    [{ x: 132.5, y: 130.25, width: 48, height: 48 }],
  ];
  let free = 0,
    blocked = 0,
    exact = 0;
  for (const [width, height] of [
    [144, 144],
    [149, 137],
  ])
    for (const boxes of cases) {
      const nx = Math.floor(width / 12) + 1;
      const classify = agreementGridOccupancy(width, height, boxes);
      for (let y = 0; y <= height; y += 12)
        for (let x = 0; x <= width; x += 12) {
          const a = { x, y },
            from = (y / 12) * nx + x / 12;
          for (const [direction, [dx, dy]] of directions.entries()) {
            const b = { x: x + dx * 12, y: y + dy * 12 };
            if (b.x < 0 || b.y < 0 || b.x > width || b.y > height) continue;
            const to = (b.y / 12) * nx + b.x / 12,
              state = classify(from, to, direction);
            const intersects = boxes.some((r) => agreementSegmentIntersects(a, b, r, 20));
            if (state === 2) {
              assert.equal(intersects, false);
              free++;
            } else if (state === 1) {
              assert.equal(intersects, true);
              blocked++;
            } else exact++;
            assert.equal(state, classify(to, from, reverse[direction]));
          }
        }
    }
  assert.ok(free > 0 && blocked > 0 && exact > 0);
});
