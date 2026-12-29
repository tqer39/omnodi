import type { DiagnosticFix } from './diagnostic-fix.js';

export type Attribute = string | number | boolean | string[];
export type Attributes = Record<string, Attribute>;
export interface SourceLocation {
  file?: string;
  line: number;
  column: number;
}
export interface Diagnostic extends SourceLocation {
  code: string;
  message: string;
  severity: 'error' | 'warning';
  /** 直し方。DSL の誤りに付ける。 */
  fixes?: DiagnosticFix[];
}
export interface Provenance {
  kind: 'design' | 'plan' | 'state' | 'static';
  repository?: string;
  commit?: string;
  root?: string;
  address?: string;
  file?: string;
  line?: number;
}
export interface Resource {
  id: string;
  type: string;
  label: string;
  parentId?: string;
  attributes: Attributes;
  location?: SourceLocation;
  provenance?: Provenance;
  unresolved?: string[];
  resolved?: string[];
}
export const edgeKinds = [
  'traffic',
  'dependency',
  'auth',
  'deploy',
  'association',
  'replication',
  'failover',
  'flow',
  'cause',
  'inheritance',
  'realization',
  'aggregation',
  'composition',
] as const;
export type EdgeKind = (typeof edgeKinds)[number];
export const edgeKindLabels: Record<EdgeKind, string> = {
  traffic: '通信',
  dependency: '依存',
  auth: '認証',
  deploy: 'デプロイ',
  association: '関連',
  replication: '複製',
  failover: '切替',
  flow: '業務フロー',
  cause: '因果関係',
  inheritance: '継承',
  realization: '実現',
  aggregation: '集約',
  composition: '合成',
};
export const telemetrySignals = ['metrics', 'logs', 'traces'] as const;
export const telemetrySignalLabels: Record<string, string> = {
  metrics: 'メトリクス',
  logs: 'ログ',
  traces: 'トレース',
};
export function isTelemetrySignals(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (signal) =>
        typeof signal === 'string' && (telemetrySignals as readonly string[]).includes(signal),
    )
  );
}
export interface Connection {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  attributes: Attributes;
  location?: SourceLocation;
}
export interface View {
  id: string;
  label?: string;
  level: 'overview' | 'service' | 'subnet' | 'resource';
  overlay?: string;
  direction?: 'RIGHT' | 'DOWN';
  kinds?: EdgeKind[];
  routes?: string[];
  purposes?: string[];
}
export interface Diagram {
  version: 1;
  title: string;
  resources: Resource[];
  connections: Connection[];
  views: View[];
  diagnostics: Diagnostic[];
  agreement?: Agreement;
}

export const agreementPerspectives = ['process', 'network', 'authentication', 'security'] as const;
export type AgreementPerspective = (typeof agreementPerspectives)[number];
export interface AgreementFact {
  key: string;
  state: 'tentative' | 'confirmed' | 'undecided';
  value?: Attribute;
  location?: SourceLocation;
}
export interface AgreementComponent {
  id: string;
  label: string;
  role: string;
  product?: string;
  /** 「詳細」で出す製品のアイコン。決定した product がある部品だけに付ける。 */
  icon?: string;
  /** 照合の入力として保持し、コードの読み取りや変更は行わない。 */
  code?: string[];
  /** code が指すリポジトリの source。公開と書いた source だけが、code を共有先に残す根拠になる。 */
  source?: string;
  facts: AgreementFact[];
  location?: SourceLocation;
}
/** 手順と対応付けたコード。公開と明示しない限り非公開として扱う。 */
export interface AgreementSource {
  id: string;
  repository: string;
  commit: string;
  visibility?: 'public' | 'private';
  location?: SourceLocation;
}
export type AgreementTraceState = 'confirmed' | 'tentative' | 'unavailable';
export interface AgreementTraceItem {
  kind: 'call' | 'check' | 'result';
  id?: string;
  /** ID に使えない記号を含む関数名や、同じ関数の 2 度目の呼び出しを表す。 */
  function?: string;
  file?: string;
  lines?: [number, number];
  /** 読んだときの範囲の内容。後で内容が変わったかだけを調べ、説明の正しさは示さない。 */
  digest?: string;
  description: string;
  outcome?: string;
  response?: string;
  state?: 'confirmed' | 'tentative';
  reason?: string;
  location?: SourceLocation;
}
/** 固定したコミットを読んだ対応であり、実行して確かめた記録ではない。 */
export interface AgreementTrace {
  source?: string;
  state: AgreementTraceState;
  endpoint?: string;
  reason?: string;
  items: AgreementTraceItem[];
  location?: SourceLocation;
}
export interface AgreementStep {
  id: string;
  source: string;
  target: string;
  perspective: AgreementPerspective;
  action: string;
  description: string;
  /** 専門用語を知らない読み手への説明。省略時は従来の説明を使う。 */
  simpleDescription?: string;
  /** 設計上の意図であり、通信成立や実効権限を証明しない。 */
  intent: 'allow' | 'block';
  /** 判定地点で再生を止め、利用者が結果を選ぶ。 */
  decision?: string;
  outcomes?: string[];
  /** 同じ章・観点に先行する判定と、その選択結果。 */
  branch?: string;
  outcome?: string;
  terminal?: boolean;
  trace?: AgreementTrace;
  facts: AgreementFact[];
  location?: SourceLocation;
}
export interface AgreementChapter {
  id: string;
  label: string;
  components: string[];
  steps: AgreementStep[];
  location?: SourceLocation;
}
export interface AgreementFlow {
  id: string;
  label: string;
  chapters: AgreementChapter[];
  location?: SourceLocation;
}
export interface Agreement {
  sources?: AgreementSource[];
  components: AgreementComponent[];
  flows: AgreementFlow[];
  location?: SourceLocation;
}
export interface ParseResult {
  diagram?: Diagram;
  diagnostics: Diagnostic[];
}
export interface DisplayOptions {
  view?: string;
  level?: View['level'];
  showSG?: boolean;
  collapsed?: string[];
  expanded?: string[];
  direction?: 'RIGHT' | 'DOWN';
  kinds?: EdgeKind[];
  routes?: string[];
  purposes?: string[];
}
export interface DisplayGraph {
  resources: Resource[];
  connections: (Connection & { originalIds: string[] })[];
  representative: Record<string, string>;
  collapsed: string[];
  overlays?: Resource[];
  notes?: Resource[];
}
export interface Placement {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  parentId?: string;
  contentTop?: number;
}
export interface EdgeRoute {
  id: string;
  points: { x: number; y: number }[];
  label?: { x: number; y: number };
  labelAnchor?: { x: number; y: number };
}
export interface LayoutResult {
  compact?: boolean;
  nodes: Placement[];
  edges?: EdgeRoute[];
  durationMs: number;
  version: string;
  overlays?: (Placement & {
    label: string;
    members: string[];
    labelX?: number;
    labelY?: number;
    labelWidth?: number;
    labelHeight?: number;
  })[];
  annotations?: (Placement & { label: string; text: string; anchor?: { x: number; y: number } })[];
}
export const boundaryTypes = new Set([
  'account',
  'project',
  'subscription',
  'region',
  'vpc',
  'network',
  'subnet',
  'group',
  'uml.package',
  'uml.component',
  'business.lane',
  'collection',
  'site',
  'rack',
  'namespace',
  'cluster',
  'zone',
  'module',
  'aws.organization',
  'aws.organization-root',
  'aws.organizational-unit',
  'aws.organization-account',
  'aws.eks',
  'aws.eks-cluster',
  'aws.eks-node-group',
  'aws.eks-fargate-profile',
  'k8s.namespace',
  'k8s.deployment',
  'aws.ecs-cluster',
  'aws.ecs-service',
  'aws.ecs-task-definition',
  'aws.ecs-task',
  'aws.beanstalk-application',
  'aws.beanstalk-environment',
]);
export const isBoundary = (resource: Resource): boolean =>
  boundaryTypes.has(resource.type) || resource.attributes.boundary === true;
