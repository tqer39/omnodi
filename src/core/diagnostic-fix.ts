import type { AgreementStatement } from './agreement-names.js';
import type { AttributeSpec, AttributeSpecs } from './attribute-schema.js';
import type { Attribute, SourceLocation } from './model.js';

/** 誤りの直し方。文を読み解かずに直せるよう、場所と変える文字を分けて持つ。 */
export interface DiagnosticFix {
  /** edit は、何に変えるかを機械では決められない直し方。 */
  action: 'replace' | 'add' | 'remove' | 'edit';
  target:
    | 'attribute'
    | 'value'
    | 'reference'
    | 'type'
    | 'keyword'
    | 'id'
    | 'declaration'
    | 'syntax';
  /** 直す宣言の ID。 */
  owner?: string;
  attribute?: string;
  /** location に書いてある文字。引用符も含む。 */
  from?: string;
  /** 代わりに書くか、足す文字。1 つに決まるときだけ付ける。 */
  to?: string;
  /** 綴りの近い順の候補。引用符は含まない。 */
  candidates?: string[];
  /** 使える値のすべて。多すぎるときは付けない。 */
  values?: string[];
  valueType?: AttributeSpec['type'];
  example?: string;
  location?: SourceLocation;
  text: string;
}

/** 検証器が、位置を知らずに伝える直し方。位置は parser が足す。 */
export interface FixHint {
  attribute?: string;
  action?: 'remove' | 'edit';
  /** 値がこれに決まるとき。 */
  to?: string;
  /** 配列の中の、直す値。 */
  item?: unknown;
  /** 参照に使える名前。表の values の代わりに使う。 */
  names?: readonly string[];
  /** names と比べる、今の名前。省略すると今の値。 */
  name?: string;
  /** 属性の値ではなく、接続の両端に書く ID。引用符を付けると読めない。 */
  bareId?: boolean;
  /** 値の中で、名前の前に付く文字。 */
  prefix?: string;
  /** 配列に足す値。 */
  insert?: string;
  target?: DiagnosticFix['target'];
  example?: string;
  /** この宣言の書き方を、例として示す。 */
  syntaxOf?: AgreementStatement;
  text?: string;
}

/** 書き方の決まりに合わない宣言の誤り。文は Error と同じまま、直す属性を添える。 */
export class RuleError extends Error {
  owner?: { kind: 'resource' | 'connection' | 'view'; id: string };
  constructor(
    message: string,
    readonly hint: FixHint,
  ) {
    super(message);
  }
}
export function withRuleOwner(
  kind: NonNullable<RuleError['owner']>['kind'],
  id: string,
  run: () => void,
): void {
  try {
    run();
  } catch (error) {
    if (error instanceof RuleError) error.owner ??= { kind, id };
    throw error;
  }
}

interface ItemPlace {
  value: string;
  at: SourceLocation;
  raw: string;
}
export interface ValuePlace {
  value: Attribute;
  at: SourceLocation;
  /** ソースに書いてあるとおりの文字。 */
  raw: string;
  items: ItemPlace[];
}
export interface DeclarationPlace {
  at: SourceLocation;
  keys: Map<string, SourceLocation>;
  values: Map<string, ValuePlace>;
}

/** 隣の 2 文字の入れ替えも 1 と数える、綴りの違いの数。 */
function distance(a: string, b: string): number {
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        next[j] = Math.min(next[j]!, before[j - 2]! + 1);
    }
    [before, row] = [row, next];
  }
  return row[b.length]!;
}
const plain = (name: string): string => name.toLowerCase().replace(/[-_\s]/g, '');
const lastPart = (name: string): string => name.slice(name.lastIndexOf('.') + 1);
const maxCompared = 64;

/** 名前の長さに見合う違いのときだけ、違いの数を返す。 */
function misspelled(from: string, to: string, size: number): number | undefined {
  const shorter = Math.min(size, from.length);
  const limit = shorter < 3 ? 0 : Math.min(3, Math.ceil(shorter / 3));
  if (Math.abs(to.length - from.length) > limit) return undefined;
  const score = distance(from, to);
  return score <= limit && score < Math.max(shorter, 1) ? score : undefined;
}

function nearNames(input: string, names: readonly string[]): { name: string; score: number }[] {
  if (!input || input.length > maxCompared) return [];
  const from = plain(input);
  return [...new Set(names)]
    .flatMap((name) => {
      const to = plain(name);
      if (to === from) return [{ name, score: 0 }];
      const last = plain(lastPart(name));
      // 「lambda」のように、前の部分を省いた名前は、最後の部分と比べる。
      const omitted = !input.includes('.') && name.includes('.');
      const score = omitted ? misspelled(from, last, last.length) : undefined;
      if (score !== undefined) return [{ name, score: score + 0.5 }];
      const size = Math.min(plain(lastPart(input)).length, last.length);
      const whole = misspelled(from, to, size);
      return whole === undefined ? [] : [{ name, score: whole }];
    })
    .sort((a, b) => a.score - b.score || (a.name < b.name ? -1 : 1));
}
/** 使える名前のうち、綴りの近いもの。使えない名前は返さない。 */
export const similarNames = (input: string, names: readonly string[]): string[] =>
  nearNames(input, names)
    .slice(0, 3)
    .map(({ name }) => name);
/** 1 つだけが最も近いときの、その名前。 */
export function closestName(input: string, names: readonly string[]): string | undefined {
  const [first, second] = nearNames(input, names);
  return first && first.score !== second?.score ? first.name : undefined;
}
/** web1 と web2 のように番号だけが違う ID は、綴りの誤りではなく別の部品かもしれない。 */
const onlyNumberDiffers = (a: string, b: string): boolean =>
  a.replace(/\d+/g, '') === b.replace(/\d+/g, '');

const bare = /^[A-Za-z_][A-Za-z0-9_.:/@+-]*$/;
/** 元の書き方に合わせて引用符を付ける。 */
export const written = (value: string, raw = ''): string =>
  !raw.startsWith('"') && bare.test(value) && value !== 'true' && value !== 'false'
    ? value
    : JSON.stringify(value);
/** 長い一覧は、候補だけで足りるので付けない。 */
const maxValues = 50;
const listed = (names: readonly string[]): { values?: string[] } =>
  names.length && names.length <= maxValues ? { values: [...names] } : {};

/** 型だけが違う値を、同じ意味のまま書き直せるとき。 */
function converted(spec: AttributeSpec, { value, raw }: ValuePlace): string | undefined {
  if (spec.values && spec.type !== 'string[]') return undefined;
  if (spec.type === 'string' && (typeof value === 'number' || typeof value === 'boolean'))
    return JSON.stringify(raw);
  if (spec.type === 'number' && typeof value === 'string')
    return /^-?\d+(?:\.\d+)?$/.test(value) ? value : undefined;
  if (spec.type === 'boolean' && typeof value === 'string')
    return /^(?:true|false)$/i.test(value) ? value.toLowerCase() : undefined;
  if (spec.type === 'string[]' && !Array.isArray(value) && String(value).trim())
    return !spec.values || spec.values.includes(String(value)) ? `[${raw}]` : undefined;
  return undefined;
}

export function fixFrom(
  hint: FixHint,
  {
    owner,
    specs,
    place,
    at,
  }: { owner?: string; specs: AttributeSpecs; place?: DeclarationPlace; at: SourceLocation },
): DiagnosticFix {
  const { attribute } = hint;
  const whole = { ...(owner === undefined ? {} : { owner }), location: at };
  if (attribute === undefined || hint.action === 'edit')
    return {
      action: 'edit',
      target: hint.target ?? 'declaration',
      ...(attribute === undefined ? {} : { attribute }),
      ...whole,
      ...(hint.example === undefined ? {} : { example: hint.example }),
      text: hint.text ?? '宣言を直す。',
    };
  const spec = Object.hasOwn(specs, attribute) ? specs[attribute] : undefined;
  const value = place?.values.get(attribute);
  const key = place?.keys.get(attribute);
  const item =
    hint.item === undefined ? undefined : value?.items.find((i) => i.value === hint.item);
  const base = { ...whole, attribute };
  if (hint.action === 'remove')
    return item
      ? {
          ...base,
          action: 'remove',
          target: 'value',
          from: item.raw,
          location: item.at,
          text: hint.text ?? `${attribute} から ${item.raw} を消す。`,
        }
      : {
          ...base,
          action: 'remove',
          target: 'attribute',
          location: key ?? at,
          text: hint.text ?? `${attribute} を消す。`,
        };
  const names = hint.names ?? (spec?.type === 'boolean' ? undefined : spec?.values);
  const reference = hint.names !== undefined;
  const target = reference ? 'reference' : 'value';
  const detail = {
    ...(spec ? { valueType: spec.type } : {}),
    ...(names ? listed(names) : {}),
    ...(spec?.example === undefined ? {} : { example: spec.example }),
  };
  const say = (text: string): string => hint.text ?? text;
  if (hint.insert !== undefined)
    return {
      ...base,
      action: 'add',
      target: 'reference',
      to: hint.insert,
      location: value?.at ?? at,
      text: say(`${attribute} の配列に ${hint.insert} を足す。`),
    };
  // 必須の属性の名前を書き間違えただけなら、足さずに名前を直す。
  const available = Object.keys(specs).filter((name) => !place?.keys.has(name));
  const typo =
    value || !place
      ? undefined
      : [...place.keys.keys()].find(
          (name) => !Object.hasOwn(specs, name) && closestName(name, available) === attribute,
        );
  if (typo !== undefined) return unknownAttributeFix(typo, { owner, specs, place: place! });
  if (!value)
    return {
      ...base,
      action: 'add',
      target: 'attribute',
      ...(hint.to === undefined ? {} : { to: `${attribute}=${hint.to}` }),
      ...detail,
      text: say(
        hint.to !== undefined
          ? `${attribute}=${hint.to} を足す。`
          : `${attribute} を足す（${spec?.description ?? '必須'}）。`,
      ),
    };
  const current = item ?? value;
  const location = current.at;
  const replaced = { ...base, action: 'replace' as const, target, ...detail, location } as const;
  if (hint.to !== undefined || (!names && !item)) {
    const to = hint.to ?? (spec && converted(spec, value));
    const disclosed =
      hint.to === undefined ||
      typeof value.value === 'number' ||
      typeof value.value === 'boolean' ||
      similarNames(String(value.value), [hint.to]).length > 0;
    return to === undefined
      ? {
          ...replaced,
          action: 'edit',
          text: say(
            `${attribute} の値を直す：${spec ? [spec.description, spec.rule].filter(Boolean).join('。') : '書き方を確かめる'}。`,
          ),
        }
      : {
          ...replaced,
          // 決まった値に替えるときも、似ていない値は写さない。貼り間違えた秘密の値を広げないため。
          ...(disclosed ? { from: value.raw } : {}),
          to,
          text: say(`${attribute} の値を${disclosed ? ` ${value.raw} から` : ''} ${to} に変える。`),
        };
  }
  const list = spec && !item && !reference ? converted(spec, value) : undefined;
  if (list !== undefined)
    return {
      ...replaced,
      from: value.raw,
      to: list,
      text: say(`${attribute} の値を ${value.raw} から ${list} に変える。`),
    };
  if (!names)
    return {
      ...replaced,
      action: 'edit',
      text: say(`${attribute} の値を直す：${spec?.rule ?? spec?.description ?? ''}。`),
    };
  const prefix = hint.prefix ?? '';
  const name = hint.name ?? String(current.value);
  const candidates = similarNames(name, names);
  const best = closestName(name, names);
  const to =
    best !== undefined && !(reference && onlyNumberDiffers(best, name))
      ? hint.bareId
        ? prefix + best
        : written(prefix + best, current.raw)
      : undefined;
  // 近い値がなければ、書いてある値は返さない。貼り間違えた秘密の値を広げないため。
  const from = candidates.length ? { from: current.raw } : {};
  const otherwise = reference ? '綴りの誤りでなければ、足りない宣言を足す。' : '';
  return {
    ...replaced,
    ...from,
    ...(to === undefined ? {} : { to }),
    ...(candidates.length ? { candidates: candidates.map((c) => prefix + c) } : {}),
    text: say(
      to !== undefined
        ? `${attribute} の ${current.raw} を ${to} に変える。${otherwise}`
        : candidates.length
          ? `${attribute} の ${current.raw} を、候補（${candidates.join('・')}）のどれかに変える。${otherwise}`
          : reference
            ? `${attribute} に、宣言してある名前を書くか、足りない宣言を足す。`
            : `${attribute} を、使える値のどれかに変える。`,
    ),
  };
}

/** 知らない属性の名前。すでに書いてある属性は候補にしない。 */
export function unknownAttributeFix(
  name: string,
  {
    owner,
    specs,
    place,
    custom,
    text,
  }: {
    owner?: string;
    specs: AttributeSpecs;
    place: DeclarationPlace;
    /** 独自の属性名に付ける接頭辞。 */
    custom?: string;
    text?: string;
  },
): DiagnosticFix {
  const names = Object.keys(specs).filter((key) => !place.keys.has(key));
  const candidates = similarNames(name, names);
  const taken = custom !== undefined && place.keys.has(custom + name);
  const own =
    custom !== undefined && !taken && typeof place.values.get(name)?.value === 'string'
      ? custom + name
      : undefined;
  const to = closestName(name, names) ?? (candidates.length ? undefined : own);
  const base = {
    target: 'attribute' as const,
    ...(owner === undefined ? {} : { owner }),
    attribute: name,
    ...listed(names),
    location: place.keys.get(name)!,
  };
  if (to === undefined && !candidates.length)
    return taken
      ? {
          ...base,
          action: 'edit',
          text: `${custom + name} は既にある。どちらの値を残すか決めて、${name} を消す。`,
        }
      : {
          ...base,
          action: 'remove',
          text: `${name} は使えないので消す。${text ?? ''}`,
        };
  return {
    ...base,
    action: 'replace',
    from: name,
    ...(to === undefined ? {} : { to }),
    ...(candidates.length ? { candidates } : {}),
    text:
      to === own
        ? `独自の情報として残すなら ${to} に変える。`
        : to !== undefined
          ? `属性名を ${name} から ${to} に変える。`
          : `属性名を候補（${candidates.join('・')}）のどれかに変える。`,
  };
}

/** 決まった語（宣言の名前や部品の種別）の誤り。 */
export function keywordFix(
  token: { value: string; at: SourceLocation; raw: string },
  names: readonly string[],
  target: 'keyword' | 'type' = 'keyword',
): DiagnosticFix {
  const candidates = similarNames(token.value, names);
  const to = closestName(token.value, names);
  return {
    action: candidates.length ? 'replace' : 'edit',
    target,
    ...(candidates.length ? { from: token.raw, candidates } : {}),
    ...(to === undefined ? {} : { to }),
    ...listed(names),
    location: token.at,
    text:
      to !== undefined
        ? `${token.raw} を ${to} に変える。`
        : `${(candidates.length ? candidates : names.slice(0, 10)).join('・')} のどれかを書く。`,
  };
}
