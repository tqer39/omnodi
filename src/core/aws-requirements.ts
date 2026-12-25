import {
  addBoardNode,
  boardAZs,
  boardStates,
  boardKinds,
  boardNodes,
  boardRegions,
  configureBoard,
  connectBoardNodes,
  editAWSBoard,
  emptyAWSBoard,
  setBoardReplication,
  type AWSBoard,
  type BoardIssue,
  type BoardKind,
} from './aws-board.js';
import {
  securityControls,
  securityIssues,
  validSecurityControls,
  type SecurityControl,
} from './aws-security.js';

export const requirementQuestions = {
  industry: {
    label: '業種・業態',
    options: ['社内の業務', '一般向けのサービス', '金融・決済', '医療・公共'],
  },
  failure: {
    label: 'BCP/DR で耐えたい障害',
    options: ['想定しない', '1 つの AZ', 'リージョン全体'],
  },
  rto: { label: '止まってよい時間', options: ['1 日', '数時間', '数分'] },
  rpo: { label: '失ってよいデータ', options: ['1 日分', '数分', 'ほぼなし'] },
  data: { label: '扱うデータ', options: ['公開してよい情報', '個人情報', '決済・医療の情報'] },
  domestic: {
    label: 'データを国内だけに置く決まりがありますか?',
    options: ['ある', 'ない', 'わからない'],
  },
} as const;
export type RequirementAnswers = Record<keyof typeof requirementQuestions, number> & {
  country: string;
};
export const initialAnswers = (): RequirementAnswers => ({
  industry: 0,
  failure: 0,
  rto: 0,
  rpo: 0,
  data: 0,
  domestic: 2,
  country: '',
});
export const drNames = [
  'バックアップと復元',
  'パイロットライト',
  'ウォームスタンバイ',
  'マルチサイト',
] as const;
export const securityNames = [
  '侵害を前提に守る（最低水準）',
  '侵害を前提に守る＋個人情報の保護強化',
  '侵害を前提に守る＋機微情報・重要業務の保護強化',
];
export const requirementSources = {
  regions: 'https://docs.aws.amazon.com/global-infrastructure/latest/regions/aws-regions.html',
  locations: 'https://docs.aws.amazon.com/wellarchitected/latest/framework/rel10-bp01.html',
  strategies: 'https://docs.aws.amazon.com/wellarchitected/latest/framework/rel13-bp02.html',
  objectives: 'https://docs.aws.amazon.com/wellarchitected/latest/framework/rel13-bp01.html',
  whitepaper:
    'https://docs.aws.amazon.com/whitepapers/latest/disaster-recovery-workloads-on-aws/disaster-recovery-options-in-the-cloud.html',
  classification:
    'https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/data-classification.html',
};
// 2026-12-12 に Available AWS Regions 表の Geography を確認した公開一覧。
// 中国・GovCloud はアカウント体系が異なるため、この候補に混ぜない。
export const domesticRegions: Record<string, string[]> = {
  米国: ['us-east-1', 'us-east-2', 'us-west-1', 'us-west-2'],
  南アフリカ: ['af-south-1'],
  香港: ['ap-east-1'],
  インド: ['ap-south-1', 'ap-south-2'],
  インドネシア: ['ap-southeast-3'],
  マレーシア: ['ap-southeast-5'],
  オーストラリア: ['ap-southeast-2', 'ap-southeast-4'],
  ニュージーランド: ['ap-southeast-6'],
  日本: ['ap-northeast-1', 'ap-northeast-3'],
  韓国: ['ap-northeast-2'],
  シンガポール: ['ap-southeast-1'],
  台湾: ['ap-east-2'],
  タイ: ['ap-southeast-7'],
  カナダ: ['ca-central-1', 'ca-west-1'],
  ドイツ: ['eu-central-1'],
  アイルランド: ['eu-west-1'],
  英国: ['eu-west-2'],
  イタリア: ['eu-south-1'],
  フランス: ['eu-west-3'],
  スペイン: ['eu-south-2'],
  スウェーデン: ['eu-north-1'],
  スイス: ['eu-central-2'],
  イスラエル: ['il-central-1'],
  メキシコ: ['mx-central-1'],
  バーレーン: ['me-south-1'],
  アラブ首長国連邦: ['me-central-1'],
  ブラジル: ['sa-east-1'],
};
export interface AWSRecommendation {
  regions: 1 | 2;
  azs: 2 | 3;
  dr: 0 | 1 | 2 | 3;
  drPending: boolean;
  security: number;
  controls: SecurityControl[];
  candidates: string[];
  hold: string;
  notes: string[];
}
export interface AWSRequirements {
  answers: RequirementAnswers;
  recommendation: AWSRecommendation;
}
export const uninspectedRequirements =
  '図からは点検していない項目：MFA・認証設定、最小権限の中身、暗号化の方式・強度・鍵ポリシー、通信の TLS・証明書検証、WAF ルール、バックアップの自動実行・保持期間・AZ 分散・復元実績、Vault Lock の実設定・猶予期間、秘密と鍵のローテーション、監査ログ・検知・対応、復旧手順・容量・RTO/RPO 実績、国内保存の実設定、運用・費用、セキュリティ成熟度、業界基準・法令。部品と線は設計上の意図であり、準拠や安全の判定ではありません。';

export function recommendAWS(a: RequirementAnswers): AWSRecommendation {
  if (
    !a ||
    typeof a.country !== 'string' ||
    a.country.length > 80 ||
    Object.entries(requirementQuestions).some(
      ([key, q]) =>
        !Number.isInteger(a[key as keyof typeof requirementQuestions]) ||
        a[key as keyof typeof requirementQuestions] < 0 ||
        a[key as keyof typeof requirementQuestions] >= q.options.length,
    )
  )
    throw new Error('要件の回答の形式が不正です。');
  const regions = a.failure === 2 ? 2 : 1;
  const azs = a.industry >= 2 || a.rto === 2 ? 3 : 2;
  const dr =
    regions === 1 ? 0 : a.rpo === 2 ? 3 : a.rto === 2 ? 2 : a.rto === 1 || a.rpo === 1 ? 1 : 0;
  const drPending = regions === 1 && (a.rto > 0 || a.rpo > 0);
  const candidates =
    a.domestic === 0 && Object.hasOwn(domesticRegions, a.country.trim())
      ? [...domesticRegions[a.country.trim()]]
      : [];
  const hold =
    a.domestic !== 0
      ? ''
      : !a.country.trim()
        ? '対象国が未確認です。国を確認するまで候補の確定と生成を保留します。'
        : candidates.length === 0
          ? '国内の候補が未確定または不足です。AWS の公式表で対象国と要件を確認するまで生成を保留します。'
          : candidates.length < regions
            ? '国内保存の制約と 2 リージョンの DR 要件が衝突しています。専門家に制約の対象・例外の有無・別の復旧方式を確認するまで生成を保留します。'
            : '';
  const notes = ['水準は相談の目安です。復旧目標やセキュリティ成熟度の達成を保証しません。'];
  if (a.industry >= 2)
    notes.push(
      '業種から少なくとも 1 つの AZ の障害を想定する水準へ引き上げました。専門家による要件確認が必要です（Omnodi の判断）。',
    );
  if (a.domestic === 2)
    notes.push(
      '国内保存の確認は未完了です。決まりと対象国を確かめてください。枠は変えていません。',
    );
  if (a.domestic === 1)
    notes.push(
      '国内だけには限定しません。すべての国への保存が法的に許されるという判定ではありません。',
    );
  if (drPending)
    notes.push('目標を満たす復旧方式は要確認です。単一リージョンの復旧方式は未確定です。');
  notes.push(
    'RTO の設計目標は 24 時間 / 4 時間 / 5 分、RPO は 24 時間 / 5 分 / ゼロに近い損失です（Omnodi の判断）。ほぼなしはゼロ保証ではありません。実測と復旧訓練が必要です。',
  );
  const security = a.industry >= 2 ? 2 : a.data;
  return {
    regions,
    azs,
    dr,
    drPending,
    security,
    controls: securityControls(a, security, regions, dr),
    candidates,
    hold,
    notes,
  };
}

export function validateRequirements(value: AWSRequirements, legacy = false): void {
  const expected = value && recommendAWS(value.answers);
  if (legacy && expected) {
    expected.security = value.answers.data;
    delete (expected as Partial<AWSRecommendation>).controls;
  }
  if (
    !value ||
    !value.recommendation ||
    (!legacy && !validSecurityControls(value.recommendation.controls)) ||
    Object.entries(expected).some(
      ([key, expected]) =>
        key !== 'controls' &&
        JSON.stringify(value.recommendation[key as keyof AWSRecommendation]) !==
          JSON.stringify(expected),
    ) ||
    value.recommendation.hold
  )
    throw new Error('保存された回答と勧める水準が一致しないか、生成を保留する要件です。');
}

export function recoveryParts(
  dr: number,
): Partial<Record<BoardKind, 'active' | 'stopped' | 'scaled' | 'replica' | 'backup'>> {
  return dr === 0
    ? { s3: 'backup' }
    : {
        alb: dr === 1 ? 'stopped' : 'active',
        ecs: dr === 1 ? 'stopped' : dr === 2 ? 'scaled' : 'active',
        rds: 'replica',
        s3: dr === 3 ? 'replica' : 'backup',
      };
}

export function generateAWSRequirements(answers: RequirementAnswers): AWSBoard {
  const recommendation = recommendAWS(answers);
  if (recommendation.hold) throw new Error(recommendation.hold);
  let b = configureBoard(emptyAWSBoard(), recommendation.azs, recommendation.regions);
  const wide = recommendation.azs === 3 ? 'all' : 'both';
  const primary = boardRegions(b)[0].id;
  for (const kind of ['user', 'alb', 'ecs', 'rds', 's3'] as const)
    b = addBoardNode(b, kind, boardKinds[kind].zone, wide, primary);
  b = editAWSBoard(b, (d) => {
    for (const r of d.diagram.resources)
      if (boardNodes(d).some((n) => n.id === r.id && n.kind !== 'user'))
        r.attributes.role = 'active';
  });
  const connect = (from: string, to: string, replication = false) => {
    b = connectBoardNodes(b, from, to);
    if (replication) b = setBoardReplication(b, b.diagram.connections.at(-1)!.id, true);
  };
  connect('user1', 'alb1');
  connect('alb1', 'ecs1');
  connect('ecs1', 'rds1');
  connect('ecs1', 's31');
  if (recommendation.regions === 2) {
    const recovery = boardRegions(b)[1].id;
    for (const [kind, state] of Object.entries(recoveryParts(recommendation.dr))) {
      b = addBoardNode(b, kind as BoardKind, boardKinds[kind as BoardKind].zone, wide, recovery);
      const id = boardNodes(b).at(-1)!.id;
      b = editAWSBoard(b, (d) => {
        d.diagram.resources.find((r) => r.id === id)!.attributes.role = state!;
      });
      if (kind === 'rds' || kind === 's3') connect(kind === 'rds' ? 'rds1' : 's31', id, true);
    }
    if (recommendation.dr > 0) {
      connect('alb2', 'ecs2');
      connect('ecs2', 'rds2');
      connect('ecs2', 's32');
      if (recommendation.dr === 3) connect('user1', 'alb2');
    }
  } else {
    b = addBoardNode(b, 's3', 'service', wide, primary);
    b = editAWSBoard(b, (d) => {
      d.diagram.resources.find((r) => r.id === 's32')!.attributes.role = 'backup';
    });
    connect('rds1', 's32');
  }
  for (const region of boardRegions(b)) {
    for (const kind of ['waf', 'kms', 'secrets', 'lockedvault'] as const) {
      if (kind === 'waf' && !boardNodes(b).some((n) => n.region === region.id && n.kind === 'alb'))
        continue;
      b = addBoardNode(b, kind, 'service', wide, region.id);
    }
    const service = (kind: BoardKind) =>
      boardNodes(b).find((n) => n.region === region.id && n.kind === kind)!.id;
    for (const n of boardNodes(b).filter((n) => n.region === region.id)) {
      if (n.kind === 'alb') connect(service('waf'), n.id);
      if (n.kind === 'rds') connect(n.id, service('lockedvault'));
    }
  }
  if (recommendation.regions === 2) {
    const vaults = boardNodes(b).filter((n) => n.kind === 'lockedvault');
    connect(vaults[0].id, vaults[1].id, true);
  }
  return editAWSBoard(b, (d) => {
    d.requirements = { answers: structuredClone(answers), recommendation };
  });
}

export function requirementIssues(board: AWSBoard): BoardIssue[] {
  if (!board.requirements) return [];
  const rec = board.requirements.recommendation,
    regions = boardRegions(board),
    nodes = boardNodes(board);
  const issues: BoardIssue[] = [];
  const add = (
    node: string,
    rule: BoardIssue['rule'],
    message: string,
    fact: unknown,
    components?: string[],
  ) =>
    issues.push({
      node,
      ...(components ? { components } : {}),
      rule,
      message,
      fix: '',
      placement: JSON.stringify(fact),
    });
  if (regions.length !== rec.regions)
    add(
      'requirements',
      'level-regions',
      `勧めた ${rec.regions} リージョンと図の ${regions.length} リージョンが異なります`,
      regions.map((r) => r.id),
      regions.map((r) => r.id),
    );
  for (const region of regions) {
    if (boardAZs(board, region.id).length !== rec.azs)
      add(
        region.id,
        'level-azs',
        `${region.label}：勧めた ${rec.azs} AZ と境界が異なります`,
        boardAZs(board, region.id),
      );
    for (const n of nodes.filter(
      (n) => n.region === region.id && n.zone in { public: 1, application: 1, data: 1 },
    )) {
      const count = n.az === 'all' ? 3 : ['both', 'ab', 'bc'].includes(n.az) ? 2 : 1;
      if (count < rec.azs)
        add(
          n.id,
          'level-azs',
          `${n.label}：所属 AZ が勧めた ${rec.azs} AZ より少なくなっています`,
          [region.id, n.az],
        );
    }
  }
  if (rec.regions === 2) {
    const recovery = regions[1]?.id;
    for (const [kind, state] of Object.entries(recoveryParts(rec.dr))) {
      const targets = nodes.filter((n) => n.region === recovery && n.kind === kind);
      const matches = targets.filter((n) => n.state === state);
      if (!matches.length)
        add(
          `recovery-${kind}`,
          'level-recovery',
          `復旧先に ${boardKinds[kind as BoardKind].label} の状態「${boardStates[state as keyof typeof boardStates]}」がありません`,
          nodes.filter((n) => n.region === recovery && n.kind === kind).map((n) => [n.id, n.state]),
          targets.length ? targets.map((n) => n.id) : recovery ? [recovery] : [],
        );
      if (kind === 'rds' || kind === 's3') {
        const sources = nodes.filter((n) => n.region === regions[0]?.id && n.kind === kind);
        if (
          !board.diagram.connections.some(
            (e) =>
              e.attributes.purpose === 'replication' &&
              sources.some((n) => n.id === e.source) &&
              matches.some((n) => n.id === e.target),
          )
        )
          add(
            `replication-${kind}`,
            'level-replication',
            `${boardKinds[kind as BoardKind].label}：主から状態「${boardStates[state as keyof typeof boardStates]}」の復旧先へ届く明示された複製線がありません`,
            [sources.map((n) => n.id), matches.map((n) => n.id)],
            [...sources, ...matches].map((n) => n.id),
          );
      }
    }
  }
  return [...issues, ...securityIssues(board)];
}
