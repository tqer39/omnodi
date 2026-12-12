import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateAWSRequirements,
  initialAnswers,
  recommendAWS,
  requirementIssues,
  domesticRegions,
} from '../src/core/aws-requirements.js';
import {
  boardAZs,
  addBoardNode,
  boardIssues,
  boardNodes,
  boardRegions,
  configureBoard,
  connectBoardNodes,
  deleteBoardEdge,
  deleteBoardNode,
  editAWSBoard,
  emptyAWSBoard,
  exceptBoardIssue,
  readAWSBoard,
  writeAWSBoard,
} from '../src/core/aws-board.js';
import { layoutAWSBoard } from '../src/core/aws-board-layout.js';

test('対応表：6 問の全組み合わせで業種・障害・RTO の下限とデータ分類を保つ', () => {
  for (let industry = 0; industry < 4; industry++)
    for (let failure = 0; failure < 3; failure++)
      for (let rto = 0; rto < 3; rto++)
        for (let rpo = 0; rpo < 3; rpo++)
          for (let data = 0; data < 3; data++)
            for (let domestic = 0; domestic < 3; domestic++) {
              const a = { industry, failure, rto, rpo, data, domestic, country: '日本' };
              const r = recommendAWS(a);
              assert.equal(r.regions, failure === 2 ? 2 : 1);
              assert.equal(r.azs, industry >= 2 || rto === 2 ? 3 : 2);
              assert.equal(r.security, industry >= 2 ? 2 : data);
              assert.equal(r.hold, '');
              assert.deepEqual(r.candidates, domestic === 0 ? domesticRegions['日本'] : []);
              assert.equal(r.drPending, failure !== 2 && (rto > 0 || rpo > 0));
              assert.equal(a.failure, failure);
            }
});

test('対応表：複数リージョン DR の 9 セルと、単一リージョンの未確定を区別する', () => {
  const expected = [
    [0, 1, 3],
    [1, 1, 3],
    [2, 2, 3],
  ];
  for (let rto = 0; rto < 3; rto++)
    for (let rpo = 0; rpo < 3; rpo++) {
      assert.equal(
        recommendAWS({ ...initialAnswers(), failure: 2, rto, rpo }).dr,
        expected[rto][rpo],
      );
      for (const failure of [0, 1]) {
        const r = recommendAWS({ ...initialAnswers(), industry: 2, failure, rto, rpo });
        assert.equal(r.dr, 0);
        assert.equal(r.regions, 1);
        assert.equal(r.drPending, rto !== 0 || rpo !== 0);
      }
    }
});

test('対応表：国内候補の充足・衝突・国未確認・候補なし・未完了を区別し保留時は生成しない', () => {
  for (const country of ['日本', 'ニュージーランド', '', '候補未確認の国']) {
    for (const failure of [0, 2]) {
      const a = { ...initialAnswers(), domestic: 0, country, failure };
      const r = recommendAWS(a);
      const held =
        !country ||
        country === '候補未確認の国' ||
        (country === 'ニュージーランド' && failure === 2);
      assert.equal(!!r.hold, held);
      assert.equal(r.regions, failure === 2 ? 2 : 1);
      if (held) assert.throws(() => generateAWSRequirements(a), /保留/);
      else assert.equal(boardRegions(generateAWSRequirements(a)).length, r.regions);
    }
  }
  for (const domestic of [1, 2]) {
    const r = recommendAWS({ ...initialAnswers(), domestic, failure: 2, country: '' });
    assert.equal(r.hold, '');
    assert.equal(r.regions, 2);
    assert.equal(
      r.notes.some((s) => s.includes('未完了')),
      domestic === 2,
    );
  }
  assert.equal(
    recommendAWS({ ...initialAnswers(), domestic: 0, country: 'toString' }).hold.includes('保留'),
    true,
  );
});

test('対応表：各 DR 型の復旧部品と状態・複製線を生成し、図を保存して点検を継続する', () => {
  const cases = [
    [0, 0],
    [1, 0],
    [2, 0],
    [0, 2],
  ];
  for (const [rto, rpo] of cases)
    for (const industry of [0, 2]) {
      const a = { ...initialAnswers(), failure: 2, rto, rpo, industry };
      const b = generateAWSRequirements(a);
      const r = b.requirements!.recommendation;
      const recovery = boardRegions(b)[1].id;
      assert.equal(boardAZs(b).length, r.azs);
      assert.equal(boardAZs(b, recovery).length, r.azs);
      assert.deepEqual(
        Object.fromEntries(
          boardNodes(b)
            .filter((n) => n.region === recovery && ['alb', 'ecs', 'rds', 's3'].includes(n.kind))
            .map((n) => [n.kind, n.state]),
        ),
        [
          { s3: 'backup' },
          { alb: 'stopped', ecs: 'stopped', rds: 'replica', s3: 'backup' },
          { alb: 'active', ecs: 'scaled', rds: 'replica', s3: 'backup' },
          { alb: 'active', ecs: 'active', rds: 'replica', s3: 'replica' },
        ][r.dr],
      );
      assert.equal(boardIssues(b).length, 0);
      assert.deepEqual(readAWSBoard(writeAWSBoard(b)).requirements!.answers, a);
      const edge = b.diagram.connections.find((e) => e.attributes.purpose === 'replication')!;
      let changed = deleteBoardEdge(b, edge.id);
      const issue = requirementIssues(changed).find((i) => i.rule === 'level-replication')!;
      assert.ok(issue);
      changed = exceptBoardIssue(changed, issue, '架空の比較のため復旧方針を別途検討する');
      changed = readAWSBoard(writeAWSBoard(changed));
      assert.equal(boardIssues(changed).length, 0);
      assert.equal(boardIssues(changed, true).length, 1);
      const target = boardNodes(b).find((n) => n.region === recovery)!;
      assert.ok(
        requirementIssues(deleteBoardNode(b, target.id)).some((i) => i.rule === 'level-recovery'),
      );
      const stateChanged = editAWSBoard(b, (d) => {
        delete d.diagram.resources.find((n) => n.id === target.id)!.attributes.role;
      });
      assert.ok(boardIssues(stateChanged).some((i) => i.rule === 'level-recovery'));
      assert.equal(
        boardIssues(stateChanged).some((i) => i.rule === 'level-replication'),
        target.kind === 'rds' || target.kind === 's3',
      );
    }
});

test('必要な状態の復旧部品と別の部品への複製線が並んでも、水準との差を見逃さない', () => {
  for (const kind of ['rds', 's3'] as const) {
    let b = generateAWSRequirements({ ...initialAnswers(), failure: 2, rto: 1 });
    const recovery = boardRegions(b)[1].id;
    const correct = boardNodes(b).find((n) => n.region === recovery && n.kind === kind)!;
    const edge = b.diagram.connections.find(
      (e) => e.target === correct.id && e.attributes.purpose === 'replication',
    )!;
    b = addBoardNode(b, kind, kind === 'rds' ? 'data' : 'service', 'both', recovery);
    const wrong = boardNodes(b).at(-1)!;
    b = editAWSBoard(b, (d) => {
      d.diagram.resources.find((n) => n.id === wrong.id)!.attributes.role = 'stopped';
      d.diagram.connections.find((e) => e.id === edge.id)!.target = wrong.id;
    });
    b = readAWSBoard(writeAWSBoard(b));
    assert.equal(
      boardIssues(b).some((i) => i.rule === 'level-recovery'),
      false,
    );
    const issue = boardIssues(b).find((i) => i.node === `replication-${kind}`)!;
    assert.ok(issue);
    assert.match(issue.message, kind === 'rds' ? /状態「複製」/ : /状態「バックアップ」/);
    const excepted = exceptBoardIssue(b, issue, '架空の比較のため別の復旧方式を検討中');
    const fixed = editAWSBoard(excepted, (d) => {
      d.diagram.resources.find((n) => n.id === correct.id)!.attributes.role = 'stopped';
      d.diagram.resources.find((n) => n.id === wrong.id)!.attributes.role = correct.state!;
    });
    assert.equal(boardIssues(fixed).filter((i) => i.rule.startsWith('level-')).length, 0);
    assert.equal(fixed.exceptions.length, 0);
  }
});

test('境界・所属 AZ の縮小を点検し、フリーでも保存した水準の点検を続ける', () => {
  const b = generateAWSRequirements({ ...initialAnswers(), industry: 2 });
  const changed = configureBoard(b, 2, 1);
  assert.ok(boardIssues(changed).some((i) => i.rule === 'level-azs'));
  const expanded = configureBoard(b, 3, 2);
  assert.ok(boardIssues(expanded).some((i) => i.rule === 'level-regions'));
  const free = editAWSBoard(changed, (d) => {
    d.mode = 'free';
  });
  assert.ok(boardIssues(readAWSBoard(writeAWSBoard(free))).some((i) => i.rule === 'level-azs'));
});

test('旧版は水準なしで開き、新版の不正・改変された回答と水準を拒否する', () => {
  const legacy = JSON.parse(writeAWSBoard(emptyAWSBoard()));
  legacy.format = 'omnodi-aws-board-1';
  assert.equal(readAWSBoard(JSON.stringify(legacy)).requirements, undefined);
  assert.equal(
    JSON.parse(writeAWSBoard(readAWSBoard(JSON.stringify(legacy)))).format,
    'omnodi-aws-board-3',
  );
  const good = JSON.parse(writeAWSBoard(generateAWSRequirements(initialAnswers())));
  for (const mutation of [
    (s: typeof good) => {
      s.requirements.answers.industry = 9;
    },
    (s: typeof good) => {
      s.requirements.recommendation.azs = 3;
    },
    (s: typeof good) => {
      s.requirements.answers.country = null;
    },
    (s: typeof good) => {
      s.format = 'omnodi-aws-board-1';
    },
  ]) {
    const saved = structuredClone(good);
    mutation(saved);
    assert.throws(() => readAWSBoard(JSON.stringify(saved)));
  }
});

test('生成した各 DR 図に線を追加しても既存経路を保ち、保存から同じ図へ戻る', () => {
  for (const [rto, rpo] of [
    [0, 0],
    [1, 0],
    [2, 0],
    [0, 2],
  ]) {
    let b = generateAWSRequirements({ ...initialAnswers(), failure: 2, rto, rpo });
    let paths = layoutAWSBoard(b).paths;
    const nodes = boardNodes(b);
    for (const n of nodes.filter(
      (n) =>
        ['alb', 'ecs', 'rds', 's3'].includes(n.kind) &&
        !b.diagram.connections.some((e) => e.source === 'user1' && e.target === n.id),
    )) {
      b = connectBoardNodes(b, 'user1', n.id);
      const next = layoutAWSBoard(b).paths;
      for (const old of paths) assert.equal(next.find((p) => p.id === old.id)!.d, old.d);
      paths = next;
    }
    assert.deepEqual(layoutAWSBoard(readAWSBoard(writeAWSBoard(b))).paths, paths);
  }
});
