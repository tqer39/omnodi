import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateAWSRequirements,
  initialAnswers,
  recommendAWS,
  uninspectedRequirements,
} from '../src/core/aws-requirements.js';
import {
  addBoardNode,
  boardIssues,
  boardNodes,
  boardRegions,
  connectBoardNodes,
  deleteBoardNode,
  deleteBoardEdge,
  editAWSBoard,
  exceptBoardIssue,
  readAWSBoard,
  writeAWSBoard,
} from '../src/core/aws-board.js';
import { layoutAWSBoard } from '../src/core/aws-board-layout.js';
import { recommendationHTML } from '../src/aws-board/requirements-view.js';

test('写しの例外は同じ DB の失敗なら保ち、別の DB の経路喪失で失効する', () => {
  let b = generateAWSRequirements({ ...initialAnswers(), failure: 2, rto: 1 });
  b = addBoardNode(b, 'rds', 'data', 'both');
  b = addBoardNode(b, 'lockedvault', 'service', 'both');
  b = connectBoardNodes(b, 'rds3', 'lockedvault3');
  const copy = boardIssues(b).find((i) => i.node === 'security-copy')!;
  b = exceptBoardIssue(b, copy, '架空の追加 DB だけは写しの方式を検討中');
  b = editAWSBoard(b, (d) => {
    d.diagram.resources.find((r) => r.id === 'rds3')!.label = '追加の DB';
  });
  b = readAWSBoard(writeAWSBoard(b));
  assert.equal(b.exceptions.length, 1);
  assert.equal(
    boardIssues(b).some((i) => i.node === 'security-copy'),
    false,
  );
  const edge = b.diagram.connections.find(
    (e) => e.source === 'lockedvault1' && e.target === 'lockedvault2',
  )!;
  b = deleteBoardEdge(b, edge.id);
  assert.equal(b.exceptions.length, 0);
  assert.ok(boardIssues(b).some((i) => i.node === 'security-copy'));
  b = readAWSBoard(writeAWSBoard(b));
  assert.ok(boardIssues(b).some((i) => i.node === 'security-copy'));
});

test('5fda408 形式の古い例外だけを外して v3 の図を開き、現在の欠落を点検する', () => {
  let b = generateAWSRequirements({ ...initialAnswers(), failure: 2, rto: 1 });
  const edge = b.diagram.connections.find(
    (e) => e.source === 'lockedvault1' && e.target === 'lockedvault2',
  )!;
  b = deleteBoardEdge(b, edge.id);
  b = deleteBoardNode(b, 'waf1');
  b = exceptBoardIssue(
    b,
    boardIssues(b).find((i) => i.rule === 'security-waf')!,
    '架空の入口保護を検討中',
  );
  const saved = JSON.parse(writeAWSBoard(b));
  saved.exceptions.push({
    node: 'security-copy',
    rule: 'security-backup',
    reason: '以前の形式で保存した写しの例外',
    placement: JSON.stringify([['rds1'], ['lockedvault1'], ['lockedvault2']]),
  });
  let removed = 0;
  const restored = readAWSBoard(JSON.stringify(saved), false, (count) => {
    removed = count;
  });
  assert.equal(removed, 1);
  assert.equal(restored.exceptions.length, 1);
  assert.equal(restored.exceptions[0].rule, 'security-waf');
  assert.equal(JSON.parse(writeAWSBoard(restored)).dsl, saved.dsl);
  assert.ok(boardIssues(restored).some((i) => i.node === 'security-copy'));
  assert.ok(
    boardIssues(readAWSBoard(writeAWSBoard(restored))).some((i) => i.node === 'security-copy'),
  );
  const gone = structuredClone(saved);
  gone.exceptions[1].node = 'removed-db';
  assert.equal(readAWSBoard(JSON.stringify(gone)).exceptions.length, 1);
  for (const mutate of [
    (s: typeof saved) => {
      s.mode = '不正なモード';
    },
    (s: typeof saved) => {
      s.requirements.recommendation.security = 2;
    },
    (s: typeof saved) => {
      s.dsl += '\n不正な構文';
    },
    (s: typeof saved) => {
      s.exceptions[1].reason = '';
    },
    (s: typeof saved) => {
      s.exceptions[1].placement = null;
    },
    (s: typeof saved) => {
      s.exceptions[1].extra = '未知の属性';
    },
  ]) {
    const invalid = structuredClone(saved);
    mutate(invalid);
    assert.throws(() => readAWSBoard(JSON.stringify(invalid)));
  }
});

test('社内・公開情報でも侵害前提の全対策を勧め、業種と分類の厳しい方で強化する', () => {
  for (const [industry, data, level, days, rotation] of [
    [0, 0, 0, 7, 30],
    [0, 1, 1, 14, 14],
    [0, 2, 2, 35, 7],
    [2, 0, 2, 35, 7],
    [3, 1, 2, 35, 7],
  ]) {
    const a = { ...initialAnswers(), industry, data };
    const rec = recommendAWS(a);
    assert.equal(rec.security, level);
    assert.equal(rec.controls.length, 10);
    const actions = Object.fromEntries(rec.controls.map((c) => [c.id, c.action]));
    assert.match(actions.authentication, /管理者・ルートは MFA 必須/);
    assert.match(actions.authentication, /機密操作の追加認証を必須/);
    assert.equal(actions.authentication.includes('利用者も MFA 必須'), level > 0);
    assert.equal(actions.authentication.includes('社内 IdP'), industry === 0);
    assert.equal(actions['at-rest'].includes('利用者が管理する KMS'), level > 0);
    assert.match(actions.strength, /TLS 1.2.*TLS 1.3.*AES-256/);
    assert.match(actions.transport, /外部→ALB.*ALB→アプリ.*アプリ→DB/);
    assert.match(actions.waf, /公開 ALB/);
    assert.match(actions['least-privilege'], /必要な操作・対象だけ/);
    assert.match(actions.backup, new RegExp(`${days} 日保持`));
    assert.match(actions.immutable, new RegExp(`少なくとも ${days} 日`));
    assert.match(actions.rotation, new RegExp(`${rotation} 日ごと`));
    assert.match(actions.detection, /通知・対応手順/);
    for (const c of rec.controls) {
      assert.match(c.reason, /Omnodi の判断: オーナーの方針でセキュリティを最優先/);
      assert.match(c.source, /^https:\/\/docs.aws.amazon.com\//);
      assert.ok(recommendationHTML(a).includes(c.label));
    }
  }
  assert.match(uninspectedRequirements, /図からは点検していない.*MFA.*最小権限.*ローテーション/);
});

test('全 DR 型にロック予定の写しを加え、VPC 外の右側に重ならず配置できる', () => {
  for (const failure of [0, 2])
    for (const [rto, rpo] of [
      [0, 0],
      [1, 0],
      [2, 0],
      [0, 2],
    ]) {
      const b = generateAWSRequirements({ ...initialAnswers(), failure, rto, rpo });
      assert.deepEqual(boardIssues(b), []);
      const layout = layoutAWSBoard(b);
      const controls = b.requirements!.recommendation.controls;
      assert.equal(
        controls
          .find((c) => c.id === 'at-rest')!
          .action.includes('バックアップコピー先の保管庫に利用者管理 KMS 鍵'),
        failure === 2,
      );
      assert.equal(
        controls
          .find((c) => c.id === 'backup')!
          .action.includes('別リージョンの保管庫へ日次コピー'),
        failure === 2,
      );
      for (const region of boardRegions(b)) {
        const services = boardNodes(b).filter(
          (n) => n.region === region.id && n.zone === 'service',
        );
        assert.ok(services.some((n) => n.kind === 'lockedvault'));
        for (const n of services) {
          assert.equal(n.zone, 'service');
          assert.equal(b.diagram.resources.find((r) => r.id === n.id)!.parentId, region.id);
          const serviceCell = layout.cells.find(
            (c) => c.region === region.id && c.zone === 'service',
          )!;
          assert.ok(layout.boxes.get(n.id)!.x >= serviceCell.x);
          assert.ok(
            layout.boxes.get(n.id)!.x + layout.boxes.get(n.id)!.width <=
              serviceCell.x + serviceCell.width,
          );
          assert.ok(
            serviceCell.x >=
              Math.max(
                ...layout.cells
                  .filter(
                    (c) =>
                      c.region === region.id && ['public', 'application', 'data'].includes(c.zone),
                  )
                  .map((c) => c.x + c.width),
              ),
          );
        }
        const boxes = services.map((n) => layout.boxes.get(n.id)!);
        for (let i = 1; i < boxes.length; i++)
          assert.ok(boxes[i].y >= boxes[i - 1].y + boxes[i - 1].height);
      }
      assert.deepEqual(readAWSBoard(writeAWSBoard(b)).requirements, b.requirements);
    }
});

test('WAF・鍵・秘密の存在と関連付けを点検し、別リージョンや逆向きの線では解消しない', () => {
  const b = generateAWSRequirements({ ...initialAnswers(), failure: 2, rto: 1 });
  for (const [id, rule] of [
    ['waf1', 'security-waf'],
    ['kms1', 'security-kms'],
    ['secrets1', 'security-secrets'],
  ]) {
    const changed = deleteBoardNode(b, id);
    assert.ok(boardIssues(changed).some((i) => i.rule === rule));
  }
  const edge = b.diagram.connections.find((e) => e.source === 'waf1' && e.target === 'alb1')!;
  const without = deleteBoardEdge(b, edge.id);
  const unrelated = editAWSBoard(b, (d) => {
    d.diagram.connections.find((e) => e.id === edge.id)!.attributes.purpose = 'logs';
  });
  assert.ok(boardIssues(unrelated).some((i) => i.rule === 'security-waf'));
  for (const [from, to] of [
    ['alb1', 'waf1'],
    ['waf2', 'alb1'],
  ]) {
    const wrong = connectBoardNodes(without, from, to);
    assert.ok(boardIssues(wrong).some((i) => i.node === 'alb1' && i.rule === 'security-waf'));
  }
});

test('DB ごとの保管経路・ロック予定・別リージョンへの写しを点検し、例外と結果を保存する', () => {
  let b = generateAWSRequirements({ ...initialAnswers(), failure: 2, rto: 1 });
  const edge = b.diagram.connections.find(
    (e) => e.source === 'lockedvault1' && e.target === 'lockedvault2',
  )!;
  b = deleteBoardEdge(b, edge.id);
  const copy = boardIssues(b).find((i) => i.node === 'security-copy')!;
  assert.match(copy.message, /直し方/);
  b = exceptBoardIssue(b, copy, '架空の検討例：コピー方法を別途決める');
  const saved = JSON.parse(writeAWSBoard(b));
  assert.equal(saved.format, 'omnodi-aws-board-3');
  assert.equal(saved.inspection.uninspected, uninspectedRequirements);
  assert.deepEqual(saved.inspection.issues, []);
  assert.equal(saved.inspection.exceptedIssues[0].node, 'security-copy');
  assert.deepEqual(saved.inspection.scopes, { placement: true, requirements: true });
  b = readAWSBoard(JSON.stringify(saved));
  assert.equal(boardIssues(b).length, 0);
  assert.equal(boardIssues(b, true).length, 1);
  b = connectBoardNodes(b, 'lockedvault1', 'lockedvault2');
  assert.equal(
    boardIssues(b, true).some((i) => i.node === 'security-copy'),
    true,
  );
  b = editAWSBoard(b, (d) => {
    d.diagram.connections.at(-1)!.attributes.purpose = 'replication';
  });
  assert.equal(b.exceptions.length, 0);
  assert.equal(boardIssues(b).length, 0);
  b = addBoardNode(b, 'rds', 'data', 'both');
  assert.ok(boardIssues(b).some((i) => i.node === 'rds3' && i.rule === 'security-backup'));
  b = connectBoardNodes(b, 'rds3', 'lockedvault1');
  assert.equal(boardIssues(b).length, 0);
  b = deleteBoardNode(b, 'lockedvault1');
  b = addBoardNode(b, 'vault', 'service', 'both');
  b = connectBoardNodes(b, 'rds1', 'vault1');
  assert.equal(
    boardIssues(b).some((i) => i.node === 'rds1' && i.rule === 'security-backup'),
    false,
  );
  assert.ok(boardIssues(b).some((i) => i.node === 'rds1' && i.rule === 'security-immutable'));
});

test('v2 の旧推奨を検証して v3 に移行し、既存の図・例外を保ち不足を点検する', () => {
  const a = { ...initialAnswers(), industry: 2, data: 0 };
  const original = generateAWSRequirements(a);
  const old = JSON.parse(writeAWSBoard(original));
  old.format = 'omnodi-aws-board-2';
  delete old.inspection;
  delete old.requirements.recommendation.controls;
  old.requirements.recommendation.security = 0;
  for (const kind of ['waf', 'kms', 'secrets', 'lockedvault']) {
    const ids = boardNodes(original)
      .filter((n) => n.kind === kind)
      .map((n) => n.id);
    for (const id of ids) {
      const parsed = readAWSBoard(JSON.stringify(old));
      old.dsl = JSON.parse(writeAWSBoard(deleteBoardNode(parsed, id))).dsl;
    }
  }
  const restored = readAWSBoard(JSON.stringify(old));
  assert.equal(restored.requirements!.recommendation.security, 2);
  assert.equal(restored.requirements!.recommendation.controls.length, 10);
  assert.equal(boardNodes(restored).length, 6);
  assert.ok(boardIssues(restored).some((i) => i.rule === 'security-waf'));
  assert.ok(boardIssues(restored).some((i) => i.rule === 'security-backup'));
  assert.equal(JSON.parse(writeAWSBoard(restored)).dsl, old.dsl);
  assert.deepEqual(boardIssues(readAWSBoard(writeAWSBoard(restored))), boardIssues(restored));
  const snapshot = JSON.parse(writeAWSBoard(restored));
  snapshot.inspection.issues = [];
  assert.deepEqual(boardIssues(readAWSBoard(JSON.stringify(snapshot))), boardIssues(restored));
  const withException = exceptBoardIssue(
    restored,
    boardIssues(restored)[0],
    '架空の移行例：保護方法を確認中',
  );
  assert.equal(
    readAWSBoard(writeAWSBoard(withException)).exceptions[0].reason,
    '架空の移行例：保護方法を確認中',
  );
  old.requirements.recommendation.security = 2;
  assert.throws(() => readAWSBoard(JSON.stringify(old)), /一致/);
});

test('v3 の対策文言は保存時の内容を保ち、スナップショットと自由モードの未点検を区別する', () => {
  const original = generateAWSRequirements(initialAnswers());
  const saved = JSON.parse(writeAWSBoard(original));
  saved.requirements.recommendation.controls[0].action = '以前に勧めた認証の説明';
  const restored = readAWSBoard(JSON.stringify(saved));
  assert.equal(restored.requirements!.recommendation.controls[0].action, '以前に勧めた認証の説明');
  assert.ok(
    recommendationHTML(
      restored.requirements!.answers,
      restored.requirements!.recommendation,
    ).includes('以前に勧めた認証の説明'),
  );
  assert.match(
    recommendationHTML(restored.requirements!.answers, restored.requirements!.recommendation),
    /保存時の対策（ファイル記載）/,
  );
  assert.equal(boardIssues(restored).length, 0);
  saved.requirements.recommendation.controls[0].source = 'javascript:alert(1)';
  assert.throws(() => readAWSBoard(JSON.stringify(saved)), /一致/);
  const free = editAWSBoard(original, (d) => {
    delete d.requirements;
    d.mode = 'free';
  });
  assert.deepEqual(JSON.parse(writeAWSBoard(free)).inspection.scopes, {
    placement: false,
    requirements: false,
  });
});

test('公開入口を外した利用者からの直結線を点検し、DB なしを写しの欠落と扱わない', () => {
  let b = generateAWSRequirements({ ...initialAnswers(), failure: 2, rto: 1 });
  b = deleteBoardNode(b, 'alb1');
  b = connectBoardNodes(b, 'user1', 'ecs1');
  const bypass = boardIssues(b).find((i) => i.rule === 'security-entry')!;
  assert.match(bypass.message, /公開 ALB を経由しない.*直し方/);
  b = deleteBoardNode(b, 'rds1');
  assert.equal(
    boardIssues(b).some((i) => i.node === 'security-copy'),
    false,
  );
  const noVault = deleteBoardNode(generateAWSRequirements(initialAnswers()), 'lockedvault1');
  assert.deepEqual(
    boardIssues(noVault).map((i) => i.rule),
    ['security-backup', 'security-immutable'],
  );
});

test('直結線の複製指定で入口の点検を回避せず、保管先への複製線は受け入れる', () => {
  for (const target of ['ecs1', 'rds1']) {
    let b = connectBoardNodes(generateAWSRequirements(initialAnswers()), 'user1', target);
    b = editAWSBoard(b, (d) => {
      d.mode = 'free';
      d.diagram.connections.at(-1)!.attributes.purpose = 'replication';
    });
    assert.ok(boardIssues(b).some((i) => i.rule === 'security-entry' && i.node === target));
    b = editAWSBoard(b, (d) => {
      d.diagram.connections.find(
        (e) => e.source === 'rds1' && e.target === 'lockedvault1',
      )!.attributes.purpose = 'replication';
    });
    assert.equal(
      boardIssues(b).some((i) => i.rule === 'security-backup'),
      false,
    );
  }
});

test('保管先を例外にしても、ロックと別リージョンの写しを独立に点検する', () => {
  let b = deleteBoardNode(
    generateAWSRequirements({ ...initialAnswers(), failure: 2, rto: 1 }),
    'lockedvault1',
  );
  const missing = boardIssues(b).find((i) => i.node === 'rds1' && i.rule === 'security-backup')!;
  b = exceptBoardIssue(b, missing, '架空の設計：バックアップ先を検討中');
  assert.ok(boardIssues(b).some((i) => i.rule === 'security-immutable' && i.node === 'rds1'));
  assert.ok(boardIssues(b).some((i) => i.node === 'security-copy'));
  b = readAWSBoard(writeAWSBoard(b));
  assert.ok(boardIssues(b).some((i) => i.node === 'security-copy'));
});

test('v3 の不正な対策構造と改変された水準を拒否する', () => {
  const good = JSON.parse(writeAWSBoard(generateAWSRequirements(initialAnswers())));
  for (const mutate of [
    (s: typeof good) => {
      delete s.requirements.recommendation.controls;
    },
    (s: typeof good) => {
      s.requirements.recommendation.controls = [];
    },
    (s: typeof good) => {
      s.requirements.recommendation.controls[1].id = s.requirements.recommendation.controls[0].id;
    },
    (s: typeof good) => {
      s.requirements.recommendation.controls = Array(31).fill(
        s.requirements.recommendation.controls[0],
      );
    },
    (s: typeof good) => {
      s.requirements.recommendation.controls[0].additionalSources = '不正な配列';
    },
    (s: typeof good) => {
      s.requirements.recommendation.security = 2;
    },
  ]) {
    const saved = structuredClone(good);
    mutate(saved);
    assert.throws(() => readAWSBoard(JSON.stringify(saved)), /一致/);
  }
});

test('各 DR 図の追加対策へ個別に線を足しても既存経路を保つ', () => {
  for (const [rto, rpo] of [
    [0, 0],
    [1, 0],
    [2, 0],
    [0, 2],
  ]) {
    const b = generateAWSRequirements({ ...initialAnswers(), failure: 2, rto, rpo });
    const before = layoutAWSBoard(b).paths;
    for (const target of boardNodes(b).filter((n) =>
      ['waf', 'kms', 'secrets', 'lockedvault'].includes(n.kind),
    )) {
      const changed = connectBoardNodes(b, 'ecs1', target.id);
      const next = layoutAWSBoard(changed).paths;
      for (const old of before) assert.equal(next.find((p) => p.id === old.id)!.d, old.d);
      assert.deepEqual(layoutAWSBoard(readAWSBoard(writeAWSBoard(changed))).paths, next);
    }
  }
});
