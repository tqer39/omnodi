import { iconTypes } from './assets/icon-types.js';
import { trust, trustLabel, authenticationKinds, factLabels } from './core/agreement-view.js';
import {
  agreementStatements,
  connectionAttributes,
  customAttributePrefix,
  defaultShapes,
  diagramAttributes,
  knownResourceTypes,
  resourceAttributes,
  specialTypes,
  viewAttributes,
  type AttributeSpec,
  type AttributeSpecs,
  type StatementSpec,
} from './core/attribute-schema.js';
import {
  addBoardNode,
  boardKinds,
  boardParseLimits,
  boardRows,
  boardStates,
  connectBoardNodes,
  emptyAWSBoard,
} from './core/aws-board.js';
import {
  fixFrom,
  certainName,
  similarTypes,
  type DeclarationPlace,
  type DiagnosticFix,
} from './core/diagnostic-fix.js';
import {
  boundaryTypes,
  type Diagnostic,
  type Diagram,
  type Resource,
  type SourceLocation,
} from './core/model.js';
import { serializeDSL } from './core/serialize.js';

interface CatalogAttribute extends Omit<AttributeSpec, 'claim'> {
  name: string;
}
interface CatalogStatement extends Omit<StatementSpec, 'attributes'> {
  name: string;
  attributes: CatalogAttribute[];
}
interface CatalogType {
  name: string;
  description?: string;
  /** 中に部品を入れられるか。 */
  boundary?: true;
  /** 同じ名前の同梱アイコンがあるか。 */
  icon?: true;
  shape?: string;
  /** AWS 構成図で置く場所。 */
  zone?: string;
}
export interface CatalogDiagram {
  id: DiagramKind;
  description: string;
  /** この一覧に合うかを確かめるコマンド。 */
  checkedBy: 'validate' | 'inspect';
  /** そのまま検査を通る例。 */
  example: string;
  statements: CatalogStatement[];
  /** 部品の種別。open なら、一覧にない名前も書ける。 */
  types?: { open: boolean; names: CatalogType[] };
  icons?: { open: boolean; names: string[] };
  /** よく使う情報名。ほかの名前も書ける。 */
  facts?: {
    open: true;
    /** open が true の情報は、values にない値でも検査を通る。 */
    names: { name: string; label: string; open?: true; values?: Named[] }[];
  };
  rules: string[];
}
/** どの図でも同じ書き方。 */
const commonRules = [
  '属性は 名前=値 の形で、宣言と同じ行の { の前に書く。宣言は改行か ; で区切る',
  '空白や記号を含む文字列は二重引用符で囲む。配列は [a, b]、コメントは # から行末まで',
];
interface Named {
  name: string;
  label?: string;
}
export const diagramKinds = ['agreement', 'architecture', 'aws-board'] as const;
export type DiagramKind = (typeof diagramKinds)[number];

const listAttributes = (specs: AttributeSpecs): CatalogAttribute[] =>
  Object.entries(specs).map(([name, spec]) => {
    // 直し方を決めるための内部の印は、一覧に出さない。
    const attribute = { name, ...spec };
    delete attribute.claim;
    return attribute;
  });
const statement = (name: string, spec: StatementSpec): CatalogStatement => ({
  name,
  ...spec,
  attributes: listAttributes(spec.attributes),
});
const diagramStatement = statement('diagram', {
  syntax: 'diagram "題名" { ... }',
  description: '図の全体。ファイルに 1 つだけ書く',
  parent: 'ファイル',
  attributes: diagramAttributes,
});

/** 部品の種別のうち、扱いか同梱アイコンが決まっているもの。 */
export const listedTypes = (): string[] =>
  [...new Set([...knownResourceTypes(), ...iconTypes])].sort();

const agreementExample = `diagram "架空の受付" {
  agreement {
    component user "利用者" role="利用者"
    component desk "受付" role="依頼の窓口" {
      fact zone state=tentative value="アプリ区画"
    }
    component store "記録" role="保存先"
    flow request "依頼する" {
      chapter submit "依頼" components=[user, desk, store] {
        step send user -> desk perspective=process action="依頼する" description="利用者が受付へ依頼を送る。通信方式と失敗時の応答は未定。" simpleDescription="利用者が受付に依頼します。" intent=allow
        step connect desk -> store perspective=network action="記録へ届ける" description="受付から記録へ接続する。ポートは未定。" simpleDescription="受付から記録へ書き込めるようにします。" intent=allow {
          fact port state=undecided
        }
        step deny user -> store perspective=security action="直接の接続を止める" description="利用者から記録への直接の接続を止める。遮断の方式は未定。" simpleDescription="利用者が記録を直接開けないようにします。" intent=block
      }
    }
  }
}
`;
const architectureExample = `diagram "架空の構成" {
  account shop "お店" {
    vpc main "VPC" {
      subnet app_a private az="a"
      aws.ecs api "API" subnets=[app_a]
      sg api_sg "API の SG" members=[api]
    }
  }
  external.user user "利用者"
  user -> api kind=traffic label="依頼"
  view security level=resource overlay=sg
}
`;
/** AWS 構成図の画面と同じ操作で作り、枠の決まりが変わっても例が古くならないようにする。 */
function boardExample(): string {
  let board = emptyAWSBoard();
  board = addBoardNode(board, 'user', 'external', 'both');
  board = addBoardNode(board, 'alb', 'public', 'both');
  board = addBoardNode(board, 'ecs', 'application', 'both');
  board = addBoardNode(board, 'rds', 'data', 'both');
  for (const [from, to] of [
    ['user1', 'alb1'],
    ['alb1', 'ecs1'],
    ['ecs1', 'rds1'],
  ])
    board = connectBoardNodes(board, from!, to!);
  return serializeDSL(board.diagram);
}

const architectureStatements = (): CatalogStatement[] => [
  diagramStatement,
  statement('resource', {
    syntax: '種別 ID "表示名" { 中に入れる部品 ... }',
    description: '部品か境界。{ } は境界にだけ書ける',
    parent: 'diagram・境界',
    attributes: {
      ...resourceAttributes,
      [`${customAttributePrefix}*`]: {
        type: 'string',
        description: `独自の情報。${customAttributePrefix}note のように名前を決めて書く`,
      },
    },
    rules: ['表示名は省略できる。省略すると ID を表示する'],
  }),
  statement('connection', {
    syntax: '接続元の ID -> 接続先の ID',
    description: '線。両端は図の中の部品',
    parent: 'diagram・境界',
    attributes: connectionAttributes,
  }),
  statement('view', {
    syntax: 'view ID',
    description: '見せ方',
    parent: 'diagram・境界',
    attributes: viewAttributes,
  }),
];

const catalog: Record<DiagramKind, () => Omit<CatalogDiagram, 'id'>> = {
  agreement: () => ({
    description: '合意用の図。処理の流れ・ネットワーク・認証・セキュリティの 4 観点の手順を書く',
    checkedBy: 'validate',
    example: agreementExample,
    statements: [
      diagramStatement,
      statement('agreement', {
        syntax: 'agreement { source・component・flow ... }',
        description: '合意用の設計。diagram の直下に 1 つだけ書く',
        parent: 'diagram',
        attributes: {},
      }),
      ...Object.entries(agreementStatements).map(([name, spec]) => statement(name, spec)),
    ],
    icons: {
      open: false,
      names: [...(agreementStatements.component.attributes.icon.values ?? [])],
    },
    facts: {
      open: true,
      names: Object.entries(factLabels).map(([name, label]) => ({
        name,
        label,
        ...(name === 'trustLevel'
          ? {
              open: true as const,
              values: trust.map((value) => ({ name: value, label: trustLabel(value) })),
            }
          : name === 'authenticationKind'
            ? { open: true as const, values: authenticationKinds.map((value) => ({ name: value })) }
            : {}),
      })),
    },
    rules: [
      'ID は英字か _ で始め、agreement の中で重ならないようにする',
      '分からない値は書かず、fact 情報名 state=undecided にする',
      'facts の values はよく使う値で、ほかの値も注意なしで検査を通る。書いた後に綴りを確かめる',
    ],
  }),
  architecture: () => ({
    description: '従来の構成図。実際の構成、UML、業務フロー、因果関係を書く',
    checkedBy: 'validate',
    example: architectureExample,
    statements: architectureStatements(),
    types: {
      open: true,
      names: listedTypes().map((name) => ({
        name,
        ...(Object.hasOwn(specialTypes, name) ? { description: specialTypes[name] } : {}),
        ...(boundaryTypes.has(name) ? { boundary: true as const } : {}),
        ...((iconTypes as readonly string[]).includes(name) ? { icon: true as const } : {}),
        ...(Object.hasOwn(defaultShapes, name) ? { shape: defaultShapes[name] } : {}),
      })),
    },
    icons: { open: true, names: [...iconTypes] },
    rules: [
      'ID は英字か _ で始め、図の全体で重ならないようにする',
      'types にない種別も書ける。アイコンのない箱になる',
    ],
  }),
  'aws-board': () => ({
    description:
      'AWS 構成図の画面と、置き場所の点検（inspect）・比較（compare）で使える図。構成図の書き方のうち、決まった枠と部品だけを使う',
    checkedBy: 'inspect',
    example: boardExample(),
    statements: [
      diagramStatement,
      statement('resource', {
        syntax: '種別 ID "表示名" { 中に入れる部品 ... }',
        description: '部品か枠',
        parent: 'diagram・枠',
        attributes: {
          az: {
            type: 'string',
            description: 'subnet の AZ',
            values: ['a', 'b', 'c'],
            onlyTypes: ['subnet'],
            rule: 'subnet では必須',
          },
          role: {
            type: 'string',
            description: 'subnet では用途、部品では状態',
            rule: `subnet では必須で ${Object.keys(boardRows).join('・')}。部品では ${Object.keys(boardStates).join('・')}`,
          },
          subnets: {
            ...resourceAttributes.subnets!,
            rule: 'zone が public・application・data の部品では必須。同じ用途・同じ VPC の 1〜3 つ',
          },
          members: { ...resourceAttributes.members!, onlyTypes: ['sg'], rule: '図の部品だけ' },
          securityGroups: { ...resourceAttributes.securityGroups!, rule: '4 つまで' },
          ingress: {
            ...resourceAttributes.ingress!,
            description:
              'SG の受信の許可。inspect --attack true で読む。決まっていなければ書かない',
          },
        },
      }),
      statement('connection', {
        syntax: '接続元の ID -> 接続先の ID',
        description: '線',
        parent: 'diagram',
        attributes: {},
        rules: ['違う部品の間に、同じ向きで 1 本だけ書ける'],
      }),
    ],
    types: {
      open: false,
      names: [
        { name: 'region', description: 'リージョン。1 つか 2 つ', boundary: true },
        { name: 'vpc', description: 'VPC。各リージョンに 1 つ', boundary: true },
        {
          name: 'subnet',
          description: 'サブネット。用途（role）と AZ の組ごとに 1 つ',
          boundary: true,
        },
        { name: 'sg', description: 'セキュリティグループ。表示名は 12 文字まで' },
        ...Object.values(boardKinds).map(({ type, label, zone }) => ({
          name: type,
          description: label,
          zone,
        })),
      ],
    },
    rules: [
      '書き方と属性は構成図（architecture）と同じ。ここには、枠と点検に効く属性だけを載せている',
      '枠は例のとおり、AZ は a・c か a・b・c の組で、公開・アプリ・データの subnet をそろえる',
      'zone が external の部品はリージョンの外、service の部品はリージョンの中で VPC の外に書く。ほかは VPC の中に書く',
      `部品・枠・SG は合わせて ${boardParseLimits.maxResources}、線は ${boardParseLimits.maxConnections} まで。部品の表示名は 40 文字まで`,
    ],
  }),
};
export const dslCatalog = (kinds: readonly DiagramKind[] = diagramKinds): CatalogDiagram[] =>
  kinds.map((id) => {
    const { rules, ...rest } = catalog[id]();
    return { id, ...rest, rules: [...commonRules, ...rules] };
  });

/** 図は描けるが、綴りの誤りかもしれないもの。使える名前に近いときと、アイコンがないときだけ伝える。 */
export function catalogNotices(
  diagram: Diagram,
  places: ReadonlyMap<Resource, DeclarationPlace>,
): (Omit<Diagnostic, 'line' | 'column'> & { location?: SourceLocation; owner: string })[] {
  const types = listedTypes();
  return diagram.resources.flatMap((resource) => {
    const { id, type, attributes } = resource;
    const place = places.get(resource);
    // JSON の location は元の .infra の位置なので、入力の位置としては出さない。
    const at = place?.at;
    const base = {
      severity: 'warning' as const,
      owner: id,
      ...(at ? { location: at } : {}),
    };
    const near = types.includes(type)
      ? []
      : similarTypes(type, types).filter(
          (name) =>
            // gcp.service-account のように、前の部分が正しければ、ほかのクラウドの種別を勧めない。
            !types.some((t) => t.startsWith(vendor(type))) || name.startsWith(vendor(type)),
        );
    const to = certainName(type, near, 'type');
    const icon = attributes.icon;
    return [
      ...(near.length
        ? [
            {
              ...base,
              code: 'type.similar',
              message: `種別 ${type} は一覧にありません。綴りの近い種別があります。`,
              fixes: [
                {
                  action: 'replace' as const,
                  target: 'type' as const,
                  owner: id,
                  from: type,
                  ...(to === undefined ? {} : { to }),
                  candidates: near,
                  ...(at ? { location: at } : {}),
                  text: `綴りの誤りなら ${near.join('・')} に変える。独自の種別なら、そのままでよい。`,
                },
              ],
            },
          ]
        : []),
      ...(typeof icon === 'string' && icon && !(iconTypes as readonly string[]).includes(icon)
        ? [
            {
              ...base,
              code: 'icon.unlisted',
              message: `アイコン ${icon} は同梱していません。代わりの表示になります。`,
              fixes: [
                {
                  ...iconFix(resource, icon, place),
                  target: 'value' as const,
                },
              ],
            },
          ]
        : []),
    ];
  });
}
/** 位置が分からない JSON でも、書いてある icon を書き換える直し方にする。 */
function iconFix(
  resource: Resource,
  icon: string,
  place: DeclarationPlace | undefined,
): DiagnosticFix {
  const at = { line: 1, column: 1 };
  const { location, ...fix } = fixFrom(
    { attribute: 'icon', names: iconTypes, bundled: true },
    {
      owner: resource.id,
      specs: resourceAttributes,
      at,
      place: place ?? {
        at,
        keys: new Map([['icon', at]]),
        values: new Map([['icon', { value: icon, raw: JSON.stringify(icon), at, items: [] }]]),
      },
    },
  );
  const text = `${fix.candidates ? 'candidates か、' : ''}schema の icons にある名前に変える。なければ icon を消す。`;
  return { ...fix, text, ...(place ? { location } : {}) };
}
const vendor = (type: string): string => type.slice(0, type.indexOf('.') + 1);
