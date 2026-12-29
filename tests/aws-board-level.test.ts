import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  boardIssues,
  boardAZs,
  setBoardReplication,
  toggleBoardGroup,
  exceptBoardIssue,
  boardNodes,
  boardRegions,
  configureBoard,
  connectBoardNodes,
  editAWSBoard,
  emptyAWSBoard,
  addBoardNode,
  changeBoardRegion,
  readAWSBoard,
  writeAWSBoard,
} from '../src/core/aws-board.js';
import { layoutAWSBoard } from '../src/core/aws-board-layout.js';
import { serializeDSL } from '../src/core/serialize.js';
import { buildDisplayGraph } from '../src/core/display.js';
import { levelBoard, levelEdges } from './aws-board-level-fixture.js';

test('未使用の復旧先は子孫を消し、生きている部品の SG 参照は理由を示して保つ', () => {
  let b = configureBoard(emptyAWSBoard(), 3, 2);
  const recovery = boardRegions(b)[1].id;
  b = editAWSBoard(b, (d) => {
    const vpc = d.diagram.resources.find((r) => r.type === 'vpc' && r.parentId === recovery)!;
    const subnet = d.diagram.resources.find((r) => r.type === 'subnet' && r.parentId === vpc.id)!;
    d.diagram.resources.push({
      id: 'recoveryGroup',
      type: 'sg',
      label: '復旧用 SG',
      parentId: subnet.id,
      attributes: { members: [] },
    });
  });
  const empty = configureBoard(b, 3, 1);
  assert.equal(boardRegions(readAWSBoard(writeAWSBoard(empty))).length, 1);
  assert.ok(!empty.diagram.resources.some((r) => r.id === 'recoveryGroup'));
  b = addBoardNode(b, 'ecs', 'application', 'a', recovery);
  b = toggleBoardGroup(b, 'ecs1', 'recoveryGroup');
  b = changeBoardRegion(b, 'ecs1', boardRegions(b)[0].id);
  const before = writeAWSBoard(b);
  assert.throws(() => configureBoard(b, 3, 1), /ECS.*復旧用 SG.*外して/);
  assert.equal(writeAWSBoard(b), before);
  b = toggleBoardGroup(b, 'ecs1', 'recoveryGroup');
  assert.equal(boardRegions(readAWSBoard(writeAWSBoard(configureBoard(b, 3, 1)))).length, 1);
});

test('異なる AZ 数を保持し、3 AZ に直接揃えても b の所属を失わない', () => {
  let b = configureBoard(emptyAWSBoard(), 3, 2);
  const [primary, recovery] = boardRegions(b);
  b = editAWSBoard(b, (d) => {
    const vpc = d.diagram.resources.find((r) => r.parentId === recovery.id && r.type === 'vpc')!;
    d.diagram.resources = d.diagram.resources.filter(
      (r) => !(r.parentId === vpc.id && r.type === 'subnet' && r.attributes.az === 'b'),
    );
  });
  b = addBoardNode(b, 'ecs', 'application', 'b', primary.id);
  const kept = configureBoard(b, undefined, 2);
  assert.equal(boardAZs(kept, recovery.id).length, 2);
  assert.equal(boardNodes(kept)[0].az, 'b');
  b = configureBoard(b, 3, 2);
  assert.equal(boardNodes(b)[0].az, 'b');
  assert.equal(boardAZs(b, recovery.id).length, 3);
  assert.equal(boardNodes(changeBoardRegion(b, 'ecs1', recovery.id))[0].az, 'b');
});

test('複製の印は既存の目的を保護し、最後の複製を外すとフィルターは空で保つ', () => {
  let b = addBoardNode(
    addBoardNode(emptyAWSBoard(), 'ecs', 'application', 'a'),
    'rds',
    'data',
    'both',
  );
  b = connectBoardNodes(b, 'ecs1', 'rds1');
  b = editAWSBoard(b, (d) => {
    d.diagram.connections[0].attributes.purpose = 'entry';
    d.diagram.views = [{ id: 'filtered', level: 'resource', purposes: ['entry'] }];
  });
  assert.throws(() => setBoardReplication(b, 'edge1', true), /既存の接続の目的/);
  assert.equal(readAWSBoard(writeAWSBoard(b)).diagram.connections[0].attributes.purpose, 'entry');
  b = editAWSBoard(b, (d) => {
    delete d.diagram.connections[0].attributes.purpose;
    d.diagram.views = [];
  });
  b = setBoardReplication(b, 'edge1', true);
  b = editAWSBoard(b, (d) => {
    d.diagram.views = [{ id: 'filtered', level: 'resource', purposes: ['replication'] }];
  });
  b = readAWSBoard(writeAWSBoard(setBoardReplication(b, 'edge1', false)));
  assert.deepEqual(b.diagram.views[0].purposes, []);
  assert.equal(buildDisplayGraph(b.diagram, { view: 'filtered' }).connections.length, 0);
});

test('復旧先の見出しの両側を使い13本のリージョン間接続を順序に依存せず描く', () => {
  for (const azCount of [2, 3] as const)
    for (const reverse of [false, true]) {
      let b = configureBoard(emptyAWSBoard(), azCount, 2);
      b = editAWSBoard(b, (d) => {
        for (const r of d.diagram.resources) {
          if (r.type === 'region') r.label = '領域'.repeat(26);
          if (r.type === 'vpc') r.label = '構内'.repeat(20);
        }
      });
      for (const region of boardRegions(b))
        for (let i = 0; i < 4; i++) b = addBoardNode(b, 'ecs', 'application', 'a', region.id);
      const pairs = Array.from({ length: 16 }, (_, i) => [
        `ecs${Math.floor(i / 4) + 1}`,
        `ecs${(i % 4) + 5}`,
      ]).slice(0, 13);
      if (reverse) pairs.reverse();
      let paths = layoutAWSBoard(b).paths;
      for (const [source, target] of pairs) {
        b = connectBoardNodes(b, source, target);
        const next = layoutAWSBoard(b).paths;
        for (const previous of paths)
          assert.equal(next.find((p) => p.id === previous.id)!.d, previous.d);
        paths = next;
      }
      assert.equal(paths.length, 13);
      assert.deepEqual(layoutAWSBoard(readAWSBoard(writeAWSBoard(b))).paths, paths);
    }
});

test('主リージョンの ID を変えた旧保存でも理由付き例外を開ける', () => {
  let b = addBoardNode(emptyAWSBoard(), 'ecs', 'application', 'a');
  b = editAWSBoard(b, (d) => {
    d.diagram.resources.find((r) => r.id === 'region')!.id = 'primary';
    d.diagram.resources.find((r) => r.id === 'vpc')!.parentId = 'primary';
  });
  b = exceptBoardIssue(b, boardIssues(b)[0], '架空の比較用');
  assert.equal(b.exceptions[0].placement, 'application:a');
  assert.equal(readAWSBoard(writeAWSBoard(b)).exceptions[0].placement, 'application:a');
});

test('未知の role は状態と解釈せず保存する', () => {
  const b = editAWSBoard(addBoardNode(emptyAWSBoard(), 'ecs', 'application', 'a'), (d) => {
    d.diagram.resources.find((r) => r.id === 'ecs1')!.attributes.role = 'toString';
  });
  assert.equal(boardNodes(readAWSBoard(writeAWSBoard(b)))[0].state, undefined);
  assert.equal(
    readAWSBoard(writeAWSBoard(b)).diagram.resources.find((r) => r.id === 'ecs1')!.attributes.role,
    'toString',
  );
});

test('旧 2 AZ 保存を保ち、任意の2 AZ と3 AZ を単体で配置し既存 DSL で復元する', () => {
  const old = addBoardNode(emptyAWSBoard(), 'ecs', 'application', 'both');
  assert.equal(writeAWSBoard(readAWSBoard(writeAWSBoard(old))), writeAWSBoard(old));
  const upgraded = configureBoard(old, 3, 2);
  assert.equal(boardNodes(upgraded)[0].az, 'both');
  assert.equal(layoutAWSBoard(upgraded).boxes.get('ecs1')!.width, 560);
  const b = levelBoard(),
    layout = layoutAWSBoard(b);
  assert.equal(layout.boxes.size, 12);
  assert.equal(layout.regions.length, 2);
  assert.ok(layout.regions[1].y > layout.regions[0].y + layout.regions[0].height);
  assert.ok(layout.regions[1].height < layout.regions[0].height);
  assert.equal(layout.boxes.get('alb1')!.width, 560);
  assert.equal(layout.boxes.get('rds1')!.width, 360);
  assert.deepEqual(
    boardNodes(readAWSBoard(serializeDSL(b.diagram), true)).sort((a, c) =>
      a.id.localeCompare(c.id),
    ),
    boardNodes(b).sort((a, c) => a.id.localeCompare(c.id)),
  );
});

test('AZ 縮小は部品を失わず、使用中の復旧先の削除と VPC を跨ぐ所属を拒否する', () => {
  const b = levelBoard(),
    saved = writeAWSBoard(b);
  const shrunk = configureBoard(b, 2, 2);
  assert.equal(boardNodes(shrunk).length, 12);
  assert.equal(boardNodes(shrunk).find((n) => n.id === 'ecs2')!.az, 'a');
  assert.throws(() => configureBoard(b, 3, 1), /部品を消して/);
  assert.throws(
    () =>
      editAWSBoard(b, (d) => {
        d.diagram.resources.find((r) => r.id === 'rds1')!.attributes.subnets = [
          'data_a',
          d.diagram.resources.find((r) => r.type === 'subnet' && r.parentId !== 'vpc')!.id,
        ];
      }),
    /同じ用途/,
  );
  const moved = changeBoardRegion(b, 'ecs1', boardRegions(b)[1].id);
  assert.equal(boardNodes(moved).find((n) => n.id === 'ecs1')!.region, boardRegions(b)[1].id);
  assert.equal(writeAWSBoard(b), saved);
});

test('3 AZ・2 リージョンの12部品14本を22通りの順でつなぎ既存経路と保存を保つ', () => {
  const indices = levelEdges.map((_, i) => i);
  const orders = [indices, [...indices].reverse()];
  for (let seed = 1; seed <= 20; seed++) {
    let state = seed;
    const order = [...indices];
    for (let i = order.length - 1; i > 0; i--) {
      state = (state * 1664525 + 1013904223) >>> 0;
      const j = state % (i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    orders.push(order);
  }
  for (const azCount of [2, 3] as const)
    for (const order of orders) {
      let b = configureBoard(levelBoard(), azCount, 2),
        paths = layoutAWSBoard(b).paths;
      for (const i of order) {
        b = connectBoardNodes(b, ...(levelEdges[i] as [string, string]));
        const next = layoutAWSBoard(b).paths;
        for (const old of paths) assert.equal(next.find((p) => p.id === old.id)!.d, old.d);
        paths = next;
      }
      const layout = layoutAWSBoard(b),
        segments = new Set<string>(),
        ports = new Map<string, number[][]>();
      for (const [id, box] of layout.boxes)
        for (const [otherId, other] of layout.boxes) {
          if (id === otherId) continue;
          assert.ok(
            box.x + box.width <= other.x ||
              other.x + other.width <= box.x ||
              box.y + box.height <= other.y ||
              other.y + other.height <= box.y,
          );
        }
      for (const path of paths) {
        const edge = b.diagram.connections.find((e) => e.id === path.id)!;
        for (const [id, point] of [
          [edge.source, path.points[0]],
          [edge.target, path.points.at(-1)!],
        ] as const) {
          for (const previous of ports.get(id) ?? [])
            assert.ok(Math.hypot(point[0] - previous[0], point[1] - previous[1]) >= 16);
          ports.set(id, [...(ports.get(id) ?? []), point]);
        }
        for (let i = 1; i < path.points.length; i++) {
          const a = path.points[i - 1],
            c = path.points[i];
          const key = [a.join(','), c.join(',')].sort().join('/');
          assert.equal(segments.has(key), false);
          segments.add(key);
          const x = (a[0] + c[0]) / 2,
            y = (a[1] + c[1]) / 2;
          for (const box of layout.boxes.values())
            assert.ok(!(x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height));
        }
      }
      assert.equal(paths.length, 14);
      assert.deepEqual(layoutAWSBoard(readAWSBoard(writeAWSBoard(b))).paths, paths);
    }
});
