import { boardNodes, boardRegions, type AWSBoard, type BoardIssue } from './aws-board.js';
import { drNames, requirementQuestions, type RequirementAnswers } from './aws-requirements.js';

export interface SecurityControl {
  id: string;
  label: string;
  action: string;
  reason: string;
  source: string;
  additionalSources: string[];
}
const policy = 'Omnodi の判断: オーナーの方針でセキュリティを最優先。';
export function validSecurityControls(value: unknown): value is SecurityControl[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 30) return false;
  const text = (s: unknown) => typeof s === 'string' && s.length > 0 && s.length <= 5000;
  const source = (s: unknown) => text(s) && /^https:\/\/docs\.aws\.amazon\.com\//.test(s as string);
  return (
    new Set(value.map((c) => c?.id)).size === value.length &&
    value.every(
      (c) =>
        c &&
        text(c.id) &&
        text(c.label) &&
        text(c.action) &&
        text(c.reason) &&
        source(c.source) &&
        Array.isArray(c.additionalSources) &&
        c.additionalSources.length <= 5 &&
        c.additionalSources.every(source),
    )
  );
}
export function securityControls(
  a: RequirementAnswers,
  level: number,
  regions: number,
  dr: number,
): SecurityControl[] {
  const basis = `${policy} 業種「${requirementQuestions.industry.options[a.industry]}」、データ「${requirementQuestions.data.options[a.data]}」から。`;
  const days = [7, 14, 35][level];
  const rotation = [30, 14, 7][level];
  const additionalSources: Record<string, string[]> = {
    'at-rest': [
      'https://docs.aws.amazon.com/AmazonS3/latest/userguide/UsingKMSEncryption.html',
      'https://docs.aws.amazon.com/aws-backup/latest/devguide/create-a-vault.html',
      'https://docs.aws.amazon.com/aws-backup/latest/devguide/cross-region-backup.html',
    ],
    strength: ['https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Overview.Encryption.html'],
    rotation: ['https://docs.aws.amazon.com/kms/latest/developerguide/rotate-keys.html'],
    backup: [
      'https://docs.aws.amazon.com/aws-backup/latest/devguide/rds-backup.html',
      'https://docs.aws.amazon.com/aws-backup/latest/devguide/backup-feature-availability.html',
    ],
  };
  const control = (
    id: string,
    label: string,
    action: string,
    source: string,
    reason = basis,
  ): SecurityControl => ({
    id,
    label,
    action,
    source,
    reason,
    additionalSources: additionalSources[id] ?? [],
  });
  return [
    control(
      'authentication',
      '認証',
      `管理者・ルートは MFA 必須。管理者は IAM Identity Center 等で一時認証。利用者は${a.industry === 0 ? '社内 IdP の SSO' : 'Cognito 等の IdP'}をアプリの前で使い、アプリでもトークン・認可を検証。利用者は機密操作の追加認証を必須にする。${level > 0 ? '利用者も MFA 必須。' : ''}匿名公開する情報の範囲は別途確認。`,
      'https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html',
    ),
    control(
      'at-rest',
      '保存時の暗号化と鍵',
      `DB・S3・バックアップ・秘密を暗号化。${level > 0 ? '利用者が管理する KMS 鍵を用途別に分離し、鍵管理者と利用者を分ける。' : 'AWS 管理の KMS 鍵を基本とし、S3 も SSE-KMS を選ぶ。'}${regions === 2 ? 'リージョン全体の障害を選んだ場合は、水準にかかわらずバックアップコピー先の保管庫に利用者管理 KMS 鍵を使う。' : ''}復旧先の鍵と復元権限も確保する。`,
      'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Overview.Encryption.html',
    ),
    control(
      'strength',
      '暗号化の強度',
      '通信は TLS 1.2 を下限、対応する区間は TLS 1.3 を優先。保存時は DB・S3・バックアップに AES-256 を使う。サービス・エンジンごとの対応と暗号スイートを確認する。',
      'https://docs.aws.amazon.com/elasticloadbalancing/latest/application/describe-ssl-policies.html',
    ),
    control(
      'transport',
      '通信経路の暗号化',
      '外部→ALB は HTTPS、ALB→アプリも HTTPS、アプリ→DB は TLS 必須。アプリ→DB の証明書・ホスト名を検証。ALB はバックエンド証明書を検証しないため、SG とネットワーク隔離を併用し、相互認証の必要性を別途検討する。',
      'https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-target-groups.html',
    ),
    control(
      'waf',
      'WAF',
      '社内向けでも公開 ALB を保護する Web ACL を同じリージョンに関連付ける。CloudFront を追加する場合はその入口も保護。マネージドルールとレート制限を検証・調整する。図の WAF→ALB は関連付けの意図で、通信の中継ではない。',
      'https://docs.aws.amazon.com/waf/latest/developerguide/how-aws-waf-works-resources.html',
    ),
    control(
      'least-privilege',
      '最小権限の原則',
      'ECS タスク・EC2・バックアップ・鍵・秘密の管理ごとに役割を分け、必要な操作・対象だけを許可。一時認証を使い、不要な権限を定期的に除く。具体的な権限の値は自動生成しない。',
      'https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html',
    ),
    control(
      'backup',
      'DB のバックアップ',
      `DB の日次自動バックアップと PITR を有効にし ${days} 日保持。別途 AWS Backup で日次の復旧ポイントを作る。バックアップ保管は同一リージョン内の複数 AZ に分散。${regions === 2 ? `全 DR 型で別リージョンの保管庫へ日次コピーを ${days} 日保持。${drNames[dr]}の複製に加えて保管する。RDS Multi-AZ DB クラスター等のコピー非対応の構成は、方式を確定する前に見直す。` : '別リージョンへのコピーは自動では勧めず、リージョン障害は対象外と明示する。'}数分・ほぼなしの RPO は日次コピーで満たせないため継続複製等を別途検証し、復元訓練を行う。`,
      'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithAutomatedBackups.html',
      `${basis} 保持 ${days} 日は独自判断。障害「${requirementQuestions.failure.options[a.failure]}」、RTO・RPO からコピー先と復旧型を揃える。`,
    ),
    control(
      'immutable',
      'イミュータブルバックアップ',
      `全保管先に AWS Backup Vault Lock のコンプライアンスモードを計画し、AWS Backup が作成・保管する日次の復旧ポイントを少なくとも ${days} 日削除・保持短縮から守る。RDS 本体の自動バックアップをロックする意味ではない。猶予期間後はロック変更不可のため試験してから確定。対象 DB エンジン・コピー対応と復元を確認。図の「ロック予定」は実設定の確認ではない。`,
      'https://docs.aws.amazon.com/aws-backup/latest/devguide/vault-lock.html',
    ),
    control(
      'rotation',
      'パスワードと鍵のローテーション',
      `DB パスワード等を Secrets Manager に保管し ${rotation} 日ごとの自動更新と接続確認。漏えい時は直ちに失効・更新。${level > 0 ? '対応する対称 KMS 鍵は 365 日ごとの自動ローテーション。' : 'AWS 管理 KMS 鍵の自動ローテーションを利用。'}長期アクセスキーを避け、短期認証を使う。`,
      'https://docs.aws.amazon.com/secretsmanager/latest/userguide/rotate-secrets_schedule.html',
      `${basis} 秘密の更新 ${rotation} 日、利用者管理鍵の 365 日は独自判断。`,
    ),
    control(
      'detection',
      '監査・検知と侵害への対応',
      'CloudTrail 等の監査ログを改ざんから保護し、GuardDuty 等の検知を通知・対応手順につなぐ。緊急隔離と復元を定期訓練する。',
      'https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/detection.html',
    ),
  ];
}

export function securityIssues(board: AWSBoard): BoardIssue[] {
  if (!board.requirements) return [];
  const nodes = boardNodes(board),
    regions = boardRegions(board),
    issues: BoardIssue[] = [];
  const add = (
    node: string,
    rule: BoardIssue['rule'],
    message: string,
    facts: unknown,
    components?: string[],
  ) =>
    issues.push({
      node,
      ...(components ? { components } : {}),
      rule,
      message,
      fix: '',
      placement: JSON.stringify(facts),
    });
  const edge = (from: string, to: string) =>
    board.diagram.connections.some(
      (e) => e.source === from && e.target === to && e.attributes.purpose === undefined,
    );
  const backupEdge = (from: string, to: string) =>
    board.diagram.connections.some(
      (e) =>
        e.source === from &&
        e.target === to &&
        (e.attributes.purpose === undefined || e.attributes.purpose === 'replication'),
    );
  for (const to of nodes.filter(
    (n) =>
      n.kind === 'ecs' ||
      n.kind === 'ec2' ||
      n.kind === 'rds' ||
      (n.kind === 'alb' && n.zone !== 'public'),
  )) {
    const sources = nodes
      .filter(
        (n) =>
          n.kind === 'user' &&
          board.diagram.connections.some((e) => e.source === n.id && e.target === to.id),
      )
      .map((n) => n.id)
      .sort();
    if (sources.length)
      add(
        to.id,
        'security-entry',
        `${to.label}：利用者から公開 ALB を経由しない線があります。直し方：この直結線を外し、WAF を関連付けた公開 ALB からアプリへつないでください。実際の到達性は未点検です。`,
        [sources, to.id, to.zone],
      );
  }
  for (const region of regions) {
    const local = nodes.filter((n) => n.region === region.id);
    for (const alb of local.filter((n) => n.kind === 'alb' && n.zone === 'public')) {
      if (!local.some((n) => n.kind === 'waf' && edge(n.id, alb.id)))
        add(
          alb.id,
          'security-waf',
          `${alb.label}：WAF の関連付けがありません。直し方：同じリージョンの VPC 外に WAF を置き、WAF からこの ALB へ線をつないでください。`,
          [region.id, alb.id],
        );
    }
    for (const kind of ['kms', 'secrets'] as const) {
      if (!local.some((n) => n.kind === kind))
        add(
          region.id,
          kind === 'kms' ? 'security-kms' : 'security-secrets',
          `${region.label}：${kind === 'kms' ? 'KMS' : 'Secrets Manager'} がありません。直し方：VPC 外の右側に保管・管理先を置いてください。実設定は別途確認します。`,
          [region.id],
        );
    }
    const vaults = local.filter((n) => n.kind === 'vault' || n.kind === 'lockedvault');
    for (const db of local.filter((n) => n.kind === 'rds')) {
      const targets = vaults.filter((n) => backupEdge(db.id, n.id));
      if (!targets.length)
        add(
          db.id,
          'security-backup',
          `${db.label}：バックアップの保管先への線がありません。直し方：VPC 外に保管庫を置き、この DB から線をつないでください。`,
          [region.id, db.id],
        );
      if (!targets.some((n) => n.kind === 'lockedvault'))
        add(
          db.id,
          'security-immutable',
          `${db.label}：ロックを計画した保管先への線がありません。直し方：「保管庫（ロック予定）」へ DB をつなぎ、Vault Lock の実設定は別途確認してください。`,
          [region.id, db.id, targets.map((n) => n.id)],
        );
    }
    // 復旧側が DB を持たないバックアップ・復元型も、ロックした写しの保管先が必要。
    if (!local.some((n) => n.kind === 'rds') && !vaults.some((n) => n.kind === 'lockedvault'))
      add(
        `immutable-${region.id}`,
        'security-immutable',
        `${region.label}：ロックを計画した保管庫がありません。直し方：VPC 外に「保管庫（ロック予定）」を追加してください。`,
        [region.id],
        [region.id],
      );
  }
  if (board.requirements.recommendation.regions === 2) {
    const primaryVaults = nodes.filter(
      (n) => n.region === regions[0]?.id && n.kind === 'lockedvault',
    );
    const copies = nodes.filter((n) => n.region === regions[1]?.id && n.kind === 'lockedvault');
    const primaryDBs = nodes.filter((n) => n.region === regions[0]?.id && n.kind === 'rds');
    const failedDBs = primaryDBs.filter(
      (db) =>
        !primaryVaults.some(
          (v) =>
            backupEdge(db.id, v.id) &&
            board.diagram.connections.some(
              (e) =>
                e.source === v.id &&
                copies.some((c) => c.id === e.target) &&
                e.attributes.purpose === 'replication',
            ),
        ),
    );
    if (failedDBs.length)
      add(
        'security-copy',
        'security-backup',
        '別リージョンのロック予定保管庫までのバックアップ経路がありません。直し方：各 DB→主のロック予定保管庫→復旧先のロック予定保管庫を結び、保管庫間の線を「複製」にしてください。',
        [
          primaryDBs.map((n) => n.id),
          primaryVaults.map((n) => n.id),
          copies.map((n) => n.id),
          failedDBs.map((n) => n.id),
        ],
        failedDBs.map((n) => n.id),
      );
  }
  return issues;
}
