import type { AgreementIconType } from './agreement-icons.js';
import { labelWithId } from './comparison.js';
import type { Agreement, AgreementComponent, Diagram, Resource, SourceLocation } from './model.js';

/** 図のアイコンと、それに当たる Terraform の種別。ない種別は違いとせず「判断できない」にする。 */
const iconTypes: Record<AgreementIconType, { label: string; types: string[] }> = {
  // ロードバランサーは同じ種別に ALB・NLB・GWLB が入るため、種別だけでは決めない。
  'aws.alb': { label: 'ALB', types: [] },
  'aws.api-gateway': {
    label: 'API Gateway',
    types: [
      'aws_api_gateway_rest_api',
      'aws_api_gateway_stage',
      'aws_apigatewayv2_api',
      'aws_apigatewayv2_stage',
    ],
  },
  'aws.beanstalk-environment': {
    label: 'Elastic Beanstalk',
    types: ['aws_elastic_beanstalk_environment', 'aws_elastic_beanstalk_application'],
  },
  'aws.cloudfront': {
    label: 'CloudFront',
    types: ['aws_cloudfront_distribution', 'aws_cloudfront_multitenant_distribution'],
  },
  'aws.cloudwatch': {
    label: 'CloudWatch',
    types: [
      'aws_cloudwatch_log_group',
      'aws_cloudwatch_metric_alarm',
      'aws_cloudwatch_composite_alarm',
      'aws_cloudwatch_dashboard',
    ],
  },
  'aws.cognito': {
    label: 'Cognito',
    types: ['aws_cognito_user_pool', 'aws_cognito_user_pool_client', 'aws_cognito_identity_pool'],
  },
  'aws.direct-connect': {
    label: 'Direct Connect',
    types: [
      'aws_dx_connection',
      'aws_dx_gateway',
      'aws_dx_lag',
      'aws_dx_private_virtual_interface',
      'aws_dx_public_virtual_interface',
      'aws_dx_transit_virtual_interface',
    ],
  },
  'aws.dynamodb': { label: 'DynamoDB', types: ['aws_dynamodb_table', 'aws_dynamodb_global_table'] },
  'aws.ec2': {
    label: 'EC2',
    types: [
      'aws_instance',
      'aws_autoscaling_group',
      'aws_launch_template',
      'aws_launch_configuration',
      'aws_spot_instance_request',
      'aws_spot_fleet_request',
      'aws_ec2_fleet',
    ],
  },
  'aws.ecs': {
    label: 'ECS',
    types: [
      'aws_ecs_cluster',
      'aws_ecs_service',
      'aws_ecs_task_definition',
      'aws_ecs_express_gateway_service',
    ],
  },
  'aws.eks': {
    label: 'EKS',
    types: ['aws_eks_cluster', 'aws_eks_node_group', 'aws_eks_fargate_profile'],
  },
  'aws.elasticache': {
    label: 'ElastiCache',
    types: [
      'aws_elasticache_cluster',
      'aws_elasticache_replication_group',
      'aws_elasticache_global_replication_group',
      'aws_elasticache_serverless_cache',
    ],
  },
  'aws.iam': {
    label: 'IAM',
    types: [
      'aws_iam_role',
      'aws_iam_role_policy',
      'aws_iam_policy',
      'aws_iam_user',
      'aws_iam_group',
      'aws_iam_instance_profile',
      'aws_iam_openid_connect_provider',
      'aws_iam_saml_provider',
    ],
  },
  'aws.identity-center': {
    label: 'IAM Identity Center',
    types: [
      'aws_ssoadmin_permission_set',
      'aws_ssoadmin_account_assignment',
      'aws_ssoadmin_application',
      'aws_identitystore_user',
      'aws_identitystore_group',
    ],
  },
  'aws.kms': {
    label: 'KMS',
    types: ['aws_kms_key', 'aws_kms_replica_key', 'aws_kms_external_key', 'aws_kms_alias'],
  },
  'aws.lambda': {
    label: 'Lambda',
    types: ['aws_lambda_function', 'aws_lambda_alias', 'aws_lambda_function_url'],
  },
  'aws.privatelink': {
    label: 'PrivateLink',
    types: ['aws_vpc_endpoint', 'aws_vpc_endpoint_service'],
  },
  'aws.rds': {
    label: 'RDS',
    types: [
      'aws_db_instance',
      'aws_db_proxy',
      'aws_rds_cluster',
      'aws_rds_cluster_instance',
      'aws_rds_global_cluster',
      'aws_rds_shard_group',
    ],
  },
  'aws.route53': {
    label: 'Route 53',
    types: ['aws_route53_zone', 'aws_route53_record', 'aws_route53_health_check'],
  },
  'aws.s3': { label: 'S3', types: ['aws_s3_bucket', 'aws_s3_directory_bucket'] },
  'aws.secrets-manager': {
    label: 'Secrets Manager',
    types: ['aws_secretsmanager_secret', 'aws_secretsmanager_secret_version'],
  },
  'aws.sns': { label: 'SNS', types: ['aws_sns_topic'] },
  'aws.sqs': { label: 'SQS', types: ['aws_sqs_queue'] },
  'aws.transit-gateway': { label: 'Transit Gateway', types: ['aws_ec2_transit_gateway'] },
  'aws.vpn-connection': { label: 'VPN', types: ['aws_vpn_connection'] },
  'aws.waf': {
    label: 'WAF',
    types: ['aws_wafv2_web_acl', 'aws_waf_web_acl', 'aws_wafregional_web_acl'],
  },
};
const loadBalancers: Record<string, string> = {
  'aws.alb': 'ALB',
  'aws.nlb': 'NLB',
  'aws.gwlb': 'GWLB',
};
const loadBalancerTypes = ['aws_lb', 'aws_alb'];
const knownTypes = new Set([
  ...Object.values(iconTypes).flatMap(({ types }) => types),
  ...loadBalancerTypes,
]);
/** 主な部品に添えて書かれることが多い種別。これだけを根拠に、アイコンと違うとは言わない。 */
const companionTypes = new Set([
  ...iconTypes['aws.iam'].types,
  ...iconTypes['aws.kms'].types,
  ...iconTypes['aws.secrets-manager'].types,
  ...iconTypes['aws.cloudwatch'].types,
  'aws_security_group',
]);
/** 図に描かないことが多い補助の部品。ここにない種別は、知らない種別も含めて違いに出す。 */
const auxiliaryTypes: Record<string, string> = {
  aws_route: 'ルート',
  aws_ec2_transit_gateway_route: 'ルート',
  google_compute_route: 'ルート',
  aws_route_table: 'ルート表',
  aws_default_route_table: 'ルート表',
  aws_ec2_transit_gateway_route_table: 'ルート表',
  aws_route_table_association: '関連付け',
  aws_main_route_table_association: '関連付け',
  aws_ec2_transit_gateway_route_table_association: '関連付け',
  aws_ec2_transit_gateway_route_table_propagation: '関連付け',
  aws_vpc_endpoint_route_table_association: '関連付け',
  aws_vpc_endpoint_subnet_association: '関連付け',
  aws_vpc_dhcp_options_association: '関連付け',
  aws_network_acl_association: '関連付け',
  aws_eip_association: '関連付け',
  aws_lb_target_group_attachment: '関連付け',
  aws_alb_target_group_attachment: '関連付け',
};
/** 図で確定した値と比べる、コード側の属性と、その属性を持つ種別。 */
const comparedFacts = [
  {
    key: 'cidr',
    attribute: 'cidr_block',
    types: ['aws_vpc', 'aws_subnet', 'aws_default_vpc', 'aws_default_subnet'],
  },
  {
    key: 'instanceType',
    attribute: 'instance_type',
    types: [
      'aws_instance',
      'aws_launch_template',
      'aws_launch_configuration',
      'aws_spot_instance_request',
    ],
  },
];

interface AddressStep {
  name: string;
  index?: string;
}
interface Address {
  modules: AddressStep[];
  resource?: AddressStep & { data: boolean };
}
/** Terraform のアドレスでなければ undefined。属性まで書いた参照も、部品のアドレスとはみなさない。 */
function parseAddress(value: string): Address | undefined {
  const index = String.raw`(?:\[(\d+|"(?:\\.|[^"\\])*")\])?`;
  const name = String.raw`[\p{L}_][\p{L}\p{N}_-]*`;
  const modules: AddressStep[] = [];
  let rest = value;
  const module = new RegExp(String.raw`^module\.(${name})${index}(?:\.|$)`, 'u');
  for (let match = module.exec(rest); match; match = module.exec(rest)) {
    modules.push({ name: match[1]!, index: match[2] });
    // 末尾の「.」は、続きが欠けている。
    if (match[0].length === rest.length) return rest.endsWith('.') ? undefined : { modules };
    rest = rest.slice(match[0].length);
  }
  const match = new RegExp(
    String.raw`^(?:(data)\.(${name})|(${name}))\.(${name})${index}$`,
    'u',
  ).exec(rest);
  if (!match) return undefined;
  return {
    modules,
    resource: {
      name: `${match[2] ?? match[3]}.${match[4]}`,
      index: match[5],
      data: match[1] !== undefined,
    },
  };
}
/**
 * lambda_function.lambda_handler のような関数名も「種別.名前」と同じ形になる。
 * 見つからないときに「コードにない」と言うのは、module か既知の provider の接頭辞があるものに限る。
 */
const surelyTerraform = ({ modules, resource }: Address) =>
  modules.length > 0 ||
  resource?.data ||
  /^(?:aws|awscc|google|azurerm|azuread)_/.test(resource!.name);
/**
 * 図の参照がコードの部品を指すか。番号や鍵を省いた参照は、その実体のすべてを指す。
 * declared は、参照が指す実体が .tf の宣言だけでは分からないことを表す。
 */
function matchAddress(ref: Address, target: Address): 'exact' | 'declared' | undefined {
  let declared = false;
  const step = (a: AddressStep, b: AddressStep | undefined): boolean => {
    if (a.name !== b?.name) return false;
    if (a.index !== undefined && b.index === undefined) declared = true;
    return a.index === undefined || b.index === undefined || a.index === b.index;
  };
  if (!ref.modules.every((m, i) => step(m, target.modules[i]))) return undefined;
  if (ref.resource) {
    if (
      ref.modules.length !== target.modules.length ||
      ref.resource.data !== target.resource?.data ||
      !step(ref.resource, target.resource)
    )
      return undefined;
  }
  return declared ? 'declared' : 'exact';
}

export type CodeKind = 'plan' | 'state' | 'static';
interface CodeResource {
  /** 何番目の --code か。 */
  input: number;
  address: string;
  path: Address;
  type: string;
  resource: Resource;
  repeated: boolean;
}
export interface CodeInput {
  /** 要素が 0 件で、plan か state か分からなければ undefined。 */
  kind?: CodeKind;
  commit?: string;
  /** 「ない」と言えない理由。読み切った plan・state では undefined。 */
  incomplete?: string;
  resources: Omit<CodeResource, 'input'>[];
}
export const notImportedMessage =
  '--code には、import --out で書き出した JSON を指定してください。.infra と Terraform の JSON は使えません（.infra では「読み切れなかった」という診断が消えているため）。';
/** import --out の結果だけを受け取る。画面で直した図や手書きの図を、コードの記録とみなさない。 */
export function readCodeInput(diagram: Diagram): CodeInput {
  const has = (code: string) => diagram.diagnostics.some((d) => d.code === code);
  const kinds = new Set(diagram.resources.map((r) => r.provenance?.kind));
  const [first] = kinds;
  if (diagram.agreement || kinds.size > 1 || first === 'design' || (!first && !has('TF_EMPTY')))
    throw new Error(notImportedMessage);
  const kind: CodeKind | undefined =
    first ?? (has('TF_STATIC') ? 'static' : has('TF_PLAN_INCOMPLETE') ? 'plan' : undefined);
  const resources = diagram.resources.map((resource) => {
    const address = resource.provenance?.address ?? '';
    const type = resource.type === 'module' ? 'module' : resource.attributes.terraformType;
    // Organizations の Root は organization の属性から作った部品で、コードに宣言がない。
    const path = type === 'aws_organizations_root' ? undefined : parseAddress(address);
    if (typeof type !== 'string' || (!path && type !== 'aws_organizations_root'))
      throw new Error(notImportedMessage);
    return {
      address,
      path,
      type,
      resource,
      repeated: !!resource.unresolved?.some((text) => text.startsWith('count / for_each ')),
    };
  });
  return {
    kind,
    commit: diagram.resources.find((r) => r.provenance?.commit)?.provenance?.commit,
    incomplete:
      kind === 'static'
        ? '.tf だけの読み取りでは「ない」と言えない'
        : has('TF_PLAN_INCOMPLETE')
          ? 'plan を読み切れたと言えない'
          : has('TF_EMPTY')
            ? '取り込んだ要素が 0 件で、読み切れたか分からない'
            : undefined,
    resources: resources.flatMap(({ path, ...r }) => (path ? [{ ...r, path }] : [])),
  };
}
export type ReconcileStatus = 'missing' | 'differ' | 'unknown' | 'same' | 'present' | 'outside';
export interface ReconcileItem {
  id: string;
  label: string;
  status: ReconcileStatus;
  notes: string[];
  /** 図の部品に書かれた code。書かれていなければ undefined。 */
  code?: string[];
  /** 図のファイルの中の位置。 */
  location?: SourceLocation;
}
export interface UnlistedPart {
  /** 何番目の --code か（1 から）。 */
  input: number;
  address: string;
  file?: string;
  line?: number;
}
export interface Reconciliation {
  /** 照合の範囲の 1 行と、入力の種類ごとの断り書き。 */
  scope: string[];
  /** 照合しなかった情報の種類。scope の文にも入る。 */
  unread: string[];
  items: ReconcileItem[];
  /** コードにあって、図のどの部品の code にもない部品。 */
  unlisted: string[];
  /** unlisted と同じ順の、文にする前の値。 */
  unlistedParts: UnlistedPart[];
  /** 数えなかった補助の部品の、種類ごとの数。 */
  auxiliary: Map<string, number>;
  data: number;
  /** コードにあるか、ないかを確かめられた図の部品の数。 */
  reconciled: number;
}
const statusLabels = {
  missing: '図にあってコードにない',
  differ: '両方にあるが中身が違う',
  unknown: '判断できない',
} as const;
type Finding = [keyof typeof statusLabels, string];
const unique = (values: string[]) => [...new Set(values)];

function compareIcon(icon: AgreementIconType, found: CodeResource[]): Finding | 'same' {
  const { label, types } = iconTypes[icon];
  if (
    found.some(
      (r) =>
        types.includes(r.type) || (loadBalancerTypes.includes(r.type) && r.resource.type === icon),
    )
  )
    return 'same';
  const main = found.filter((r) => !companionTypes.has(r.type));
  const candidates = main.length ? main : found;
  if (
    icon === 'aws.alb' &&
    candidates.some((r) => loadBalancerTypes.includes(r.type) && !loadBalancers[r.resource.type])
  )
    return ['unknown', 'コードのロードバランサーが ALB・NLB・GWLB のどれか分からない'];
  const known = candidates.filter((r) => knownTypes.has(r.type));
  if (!known.length)
    return [
      'unknown',
      candidates.length
        ? `図の ${label} と、コードの ${unique(candidates.map((r) => r.type)).join('・')} が同じものか分からない`
        : `図の ${label} に当たる部品が module の中に見つからない`,
    ];
  const code = unique(
    known.map((r) => {
      const name = loadBalancers[r.resource.type];
      return name ? `${r.type}（${name}）` : r.type;
    }),
  );
  return ['differ', `図 ${label} → コード ${code.join('・')}`];
}
function compareFact(
  { state, value }: AgreementComponent['facts'][number],
  { key, attribute, types }: (typeof comparedFacts)[number],
  found: CodeResource[],
): Finding | 'same' {
  if (state !== 'confirmed')
    return ['unknown', `${key} は図で${state === 'tentative' ? '仮' : '未定'}`];
  if (typeof value !== 'string') return ['unknown', `図の ${key} が 1 つの文字列ではない`];
  const targets = found.filter((r) => types.includes(r.type));
  if (targets.length !== 1 || targets[0]!.repeated)
    return [
      'unknown',
      targets.length ? `${key} を比べる相手が 1 つに決まらない` : `${key} を比べる相手がない`,
    ];
  const code = targets[0]!.resource.attributes[attribute];
  if (typeof code !== 'string')
    return ['unknown', `コードの ${attribute} を読めていない（未確定・機密など）`];
  return code.toLowerCase() === value.trim().toLowerCase()
    ? 'same'
    : ['differ', `図 ${key} ${value.trim()} → コード ${attribute} ${code}`];
}

/** 図の部品とコードを code のアドレスだけで結ぶ。名前や種類が似ていても推測で結ばない。 */
export function reconcileAgreement(
  agreement: Agreement,
  codes: CodeInput[],
  chapterId?: string,
): Reconciliation {
  const chapters = agreement.flows.flatMap((flow) => flow.chapters);
  const chapter = chapters.find((c) => c.id === chapterId);
  if (chapterId !== undefined && !chapter) throw new Error('存在する章の ID を指定してください。');
  const all = codes.flatMap((code, input) => code.resources.map((r) => ({ ...r, input })));
  const cache = new Map<string, { parsed?: Address; found: CodeResource[]; declared: boolean }>();
  const lookup = (ref: string) => {
    const known = cache.get(ref);
    if (known) return known;
    const parsed = parseAddress(ref.trim());
    const matches = parsed
      ? all.flatMap((r) => {
          const match = matchAddress(parsed, r.path);
          // 実体まで読める plan・state では、番号のない部品と番号付きの参照は別のもの。
          return match === 'exact' || (match === 'declared' && codes[r.input]!.kind === 'static')
            ? [{ r, match }]
            : [];
        })
      : [];
    const result = {
      parsed,
      found: matches.map(({ r }) => r),
      declared: matches.some(({ match }) => match === 'declared'),
    };
    cache.set(ref, result);
    return result;
  };
  const reconcile = (component: AgreementComponent): [ReconcileStatus, string[], boolean] => {
    if (!component.code)
      return [
        'unknown',
        ['対応先 code が書かれていない。コードの外の相手なら code=[] と書く'],
        false,
      ];
    if (!component.code.length) return ['outside', [], false];
    const findings: Finding[] = [];
    const found = new Set<CodeResource>();
    let reconciled = false;
    let located = false;
    let comparable = true;
    for (const ref of unique(component.code)) {
      const { parsed, found: matches, declared } = lookup(ref);
      if (!parsed || (!matches.length && !surelyTerraform(parsed))) {
        findings.push([
          'unknown',
          parsed
            ? `${ref} は見つからず、Terraform のアドレスか分からない`
            : `${ref} は Terraform のアドレスではない`,
        ]);
        continue;
      }
      if (matches.length && !declared && new Set(matches.map((r) => r.input)).size === 1) {
        // module が読み込むだけの data は、描いた部品そのものではないので、中身を比べる相手にしない。
        for (const r of matches)
          if (r.type !== 'module' && (parsed.resource || !r.path.resource?.data)) found.add(r);
        located = true;
        reconciled = true;
        continue;
      }
      comparable = false;
      if (new Set(matches.map((r) => r.input)).size > 1)
        findings.push(['unknown', `${ref} が複数の --code にあり、どれを指すか分からない`]);
      else if (matches.length)
        findings.push(['unknown', `${ref} の番号や鍵の実体は .tf だけでは分からない`]);
      else {
        const reason =
          codes.find((c) => c.incomplete)?.incomplete ??
          // 読み終えた data は plan の予定の構成に入らないため、ないとは言えない。
          (parsed.resource?.data ? 'data は取り込み結果に入らないことがある' : undefined);
        findings.push(
          reason ? ['unknown', `${ref} は見つからないが、${reason}`] : ['missing', ref],
        );
        if (!reason) reconciled = true;
      }
    }
    // 指す部品がすべて決まったときだけ、中身を比べる。
    let compared = 0;
    if (located && comparable) {
      const parts = [...found];
      const results = [
        ...(component.icon ? [compareIcon(component.icon as AgreementIconType, parts)] : []),
        ...comparedFacts.flatMap((target) =>
          component.facts
            .filter((fact) => fact.key === target.key)
            .map((fact) => compareFact(fact, target, parts)),
        ),
      ];
      compared = results.length;
      findings.push(...results.filter((r) => r !== 'same'));
    }
    const status = (['missing', 'differ', 'unknown'] as const).find((s) =>
      findings.some(([kind]) => kind === s),
    );
    if (!status) return [compared ? 'same' : 'present', [], reconciled];
    return [
      status,
      [
        ...findings.filter(([kind]) => kind === status).map(([, note]) => note),
        ...findings
          .filter(([kind]) => kind !== status)
          .map(([kind, note]) => `${statusLabels[kind]}：${note}`),
      ],
      reconciled,
    ];
  };
  const components = chapter
    ? agreement.components.filter((c) => chapter.components.includes(c.id))
    : agreement.components;
  let reconciled = 0;
  const items = components.map((component): ReconcileItem => {
    const [status, notes, checked] = reconcile(component);
    if (checked) reconciled++;
    return {
      id: component.id,
      label: labelWithId(components, component.id),
      status,
      notes,
      ...(component.code ? { code: component.code } : {}),
      ...(component.location ? { location: component.location } : {}),
    };
  });

  // 別の章の部品を「図にない」と出さないよう、章を選んでも図全体の code で判定する。
  const listed = new Set(
    agreement.components.flatMap((c) => (c.code ?? []).flatMap((ref) => lookup(ref).found)),
  );
  const unlisted: string[] = [];
  const unlistedParts: UnlistedPart[] = [];
  const auxiliary = new Map<string, number>();
  let data = 0;
  for (const r of all) {
    if (r.type === 'module' || listed.has(r)) continue;
    const kind = auxiliaryTypes[r.type];
    if (r.path.resource?.data) data++;
    else if (kind) auxiliary.set(kind, (auxiliary.get(kind) ?? 0) + 1);
    else {
      const { file, line } = r.resource.provenance ?? {};
      const where = [
        ...(file ? [line ? `${file}:${line}` : file] : []),
        ...(codes.length > 1 ? [`${r.input + 1} 件目の --code`] : []),
      ];
      unlistedParts.push({
        input: r.input + 1,
        address: r.address,
        ...(file ? { file, ...(line ? { line } : {}) } : {}),
      });
      unlisted.push(`${r.address}${where.length ? `（${where.join('、')}）` : ''}`);
    }
  }
  return {
    scope: scopeLines(codes, chapter?.label, chapters.length),
    unread: reconcileUnread,
    items,
    unlisted,
    unlistedParts,
    auxiliary,
    data,
    reconciled,
  };
}
const reconcileUnread = ['手順（通信・認証・権限）', '製品・役割・区画・冗長化などの文'];
function scopeLines(codes: CodeInput[], chapter: string | undefined, chapters: number): string[] {
  const names = { plan: 'plan', state: 'state', static: '.tf だけの読み取り' };
  const inputs = [...new Set(codes.map((c) => c.kind))].map((kind) => {
    const same = codes.filter((c) => c.kind === kind);
    const commits = unique(same.map((c) => c.commit?.slice(0, 7) ?? '不明'));
    return `${kind ? names[kind] : '種類の分からない入力'} ${same.length} 件（コミット ${commits.join('、')}）`;
  });
  return [
    `照合の範囲：合意用の図・${chapter === undefined ? `全 ${chapters} 章` : `章「${chapter}」（コードにあって図にない部品は、図全体の code で判定）`}／コード：${inputs.join('、')}／読まなかったもの：${reconcileUnread.join('、')}`,
    ...(codes.some((c) => c.kind === 'state')
      ? ['state の記録と照合：適用済みの記録で、コードそのものではありません。']
      : []),
    ...unique(codes.flatMap((c) => c.incomplete ?? [])).map(
      (reason) => `コードを読み切れたと言えません：${reason}`,
    ),
  ];
}

const count = (result: Reconciliation, ...statuses: ReconcileStatus[]) =>
  result.items.filter((i) => statuses.includes(i.status)).length;
const differences = (result: Reconciliation) =>
  result.unlisted.length + count(result, 'missing', 'differ');
/** 1 つも照合できていない図では、コードの部品がすべて違いに見えるだけなので、差があるとは言わない。 */
export function reconciliationExitCode(result: Reconciliation): 0 | 2 | 3 {
  if (!result.reconciled) return 3;
  return differences(result) ? 2 : count(result, 'unknown') ? 3 : 0;
}
// 名前やアドレスの改行・制御文字で、CI のログの行を足させない。
const oneLine = (line: string) => line.replace(/[\p{Cc}\u2028\u2029]/gu, ' ');
const bothLabels = { same: '比べた値も同じ', present: '中身は比べていない' } as const;
export const unlistedLabel = 'コードにあって図にない';
/** 1 つの部品の状態の名前。 */
export const reconcileStatusLabel = (status: ReconcileStatus): string =>
  status === 'outside'
    ? 'コードの外'
    : status === 'same' || status === 'present'
      ? `両方にある（${bothLabels[status]}）`
      : statusLabels[status];
export const reconcileItemLine = (i: ReconcileItem): string =>
  oneLine(
    `${reconcileStatusLabel(i.status)}：${i.label}${i.notes.length ? `（${i.notes.join('／')}）` : ''}`,
  );
export const unlistedLine = (part: string): string => oneLine(`${unlistedLabel}：${part}`);
export const reconciliationSummaryLine = (result: Reconciliation): string =>
  `違い ${differences(result)} 項目・判断できない ${count(result, 'unknown')} 項目・両方にある ${count(result, 'same', 'present')} 項目・コードの外 ${count(result, 'outside')} 項目`;
export const notReconciledLine =
  '照合した部品が 1 つもないため、図とコードに差があるかは判断していません。';
export function reconciliationLines(result: Reconciliation): string[] {
  const { items, unlisted, auxiliary, data } = result;
  const list = (status: keyof typeof statusLabels) =>
    items.filter((i) => i.status === status).map(reconcileItemLine);
  const both = (status: keyof typeof bothLabels) => {
    const labels = items.filter((i) => i.status === status).map((i) => i.label);
    return labels.length ? [`${reconcileStatusLabel(status)}：${labels.join('、')}`] : [];
  };
  const excluded = [...auxiliary].map(([kind, n]) => `${kind} ${n}`);
  const total = [...auxiliary.values()].reduce((sum, n) => sum + n, 0);
  return [
    ...result.scope,
    reconciliationSummaryLine(result),
    ...unlisted.map(unlistedLine),
    ...list('missing'),
    ...list('differ'),
    ...list('unknown'),
    ...both('same'),
    ...both('present'),
    `数えなかった補助の部品：${total} 件${excluded.length ? `（${excluded.join('、')}）` : ''}`,
    `数えなかった読み込むだけの data：${data} 件`,
    ...(result.reconciled ? [] : [notReconciledLine]),
    '手順（通信・認証・権限）は照合していません。図とコードのどちらが正しいかも判断していません。',
  ].map(oneLine);
}
