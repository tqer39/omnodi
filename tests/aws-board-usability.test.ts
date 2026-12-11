import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addBoardNode,
  boardNodes,
  connectBoardNodes,
  emptyAWSBoard,
  readAWSBoard,
  writeAWSBoard,
} from '../src/core/aws-board.js';
import { layoutAWSBoard } from '../src/core/aws-board-layout.js';
import { orderBoard, usabilityBoard } from './aws-board-fixture.js';

test('同種の初期名を分ける', () => {
  let b = emptyAWSBoard();
  for (let i = 0; i < 3; i++) b = addBoardNode(b, 'ecs', 'application', 'a');
  assert.deepEqual(
    boardNodes(b).map((n) => n.label),
    ['ECS', 'ECS 2', 'ECS 3'],
  );
});
test('横幅の重なる ALB と両方の AZ の ECS は障害物がなければ直線にする', () => {
  for (const az of ['a', 'c'] as const) {
    let b = addBoardNode(emptyAWSBoard(), 'alb', 'public', 'both');
    b = addBoardNode(b, 'ecs', 'application', az);
    b = connectBoardNodes(b, 'alb1', 'ecs1');
    assert.equal(new Set(layoutAWSBoard(b).paths[0].points.map((p) => p[0])).size, 1);
  }
});
test('集まる矢印の先を 16px 以上離し、矢印の直前を他の線に横切らせない', () => {
  const b = usabilityBoard(),
    layout = layoutAWSBoard(b);
  const incoming = layout.paths.filter(
    (p) => b.diagram.connections.find((e) => e.id === p.id)!.target === 'rds1',
  );
  assert.equal(incoming.length, 2);
  const tips = incoming.map((p) => p.points.at(-1)!);
  assert.ok(Math.hypot(tips[0][0] - tips[1][0], tips[0][1] - tips[1][1]) >= 16);
  const serviceBorder = layout.cells.find((c) => c.zone === 'service')!.x;
  for (const path of layout.paths) {
    for (let i = 1; i < path.points.length; i++) {
      const a = path.points[i - 1],
        b = path.points[i];
      if (a[0] === b[0]) assert.ok(Math.abs(a[0] - serviceBorder) >= 8, 'VPC 外の枠から線を離す');
    }
    for (const tip of path.points.slice(-3))
      for (const other of layout.paths.filter((p) => p.id !== path.id))
        for (let i = 1; i < other.points.length; i++) {
          const a = other.points[i - 1],
            c = other.points[i];
          const x = Math.max(Math.min(tip[0], Math.max(a[0], c[0])), Math.min(a[0], c[0]));
          const y = Math.max(Math.min(tip[1], Math.max(a[1], c[1])), Math.min(a[1], c[1]));
          assert.ok(Math.hypot(x - tip[0], y - tip[1]) >= 8, `矢印 ${path.id} と線 ${other.id}`);
        }
  }
});
test('5 部品3本を6通りの順でつなぎ、保存復元しても全て引ける', () => {
  for (const order of [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ]) {
    const b = orderBoard(order);
    assert.equal(layoutAWSBoard(b).paths.length, 3, String(order));
    assert.equal(layoutAWSBoard(readAWSBoard(writeAWSBoard(b))).paths.length, 3);
    const prefix = orderBoard(order.slice(0, 2));
    const oldPaths = layoutAWSBoard(prefix).paths;
    const newPaths = layoutAWSBoard(b).paths;
    for (const old of oldPaths)
      assert.equal(newPaths.find((p) => p.id === old.id)!.d, old.d, '引ける既存経路を保持する');
  }
});

test('上下に部品がある S3 にも 3 本の線を集められる', () => {
  let b = emptyAWSBoard();
  for (let i = 0; i < 3; i++) b = addBoardNode(b, 'ecs', 'application', i === 2 ? 'c' : 'a');
  for (let i = 0; i < 3; i++) b = addBoardNode(b, 's3', 'service', 'both');
  for (let i = 0; i < 3; i++) b = connectBoardNodes(b, `ecs${i + 1}`, 's32');
  const layout = layoutAWSBoard(b);
  assert.equal(layout.paths.length, 3);
  assert.ok(layout.paths.every((p) => p.points.every(([, y]) => y > 0 && y < layout.height)));
});
