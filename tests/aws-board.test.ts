import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addBoardNode,
  boardIssues,
  boardNodes,
  canPlace,
  connectBoardNodes,
  deleteBoardNode,
  deleteBoardEdge,
  editAWSBoard,
  emptyAWSBoard,
  exceptBoardIssue,
  fixBoardIssue,
  moveBoardNode,
  readAWSBoard,
  toggleBoardGroup,
  writeAWSBoard,
  type AWSBoard,
} from '../src/core/aws-board.js';
import { layoutAWSBoard } from '../src/core/aws-board-layout.js';
import { serializeDSL } from '../src/core/serialize.js';
import { parseDSL } from '../src/core/parser.js';
import { buildDisplayGraph } from '../src/core/display.js';

function sample(): AWSBoard {
  let b = emptyAWSBoard();
  for (const [kind, zone, az] of [
    ['user', 'external', 'both'],
    ['alb', 'public', 'both'],
    ['ecs', 'application', 'a'],
    ['rds', 'data', 'both'],
    ['s3', 'service', 'both'],
    ['ecs', 'application', 'a'],
  ] as const)
    b = addBoardNode(b, kind, zone, az);
  for (const [from, to] of [
    ['user1', 'alb1'],
    ['alb1', 'ecs1'],
    ['ecs1', 'rds1'],
    ['ecs1', 's31'],
    ['ecs1', 'ecs2'],
  ])
    b = connectBoardNodes(b, from, to);
  b = toggleBoardGroup(b, 'ecs1', 'sg2');
  return toggleBoardGroup(b, 'ecs1', 'sg4');
}
test('6 種の配置とモードの制約を分離し、切り替えで既存配置を変えない', () => {
  let b = emptyAWSBoard();
  assert.equal(canPlace(b, 'rds', 'public'), false);
  assert.throws(() => addBoardNode(b, 'rds', 'public', 'a'), /置けません/);
  b = editAWSBoard(b, (d) => {
    d.mode = 'free';
  });
  b = addBoardNode(b, 'rds', 'public', 'a');
  b = addBoardNode(b, 'ecs', 'data', 'c');
  b = addBoardNode(b, 'ec2', 'public', 'a');
  assert.deepEqual(boardIssues(b), []);
  const nodes = boardNodes(b);
  b = editAWSBoard(b, (d) => {
    d.mode = 'wa';
  });
  assert.deepEqual(boardNodes(b), nodes);
  assert.equal(boardIssues(b).length, 6);
  while (boardIssues(b).length) b = fixBoardIssue(b, boardIssues(b)[0]);
  assert.equal(boardIssues(b).length, 0);
  assert.deepEqual(
    boardNodes(b).map((n) => [n.zone, n.az]),
    [
      ['data', 'both'],
      ['application', 'both'],
      ['application', 'both'],
    ],
  );
});
test('理由のない例外は拒否し、例外は切り替え後も残り、取消と配置変更で失効する', () => {
  let b = addBoardNode(emptyAWSBoard(), 'ecs', 'application', 'a');
  const issue = boardIssues(b)[0];
  assert.throws(() => exceptBoardIssue(b, issue, '  '), /理由/);
  b = exceptBoardIssue(b, issue, '検証用途のため、可用性の判断は別に行う。');
  assert.equal(boardIssues(b).length, 0);
  b = editAWSBoard(b, (d) => {
    d.mode = 'free';
  });
  b = editAWSBoard(b, (d) => {
    d.mode = 'wa';
  });
  assert.equal(b.exceptions.length, 1);
  const revoked = editAWSBoard(b, (d) => {
    d.exceptions = [];
  });
  assert.equal(boardIssues(revoked).length, 1);
  b = moveBoardNode(b, 'ecs1', 'application', 'c');
  assert.equal(b.exceptions.length, 0);
  assert.equal(boardIssues(b).length, 1);
});
test('保存は配置、接続、SG、モード、例外理由と未知の既存属性を保持する', () => {
  let b = sample();
  b = exceptBoardIssue(b, boardIssues(b)[0], '期間を限った設計の比較用。');
  b = editAWSBoard(b, (d) => {
    d.diagram.resources.find((r) => r.id === 'rds1')!.attributes.description = '入力済みの説明';
  });
  const text = writeAWSBoard(b),
    reopened = readAWSBoard(text);
  assert.deepEqual(
    boardNodes(reopened).sort((a, c) => a.id.localeCompare(c.id)),
    boardNodes(b).sort((a, c) => a.id.localeCompare(c.id)),
  );
  assert.deepEqual(reopened.exceptions, b.exceptions);
  assert.equal(writeAWSBoard(reopened), text);
  assert.equal(readAWSBoard(serializeDSL(b.diagram), true).mode, 'free');
  assert.equal(reopened.diagram.connections.length, 5);
  assert.equal(
    reopened.diagram.resources.find((r) => r.id === 'rds1')!.attributes.description,
    '入力済みの説明',
  );
});
test('不正なファイルと参照・大きすぎるファイルは拒否し、入力元は変更しない', () => {
  const b = sample(),
    before = writeAWSBoard(b);
  for (const invalid of [
    '{',
    'null',
    '{}',
    ' '.repeat(2_000_001),
    before.replace('"mode": "wa"', '"mode": "unknown"'),
    before.replace('subnets=[\\"application_a\\"]', 'subnets=[\\"missing\\"]'),
  ]) {
    assert.throws(() => readAWSBoard(invalid));
    assert.equal(writeAWSBoard(b), before);
  }
  assert.throws(
    () =>
      editAWSBoard(b, (d) => {
        d.diagram.resources.find((r) => r.id === 'ecs1')!.attributes.subnets = [
          'data_a',
          'application_c',
        ];
      }),
    /同じ用途/,
  );
});
test('部品の削除は線・SG・例外を片付け、同種のほかの部品は保つ', () => {
  let b = sample();
  b = exceptBoardIssue(b, boardIssues(b)[0], '比較する');
  b = deleteBoardNode(b, 'ecs1');
  assert.equal(
    boardNodes(b).some((n) => n.id === 'ecs2'),
    true,
  );
  assert.equal(b.exceptions.length, 0);
  assert.equal(b.diagram.connections.length, 1);
  assert.equal(boardNodes(b).length, 5);
});
test('同じマスの部品を重ねず、複数 AZ の部品も複製しない', () => {
  const b = sample(),
    layout = layoutAWSBoard(b);
  assert.deepEqual(
    layout.paths.map((p) => p.id),
    ['edge1', 'edge2', 'edge3', 'edge4', 'edge5'],
  );
  assert.equal(layout.boxes.size, 6);
  const a = layout.boxes.get('ecs1')!,
    c = layout.boxes.get('ecs2')!;
  assert.ok(a.y + a.height < c.y);
  assert.ok(layout.boxes.get('alb1')!.width > a.width * 2);
  for (const path of layout.paths)
    for (let i = 1; i < path.points.length; i++) {
      const [x, y] = path.points[i],
        [px, py] = path.points[i - 1];
      assert.ok(x === px || y === py);
      const mx = (x + px) / 2,
        my = (y + py) / 2;
      for (const box of layout.boxes.values())
        assert.equal(
          mx > box.x && mx < box.x + box.width && my > box.y && my < box.y + box.height,
          false,
          '線が部品内へ入らない',
        );
    }
  const segments = new Set<string>();
  for (const path of layout.paths)
    for (let i = 1; i < path.points.length; i++) {
      const pair = [path.points[i - 1].join(','), path.points[i].join(',')].sort().join('/');
      assert.equal(segments.has(pair), false, '異なる線が同じ区間を共有しない');
      segments.add(pair);
    }
});
test('つなげない変更・上限超過の追加は入力元の図を保って拒否する', () => {
  const b = sample(),
    before = writeAWSBoard(b);
  assert.throws(() => connectBoardNodes(b, 'ecs1', 'ecs1'), /異なる部品/);
  assert.throws(() => connectBoardNodes(b, 'ecs1', 'rds1'), /1 本/);
  assert.throws(
    () =>
      editAWSBoard(b, (d) => {
        d.diagram.resources.find((r) => r.id === 'ecs1')!.label = '長い部品名'.repeat(20);
      }),
    /40 文字/,
  );
  let large = emptyAWSBoard();
  for (let i = 0; i < 130; i++) large = addBoardNode(large, 'ecs', 'application', 'a');
  assert.throws(() => layoutAWSBoard(large), /高さ/);
  assert.equal(writeAWSBoard(b), before);
});

test('部品や線を消すと、取り込んだ参照と途切れる従来の経路を整理する', () => {
  let b = sample();
  b = editAWSBoard(b, (d) => {
    d.diagram.resources.find((r) => r.id === 'rds1')!.attributes.logicalService = 'ecs1';
    d.diagram.connections[0].attributes = { route: 'request', step: 1, purpose: 'entry' };
    d.diagram.connections[1].attributes = { route: 'request', step: 2 };
    d.diagram.views.push({
      id: 'routeView',
      level: 'resource',
      routes: ['request'],
      purposes: ['entry'],
    });
  });
  const withoutEdge = deleteBoardEdge(b, 'edge1');
  assert.equal(withoutEdge.diagram.connections[0].attributes.route, undefined);
  assert.deepEqual(withoutEdge.diagram.views[0].routes, []);
  assert.deepEqual(withoutEdge.diagram.views[0].purposes, []);
  assert.equal(buildDisplayGraph(withoutEdge.diagram, { view: 'routeView' }).connections.length, 0);
  const withoutLast = deleteBoardEdge(b, 'edge2');
  assert.equal(withoutLast.diagram.connections[0].attributes.route, 'request');
  assert.deepEqual(withoutLast.diagram.views[0].routes, ['request']);
  const withReturn = editAWSBoard(b, (d) => {
    d.diagram.connections[2].attributes = { route: 'request', routeDirection: 'return', step: 1 };
  });
  const keptReturn = deleteBoardEdge(withReturn, 'edge1');
  assert.equal(
    keptReturn.diagram.connections.find((e) => e.id === 'edge3')!.attributes.route,
    'request',
  );
  b = editAWSBoard(b, (d) => {
    d.diagram.resources.find((r) => r.id === 'sg1')!.attributes.members = ['ecs1'];
    d.diagram.resources.find((r) => r.id === 'ecs2')!.attributes.dependsOn = ['ecs1'];
  });
  b = deleteBoardNode(b, 'ecs1');
  for (const r of b.diagram.resources) {
    assert.notEqual(r.attributes.logicalService, 'ecs1');
    assert.equal((r.attributes.members as string[] | undefined)?.includes('ecs1') ?? false, false);
    assert.equal(
      (r.attributes.dependsOn as string[] | undefined)?.includes('ecs1') ?? false,
      false,
    );
  }
});
test('保存スキーマの不正な例外と、リソース・線の処理量上限を拒否する', () => {
  const b = sample();
  assert.throws(() => readAWSBoard(' '.repeat(2_000_001)), /2 MB/);
  assert.throws(
    () =>
      editAWSBoard(b, (d) => {
        d.diagram.resources.find((r) => r.type === 'vpc')!.label = '長い境界名'.repeat(20);
      }),
    /境界名/,
  );
  const saved = JSON.parse(writeAWSBoard(b));
  saved.exceptions = [null];
  assert.throws(() => readAWSBoard(JSON.stringify(saved)), /例外/);
  saved.exceptions = [{ ...boardIssues(b)[0], reason: '比較用', extra: true }];
  assert.throws(() => readAWSBoard(JSON.stringify(saved)), /例外/);
  assert.throws(
    () =>
      editAWSBoard(b, (d) => {
        d.diagram.resources = Array.from({ length: 301 }, (_, i) => ({
          ...d.diagram.resources[0],
          id: `n${i}`,
        }));
      }),
    /300/,
  );
  assert.throws(
    () =>
      editAWSBoard(b, (d) => {
        d.diagram.connections = Array.from({ length: 201 }, (_, i) => ({
          ...d.diagram.connections[0],
          id: `e${i}`,
        }));
      }),
    /200/,
  );
});
test('密な経路は25万マスの計算量上限で拒否し、入力の図は変えない', () => {
  let b = emptyAWSBoard();
  b.mode = 'free';
  const zones = ['public', 'application', 'data'] as const;
  for (let i = 0; i < 120; i++) b = addBoardNode(b, 'ecs', zones[i % 3], i % 2 ? 'a' : 'c');
  for (let i = 0; i < 120; i++)
    b = connectBoardNodes(b, `ecs${i + 1}`, `ecs${((i + 1) % 120) + 1}`);
  for (let i = 0; i < 80; i++)
    b = connectBoardNodes(b, `ecs${i + 1}`, `ecs${((i + 17) % 120) + 1}`);
  const before = writeAWSBoard(b);
  assert.throws(() => layoutAWSBoard(b), /経路計算が大きすぎる/);
  assert.equal(writeAWSBoard(b), before);
});
test('接続口を使い切った図は移動の案内を示して拒否し、入力を保つ', () => {
  let b = addBoardNode(emptyAWSBoard(), 'ecs', 'application', 'a');
  for (let i = 0; i < 28; i++) b = addBoardNode(b, 's3', 'service', 'both');
  for (let i = 1; i <= 24; i++) b = connectBoardNodes(b, 'ecs1', `s3${i}`);
  const before = writeAWSBoard(b);
  assert.throws(() => layoutAWSBoard(b), /余白がありません。部品を別の段・AZ に動かす/);
  assert.equal(writeAWSBoard(b), before);
});
test('別の接続口を使って 6 本の分岐を描ける', () => {
  let b = addBoardNode(emptyAWSBoard(), 'ecs', 'application', 'a');
  for (let i = 0; i < 6; i++) b = addBoardNode(b, 's3', 'service', 'both');
  for (let i = 0; i < 5; i++) b = connectBoardNodes(b, 'ecs1', `s3${i + 1}`);
  layoutAWSBoard(b);
  const six = connectBoardNodes(b, 'ecs1', 's36');
  assert.equal(layoutAWSBoard(six).paths.length, 6);
});

test('大量の祖先参照を検証する前に、AWS 読み込みの宣言数上限で拒否する', () => {
  const source = `diagram "上限の検証" {\n${Array.from({ length: 10000 }, (_, i) => `external.user n${i}${i ? ` logicalService=n${i - 1}` : ''}`).join('\n')}\n}`;
  const limited = parseDSL(source, { maxResources: 300 });
  assert.equal(limited.diagram, undefined);
  assert.equal(limited.diagnostics[0].code, 'limit.resources');
  assert.throws(() => readAWSBoard(source, true), /リソースの上限 300/);
  const small =
    'diagram "通常" {\nexternal.user a\nexternal.user b\na -> b\nview all level=resource\n}';
  assert.ok(parseDSL(small).diagram);
  assert.equal(parseDSL(small, { maxConnections: 0 }).diagnostics[0].code, 'limit.connections');
  assert.equal(parseDSL(small, { maxViews: 0 }).diagnostics[0].code, 'limit.views');
  assert.equal(
    parseDSL('diagram "合意" { agreement {} }', { allowAgreement: false }).diagnostics[0].code,
    'limit.agreement',
  );
});
test('外部と S3 も、SG がある読み込みデータで名前と印の高さを確保する', () => {
  let b = addBoardNode(emptyAWSBoard(), 's3', 'service', 'both');
  b = editAWSBoard(b, (d) => {
    d.diagram.resources.find((r) => r.id === 's31')!.label = 'ArchiveBucket01';
  });
  const before = layoutAWSBoard(b).boxes.get('s31')!.height;
  b = toggleBoardGroup(b, 's31', 'sg1');
  assert.ok(layoutAWSBoard(b).boxes.get('s31')!.height > before);
});

test('取り込んだ部品の子 SG を残して削除でき、他の部品の所属も保存する', () => {
  let b = addBoardNode(emptyAWSBoard(), 'ecs', 'application', 'a');
  b = addBoardNode(b, 'ecs', 'application', 'c');
  b = editAWSBoard(b, (d) => {
    d.diagram.resources.find((r) => r.id === 'ecs1')!.attributes.boundary = true;
    const group = d.diagram.resources.find((r) => r.id === 'sg1')!;
    group.parentId = 'ecs1';
    group.attributes.members = ['ecs1', 'ecs2'];
  });
  b = readAWSBoard(writeAWSBoard(b));
  const vpc = b.diagram.resources.find((r) => r.type === 'vpc')!.id;
  const result = readAWSBoard(writeAWSBoard(deleteBoardNode(b, 'ecs1')));
  assert.equal(result.diagram.resources.find((r) => r.id === 'sg1')!.parentId, vpc);
  assert.ok(
    boardNodes(result)
      .find((n) => n.id === 'ecs2')!
      .groups.includes('sg1'),
  );
});

test('公開以外の ALB は4番目の点検対象で、理由付き例外・保存・モード切り替え・修正に対応する', () => {
  for (const zone of ['application', 'data'] as const) {
    let b = emptyAWSBoard();
    b.mode = 'free';
    b = addBoardNode(b, 'alb', zone, 'both');
    assert.deepEqual(boardIssues(b), []);
    const nodes = boardNodes(b);
    b = editAWSBoard(b, (d) => {
      d.mode = 'wa';
    });
    assert.deepEqual(boardNodes(b), nodes);
    const issue = boardIssues(b)[0];
    assert.equal(issue.rule, 'alb-row');
    assert.equal(issue.fix, '公開の段に移す');
    assert.throws(() => exceptBoardIssue(b, issue, '  '), /理由/);
    b = exceptBoardIssue(b, issue, '架空の社内向け ALB として設計する。');
    assert.deepEqual(boardIssues(b), []);
    b = readAWSBoard(writeAWSBoard(b));
    assert.equal(b.exceptions[0].rule, 'alb-row');
    b = editAWSBoard(b, (d) => {
      d.mode = 'free';
    });
    b = readAWSBoard(writeAWSBoard(b));
    assert.deepEqual(boardIssues(b), []);
    assert.equal(b.exceptions.length, 1);
    b = editAWSBoard(b, (d) => {
      d.mode = 'wa';
      d.exceptions = [];
    });
    assert.equal(boardIssues(b)[0].rule, 'alb-row');
    b = fixBoardIssue(b, issue);
    assert.equal(boardNodes(b)[0].zone, 'public');
    assert.deepEqual(boardIssues(b), []);
  }
});

test('ALB の段と単一 AZ を個別に点検し、旧保存形式と infra でも配置を保持する', () => {
  let b = emptyAWSBoard();
  b.mode = 'free';
  b = addBoardNode(b, 'alb', 'data', 'a');
  const infra = serializeDSL(b.diagram);
  const imported = readAWSBoard(infra, true);
  assert.equal(imported.mode, 'free');
  assert.deepEqual(boardNodes(imported), boardNodes(b));
  b.mode = 'wa';
  b = readAWSBoard(writeAWSBoard(b));
  assert.deepEqual(
    boardIssues(b).map((i) => i.rule),
    ['alb-row', 'single-az'],
  );
  b = exceptBoardIssue(b, boardIssues(b)[1], '架空の検証用 AZ に限定する。');
  b = fixBoardIssue(b, boardIssues(b)[0]);
  assert.equal(b.exceptions.length, 0, '配置が変わった理由は再確認する');
  assert.equal(boardNodes(b)[0].az, 'a');
  assert.equal(boardIssues(b)[0].rule, 'single-az');
});

test('経路用余白を広げても従来の高さ上限内の大きい保存図を開ける', () => {
  let b = emptyAWSBoard();
  for (let i = 0; i < 95; i++) b = addBoardNode(b, 'ecs', 'application', 'a');
  const restored = readAWSBoard(writeAWSBoard(b));
  assert.equal(layoutAWSBoard(restored).boxes.size, 95);
  assert.ok(layoutAWSBoard(restored).height <= 8192);
});
