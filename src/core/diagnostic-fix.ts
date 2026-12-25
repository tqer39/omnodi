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
  /** remove は、消しても書いた意味が変わらないときだけ。情報や判断を失うときは edit。 */
  action?: 'remove' | 'edit';
  /** 値がこれに決まり、書いた意味も変わらないとき。 */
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
const sameLetters = (a: string, b: string): boolean =>
  [...plain(a)].sort().join('') === [...plain(b)].sort().join('');
/** 短い種別では、aws.efs と aws.ecs のような 1 文字違いの別のサービスが多いので、入れ替えだけを近いとみなす。 */
export const similarTypes = (type: string, names: readonly string[]): string[] =>
  similarNames(type, names).filter((name) => lastPart(type).length > 4 || sameLetters(type, name));
const digits = (name: string): string => (name.match(/\d+/g) ?? []).join();
/** 区切りと、小文字から大文字に変わる所で分ける。 */
const parts = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[-_.:/\s]+/);

/**
 * 打ち間違いと言い切れる 1 文字の違いか。隣との入れ替え、抜け、余分だけを認める。
 * mode と code、protect と project、sync と async、router と route のように、
 * 1 文字で別の語になりやすい違いは含めない。
 */
function slipped(from: string, to: string, reference: boolean): boolean {
  if (Math.abs(from.length - to.length) > 1 || distance(from, to) !== 1) return false;
  let start = 0;
  while (from[start] === to[start]) start++;
  const longer = Math.max(from.length, to.length);
  if (from.length === to.length)
    return longer >= 4 && from[start] === to[start + 1] && from[start + 1] === to[start];
  if (start === 0 || longer < (reference ? 6 : 4)) return false;
  if (start < longer - 1) return true;
  // 末尾の違いは別の語になりやすい。ID では user と users も別の部品かもしれない。
  if (reference) return false;
  return from.length < to.length || from.endsWith('s') || from.at(-1) === from.at(-2);
}

/**
 * 置き換えても書いた意味が変わらないと言える、ただ 1 つの名前。
 * 近いだけの名前は similarNames で候補として出し、ここでは返さない。
 */
export function certainName(
  input: string,
  names: readonly string[],
  /** ID や種別など、書いた人が自由に付けられる名前。別のものを指していることがある。 */
  reference = false,
): string | undefined {
  if (!input || input.length > maxCompared) return undefined;
  const near = [...new Set(names)].filter((name) => digits(name) === digits(input));
  const same = near.filter((name) => plain(name) === plain(input));
  if (same.length) return same.length === 1 ? same[0] : undefined;
  // 日本語では「成功」と「不成功」のように、1 文字で意味が変わる。
  if (/[^\x20-\x7e]/.test(input)) return undefined;
  const from = parts(input);
  const found = near.filter((name) => {
    const to = parts(name);
    if (to.length !== from.length) return false;
    const changed = from.flatMap((part, i) => (part === to[i] ? [] : [i]));
    return changed.length === 1 && slipped(from[changed[0]!]!, to[changed[0]!]!, reference);
  });
  return found.length === 1 ? found[0] : undefined;
}

/** to に決めた名前は、candidates にも必ず入れる。 */
function matching(
  input: string,
  names: readonly string[],
  reference = false,
): { best?: string; candidates: string[] } {
  const best = certainName(input, names, reference);
  const near = similarNames(input, names);
  return best === undefined
    ? { candidates: near }
    : { best, candidates: [...new Set([best, ...near])].slice(0, 3) };
}
/** 2 度目に出た最初の値。長い一覧でも 1 回の走査で探す。 */
export function firstRepeated(values: readonly unknown[]): unknown {
  const seen = new Set<unknown>();
  return values.find((value) => seen.has(value) || !seen.add(value));
}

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
      location: (attribute === undefined ? undefined : place?.keys.get(attribute)) ?? at,
      ...(hint.example === undefined ? {} : { example: hint.example }),
      text:
        hint.text ??
        (attribute === undefined
          ? '宣言を直す。'
          : `${attribute} はここに書けない。書いてある情報をどこに残すか決めてから直す。`),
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
          (name) => !Object.hasOwn(specs, name) && certainName(name, available) === attribute,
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
          from: value.raw,
          to,
          text: say(`${attribute} の値を ${value.raw} から ${to} に変える。`),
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
  const { best, candidates } = matching(name, names, reference);
  // 配列の属性に 1 つの値を書いたときは、綴りと一緒に配列に直す。
  const wrap = (value: string): string =>
    spec?.type === 'string[]' && !item && !Array.isArray(current.value) ? `[${value}]` : value;
  const to =
    best === undefined
      ? undefined
      : hint.bareId
        ? prefix + best
        : wrap(written(prefix + best, current.raw));
  const line = attribute === '接続';
  const label = line ? '接続の' : `${attribute} の`;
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
        ? `${label} ${current.raw} を ${to} に変える。${otherwise}`
        : candidates.length
          ? `${label} ${current.raw} は使えない。候補（${candidates.join('・')}）から、書いた意味に合うものを選ぶ。${otherwise}`
          : reference
            ? `${line ? '接続に' : `${attribute} に`}、宣言してある名前を書くか、足りない宣言を足す。`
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
  const { best, candidates } = matching(name, names);
  const taken = custom !== undefined && place.keys.has(custom + name);
  const own =
    custom !== undefined && !taken && typeof place.values.get(name)?.value === 'string'
      ? custom + name
      : undefined;
  const to = best ?? (candidates.length ? undefined : own);
  const keep =
    text ??
    (custom === undefined ? '' : `独自の情報として残すなら ${custom}${name} に文字列で書く。`);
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
          action: 'edit',
          text: `${name} は使えない。書いてある情報をどこに残すか決めてから消す。${keep}`,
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
          : `${name} は使えない。候補（${candidates.join('・')}）に同じ意味のものがあれば変える。${keep}`,
  };
}

/** 決まった語（宣言の名前や部品の種別）の誤り。 */
export function keywordFix(
  token: { value: string; at: SourceLocation; raw: string },
  names: readonly string[],
  target: 'keyword' | 'type' = 'keyword',
): DiagnosticFix {
  const { best: to, candidates } = matching(token.value, names, target === 'type');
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
