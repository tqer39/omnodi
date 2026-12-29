import { defaultShapes, nodeShapes, polarities } from './attribute-schema.js';
import { RuleError, type FixHint } from './diagnostic-fix.js';
import { isBoundary, type Connection, type Resource } from './model.js';

export { nodeShapes };
export function nodeShape(resource: Resource): string {
  return String(
    resource.attributes.shape ??
      (Object.hasOwn(defaultShapes, resource.type) ? defaultShapes[resource.type] : 'rectangle'),
  );
}
export function validateNotationResource(resource: Resource): void {
  const { shape, stereotype } = resource.attributes;
  if (shape !== undefined && !(nodeShapes as readonly unknown[]).includes(shape))
    throw new RuleError('shape は rectangle・rounded・ellipse・diamond です。', {
      attribute: 'shape',
    });
  if (
    shape !== undefined &&
    (resource.type === 'note' || resource.type === 'overlay' || isBoundary(resource))
  )
    throw new RuleError('shape は通常のノードに指定してください。', {
      attribute: 'shape',
      action: 'remove',
    });
  if (stereotype !== undefined && (typeof stereotype !== 'string' || !stereotype.trim()))
    throw new RuleError('stereotype は空でない文字列です。', { attribute: 'stereotype' });
}
const causeOnly = (attribute: string): FixHint => ({
  attribute,
  action: 'edit',
  text: `因果関係の線なら kind=cause にする。違うなら ${attribute} を消す。`,
});
export function validateNotationConnection(edge: Connection): void {
  const { polarity, delay, sourceMultiplicity, targetMultiplicity } = edge.attributes;
  if (
    polarity !== undefined &&
    (edge.kind !== 'cause' ||
      typeof polarity !== 'string' ||
      !(polarities as readonly string[]).includes(polarity))
  )
    throw new RuleError(
      'polarity は kind=cause に positive・negative を指定してください。',
      edge.kind === 'cause' ? { attribute: 'polarity' } : causeOnly('polarity'),
    );
  if (delay !== undefined && (edge.kind !== 'cause' || typeof delay !== 'boolean'))
    throw new RuleError(
      'delay は kind=cause に boolean を指定してください。',
      edge.kind === 'cause' ? { attribute: 'delay' } : causeOnly('delay'),
    );
  for (const [attribute, value] of Object.entries({ sourceMultiplicity, targetMultiplicity })) {
    if (
      value !== undefined &&
      (typeof value !== 'string' || !/^(?:\*|\d+(?:\.\.(?:\d+|\*))?)$/.test(value))
    )
      throw new RuleError('多重度は 1・0..1・0..*・* などの文字列で指定してください。', {
        attribute,
      });
    if (typeof value === 'string' && value.includes('..')) {
      const [lower, upper] = value.split('..');
      if (upper !== '*' && BigInt(lower!) > BigInt(upper!))
        throw new RuleError('多重度の下限は上限以下にしてください。', { attribute });
    }
  }
}
/** UML の全体側は source、継承・実現の一般側は target。 */
export function connectionMarker(
  edge: Pick<Connection, 'kind'>,
): 'triangle' | 'diamond' | 'filled-diamond' | 'arrow' {
  if (edge.kind === 'inheritance' || edge.kind === 'realization') return 'triangle';
  if (edge.kind === 'aggregation') return 'diamond';
  if (edge.kind === 'composition') return 'filled-diamond';
  return 'arrow';
}
export function markerPath(marker: ReturnType<typeof connectionMarker>): string {
  return marker === 'triangle'
    ? 'M1 1 L11 6 L1 11 Z'
    : marker === 'diamond' || marker === 'filled-diamond'
      ? 'M1 6 L6 1 L11 6 L6 11 Z'
      : 'M1 1 L11 6 L1 11 Z';
}
