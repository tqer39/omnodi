import { agreementPerspectives, edgeKinds, boundaryTypes, telemetrySignals } from './model.js';
import { agreementIconTypes } from './agreement-icons.js';
import {
  factStates,
  sourceVisibilities,
  stepIntents,
  traceItemStates,
  traceStates,
  type AgreementStatement,
  type agreementAttributeNames,
} from './agreement-names.js';

export * from './agreement-names.js';

/**
 * DSL の書き方の表。parser と検証が読む名前・型・決まった値をここだけに置き、
 * 一覧（omnodi schema）と直し方の候補も同じ表から作る。
 */
export interface AttributeSpec {
  type: 'string' | 'number' | 'boolean' | 'string[]' | 'number[]' | 'any';
  /** 意味の短い説明。 */
  description: string;
  required?: true;
  /** 決まった値。配列では各要素の値。 */
  values?: readonly string[];
  /** 値に書く ID の指す先。 */
  reference?: string;
  /** 一緒に書かないと誤りになる属性。 */
  requires?: readonly string[];
  /** 書ける種別。書いていなければ、どの種別にも書ける。 */
  onlyTypes?: readonly string[];
  /** 確認・証拠・状態を表す。綴りが近くても、確かめたことにしないよう直し方を 1 つに決めない。 */
  claim?: true;
  /** 型だけでは表せない条件。 */
  rule?: string;
  /** DSL に書くとおりの値の例。 */
  example?: string;
}
export type AttributeSpecs = Record<string, AttributeSpec>;
type StatementAttributes<S extends AgreementStatement> = Record<
  (typeof agreementAttributeNames)[S][number],
  AttributeSpec
>;

export const nodeShapes = ['rectangle', 'rounded', 'ellipse', 'diamond'] as const;
export const appearanceTypes = [
  'default',
  'database',
  'queue',
  'storage',
  'rack',
  'site',
  'namespace',
] as const;
export const launchTypes = ['FARGATE', 'EC2', 'EXTERNAL'] as const;
export const configFormats = ['nginx', 'yaml', 'json', 'text'] as const;
export const displayTypes = ['table', 'list'] as const;
export const exposures = ['public', 'private', 'restricted', 'unknown'] as const;
export const evidences = ['design', 'observed', 'inferred', 'unknown'] as const;
export const changes = ['unchanged', 'add', 'modify', 'remove'] as const;
export const columnKeys = ['az', 'region'] as const;
export const redundancyRoles = ['primary', 'replica', 'active', 'standby'] as const;
export const sourceKinds = ['design', 'plan', 'state', 'static'] as const;
export const subnetTypes = ['public', 'private', 'unknown'] as const;
export const polarities = ['positive', 'negative'] as const;
export const routeDirections = ['forward', 'return'] as const;
export const viewLevels = ['overview', 'service', 'subnet', 'resource'] as const;
export const viewOverlays = ['sg'] as const;
export const viewDirections = ['RIGHT', 'DOWN'] as const;

const classTypes = ['uml.class', 'uml.interface'];

// 共有 HTML は決まった値だけを使う。表が残らないよう、展開や関数の呼び出しは印なしで書かない。
const listRule = (text: string, names: readonly string[]): string => text + names.join('・');

/** 順番は、属性を選ぶ画面の並びにも使う。 */
export const resourceAttributes: AttributeSpecs = {
  icon: {
    type: 'string',
    description: '表示するアイコン。省略すると種別から選ぶ',
    reference: 'icons',
    rule: 'icons にない名前は代わりの表示になる',
    example: '"aws.ecs"',
  },
  shape: {
    type: 'string',
    description: '部品の形',
    values: nodeShapes,
    rule: '境界・note・overlay には書けない',
  },
  stereotype: { type: 'string', description: 'UML のステレオタイプ' },
  config: { type: 'string', description: '設定ファイルの抜粋。秘密の値は書かない' },
  configFormat: {
    type: 'string',
    description: 'config の書式',
    values: configFormats,
    requires: ['config'],
  },
  cpuRequest: { type: 'string', description: 'Kubernetes の CPU request', example: '"250m"' },
  memoryRequest: {
    type: 'string',
    description: 'Kubernetes のメモリ request',
    example: '"256Mi"',
  },
  cpuLimit: { type: 'string', description: 'Kubernetes の CPU limit', example: '"500m"' },
  memoryLimit: { type: 'string', description: 'Kubernetes のメモリ limit', example: '"512Mi"' },
  launchType: { type: 'string', description: 'ECS の実行方式', values: launchTypes },
  display: {
    type: 'string',
    description: '部品の中に出す表かリスト',
    values: displayTypes,
    rule: 'table は columns と rows、list は items と一緒に書く。境界には書けない',
  },
  description: { type: 'string', description: '説明' },
  region: { type: 'string', description: 'リージョン', example: '"ap-northeast-1"' },
  az: { type: 'string', description: 'AZ', example: '"ap-northeast-1a"' },
  azId: { type: 'string', description: 'AZ ID', example: '"apne1-az4"' },
  availability_zone_id: { type: 'string', description: 'AZ ID（Terraform の名前）' },
  cidr: { type: 'string', description: 'CIDR。決まっていなければ書かない' },
  protocol: { type: 'string', description: 'プロトコル' },
  account: { type: 'string', description: 'アカウント ID。実在の値は書かない' },
  project: { type: 'string', description: 'Google Cloud のプロジェクト' },
  subscription: { type: 'string', description: 'Azure のサブスクリプション' },
  status: { type: 'string', description: '状態のメモ', claim: true },
  scope: { type: 'string', description: '管理の範囲' },
  address: { type: 'string', description: 'Terraform のアドレス' },
  repository: { type: 'string', description: '取り込み元のリポジトリ' },
  commit: { type: 'string', description: '取り込み元のコミット' },
  root: { type: 'string', description: '取り込み元のルート' },
  file: { type: 'string', description: '取り込み元のファイル' },
  provenance: { type: 'string', description: '取り込み元のメモ' },
  sourceKind: { type: 'string', description: '取り込み元の種類', values: sourceKinds, claim: true },
  network: { type: 'string', description: 'ネットワークの名前' },
  routeEvidence: { type: 'string', description: '経路の根拠', claim: true },
  provider: { type: 'string', description: 'Terraform の provider', example: '"aws"' },
  environment: { type: 'string', description: '環境の名前' },
  role: { type: 'string', description: '役割' },
  url: { type: 'string', description: '参照先の URL' },
  version: { type: 'string', description: '部品の版。引用符で囲む', example: '"1.2"' },
  subnetType: {
    type: 'string',
    description: 'subnet の公開区分。subnet ID public のように短く書ける',
    rule: /* @__PURE__ */ listRule('決まった表示になるのは ', subnetTypes),
    example: 'private',
  },
  terraformType: { type: 'string', description: 'Terraform のリソースの種類' },
  availability_zone: { type: 'string', description: 'AZ（Terraform の名前）' },
  cidr_block: { type: 'string', description: 'CIDR（Terraform の名前）' },
  instance_type: { type: 'string', description: 'インスタンスの種類' },
  engine: { type: 'string', description: 'データベースのエンジン' },
  engine_version: { type: 'string', description: 'エンジンの版' },
  placement: { type: 'string', description: '配置のメモ' },
  subnetVisibility: { type: 'string', description: '経路から読んだ subnet の公開区分' },
  exposure: { type: 'string', description: '公開範囲', values: exposures },
  trustZone: { type: 'string', description: '信頼ゾーンの名前' },
  evidence: { type: 'string', description: '根拠の種類', values: evidences, claim: true },
  change: { type: 'string', description: '変更の予定', values: changes },
  appearance: { type: 'string', description: '見た目の種類', values: appearanceTypes },
  columnsBy: {
    type: 'string',
    description: '境界の中を列に分ける単位',
    values: columnKeys,
    rule: '境界にだけ書ける',
  },
  logicalService: {
    type: 'string',
    description: '属する論理サービス',
    reference: 'resource',
    rule: '自分・overlay・note は指せない。循環させない',
  },
  anchor: {
    type: 'string',
    description: '注記を付ける部品',
    reference: 'resource',
    onlyTypes: ['note'],
    rule: 'anchorEdge と同時に書けない',
  },
  anchorEdge: {
    type: 'string',
    description: '注記を付ける接続（接続の id）',
    reference: 'connection',
    onlyTypes: ['note'],
    rule: 'anchor と同時に書けない',
  },
  redundancyRole: { type: 'string', description: '冗長化での役', values: redundancyRoles },
  capacityProviders: {
    type: 'string[]',
    description: 'ECS の容量プロバイダー',
    example: '[FARGATE]',
  },
  requiresCompatibilities: {
    type: 'string[]',
    description: 'ECS タスク定義の互換性',
    example: '[FARGATE]',
  },
  columns: {
    type: 'string[]',
    description: '表の列名',
    requires: ['display', 'rows'],
    rule: 'display=table と一緒に書く',
  },
  rows: {
    type: 'string[]',
    description: '表の中身。左上から順に並べる',
    requires: ['display', 'columns'],
    rule: 'display=table と一緒に書く。数は列の数の倍数',
  },
  items: {
    type: 'string[]',
    description: 'リストの中身',
    requires: ['display'],
    rule: 'display=list と一緒に書く',
  },
  fields: {
    type: 'string[]',
    description: 'UML クラスの属性',
    onlyTypes: classTypes,
    rule: 'display・columns・rows・items と同時に書けない',
    example: '["id: string"]',
  },
  operations: {
    type: 'string[]',
    description: 'UML クラスの操作',
    onlyTypes: classTypes,
    rule: 'display・columns・rows・items と同時に書けない',
    example: '["save(): void"]',
  },
  subnets: { type: 'string[]', description: '置く subnet', reference: 'subnet' },
  members: {
    type: 'string[]',
    description: 'sg・overlay に入れる部品',
    reference: 'resource',
    rule: 'overlay では必須で、重複できず、別の overlay は指せない',
  },
  tags: { type: 'string[]', description: 'タグ' },
  securityGroups: { type: 'string[]', description: '付ける SG', reference: 'sg' },
  unresolved: { type: 'string[]', description: '読めなかったこと', claim: true },
  resolved: { type: 'string[]', description: '利用者が確認済みにしたこと', claim: true },
  dependsOn: { type: 'string[]', description: '構成上の依存先', reference: 'resource' },
  ingress: {
    type: 'string[]',
    description: 'SG の受信の許可',
    onlyTypes: ['sg'],
    rule: '「プロトコル ポート 相手」。プロトコルは tcp・udp・icmp・all、icmp と all のポートは *、相手は CIDR か sg:ID',
    example: '["tcp 443 0.0.0.0/0"]',
  },
  egress: {
    type: 'string[]',
    description: 'SG の送信の許可',
    onlyTypes: ['sg'],
    rule: 'ingress と同じ書き方',
    example: '["all * 0.0.0.0/0"]',
  },
  ports: {
    type: 'string[]',
    description: '接続口の ID',
    rule: 'ID の形で重複なし。overlay には書けない',
    example: '[https]',
  },
  replicas: { type: 'number', description: 'レプリカ数', rule: '0 以上の整数' },
  cpu: { type: 'number', description: 'CPU units', rule: '0 以上の整数' },
  memory: { type: 'number', description: 'メモリ（MiB）', rule: '1 以上の整数' },
  desiredCount: { type: 'number', description: '希望タスク数', rule: '0 以上の整数' },
  port: { type: 'number', description: 'ポート番号' },
  width: { type: 'number', description: '幅のメモ。カードの大きさは変わらない' },
  height: { type: 'number', description: '高さのメモ。カードの大きさは変わらない' },
  x: { type: 'number', description: '横の位置', rule: '境界の中では 24 以上', example: '24' },
  y: { type: 'number', description: '縦の位置', rule: '境界の中では 24 以上', example: '24' },
  line: { type: 'number', description: '取り込み元の行' },
  count: {
    type: 'number',
    description: '台数',
    rule: '0 以上の整数。countMin・countMax と同時に書けない',
  },
  countMin: {
    type: 'number',
    description: '台数の下限',
    requires: ['countMax'],
    rule: '0 以上の整数で、countMax 以下',
  },
  countMax: {
    type: 'number',
    description: '台数の上限',
    requires: ['countMin'],
    rule: '0 以上の整数で、countMin 以上',
  },
  public: { type: 'boolean', description: '公開しているか' },
  unknown: { type: 'boolean', description: '分からないことがあるか', claim: true },
  fixed: { type: 'boolean', description: '位置を固定する', rule: 'true なら x と y も書く' },
  boundary: {
    type: 'boolean',
    description: 'true なら、どの種別でも中に部品を入れられる境界にする',
    rule: 'note は境界にできない',
  },
};
/** 名前を自由に決められるテキスト属性。 */
export const customAttributePrefix = 'meta.';

export const connectionAttributes: AttributeSpecs = {
  id: { type: 'string', description: '接続の ID。省略すると並び順の番号になる' },
  encrypted: { type: 'boolean', description: '暗号化する設計か' },
  authMethod: { type: 'string', description: '認証の方式' },
  evidence: { type: 'string', description: '根拠の種類', values: evidences, claim: true },
  change: { type: 'string', description: '変更の予定', values: changes },
  kind: {
    type: 'string',
    description: '接続の種類。省略すると traffic',
    values: edgeKinds,
  },
  protocol: { type: 'string', description: 'プロトコル' },
  port: { type: 'number', description: 'ポート番号', rule: '0〜65535 の整数' },
  label: { type: 'string', description: '線のラベル' },
  description: { type: 'string', description: '説明' },
  signals: {
    type: 'string[]',
    description: '送る監視データの種類',
    values: telemetrySignals,
    rule: '空にできない',
  },
  purpose: { type: 'string', description: '用途の名前。view の purposes で絞る' },
  route: { type: 'string', description: '経路の名前', requires: ['step'] },
  step: {
    type: 'number',
    description: '経路の中の順番',
    requires: ['route'],
    rule: '1 から続く整数。前の接続先と次の接続元を同じにする',
  },
  routeDirection: {
    type: 'string',
    description: '往路か復路か。省略すると forward',
    values: routeDirections,
    requires: ['route', 'step'],
  },
  sourcePort: {
    type: 'string',
    description: '接続元の接続口',
    reference: 'port',
    rule: '接続元の ports にある ID',
  },
  targetPort: {
    type: 'string',
    description: '接続先の接続口',
    reference: 'port',
    rule: '接続先の ports にある ID',
  },
  polarity: {
    type: 'string',
    description: '因果の向き',
    values: polarities,
    requires: ['kind'],
    rule: 'kind=cause と一緒に書く',
  },
  delay: {
    type: 'boolean',
    description: '遅れて効くか',
    requires: ['kind'],
    rule: 'kind=cause と一緒に書く',
  },
  sourceMultiplicity: {
    type: 'string',
    description: '接続元の多重度',
    rule: '1・0..1・0..*・* など',
    example: '"0..1"',
  },
  targetMultiplicity: {
    type: 'string',
    description: '接続先の多重度',
    rule: '1・0..1・0..*・* など',
    example: '"0..*"',
  },
};

export const viewAttributes: AttributeSpecs = {
  label: { type: 'string', description: 'ビューの表示名' },
  level: {
    type: 'string',
    description: '見せる細かさ。省略すると resource',
    values: viewLevels,
  },
  overlay: { type: 'string', description: '重ねて見せるもの', values: viewOverlays },
  direction: { type: 'string', description: '並べる向き', values: viewDirections },
  kinds: { type: 'string[]', description: '見せる接続の種類', values: edgeKinds },
  routes: { type: 'string[]', description: '見せる経路の名前', reference: 'route' },
  purposes: { type: 'string[]', description: '見せる用途の名前', reference: 'purpose' },
};
export const diagramAttributes: AttributeSpecs = {
  version: {
    type: 'number',
    description: 'DSL の版。省略できる',
    values: ['1'],
    example: '1',
  },
};

const traceItemAttributes: StatementAttributes<'call'> = {
  function: { type: 'string', description: 'ID に使えない記号を含む関数名など、本来の名前' },
  file: {
    type: 'string',
    description: '読んだファイル',
    required: true,
    rule: 'リポジトリのルートからの相対パス',
    example: '"src/orders/submit.ts"',
  },
  lines: {
    type: 'number[]',
    description: '読んだ範囲',
    required: true,
    rule: '[開始行, 終了行]',
    example: '[10, 24]',
  },
  digest: {
    type: 'string',
    description: '読んだ範囲の内容から計算した値',
    rule: 'trace-check が表示した値だけを書く。自分で作らない',
    example: '"sha256:0000000000000000000000000000000000000000000000000000000000000000"',
  },
  description: { type: 'string', description: '何をする処理か', required: true },
  state: {
    type: 'string',
    description: 'この行だけの確かさ',
    values: traceItemStates,
    claim: true,
    rule: '書くなら、同じ trace のすべての行に書く',
  },
  reason: {
    type: 'string',
    description: '推測とした理由',
    requires: ['state'],
    rule: 'state=tentative では必須。ほかでは書けない',
  },
};
const outcomeAttribute: AttributeSpec = {
  type: 'string',
  description: '当たる判定の結果',
  reference: 'outcome',
  rule: '同じ step の outcomes のどれか',
};

export interface StatementSpec {
  /** 宣言の書き方。属性は attributes に分ける。 */
  syntax: string;
  description: string;
  /** 書ける場所。 */
  parent: string;
  attributes: AttributeSpecs;
  rules?: readonly string[];
}
export const factAttributes: StatementAttributes<'fact'> = {
  state: {
    type: 'string',
    description: '仮（tentative）・確定（confirmed）・未定（undecided）',
    required: true,
    values: factStates,
    claim: true,
  },
  value: {
    type: 'any',
    description: '値。文字列・数値・true と false・文字列の配列',
    rule: 'tentative と confirmed では必須。undecided では書けない',
    example: '"例"',
  },
};
/** 合意用の設計（agreement）の宣言。 */
export const agreementStatements = /* @__PURE__ */ (() =>
  ({
    source: {
      syntax: 'source ID',
      description: '手順と対応付けるコードのリポジトリ',
      parent: 'agreement',
      attributes: {
        repository: {
          type: 'string',
          description: 'リポジトリの URL',
          required: true,
          rule: '認証情報・? 以降・# 以降を含まない https の URL',
          example: '"https://code.example.com/sample/shop"',
        },
        commit: {
          type: 'string',
          description: '読んだコミット',
          required: true,
          rule: '省略しない小文字の 16 進数 40 桁か 64 桁を、二重引用符で囲む',
          example: '"a1b2c3d4e5a1b2c3d4e5a1b2c3d4e5a1b2c3d4e5"',
        },
        visibility: {
          type: 'string',
          description: '公開範囲。省略すると非公開として扱う',
          values: sourceVisibilities,
        },
      },
    },
    component: {
      syntax: 'component ID "表示名" { fact ... }',
      description: '部品。役割で書き、製品は決まってから足す',
      parent: 'agreement',
      attributes: {
        role: { type: 'string', description: '役割', required: true },
        product: {
          type: 'string',
          description: '決まった製品。候補は fact product state=tentative に書く',
          rule: 'fact product と同時に書けない',
        },
        icon: {
          type: 'string',
          description: 'AWS サービスのアイコン',
          values: agreementIconTypes,
          requires: ['product'],
        },
        code: {
          type: 'string[]',
          description: 'Terraform のアドレスなど。[] はコードの外の相手',
          example: '["aws_ecs_service.api"]',
        },
        source: {
          type: 'string',
          description:
            'code が指すリポジトリの source。visibility=public の source を書いたときだけ、code が書き出しに残る',
          reference: 'source',
          requires: ['code'],
        },
      },
      rules: ['{ } の中には fact を書ける。fact がなければ { } を省く'],
    },
    flow: {
      syntax: 'flow ID "表示名" { chapter ... }',
      description: '流れ。1 つ以上の chapter を持つ',
      parent: 'agreement',
      attributes: {},
    },
    chapter: {
      syntax: 'chapter ID "表示名" components=[部品の ID, ...] { step ... }',
      description: '章。1 つ以上の step を持つ',
      parent: 'flow',
      attributes: {
        components: {
          type: 'string[]',
          description: 'この章に出す部品',
          required: true,
          reference: 'component',
          rule: '1 つ以上で重複なし',
        },
      },
      rules: [
        '1 つの観点の図は 12 部品まで。その観点の step の両端と、どの step にも出ない部品を数える',
      ],
    },
    step: {
      syntax: 'step ID 送り手の ID -> 受け手の ID { fact ... }',
      description: '手順。送り手と受け手は章の components にある部品',
      parent: 'chapter',
      attributes: {
        perspective: {
          type: 'string',
          description: '観点。処理の流れ・ネットワーク・認証・セキュリティ',
          required: true,
          values: agreementPerspectives,
        },
        action: { type: 'string', description: '動作の短い名前', required: true },
        description: {
          type: 'string',
          description: 'エンジニア向けの 1 文の説明',
          required: true,
        },
        simpleDescription: {
          type: 'string',
          description: '専門用語を知らない人向けの 1 文の説明。新しい図では必ず書く',
        },
        intent: {
          type: 'string',
          description: '通す設計（allow）か止める設計（block）か',
          required: true,
          values: stepIntents,
        },
        decision: {
          type: 'string',
          description: '判定の条件',
          requires: ['outcomes'],
          rule: 'terminal=true と同時に書けない',
        },
        outcomes: {
          type: 'string[]',
          description: '判定の結果',
          requires: ['decision'],
          rule: '重複のない 2 つ以上。どの結果にも、branch と outcome を書いた step が要る',
          example: '["成功", "失敗"]',
        },
        branch: {
          type: 'string',
          description: 'この手順へ進む判定の step の ID',
          reference: 'step',
          requires: ['outcome'],
          rule: '同じ章・観点で先に書いた判定',
        },
        outcome: {
          type: 'string',
          description: 'この手順へ進む判定の結果',
          reference: 'outcome',
          requires: ['branch'],
          rule: 'branch の step の outcomes のどれか',
        },
        terminal: { type: 'boolean', description: 'この応答で経路を終える' },
      },
      rules: ['{ } の中には fact と、1 つまでの trace を書ける'],
    },
    fact: {
      syntax: 'fact 情報名',
      description: '部品か手順の情報。設定値もここに書く',
      parent: 'component・step',
      attributes: factAttributes,
      rules: ['情報名は ID の形で、同じ部品か手順の中で一意にする'],
    },
    trace: {
      syntax: 'trace { call ... }',
      description: '手順とコードの対応。頼まれたときだけ書く',
      parent: 'step',
      attributes: {
        source: {
          type: 'string',
          description: '読んだ source',
          reference: 'source',
          rule: 'state=unavailable のほかでは必須',
        },
        state: {
          type: 'string',
          description: 'コードで確認・推測・コードなし',
          required: true,
          values: traceStates,
          claim: true,
          rule: 'confirmed では call か check が 1 つ以上必要',
        },
        endpoint: { type: 'string', description: 'API の名前', example: '"POST /orders"' },
        reason: {
          type: 'string',
          description: '推測やコードなしとした理由',
          rule: 'tentative と unavailable では必須。confirmed では書けない',
        },
      },
    },
    call: {
      syntax: 'call 名前',
      description: '呼ぶ関数。書いた順が処理の順',
      parent: 'trace',
      attributes: traceItemAttributes,
      rules: ['state=unavailable の trace には書けない'],
    },
    check: {
      syntax: 'check 名前',
      description: 'コードの中の判定',
      parent: 'trace',
      attributes: {
        ...traceItemAttributes,
        outcome: outcomeAttribute,
        response: { type: 'string', description: '返す応答' },
      },
      rules: ['state=unavailable の trace には書けない'],
    },
    result: {
      syntax: 'result',
      description: '処理の結果',
      parent: 'trace',
      attributes: {
        description: traceItemAttributes.description,
        outcome: outcomeAttribute,
        state: traceItemAttributes.state,
        reason: traceItemAttributes.reason,
      },
    },
  }) satisfies {
    [S in AgreementStatement]: StatementSpec & {
      attributes: StatementAttributes<S>;
    };
  })();

/** 種別が形や書ける属性を変えるもの。境界とアイコンは、それぞれの表から足す。 */
export const defaultShapes: Record<string, (typeof nodeShapes)[number]> = {
  'flow.decision': 'diamond',
  'flow.start': 'ellipse',
  'flow.end': 'ellipse',
  'flow.activity': 'rounded',
  'uml.usecase': 'ellipse',
};
export const specialTypes: Record<string, string> = {
  sg: 'セキュリティグループ。境界ではなく、members で部品を結ぶ',
  note: '注記。description に文を書く。接続の両端にできない',
  overlay: '部品を囲む印。members が必須。接続の両端にできない',
  'uml.class': 'UML のクラス',
  'uml.interface': 'UML のインターフェース',
};
/** アイコンの有無によらず、図での扱いが決まっている種別。 */
export const knownResourceTypes = (): string[] => [
  ...new Set([...boundaryTypes, ...Object.keys(specialTypes), ...Object.keys(defaultShapes)]),
];

const namesOf = (...types: AttributeSpec['type'][]): Set<string> =>
  new Set(
    Object.entries(resourceAttributes)
      .filter(([, spec]) => types.includes(spec.type))
      .map(([name]) => name),
  );
export const textAttributes = /* @__PURE__ */ namesOf('string');
export const arrayAttributes = /* @__PURE__ */ namesOf('string[]');
export const numberAttributes = /* @__PURE__ */ namesOf('number');
export const boolAttributes = /* @__PURE__ */ namesOf('boolean');
