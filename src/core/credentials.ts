/**
 * 文の中の資格情報らしいもの。知らせとログに写さないために隠し、図に残っていることだけを伝える。
 * 共有 HTML に入る検証も読むので、属性の直し方とは分ける。
 */
import { isKnownAddress } from './code-terms.js';
import type { SourceLocation } from './model.js';

/** つながった ASCII 文字。URL は日本語の文とつながって書かれることがある。パスワードには引用符も入り得る。 */
const ascii = /[!-~]+/g;
/** 引用符と < > で区切った、つながった ASCII 文字。 */
const run = /[!#-&(-;=?-_a-~]+/g;
/** pass と pw は bypass などの一部にもなるため、よくある前置きのときだけ読む。 */
const secretName =
  'password|passwd|pwd|passphrase|passcode|(?<![a-z])(?:user|db|pg|my|mysql|sql|root|admin)?(?:pass|pw)|secret|token|credentials?|api[_-]?key|access[_-]?key(?:[_-]?id)?|secret[_-]?key|private[_-]?key|account[_-]?key|signature|sig|パスワード|トークン|シークレット|秘密鍵|暗証番号';
/**
 * 値の代わりに書いた記号。波かっこ 1 つの {値} は、ODBC などでは値そのものを囲む書き方なので、
 * {db_password} のように中が情報の名前のときだけ記号とみなす。
 */
const stand = `\\$\\{[^}\\s]{0,100}\\}|\\*+|<[^>\\s]{0,100}>|\\{\\{\\s{0,3}[^}\\s]{0,100}\\s{0,3}\\}\\}|\\{(?:\\w{1,30}[_-])?(?:${secretName})\\}`;
/** 「:」の直後は、ARN の secret:名前 のような識別子なので除く。記号の後ろには、次の代入が続き得る。 */
const assigned = new RegExp(
  `(?<!:)((?:${secretName})["']?\\s{0,3}[=:：＝](?!//)\\s{0,3}(?:[|>][+-]?\\s{1,20})?["']?)((?:${stand})(?![\\w$*{<])|\\$\\w+(?![!-~])|\\$\\w+(?=[;,&"'\`)}\\]/@|])|\\{[^}\\n]{1,200}\\}|[!-~]{4,})`,
  'gi',
);
/** 「--password 値」のように、空白で区切って渡す書き方。 */
const option = new RegExp(
  `((?<![\\w-])--?(?:[a-z0-9]{1,30}[_-]){0,5}(?:${secretName})\\s{1,3}["']?)([!-,.-~][!-~]{3,})`,
  'gi',
);
/** 「-p値」。-p8080:80 のようなポートと、-path のような語は除く。 */
const shortOption =
  /((?<![!-~])-p["']?)(?![\d.:/-]+(?:\/(?:tcp|udp))?(?![!-~]))(?![a-z-]+(?![!-~]))([!-~]{4,})/g;
/** 値を -p や -a に渡すと分かっているコマンド。 */
const client =
  /((?<!\w)(?:mysql\w{0,10}|mariadb|sshpass|redis-cli|mongo\w{0,10})(?=\s)[^\n]{0,200}?\s-[pa]\s{0,3}["']?)([!-,.-~][!-~]{3,})/gi;
/** 「curl -u 利用者:値」。 */
const login =
  /((?<![\w-])(?:-u|--user|--proxy-user)[\s=]{0,3}["']?[^\s:"']{1,200}:)((?!\/\/)[!-~]{4,})/gi;
const authorization =
  /((?<![a-z])authorization["']?\s{0,3}[=:：＝]\s{0,3}["']?)((?:bearer|basic|token|digest|apikey|api-key|bot|negotiate)\s{1,3}[!-~]{4,}|[!-~]{16,})/gi;
const scheme = /((?<![a-z])(?:bearer|basic)\s{1,3})([\w.~+/=-]{16,})/gi;
const secretField = new RegExp(`(?:${secretName})s?$`, 'i');
/** 終わりの行がなければ、残りをすべて鍵の本体とみなす。 */
const privateKey =
  /-----BEGIN [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----|$)/gi;
const tokens = new RegExp(
  [
    '(?<![a-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}',
    'gh[pousr]_[0-9A-Z]{20,}',
    'github_pat_\\w{20,}',
    'gl(?:pat|rt|dt|ptt)-[\\w-]{16,}',
    'xox[abeprs]-[\\w-]{10,}',
    'xapp-[\\w-]{16,}',
    'AIza[\\w-]{30,}',
    'ya29\\.[\\w-]{20,}',
    'GOCSPX-[\\w-]{16,}',
    'sk-[\\w-]{20,}',
    '(?<![a-z0-9])[sr]k_(?:live|test)_\\w{8,}',
    'whsec_[0-9A-Z+/=]{16,}',
    '(?<![a-z0-9])(?:npm|hf)_[0-9A-Z]{20,}',
    'pypi-[\\w-]{16,}',
    'dop_v1_\\w{20,}',
    'dckr_pat_[\\w-]{16,}',
    'shp(?:at|ca|pa|ss)_\\w{16,}',
    '(?<![a-z0-9])SG\\.[\\w-]{8,}\\.[\\w-]{8,}',
    '(?<![a-z0-9])hvs\\.[\\w-]{16,}',
    // 「.」が続くことを条件にすると、eyJ が続く長い文で同じ所を何度も読む。
    'eyJ[\\w-]{16,}(?:\\.[\\w-]*)*',
    'hooks\\.slack\\.com/(?:services|workflows|triggers)/[\\w/]+',
    'discord(?:app)?\\.com/api/(?:v\\d+/)?webhooks/[\\w/-]+',
    // 「-----BEGIN」の行を省いた鍵の本体。
    '(?<![\\w+/])(?:MII[0-9A-Z+/]{37,}|b3BlbnNzaC1rZXk[0-9A-Z+/]{8,})[0-9A-Z+/=\\s\\\\]*',
  ].join('|'),
  'gi',
);
/** 記号か、値ではない語。方式や動作の名前は、値と同じ場所に書かれる。 */
const placeholder = new RegExp(
  `^(?:${stand}|…|x+|\\.{3}|\\[[^\\]]*\\]|(?:true|false|none|null|required|optional|unknown|password|pass|secret|token|jwt|bearer|basic|digest|oidc|oauth2?|saml|bcrypt|scrypt|argon2(?:id|i|d)?|pbkdf2|(?:hmac-?)?sha-?\\d+|[hrep]s(?:256|384|512)|include|omit|same-origin|refresh))\\W*$`,
  'i',
);
/** シェルの変数。$ で始まる値と区別するため、大文字だけか、$db_password のような名前に限る。 */
const variable =
  /^\$(?:[A-Z_][A-Z0-9_]*|(?:[a-z0-9]+_)*(?:password|passwd|pass|pwd|secret|token|key))[;,&"'`)}\]]*$/;
/** Terraform やコードの参照。値ではなく、値の置き場所を指す。 */
const reference =
  /^(?:var|local|module|data|each|self|secrets|env|process\.env|import\.meta\.env|os\.environ)(?:\.[A-Za-z_][\w-]*|\[["']?[\w.-]*["']?\])+[;,"'`)}\]]*$/;
const isStand = (value: string): boolean =>
  placeholder.test(value) || variable.test(value) || reference.test(value) || isKnownAddress(value);

/** 参照の後ろに続く「|| "値"」や「!= "" ? 参照 : "値"」の、演算子と、引用符で囲んだ値か、空白までの語。 */
const operand =
  /\s{0,20}(\|\||\?\?|&&|[=!]==?|[<>]=?|[?:+]|(?:or|and|if|else)(?!\w))\s{0,20}(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`|([!-~]+))/iy;
/** 「token: refresh 値」のように、方式の名前の後ろに続く語。 */
const following = /\s{1,3}(?:"([^"\n]{4,200})"|'([^'\n]{4,200})'|([\w$+/.~-][!-~]{3,}))/y;
/** 引用符のない語は、普通の英単語・略語・情報の名前・別の代入なら、値とみなさない。 */
const isPlainWord = (word: string): boolean =>
  /^(?:[A-Za-z][a-z]*(?:[-'/][a-z]+)*|[A-Z]{2,6})[.,:;)!?]*$/.test(word) ||
  /^[a-z]+=./.test(word) ||
  (/^[a-z_-]+$/.test(word) && secretField.test(word)) ||
  word.includes('://');
/** 参照か方式の名前で始まる代入で、その後ろに直書きした値の範囲。 */
function writtenLiterals(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  const add = (end: number, value: string): void => {
    ranges.push([end - value.length, end]);
  };
  for (const pattern of [assigned, authorization])
    for (const match of text.matchAll(pattern)) {
      const value = match[2]!;
      if (!isStand(value)) continue;
      let at = match.index + match[0].length;
      if (/^[\w-]+$/.test(value)) {
        following.lastIndex = at;
        const next = following.exec(text);
        const quoted = next?.[1] ?? next?.[2];
        const word = quoted ?? next?.[3];
        if (word && !isStand(word) && (quoted || !isPlainWord(word))) {
          add(following.lastIndex - (quoted ? 1 : 0), word);
          continue;
        }
      }
      // 式は短い。上限がないと、演算子が続く長い文で同じ所を何度も読む。
      for (let count = 0; count < 20; count++) {
        operand.lastIndex = at;
        const next = operand.exec(text);
        if (!next) break;
        at = operand.lastIndex;
        const quoted = next[2] ?? next[3] ?? next[4];
        const word = quoted ?? next[5]!;
        if (word.length < 4 || isStand(word)) continue;
        // 引用符のない語は、値を選ぶ演算子の後ろだけを見る。「&& command」は、次のコマンド。
        if (quoted !== undefined || (/^(?:\|\||\?\??|:)$/.test(next[1]!) && !isPlainWord(word)))
          add(at - (quoted === undefined ? 0 : 1), word);
        break;
      }
    }
  return ranges.sort(([a], [b]) => a - b);
}

/** 隠した文と、資格情報らしいものがあったか。利用者名だけの URL は、隠すが資格情報とはみなさない。 */
export function scanCredentials(text: string): { masked: string; found: boolean } {
  let found = false;
  const secret = (value: string): void => {
    if (!isStand(value)) found = true;
  };
  /** 「://」の後ろの、利用者名とパスワードを隠す。 */
  const userinfo = (rest: string, web: boolean): string => {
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
    const shown = rests.map((rest, i) =>
      userinfo(rest, /https?$/i.test(i ? rests[i - 1]! : scheme!)),
    );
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
  const hide = (whole: string, name: string, value: string): string => {
    if (isStand(value)) return whole;
    // URL の利用者名とパスワードは、次の置き換えで扱う。
    if (value.includes('://')) return whole;
    found = true;
    return `${name}…`;
  };
  const curl = /curl/i.test(text);
  let shown = '';
  let end = 0;
  for (const [from, to] of writtenLiterals(text)) {
    found = true;
    if (from < end) continue;
    shown += `${text.slice(end, from)}…`;
    end = to;
  }
  const masked = (shown + text.slice(end))
    .replace(privateKey, () => {
      found = true;
      return '…';
    })
    // 「Bearer 値」は、方式の後ろだけを見る。
    .replace(authorization, (whole, name: string, value: string) =>
      hide(whole, name, value.replace(/^[a-z-]+\s+/i, '')),
    )
    .replace(assigned, hide)
    .replace(option, hide)
    .replace(client, hide)
    .replace(shortOption, hide)
    // 「docker run -u 1000:1000」のような、利用者とグループの指定は除く。
    .replace(login, (whole, name: string, value: string) =>
      !curl && /^(?:\d+|[a-z]+)$/.test(value) ? whole : hide(whole, name, value),
    )
    .replace(scheme, hide)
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
  /** 値までの欄の名前。配列の番号は入れない。 */
  path: string[];
  /** 値にいちばん近い宣言の位置。 */
  at?: SourceLocation;
}
/** 「password」のような名前の値は、形によらず資格情報とみなす。 */
export function scanNamed({ name, text }: Pick<NamedText, 'name' | 'text'>): {
  masked: string;
  found: boolean;
} {
  if (secretField.test(name) && scanCredentials(`password=${text}`).found)
    return { masked: '…', found: true };
  return scanCredentials(text);
}

/** 構成の属性にも location という名前があり得るため、位置の形だけを読み飛ばす。 */
const isLocation = (value: unknown): value is SourceLocation =>
  !!value &&
  typeof value === 'object' &&
  'line' in value &&
  typeof value.line === 'number' &&
  'column' in value &&
  typeof value.column === 'number';

/** 書き出しに入る文を、名前と一緒に集める。fact は key に書いた情報名を、配列は親の名前を使う。 */
export function namedTexts(value: unknown): NamedText[] {
  const texts: NamedText[] = [];
  const visit = (item: unknown, name: string, path: string[], at?: SourceLocation): void => {
    if (typeof item === 'string' || (typeof item === 'number' && secretField.test(name)))
      texts.push({ name, text: String(item), path, ...(at ? { at } : {}) });
    else if (Array.isArray(item)) for (const child of item) visit(child, name, path, at);
    else if (item && typeof item === 'object') {
      const near = 'location' in item && isLocation(item.location) ? item.location : at;
      for (const [key, child] of Object.entries(item))
        if (key !== 'location' || !isLocation(child))
          visit(
            child,
            key === 'value' && 'key' in item ? String(item.key) : key,
            [...path, key],
            near,
          );
    }
  };
  visit(value, '', []);
  return texts;
}
