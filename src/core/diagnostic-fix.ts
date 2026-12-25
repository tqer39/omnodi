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
  /** names が、図の中の ID ではなく、同梱した名前の一覧であるとき。 */
  bundled?: true;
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
 * word は、一覧で決まっている語。type は種別で、独自の名前も付けられる。
 * exact は、区切りと大文字小文字の違いだけを同じとみなす。ID の参照では、form と from のように
 * 綴りの近い名前が、宣言し忘れた別の部品かもしれない。
 */
type Certainty = 'word' | 'type' | 'exact';
/**
 * 打ち間違いと言い切れる 1 文字の違いか。隣との入れ替え、抜け、重ね打ちだけを認める。
 * mode と code、cider と cidr、clause と cause、router と route のように、
 * 1 文字で別の語になりやすい違いは含めない。
 */
function slipped(from: string, to: string, certainty: Certainty): boolean {
  if (Math.abs(from.length - to.length) > 1 || distance(from, to) !== 1) return false;
  let start = 0;
  while (from[start] === to[start]) start++;
  const longer = Math.max(from.length, to.length);
  if (from.length === to.length)
    return longer >= 4 && from[start] === to[start + 1] && from[start + 1] === to[start];
  if (certainty === 'word' && longer >= 4 && (from === `${to}s` || to === `${from}s`)) return true;
  // 種別の末尾の違いは、独自の名前かもしれない。
  if (start === 0 || (certainty === 'type' && start === longer - 1)) return false;
  const long = from.length > to.length ? from : to;
  const doubled = long[start] === long[start - 1];
  return doubled ? longer >= 5 : from.length < to.length && longer >= 6;
}

/**
 * 置き換えても書いた意味が変わらないと言える、ただ 1 つの名前。
 * 近いだけの名前は similarNames で候補として出し、ここでは返さない。
 */
export function certainName(
  input: string,
  names: readonly string[],
  certainty: Certainty = 'word',
): string | undefined {
  if (!input || input.length > maxCompared) return undefined;
  const near = [...new Set(names)].filter((name) => digits(name) === digits(input));
  const same = near.filter((name) => plain(name) === plain(input));
  if (same.length) return same.length === 1 ? same[0] : undefined;
  // 日本語では「成功」と「不成功」のように、1 文字で意味が変わる。
  if (certainty === 'exact' || /[^\x20-\x7e]/.test(input)) return undefined;
  const from = parts(input);
  const found = near.filter((name) => {
    const to = parts(name);
    if (to.length !== from.length) return false;
    const changed = from.flatMap((part, i) => (part === to[i] ? [] : [i]));
    return changed.length === 1 && slipped(from[changed[0]!]!, to[changed[0]!]!, certainty);
  });
  return found.length === 1 ? found[0] : undefined;
}

/** 属性の名前。確認や状態を表す属性には、綴りが近いだけでは決めない。 */
const attributeCertainty = (name: string, names: readonly string[], specs: AttributeSpecs) =>
  specs[certainName(name, names) ?? '']?.claim ? 'exact' : 'word';
/** to に決めた名前は、candidates にも必ず入れる。 */
function matching(
  input: string,
  names: readonly string[],
  certainty?: Certainty,
): { best?: string; candidates: string[] } {
  const best = certainName(input, names, certainty);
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
          (name) =>
            !Object.hasOwn(specs, name) &&
            !isSecretAttribute(name, available, Object.keys(specs)) &&
            (urlAttribute(name, available, Object.keys(specs)) ??
              certainName(name, available, attributeCertainty(name, available, specs))) ===
              attribute,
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
  const { best, candidates } = matching(
    name,
    names,
    hint.bundled ? 'type' : reference || spec?.claim ? 'exact' : 'word',
  );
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
  const choices = `候補（${candidates.join('・')}）${detail.values ? 'か values ' : ''}から、書いた意味に合うものを選ぶ。`;
  const none = reference
    ? '合うものがなければ、足りない宣言を足す。'
    : '合うものがなければ選ばず、何を書くかを利用者に確かめる。';
  return {
    ...replaced,
    ...from,
    ...(to === undefined ? {} : { to }),
    ...(candidates.length ? { candidates: candidates.map((c) => prefix + c) } : {}),
    text: say(
      to !== undefined
        ? `${label} ${current.raw} を ${to} に変える。${otherwise}`
        : candidates.length
          ? `${label} ${current.raw} は使えない。${choices}${none}`
          : reference
            ? `${line ? '接続に' : `${attribute} に`}、宣言してある名前を書くか、足りない宣言を足す。`
            : `${attribute} を、使える値のどれかに変える。`,
    ),
  };
}

const secretWords =
  /passw(?:or)?d|passphrase|passcode|pwd|secret|token|credential|signature|webhook|(?:api|access|private|secret|signing|encryption|auth|ssh|shared|master|account)keys?|privatepem|conn(?:ection)?str(?:ing)?|sessionid|httpsproxy|httpproxy|bearer|cookie|パスワード|トークン|シークレット|クレデンシャル|秘密|合言葉|暗証|署名|資格情報|認証情報|接続文字列/;
/** ほかの語の一部にも現れる短い語。区切られた 1 語のときだけ同じとみなす。 */
const shortSecretWords = /^(?:pass|pins?|pincode|dsns?|jdbc|otp|hmac|jwt|sas|pem|pat|salt|creds?)$/;
/** 綴り違いを比べる語。 */
const secretSpellings = [
  'password',
  'passphrase',
  'passcode',
  'secret',
  'token',
  'credential',
  'signature',
  'webhook',
  'bearer',
  'cookie',
  'apikey',
  'accesskey',
  'privatekey',
  'secretkey',
  'signingkey',
  'encryptionkey',
  'connectionstring',
];
const shortSpellings = ['pin', 'dsn', 'pwd'];
/** 綴りは近いが、別の意味でよく使う語。 */
const ordinaryWords = new Set(['dns', 'taken']);

function misspelledSecret(word: string): boolean {
  if (ordinaryWords.has(word)) return false;
  return (
    secretSpellings.some((secret) => {
      const limit = secret.length >= 8 ? 2 : 1;
      return Math.abs(word.length - secret.length) <= limit && distance(word, secret) <= limit;
    }) ||
    shortSpellings.some(
      (secret) =>
        word.length === secret.length && sameLetters(word, secret) && distance(word, secret) === 1,
    )
  );
}

/** 秘密の値そのものを表す名前か。 */
function namesSecret(name: string): boolean {
  // 種類の名前だけを書く、合意用の情報名。
  if (name === 'tokenType') return false;
  const whole = plain(name).replace(/[.:/]/g, '');
  if (secretWords.test(whole) || /dsns?$/.test(whole.replace(/\d+$/, ''))) return true;
  const words = parts(name.replace(/\d+/g, ' ')).filter(Boolean);
  return words.some(
    (word, i) =>
      shortSecretWords.test(word) ||
      misspelledSecret(word) ||
      (i > 0 && misspelledSecret(words[i - 1]! + word)),
  );
}
/** URL の名前か。資格情報を含み得るが、秘密そのものの名前ではない。 */
const namesURL = (name: string): boolean =>
  /ur[il]s?$/.test(plain(name).replace(/[.:/\d]/g, '')) ||
  parts(name.replace(/\d+/g, ' ')).some((word) => /^(?:ur[il]s?|ulr|rul|uir|rui)$/.test(word));
/**
 * 秘密の値を書くための名前か。複数形、語の区切り方、綴りの違いも同じとみなす。
 * URL は、利用者名とパスワードや、知っているだけで使える文字を含み得るので同じ扱いにする。
 * 迷う名前は秘密とみなす。情報は書き直せるが、図に残した秘密は取り消せない。
 */
export const isSecretName = (name: string): boolean => namesSecret(name) || namesURL(name);

/** 「repository_url」のように、URL を書く属性の名前に url を足しただけの名前なら、その属性。 */
function urlAttribute(
  name: string,
  names: readonly string[],
  /** すでに書いてあるものも含めた、使える属性。 */
  supported: readonly string[],
): string | undefined {
  if (!namesURL(name) || namesSecret(name)) return undefined;
  const stem = parts(name)
    .filter((word) => !/^ur[il]s?$/.test(word))
    .join('_')
    .replace(/ur[il]s?$/, '');
  if (names.includes('repository') && !supported.includes('url') && /^(?:repo|git)?$/.test(stem))
    return 'repository';
  // 値に資格情報がないことを検証する属性だけを、移す先にする。
  return certainName(
    stem,
    names.filter((attribute) => attribute === 'repository'),
  );
}
/** 使える属性の書き間違いと言い切れる名前は、秘密とみなさず属性名を直す。 */
export const isSecretAttribute = (
  name: string,
  names: readonly string[],
  supported: readonly string[] = names,
): boolean =>
  isSecretName(name) &&
  (certainName(name, names) ?? urlAttribute(name, names, supported)) === undefined;
const secretText = (name: string): string =>
  `${name} は秘密を表す名前なので、値をほかの属性・fact・コメントのどこにも移さず、属性ごと消す。実際の値を書いていたら、その値を無効にして作り直す。`;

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
  // 綴りの近い属性や fact へ移す案内は、秘密の値を図に残すことになる。
  if (isSecretAttribute(name, names, Object.keys(specs)))
    return {
      action: 'remove',
      target: 'attribute',
      ...(owner === undefined ? {} : { owner }),
      attribute: name,
      location: place.keys.get(name)!,
      text: secretText(name),
    };
  const url = urlAttribute(name, names, Object.keys(specs));
  const { best, candidates } =
    url === undefined
      ? matching(name, names, attributeCertainty(name, names, specs))
      : { best: url, candidates: [url] };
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
      to !== undefined && to === own
        ? `独自の情報として残すなら ${to} に変える。`
        : to !== undefined
          ? `属性名を ${name} から ${to} に変える。`
          : `${name} は使えない。候補（${candidates.join('・')}）に同じ意味のものがあれば変える。なければ変えずに、書いてある情報をどこに残すか決める。${keep}`,
  };
}

/** 決まった語（宣言の名前や部品の種別）の誤り。 */
export function keywordFix(
  token: { value: string; at: SourceLocation; raw: string },
  names: readonly string[],
  target: 'keyword' | 'type' = 'keyword',
): DiagnosticFix {
  const { best: to, candidates } = matching(
    token.value,
    names,
    target === 'type' ? 'type' : 'word',
  );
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
        : candidates.length
          ? `${token.raw} は使えない。候補（${candidates.join('・')}）に同じ意味のものがあれば変える。`
          : names.length === 1
            ? `ここに ${names[0]} を書く。`
            : `${names.slice(0, 10).join('・')} のどれかを書く。`,
  };
}
