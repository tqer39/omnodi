import { RuleError, type FixHint } from './diagnostic-fix.js';
import { securityRules } from './security.js';
import { isBoundary, type Resource } from './model.js';

export type ResourceContent =
  | { kind: 'table'; columns: string[]; rows: string[][] }
  | { kind: 'list'; items: string[] };

/** 表とリストの書き方のうち、最初に合わない属性。 */
function contentHint({ attributes }: Resource): FixHint {
  const { display, columns, rows, items } = attributes;
  if (display !== 'table' && display !== 'list') {
    const to = items !== undefined ? 'list' : 'table';
    return display === undefined ? { attribute: 'display', to } : { attribute: 'display' };
  }
  const [own, other] =
    display === 'table' ? [{ columns, rows }, { items }] : [{ items }, { columns, rows }];
  const extra = Object.entries(other).find(([, value]) => value !== undefined);
  if (extra) return { attribute: extra[0], action: 'remove' };
  const missing = Object.entries(own).find(
    ([key, value]) => !Array.isArray(value) || (key === 'columns' && !value.length),
  );
  return { attribute: missing?.[0] ?? 'rows' };
}

/** HTMLを解釈しない、図上に表示するテキスト表・リスト。 */
export function resourceContent(resource: Resource): ResourceContent | undefined {
  const { display, columns, rows, items, fields, operations } = resource.attributes;
  if (
    fields !== undefined ||
    operations !== undefined ||
    ['uml.class', 'uml.interface'].includes(resource.type)
  ) {
    const strings = (value: unknown): value is string[] =>
      Array.isArray(value) && value.every((item) => typeof item === 'string');
    if (
      !['uml.class', 'uml.interface'].includes(resource.type) ||
      (fields !== undefined && !strings(fields)) ||
      (operations !== undefined && !strings(operations)) ||
      [display, columns, rows, items].some((value) => value !== undefined) ||
      isBoundary(resource)
    ) {
      const uml = ['uml.class', 'uml.interface'].includes(resource.type);
      const malformed = Object.entries({ fields, operations }).find(
        ([, value]) => value !== undefined && !strings(value),
      )?.[0];
      throw new RuleError(
        'fields / operations は UML クラス・インターフェースの文字列配列です。表・リストや境界と併用できません。',
        uml && malformed !== undefined
          ? { attribute: malformed }
          : {
              attribute: uml
                ? (['display', 'columns', 'rows', 'items'].find((key) =>
                    Object.hasOwn(resource.attributes, key),
                  ) ?? 'boundary')
                : fields !== undefined
                  ? 'fields'
                  : 'operations',
              action: 'remove',
            },
      );
    }
    return {
      kind: 'table',
      columns: ['属性'],
      rows: [
        [(fields as string[] | undefined)?.join('\n') || '—'],
        ['操作'],
        [(operations as string[] | undefined)?.join('\n') || '—'],
      ],
    };
  }
  if (
    resource.type === 'sg' &&
    display === undefined &&
    columns === undefined &&
    rows === undefined &&
    items === undefined &&
    (resource.attributes.ingress !== undefined || resource.attributes.egress !== undefined)
  ) {
    return {
      kind: 'table',
      columns: ['方向', 'プロトコル', 'ポート', '通信相手'],
      rows: securityRules(resource).map(({ direction, rule }) => [
        direction,
        rule.protocol,
        rule.port,
        rule.peer,
      ]),
    };
  }
  if (display === undefined && columns === undefined && rows === undefined && items === undefined)
    return undefined;
  const strings = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every((item) => typeof item === 'string');
  if (isBoundary(resource))
    throw new RuleError('表・リストは入れ子境界に指定できません。', {
      attribute: ['display', 'columns', 'rows', 'items'].find((key) =>
        Object.hasOwn(resource.attributes, key),
      )!,
      action: 'remove',
    });
  if (
    display === 'table' &&
    strings(columns) &&
    columns.length &&
    strings(rows) &&
    items === undefined &&
    rows.length % columns.length === 0
  ) {
    return {
      kind: 'table',
      columns,
      rows: Array.from({ length: rows.length / columns.length }, (_, index) =>
        rows.slice(index * columns.length, (index + 1) * columns.length),
      ),
    };
  }
  if (display === 'list' && strings(items) && columns === undefined && rows === undefined)
    return { kind: 'list', items };
  throw new RuleError(
    'display=table は columns と列数の倍数の rows、display=list は items の文字列配列を指定してください。',
    contentHint(resource),
  );
}

const units = (text: string): number =>
  [...text].reduce((sum, c) => sum + (c.codePointAt(0)! > 255 ? 2 : 1), 0);
/** CSSの等幅12px・行高18pxと一致させ、折り返し分も配置入力に含める。 */
export function contentDimensions(content: ResourceContent, width: number): { height: number } {
  const columns = content.kind === 'table' ? content.columns.length : 1;
  const capacity = Math.max(1, Math.floor(((width - 28) / columns - 20) / 7.2));
  const lines = (text: string): number =>
    text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(units(line) / capacity)), 0);
  const rows =
    content.kind === 'table'
      ? [content.columns, ...content.rows]
      : content.items.map((item) => [item]);
  return { height: rows.reduce((sum, row) => sum + Math.max(...row.map(lines)) * 18 + 12, 0) + 16 };
}
