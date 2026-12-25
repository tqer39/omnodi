import {
  isBoundary,
  type Attribute,
  type Attributes,
  type Diagram,
  type Provenance,
  type Resource,
} from '../core/model.js';
import { validateDiagram } from '../core/validate.js';
import { TerraformInputError, withoutLocalPath } from './input.js';
import { definitionAddress } from './source.js';

/** plan に記録された、前の適用から変わったアドレス。 */
export interface MovedAddress {
  from: string;
  to: string;
}
/** 手書きで足した属性の名前を残し、取り込んだ値と見分けられるようにする。 */
const handWritten = 'meta.handWritten';
const notFound = '取り込み結果に見つからない';
const sourceKeys = ['repository', 'commit', 'root', 'file', 'line'] as const;
/** 出典の記録は取り込みが決める。手書きの値として重ねない。 */
const recordKeys = new Set<string>([
  ...sourceKeys,
  'address',
  'sourceKind',
  'unresolved',
  'resolved',
  handWritten,
]);
const idLists = new Set(['subnets', 'members', 'securityGroups', 'dependsOn']);
const idValues = new Set(['logicalService', 'anchor']);
/** 図で同じ欄に出る属性。別名で書いた値が、取り込んだ値を隠さないようにする。 */
const sameFields = [
  ['az', 'availability_zone'],
  ['azId', 'availability_zone_id'],
  ['cidr', 'cidr_block'],
  ['exposure', 'subnetVisibility', 'subnetType'],
];
const quote = (items: string[]): string => items.map((item) => `「${item}」`).join('');
const addressOf = (resource: Resource): string | undefined => {
  const address = resource.provenance?.address ?? resource.attributes.address;
  return typeof address === 'string' ? address : undefined;
};
const nameOf = ({ id, label, location }: Resource): string =>
  `「${label}」（${id}${location ? `、手書き ${location.line} 行目` : ''}）`;

/** 前のアドレスから、変わった後の可能性があるアドレスを探す。module は中身の移り方から求める。 */
function movedTo(address: string, moved: MovedAddress[], insideModule: boolean): string[] {
  const inside = `${address}.`;
  return [
    ...new Set(
      moved.flatMap(({ from, to }) => {
        if (from === address) return [to];
        const rest = from.slice(address.length);
        return insideModule && from.startsWith(inside) && to.endsWith(rest)
          ? [to.slice(0, -rest.length)]
          : [];
      }),
    ),
  ];
}

/**
 * 手書きの図を、address を手がかりに取り込み結果へ重ねる。
 * 手書きが勝つのは表示名だけで、取り込んだ値は変えずに違いを知らせる。
 */
export function overlayHand(imported: Diagram, hand: Diagram, moved: MovedAddress[]): Diagram {
  if (hand.agreement)
    throw new TerraformInputError(
      '合意用の設計（agreement）は重ねられません。合意用の図とコードは reconcile で照合してください。',
    );
  const merged = structuredClone(imported);
  const byAddress = new Map(merged.resources.map((r) => [r.provenance?.address, r]));
  const written = new Map<string, Resource>();
  /** 手書き側の ID から、重ねた後の部品へ。 */
  const targets = new Map<string, Resource>();
  const used = new Set([...merged.resources, ...merged.views].map(({ id }) => id));
  const added: Resource[] = [];
  for (const part of hand.resources) {
    const address = addressOf(part);
    if (address !== undefined) {
      if (!address.trim()) throw new TerraformInputError(`${nameOf(part)}の address が空です。`);
      const other = written.get(address);
      if (other)
        throw new TerraformInputError(
          `${nameOf(other)}と${nameOf(part)}の address が同じです。1 つの部品にまとめてください：${address}`,
        );
      written.set(address, part);
    }
    const target = address === undefined ? undefined : byAddress.get(address);
    if (target) {
      targets.set(part.id, target);
      continue;
    }
    if (used.has(part.id))
      throw new TerraformInputError(
        `${nameOf(part)}の ID は、取り込み結果の部品かビューが使っています。別の ID にしてください。`,
      );
    const resource: Resource = { id: part.id, type: part.type, label: part.label, attributes: {} };
    targets.set(part.id, resource);
    added.push(resource);
  }
  merged.resources.push(...added);

  const notes: Diagram['diagnostics'] = [];
  const note = (code: string, part: Resource, message: string): void => {
    notes.push({
      code,
      message: `${nameOf(part)}${message}`,
      severity: 'warning',
      line: part.location?.line ?? 1,
      column: part.location?.column ?? 1,
    });
  };
  const mapId = (id: string): string => targets.get(id)?.id ?? id;
  const mapValue = (key: string, value: Attribute): Attribute => {
    if (idLists.has(key) && Array.isArray(value)) return value.map(mapId);
    if (idValues.has(key) && typeof value === 'string') return mapId(value);
    if ((key === 'ingress' || key === 'egress') && Array.isArray(value))
      return value.map((rule) => rule.replace(/(?<=\ssg:)\S+/, mapId));
    return value;
  };
  const mapped = (part: Resource): [string, Attribute][] =>
    Object.entries(part.attributes)
      .filter(([key]) => !recordKeys.has(key))
      .map(([key, value]) => [key, mapValue(key, value)]);
  const byId = new Map(merged.resources.map((r) => [r.id, r]));
  const display = (key: string, value: Attribute): string =>
    Array.isArray(value)
      ? value.map((v) => (idLists.has(key) && byId.get(v)?.label) || v).join('、') || '（空）'
      : String(value);
  const same = (key: string, a: Attribute, b: Attribute): boolean =>
    idLists.has(key) && Array.isArray(a) && Array.isArray(b)
      ? a.length === b.length && a.every((item) => b.includes(item))
      : JSON.stringify(a) === JSON.stringify(b);

  // 名前を先にそろえ、知らせの文で変わった後の名前を使えるようにする。
  for (const part of hand.resources) targets.get(part.id)!.label = part.label;
  for (const part of hand.resources) {
    const target = targets.get(part.id)!;
    const address = addressOf(part);
    const found = !added.includes(target);
    const unresolved = (part.unresolved ?? []).filter((text) => !text.startsWith(notFound));
    if (!found) {
      Object.assign(target.attributes, Object.fromEntries(mapped(part)));
      const source: Record<string, unknown> = {};
      for (const key of sourceKeys) {
        const value = part.provenance?.[key] ?? part.attributes[key];
        // 見つからない部品の位置とコミットは、前の取り込みの記録なので引き継がない。
        const kept = typeof value === 'string' ? withoutLocalPath(value) : value;
        if (address === undefined && kept !== undefined) source[key] = kept;
      }
      target.provenance = {
        kind: 'design',
        ...source,
        ...(address === undefined ? {} : { address }),
      } as Provenance;
      if (address !== undefined) unresolved.unshift(`${notFound}（address: ${address}）`);
      if (unresolved.length) target.unresolved = unresolved;
      if (part.resolved?.length) target.resolved = part.resolved;
    } else {
      const attributes: Attributes = {};
      if (part.type !== target.type)
        note(
          'HAND_CONFLICT',
          part,
          `の種別は、取り込んだ ${target.type} を残しました（手書きは ${part.type}）。`,
        );
      for (const [key, value] of mapped(part)) {
        const names = sameFields.find((fields) => fields.includes(key)) ?? [key];
        const current = names.find((name) => target.attributes[name] !== undefined);
        if (current === undefined) attributes[key] = value;
        else if (!same(key, target.attributes[current], value))
          note(
            'HAND_CONFLICT',
            part,
            `の ${key} は、取り込んだ ${display(key, target.attributes[current])} を残しました（手書きは ${display(key, value)}）。`,
          );
      }
      const keys = Object.keys(attributes);
      Object.assign(target.attributes, attributes);
      if (keys.length) target.attributes[handWritten] = keys.join('、');
      const resolved = part.resolved ?? [];
      target.unresolved = [...new Set([...(target.unresolved ?? []), ...unresolved])].filter(
        (text) => !resolved.includes(text),
      );
      if (resolved.length) target.resolved = resolved;
    }
    if (address === undefined) continue;
    const renamed = movedTo(address, moved, !found && part.type === 'module').filter(
      (to) => byAddress.has(to) && (!found || !written.has(to)),
    );
    if (!found) {
      const near = renamed.length
        ? []
        : [...byAddress.keys()].filter(
            (other) =>
              other !== undefined && definitionAddress(other) === definitionAddress(address),
          );
      note(
        'HAND_NOT_FOUND',
        part,
        `は${notFound}ため、印を付けて残しました：${address}${near.length ? `。同じ宣言の部品として${quote(near as string[])}があります` : ''}`,
      );
    }
    if (renamed.length)
      note(
        'HAND_RENAMED',
        part,
        found
          ? `の ${address} は、前に別の部品が使っていたアドレスです。その部品は、${quote(renamed)}の名前に変わった可能性があります。手書きの address が正しいか確かめてください。`
          : `の ${address} は、${quote(renamed)}の名前に変わった可能性があります。確かめてから、手書きの address を直してください。`,
      );
  }

  const ancestors = (resource: Resource | undefined): Set<string> => {
    const ids = new Set<string>();
    for (let r = resource; r && !ids.has(r.id); r = byId.get(r.parentId ?? '')) ids.add(r.id);
    return ids;
  };
  for (const part of hand.resources) {
    if (part.parentId === undefined) continue;
    const target = targets.get(part.id)!;
    const parent = targets.get(part.parentId);
    // 手書きの外側が、取り込んだ所属より広いだけなら食い違いではない。
    if (!parent || (target.parentId && ancestors(target).has(parent.id))) continue;
    if (target.parentId || ancestors(parent).has(target.id)) {
      const current = target.parentId ? `「${byId.get(target.parentId)!.label}」` : '所属なし';
      note(
        'HAND_CONFLICT',
        part,
        `の所属は、取り込んだ${current}を残しました（手書きは「${parent.label}」の中）。`,
      );
      continue;
    }
    if (!isBoundary(parent))
      throw new TerraformInputError(
        `${nameOf(part)}を「${parent.label}」の中に置けません。取り込んだ種別 ${parent.type} は、中に部品を置ける境界ではありません。`,
      );
    target.parentId = parent.id;
  }

  const edgeIds = new Set(merged.connections.map(({ id }) => id));
  for (const { location: _, ...edge } of hand.connections) {
    if (edgeIds.has(edge.id))
      throw new TerraformInputError(
        `手書きの線の id は、取り込み結果の線が使っています。取り込んだ線は手書き側に書かないでください：${edge.id}`,
      );
    merged.connections.push({ ...edge, source: mapId(edge.source), target: mapId(edge.target) });
  }
  // 取り込み結果のビューは決まった既定なので、手書きのビューを優先する。
  merged.views = [
    ...merged.views.map((view) => hand.views.find(({ id }) => id === view.id) ?? view),
    ...hand.views.filter(({ id }) => !merged.views.some((view) => view.id === id)),
  ];
  merged.title = hand.title;
  const missing = notes.filter(({ code }) => code === 'HAND_NOT_FOUND').length;
  merged.diagnostics.push(
    {
      code: 'HAND_MERGED',
      message: `手書きの図を重ねました（重ねた部品 ${targets.size - added.length} 件、手書きだけの部品 ${added.length} 件（うち${notFound} ${missing} 件）、手書きの線 ${hand.connections.length} 本）。この結果は取り込むたびに作り直すため、直すときは手書きのファイルを直してください。`,
      severity: 'warning',
      line: 1,
      column: 1,
    },
    ...notes,
  );
  try {
    return validateDiagram(merged);
  } catch (error) {
    // 取り込んだ部品の ID は読めないため、手書き側の ID に戻して伝える。
    let message = error instanceof Error ? error.message : '';
    for (const [id, target] of [...targets].sort((a, b) => b[1].id.length - a[1].id.length))
      message = message.replaceAll(target.id, id);
    throw new TerraformInputError(`手書きを重ねると、図として成り立ちません。${message}`);
  }
}
