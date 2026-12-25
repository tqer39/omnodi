import { validateNotationResource, validateNotationConnection } from './notation.js';
import { validateSecurity } from './security.js';
import { validatePresentation } from './presentation.js';
import { changes, evidences, redundancyRoles, routeDirections } from './attribute-schema.js';
import { RuleError, withRuleOwner } from './diagnostic-fix.js';
import { edgeKinds, type Connection, type Diagram, type Resource, type View } from './model.js';

/** 重複した値は、片方を消せばよい。 */
function duplicateHint(values: unknown): { item?: unknown; action?: 'remove' } {
  const item = Array.isArray(values)
    ? values.find((value, index) => values.indexOf(value) !== index)
    : undefined;
  return item === undefined ? {} : { item, action: 'remove' };
}

const repeatedConnection = (connections: Connection[]): string =>
  connections.find(({ id }, i) => !id.trim() || connections.findIndex((e) => e.id === id) !== i)!
    .id;

/** 所属・通信成立を推測せず、明示した構成図の意味だけを検証する。 */
export function validateArchitecture(diagram: Diagram): void {
  validateSecurity(diagram);
  const resources = new Map(diagram.resources.map((resource) => [resource.id, resource]));
  // 注記と囲みの印は、参照の先にできない。
  const entities = diagram.resources
    .filter((resource) => resource.type !== 'overlay' && resource.type !== 'note')
    .map((resource) => resource.id);
  const resourceRules = (resource: Resource): void => {
    validateResourceExpressions(resource);
    const attrs = resource.attributes;
    if (resource.type === 'overlay') {
      if (
        !Array.isArray(attrs.members) ||
        !attrs.members.length ||
        new Set(attrs.members).size !== attrs.members.length
      )
        throw new RuleError(`${resource.id}: overlay には重複しない空でない members が必要です。`, {
          attribute: 'members',
          ...duplicateHint(attrs.members),
        });
      for (const id of attrs.members)
        if (!resources.has(id) || resources.get(id)?.type === 'overlay')
          throw new RuleError(
            `${resource.id}: overlay の members は実体・境界を参照してください。`,
            {
              attribute: 'members',
              item: id,
              names: entities,
            },
          );
      if (attrs.ports !== undefined)
        throw new RuleError('overlay に接続口は指定できません。', {
          attribute: 'ports',
          action: 'remove',
        });
    }
  };
  for (const resource of diagram.resources)
    withRuleOwner('resource', resource.id, () => resourceRules(resource));
  const connectionIds = new Set(diagram.connections.map((edge) => edge.id));
  if (
    connectionIds.size !== diagram.connections.length ||
    diagram.connections.some((edge) => !edge.id.trim())
  )
    throw Object.assign(
      new RuleError('接続 ID は空でない一意の文字列です。', {
        attribute: 'id',
        action: 'edit',
        target: 'id',
        text: 'ほかの接続と重ならない id にする。省略してもよい。',
      }),
      { owner: { kind: 'connection' as const, id: repeatedConnection(diagram.connections) } },
    );
  const referenceRules = (resource: Resource): void => {
    const attrs = resource.attributes;
    for (const key of ['logicalService', 'anchor'])
      if (
        attrs[key] !== undefined &&
        (!resources.has(String(attrs[key])) ||
          resources.get(String(attrs[key]))?.type === 'overlay' ||
          resources.get(String(attrs[key]))?.type === 'note' ||
          resource.id === attrs[key])
      )
        throw new RuleError(`${resource.id}: ${key} は別の実体・境界を参照してください。`, {
          attribute: key,
          names: entities.filter((id) => id !== resource.id),
        });
    if (attrs.anchorEdge !== undefined && !connectionIds.has(String(attrs.anchorEdge)))
      throw new RuleError(`${resource.id}: anchorEdge の接続が存在しません。`, {
        attribute: 'anchorEdge',
        names: [...connectionIds],
      });
    if (
      resource.type === 'note' &&
      diagram.connections.some((edge) => edge.source === resource.id || edge.target === resource.id)
    )
      throw new RuleError('note は通信端点にできません。', {
        action: 'edit',
        text: 'note を両端に使う接続を消す。注記を付けるなら note の anchor に相手の ID を書く。',
      });
    const visited = new Set([resource.id]);
    let child = resource.id;
    let parent: unknown = attrs.logicalService;
    while (typeof parent === 'string') {
      if (visited.has(parent)) {
        const error = new RuleError('logicalService が循環しています。', {
          attribute: 'logicalService',
          action: 'edit',
          text: '循環している logicalService のうち、間違っているものを消すか、別の部品に変える。',
        });
        // たどり始めた部品は循環の外にあり得るので、循環を閉じている部品を直す。
        error.owner = { kind: 'resource', id: child };
        throw error;
      }
      visited.add(parent);
      child = parent;
      parent = resources.get(parent)?.attributes.logicalService;
    }
  };
  for (const resource of diagram.resources)
    withRuleOwner('resource', resource.id, () => referenceRules(resource));
  const paths = new Map<string, Diagram['connections']>();
  const connectionRules = (edge: Connection): void => {
    if (
      resources.get(edge.source)?.type === 'overlay' ||
      resources.get(edge.target)?.type === 'overlay'
    )
      throw new RuleError('overlay は接続端点にできません。', {
        action: 'edit',
        text: '接続の両端を、overlay ではなく部品の ID にする。',
      });
    validateNotationConnection(edge);
    const attrs = edge.attributes;
    for (const [key, values] of [
      ['evidence', evidences],
      ['change', changes],
    ] as const)
      if (
        attrs[key] !== undefined &&
        (typeof attrs[key] !== 'string' ||
          !(values as readonly string[]).includes(String(attrs[key])))
      )
        throw new RuleError(`接続の ${key} の値が不正です。`, { attribute: key });
    if (attrs.encrypted !== undefined && typeof attrs.encrypted !== 'boolean')
      throw new RuleError('encrypted は boolean です。', { attribute: 'encrypted' });
    if (
      attrs.authMethod !== undefined &&
      (typeof attrs.authMethod !== 'string' || !attrs.authMethod.trim())
    )
      throw new RuleError('authMethod は空でない文字列です。', { attribute: 'authMethod' });
    for (const key of ['purpose', 'route', 'sourcePort', 'targetPort'])
      if (
        attrs[key] !== undefined &&
        (typeof attrs[key] !== 'string' || !String(attrs[key]).trim())
      )
        throw new RuleError(`${edge.id}: ${key} は空でない文字列です。`, { attribute: key });
    for (const [key, id] of [
      ['sourcePort', edge.source],
      ['targetPort', edge.target],
    ]) {
      const port = attrs[key!];
      if (
        port !== undefined &&
        !(resources.get(id!)?.attributes.ports as string[] | undefined)?.includes(String(port))
      )
        throw new RuleError(`${edge.id}: ${id} に存在しない接続口 ${port} です。`, {
          attribute: key!,
          names: (resources.get(id!)?.attributes.ports as string[] | undefined) ?? [],
        });
    }
    if (
      attrs.routeDirection !== undefined &&
      (typeof attrs.routeDirection !== 'string' ||
        !(routeDirections as readonly string[]).includes(attrs.routeDirection))
    )
      throw new RuleError('routeDirection は forward・return です。', {
        attribute: 'routeDirection',
      });
    if (attrs.route === undefined) {
      if (attrs.step !== undefined || attrs.routeDirection !== undefined)
        throw new RuleError('step・routeDirection には route が必要です。', { attribute: 'route' });
    } else {
      if (typeof attrs.step !== 'number' || !Number.isSafeInteger(attrs.step) || attrs.step < 1)
        throw new RuleError('route には正の整数 step が必要です。', { attribute: 'step' });
      const key = JSON.stringify([attrs.route, attrs.routeDirection ?? 'forward']);
      const path = paths.get(key) ?? [];
      path.push(edge);
      paths.set(key, path);
    }
  };
  for (const edge of diagram.connections)
    withRuleOwner('connection', edge.id, () => connectionRules(edge));
  for (const path of paths.values()) {
    path.sort((a, b) => Number(a.attributes.step) - Number(b.attributes.step));
    const steps = path.map((edge) => edge.attributes.step);
    // 番号が重なると進む順が分からないので、書いた順では決めない。
    const ordered =
      steps.every((step) => typeof step === 'number') && new Set(steps).size === steps.length;
    path.forEach((edge, index) =>
      withRuleOwner('connection', edge.id, () => {
        if (edge.attributes.step !== index + 1)
          throw new RuleError(`${edge.attributes.route}: step は1から連続する一意の番号です。`, {
            attribute: 'step',
            ...(ordered ? { to: String(index + 1) } : { action: 'edit' as const }),
            text: `経路「${edge.attributes.route}」の step を、進む順に 1 から 1 ずつ増やす。`,
          });
        if (index && path[index - 1]!.target !== edge.source)
          throw new RuleError(`${edge.attributes.route}: 経路の接続端点が連続していません。`, {
            attribute: 'step',
            action: 'edit',
            text: `前の接続の接続先 ${path[index - 1]!.target} から始まるように、step の順番か接続を直す。`,
          });
      }),
    );
  }
  const viewRules = (view: View): void => {
    for (const key of ['kinds', 'routes', 'purposes'] as const) {
      const values = view[key];
      if (
        values !== undefined &&
        (!Array.isArray(values) ||
          values.some((item) => typeof item !== 'string' || !item.trim()) ||
          new Set(values).size !== values.length)
      )
        throw new RuleError(`view ${view.id}: ${key} は重複しない文字列配列です。`, {
          attribute: key,
          ...duplicateHint(values),
        });
    }
    if (view.kinds?.some((kind) => !(edgeKinds as readonly string[]).includes(kind)))
      throw new RuleError(`view ${view.id}: kinds に未知の接続種別があります。`, {
        attribute: 'kinds',
      });
    for (const [key, attribute, message] of [
      ['routes', 'route', '存在しない経路です。'],
      ['purposes', 'purpose', '存在しない用途です。'],
    ] as const) {
      const names = diagram.connections.flatMap((edge) => {
        const name = edge.attributes[attribute];
        return typeof name === 'string' ? [name] : [];
      });
      const item = view[key]?.find((name) => !names.includes(name));
      if (item !== undefined)
        throw new RuleError(`view ${view.id}: ${message}`, {
          attribute: key,
          item,
          names: [...new Set(names)],
        });
    }
  };
  for (const view of diagram.views) withRuleOwner('view', view.id, () => viewRules(view));
}

/** 配置APIにも適用し、不正な固定座標・接続口から計算を始めない。 */
export function validateResourceExpressions(resource: Resource): void {
  validatePresentation(resource);
  validateNotationResource(resource);
  const attrs = resource.attributes;
  if (
    attrs.ports !== undefined &&
    (!Array.isArray(attrs.ports) ||
      attrs.ports.some((port) => !/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(port)) ||
      new Set(attrs.ports).size !== attrs.ports.length)
  )
    throw new RuleError(`${resource.id}: ports は重複しない接続口 ID の配列にしてください。`, {
      attribute: 'ports',
      ...duplicateHint(attrs.ports),
    });
  if (
    attrs.redundancyRole !== undefined &&
    (typeof attrs.redundancyRole !== 'string' ||
      !(redundancyRoles as readonly string[]).includes(attrs.redundancyRole))
  )
    throw new RuleError(
      `${resource.id}: redundancyRole は primary・replica・active・standby です。`,
      {
        attribute: 'redundancyRole',
      },
    );
  if (attrs.fixed !== undefined && typeof attrs.fixed !== 'boolean')
    throw new RuleError(`${resource.id}: fixed は boolean です。`, { attribute: 'fixed' });
  for (const key of ['x', 'y'])
    if (
      attrs[key] !== undefined &&
      (typeof attrs[key] !== 'number' ||
        !Number.isFinite(attrs[key]) ||
        (resource.parentId && Number(attrs[key]) < 24))
    )
      throw new RuleError(`${resource.id}: ${key} は有限座標、親境界内では24以上にしてください。`, {
        attribute: key,
      });
  if (attrs.fixed === true && (typeof attrs.x !== 'number' || typeof attrs.y !== 'number'))
    throw new RuleError(`${resource.id}: fixed=true には x と y が必要です。`, {
      attribute: typeof attrs.x === 'number' ? 'y' : 'x',
    });
}
