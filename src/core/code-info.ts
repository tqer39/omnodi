import { resourceAttributes } from './attribute-schema.js';
import { codeLikeCandidates } from './code-terms.js';
import type { Attribute, Attributes, Connection, Diagram, Resource } from './model.js';
import {
  placeTexts,
  textCodeNotice,
  textCredentialNotice,
  type PlacedTexts,
  type ShareNotice,
} from './share-notice.js';

/** 取り込んだ要素の ID は、アドレスを 16 進数にしただけなので、元に戻せる。 */
const encodedId = /^tf_(?:[0-9a-f]{2})+$/;
const locationKeys = ['repository', 'commit', 'root', 'address', 'file', 'line'] as const;
const sourceKeys = [...locationKeys, 'provenance', 'terraformType'];
const knownProvider = /^(aws|awscc|google|google-beta|azurerm|azuread|kubernetes)(?:\.|$)/;
const knownType = /^(?:aws|awscc|google|azurerm|azuread|kubernetes)_/;

const located = ({ provenance, attributes }: Resource): boolean =>
  locationKeys.some((key) => provenance?.[key] !== undefined || attributes[key] !== undefined);

/** 図に書いた文と場所。コードの情報を除いた図には位置がないので、元の図の同じ順の要素から読む。 */
const placed = (
  { title, resources, connections, views }: Diagram,
  original: Diagram,
): PlacedTexts =>
  placeTexts(
    [
      { kind: '題名', value: title },
      ...resources.map((r, i) => ({
        kind: '部品',
        id: r.id,
        value: r,
        at: original.resources[i]?.location,
      })),
      ...connections.map((c, i) => ({
        kind: '線',
        id: c.id,
        value: c,
        at: original.connections[i]?.location,
      })),
      ...views.map((v) => ({ kind: 'view', id: v.id, value: v })),
    ],
    original,
  );

/** 書き出しに入るコードの情報を、書き出しの種類に合わせて知らせる。 */
export function codeInfoNotice(
  diagram: Diagram,
  format: 'html' | 'svg' | 'png' | 'pdf',
): ShareNotice[] {
  const { resources } = diagram;
  const imported = resources.filter(
    (resource) =>
      (format === 'html' && located(resource)) ||
      (['html', 'svg'].includes(format) && encodedId.test(resource.id)) ||
      (located(resource) && codeLikeCandidates(resource.label).length > 0),
  );
  if (imported.length)
    return [
      {
        code: 'share.kept',
        text: `注意：Terraform などの取り込み元の情報（${format === 'html' ? 'アドレス・ファイル名・行など' : 'アドレス'}）が ${imported.length} 要素に残ります。コードを見てよい人にだけ渡してください。共有するときは --exclude-code-info true を付けると除けます。`,
      },
    ];
  const all = placed(diagram, diagram);
  // 種別や ID など、手で書いた文ではない欄は見ない。
  const written = ['label', 'attributes', 'unresolved'];
  return textCodeNotice(
    all.texts.filter(({ path }) => !path.length || written.includes(path[0]!)),
    all,
  );
}

/** 書き出しに残る構成の文に、資格情報らしいものがあれば知らせる。 */
export const credentialNotice = (diagram: Diagram, original = diagram): ShareNotice[] =>
  textCredentialNotice(placed(diagram, original));

/**
 * 取り込んだ構成から、コードの場所と名前をすべて除く。元の図は変えない。
 * 知らない欄を残さないよう、書き出す欄を選んで組み立てる。
 */
export function withoutCodeInfo(diagram: Diagram): { diagram: Diagram; notice: ShareNotice[] } {
  const known = new Set<string>();
  for (const { provenance, attributes } of diagram.resources)
    for (const key of locationKeys)
      for (const value of [provenance?.[key], attributes[key]])
        if (typeof value === 'string') {
          known.add(value);
          if (key === 'repository' || key === 'file')
            known.add(
              value
                .replace(/\/+$/, '')
                .replace(/\.git$/, '')
                .split('/')
                .at(-1)!,
            );
        }
  // 「.」や「env」のような短い値は普通の文にも現れるため、文の一部としては探さない。
  const parts = [...known].filter((term) => term.length >= 4);
  const revealing = (text: string): boolean =>
    codeLikeCandidates(text).length > 0 ||
    /tf_[0-9a-f]{8}/.test(text) ||
    known.has(text) ||
    parts.some((term) => text.includes(term));
  let rewritten = false;
  /** 除く文かを調べ、除いたことを知らせに反映する。 */
  const hides = (text: string): boolean => {
    const found = revealing(text);
    rewritten ||= found;
    return found;
  };
  const omitted = new Map<string, string>();
  /** 経路の名前や接続口のように対応を持つ値が、除いた後も同じ相手を指すようにする。 */
  const clean = (text: string): string => {
    if (!hides(text)) return text;
    if (!omitted.has(text)) omitted.set(text, `omitted-${omitted.size + 1}`);
    return omitted.get(text)!;
  };

  const used = new Set([...diagram.resources, ...diagram.views].map(({ id }) => id));
  const fresh = (prefix: string): (() => string) => {
    let count = 0;
    return () => {
      do count++;
      while (used.has(`${prefix}${count}`));
      return `${prefix}${count}`;
    };
  };
  const [nextPart, nextView, nextLine] = [fresh('part'), fresh('view'), fresh('line')];
  const imported = (r: Resource): boolean =>
    located(r) || (r.provenance !== undefined && r.provenance.kind !== 'design');
  const ids = new Map(
    diagram.resources.map((r) => [r.id, imported(r) || revealing(r.id) ? nextPart() : r.id]),
  );
  // 接続の ID は、両端のアドレスから作られていることがある。
  const lines = new Map(diagram.connections.map((c) => [c.id, nextLine()]));

  const attributesOf = (attributes: Attributes, resource: boolean): Attributes =>
    Object.fromEntries(
      Object.entries(attributes).flatMap(([key, value]): [string, Attribute][] => {
        if (resource && sourceKeys.includes(key)) return [];
        if (resource && key === 'provider') {
          const provider = knownProvider.exec(String(value))?.[1];
          return provider ? [[key, provider]] : [];
        }
        const reference =
          resource && Object.hasOwn(resourceAttributes, key)
            ? resourceAttributes[key]!.reference
            : undefined;
        const map = (text: string): string => {
          if (reference === 'connection') return lines.get(text) ?? clean(text);
          if (reference && ids.has(text)) return ids.get(text)!;
          if (key === 'ingress' || key === 'egress')
            return clean(text.replace(/\bsg:(\S+)/, (_, id: string) => `sg:${ids.get(id) ?? id}`));
          return clean(text);
        };
        return [
          [
            clean(key) === key ? key : `meta.${clean(key)}`,
            Array.isArray(value) ? value.map(map) : typeof value === 'string' ? map(value) : value,
          ],
        ];
      }),
    );
  const notes = (items: string[]): string[] =>
    items.map((item) => (hides(item) ? 'コードの情報を含むため、内容は省略' : item));
  const numbers = new Map<string, number>();
  const typeOf = ({ type, attributes }: Resource): string =>
    hides(type) || (type === attributes.terraformType && !knownType.test(type)) ? 'resource' : type;
  const labelOf = (resource: Resource): string => {
    if (!hides(resource.label)) return resource.label;
    const type = typeOf(resource);
    numbers.set(type, (numbers.get(type) ?? 0) + 1);
    return `${type} ${numbers.get(type)}`;
  };
  const resources = diagram.resources.map((resource): Resource => {
    const { provenance, parentId, unresolved, resolved } = resource;
    return {
      id: ids.get(resource.id)!,
      type: typeOf(resource),
      label: labelOf(resource),
      ...(parentId === undefined ? {} : { parentId: ids.get(parentId)! }),
      attributes: attributesOf(resource.attributes, true),
      ...(provenance ? { provenance: { kind: provenance.kind } } : {}),
      ...(unresolved ? { unresolved: notes(unresolved) } : {}),
      ...(resolved ? { resolved: notes(resolved) } : {}),
    };
  });
  const connections = diagram.connections.map(
    ({ id, source, target, kind, attributes }): Connection => ({
      id: lines.get(id)!,
      source: ids.get(source)!,
      target: ids.get(target)!,
      kind,
      attributes: attributesOf(attributes, false),
    }),
  );
  const count = diagram.resources.filter(
    (r) => located(r) || revealing(r.id) || revealing(r.label),
  ).length;
  const shared: Diagram = {
    version: 1,
    title: hides(diagram.title) ? '構成図' : diagram.title,
    resources,
    connections,
    views: diagram.views.map((view) => ({
      ...view,
      id: hides(view.id) ? nextView() : view.id,
      ...(view.label === undefined ? {} : { label: clean(view.label) }),
      ...(view.routes ? { routes: view.routes.map(clean) } : {}),
      ...(view.purposes ? { purposes: view.purposes.map(clean) } : {}),
    })),
    // 読み切れていないことは伝え、ファイル名や変数名が入る文は渡さない。
    diagnostics: diagram.diagnostics.map(({ code, severity }) => ({
      code,
      severity,
      message: 'コードの情報を除いたため、診断の内容は省略しています。',
      line: 1,
      column: 1,
    })),
    ...(diagram.agreement ? { agreement: diagram.agreement } : {}),
  };
  return {
    diagram: shared,
    notice: [
      count
        ? {
            code: 'share.removed',
            text: `取り込み元の情報（アドレス・ファイル名・行・リポジトリ・コミット）を ${count} 要素から取り除きます。表示名がアドレスの部品は、種別と番号で表します。種別、CIDR やアカウント ID などの設定値、手で書いた文は残ります。`,
          }
        : rewritten
          ? {
              code: 'share.removed',
              text: '図の文から、Terraform のアドレスかファイル名に見える語を含むものを取り除きます。ほかの手で書いた文は残ります。',
            }
          : { code: 'share.nothing-removed', text: '取り除く取り込み元の情報はありませんでした。' },
    ],
  };
}
