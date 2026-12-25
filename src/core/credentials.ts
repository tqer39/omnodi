/**
 * 文の中の資格情報らしいもの。知らせとログに写さないために隠し、図に残っていることだけを伝える。
 * 共有 HTML に入る検証も読むので、属性の直し方とは分ける。
 */
import { isKnownAddress } from './code-terms.js';

/** つながった ASCII 文字。URL は日本語の文とつながって書かれることがある。パスワードには引用符も入り得る。 */
const ascii = /[!-~]+/g;
/** 引用符と < > で区切った、つながった ASCII 文字。 */
const run = /[!#-&(-;=?-_a-~]+/g;
const secretName =
  'password|passwd|pwd|passphrase|passcode|secret|token|credentials?|api[_-]?key|access[_-]?key(?:[_-]?id)?|secret[_-]?key|private[_-]?key|account[_-]?key|signature|sig|パスワード|トークン|シークレット|秘密鍵|暗証番号';
/** 値の代わりに書いた記号。 */
const stand =
  '\\$\\{[^}\\s]{0,100}\\}|\\$[A-Z_][A-Z0-9_]*|\\*+|<[^>\\s]{0,100}>|\\{\\{?[^}\\s]{0,100}\\}\\}?';
/** 「:」の直後は、ARN の secret:名前 のような識別子なので除く。記号の後ろには、次の代入が続き得る。 */
const assigned = new RegExp(
  `(?<!:)((?:${secretName})["']?\\s{0,3}[=:：＝](?!//)\\s{0,3}["']?)((?:${stand})(?![\\w$*{<])|[!-~]{4,})`,
  'gi',
);
const secretField = new RegExp(`(?:${secretName})s?$`, 'i');
const tokens =
  /(?:AKIA|ASIA)[0-9A-Z]{16}|gh[pousr]_[0-9A-Za-z]{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|xox[abeprs]-[\w-]{10,}|AIza[\w-]{30,}|sk-[\w-]{20,}|eyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?|hooks\.slack\.com\/services\/[\w/]+|(?<=Bearer )[\w.~+/=-]{16,}|-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----[^-]*/g;
/** 記号か、値ではない語。 */
const placeholder = new RegExp(
  `^(?:${stand}|…|x+|\\.{3}|\\[[^\\]]*\\]|(?:true|false|none|null|required|optional|unknown|jwt|bearer|password|pass|secret|token))\\W*$`,
  'i',
);

/** 隠した文と、資格情報らしいものがあったか。利用者名だけの URL は、隠すが資格情報とはみなさない。 */
export function scanCredentials(text: string): { masked: string; found: boolean } {
  let found = false;
  const secret = (value: string): void => {
    if (!placeholder.test(value)) found = true;
  };
  /** 「://」の後ろの、利用者名とパスワードを隠す。 */
  const login = (rest: string, web: boolean): string => {
    const first = rest.indexOf('@');
    if (first < 0) return rest;
    const authority = /^[^/?#]*/.exec(rest)![0];
    const user = authority.lastIndexOf('@');
    // パスワードに / や ? がそのまま入っていると、@ が authority の後ろに見える。[::1] は IPv6 のホスト。
    if (user < 0 && (!authority.includes(':') || /^\[|:\d*$/.test(authority))) return rest;
    // パスワードの中の @ も隠す。? と # より後ろの @ は、見える側に持ち込まない。
    const path = /^[^?#]*/.exec(rest.slice(first))![0];
    const at = first + path.lastIndexOf('@');
    const info = rest.slice(0, user < 0 ? at : user);
    const colon = info.indexOf(':');
    const hasSecret = colon >= 0 || web;
    if (hasSecret) secret(info.slice(colon + 1));
    return `…@${rest.slice((hasSecret ? at : user) + 1)}`;
  };
  const url = (part: string): string => {
    // 「,」や「=」の後ろに、別の URL が続くことがある。
    const [scheme, ...rests] = part.split('://');
    const shown = rests.map((rest, i) => login(rest, /https?$/i.test(i ? rests[i - 1]! : scheme!)));
    return `${scheme}://${shown.join('://').replace(/([?#]).+$/, '$1…')}`;
  };
  const plain = (part: string): string => {
    const pair =
      /^(?!(?:mailto|sips?|acct|xmpp|e-?mail|contact):|\d+:\d+@)[^:@/]+:([^@]+)@(?!sha\d+:)/i.exec(
        part,
      );
    // 「github.com:org/repo@v1」は、リポジトリの版。
    if (pair && !/^[\w-]+(?:\.[\w-]+)+:[\w.-]+\/[\w./-]+@/.test(part)) {
      secret(pair[1]!);
      part = `…@${part.slice(part.lastIndexOf('@') + 1)}`;
    }
    return part.replace(/\?[\w.~%[\]-]+=.*$/, '?…');
  };
  // 先に隠すと見えなくなるため、URL の中も含めて元の文で確かめる。
  if (text.search(tokens) >= 0) found = true;
  const masked = text
    .replace(assigned, (whole, name: string, value: string) => {
      if (placeholder.test(value) || isKnownAddress(value)) return whole;
      // URL の利用者名とパスワードは、次の置き換えで扱う。
      if (value.includes('://')) return whole;
      found = true;
      return `${name}…`;
    })
    .replace(ascii, (whole) => (whole.includes('://') ? url(whole) : whole.replace(run, plain)))
    .replace(tokens, '…')
    .replace(/…{2,}/g, '…');
  return { masked, found };
}
export const maskCredentials = (text: string): string => scanCredentials(text).masked;

/** 属性や fact の名前と、その値。 */
export interface NamedText {
  name: string;
  text: string;
}
/** 「password」のような名前の値は、形によらず資格情報とみなす。 */
export function scanNamed({ name, text }: NamedText): { masked: string; found: boolean } {
  if (secretField.test(name) && scanCredentials(`password=${text}`).found)
    return { masked: '…', found: true };
  return scanCredentials(text);
}

/** 書き出しに入る文を、名前と一緒に集める。fact は key に書いた情報名を、配列は親の名前を使う。 */
export function namedTexts(value: unknown, skipped: readonly string[] = []): NamedText[] {
  const texts: NamedText[] = [];
  const visit = (item: unknown, name: string): void => {
    if (typeof item === 'string') texts.push({ name, text: item });
    else if (typeof item === 'number' && secretField.test(name))
      texts.push({ name, text: String(item) });
    else if (Array.isArray(item)) for (const child of item) visit(child, name);
    else if (item && typeof item === 'object')
      for (const [key, child] of Object.entries(item))
        if (key !== 'location' && !skipped.includes(key))
          visit(child, key === 'value' && 'key' in item ? String(item.key) : key);
  };
  visit(value, '');
  return texts;
}
