/**
 * 文の中の資格情報らしいもの。知らせとログに写さないために隠し、図に残っていることだけを伝える。
 * 共有 HTML に入る検証も読むので、属性の直し方とは分ける。
 */
import { isKnownAddress } from './code-terms.js';
import type { SourceLocation } from './model.js';
import {
  isMethodName,
  isPlainWord,
  isStoreName,
  looksBareSecret,
  looksRandom,
  looksSecret,
} from './secret-words.js';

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
/** JSON を文字列に入れた \" と、URL などのエンコードも、引用符とみなす。 */
const quote = `(?:\\\\{0,3}["']|%22|&quot;)?`;
const equals = `(?:(?:\\|\\||\\?\\?|&&|[?+:])?=|[:：＝]|%3[AD])`;
/** 「:」の直後は、ARN の secret:名前 のような識別子なので除く。 */
const assignment = `(?<!:|%3A)(?:${secretName})${quote}\\s{0,3}${equals}(?!//)(?:\\s|%20){0,3}(?:[|>][+-]?\\s{1,20})?${quote}`;
/** 記号の後ろには、次の代入が続き得る。 */
const assigned = new RegExp(
  `(${assignment})((?:${stand})(?![\\w$*{<])|\\$\\w+(?![!-~])|\\$\\w+(?=[;,&"'\`)}\\]/@|\\\\])|\\{[^}\\n]{1,200}\\}|[!-~]{4,})`,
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
  /^\$(?:[A-Z_][A-Z0-9_]*|(?:[a-z0-9]+_)*(?:password|passwd|pass|pwd|secret|token|key))[;,&"'`)}\]\\]*$/;
const isSymbol = (value: string): boolean =>
  placeholder.test(value) || variable.test(value) || isKnownAddress(value);
/** シェルの既定値。${PW:-値} の値は、書いたとおりに使われる。 */
const shellDefault = /^\$\{\w{1,100}:[-=+](\$\{.*\}|.*?)\}?["'`]?$/;
const isStand = (value: string): boolean => {
  // 既定値の中にも既定値を書ける。深い入れ子は、値とみなす。
  for (let depth = 0; depth < 5; depth++) {
    const fallback = shellDefault.exec(value)?.[1];
    if (fallback === undefined)
      return isSymbol(value) || (value.length < 2000 && readExpression(value, 0).onlyReferences);
    if (fallback.length < 4) return true;
    value = fallback;
  }
  return false;
};

/** 式を読むための語。どれも、読み始める位置から読む。 */
const gap = /(?:\s{1,200}|\/\/[^\n]{0,500}|#[^\n]{0,500}|\/\*[\s\S]{0,500}?\*\/){0,20}/y;
const string =
  /\\{1,3}(["'])([^"'\\]{0,2000})\\{1,3}\1|"((?:[^"\\]|\\.){0,4000})"|'((?:[^'\\]|\\.){0,4000})'|`((?:[^`\\]|\\.){0,4000})`/sy;
const defaultStart = /\$\{\w{1,100}:[-=+]/y;
const defaultValue = /["']?([^}\n]{0,4000})/y;
const symbol = /\$\{[\w.-]{1,100}\}|\$?\{\{\s{0,3}[\w.-]{1,100}\s{0,3}\}\}/y;
const open = /\$?\{\{|\$\{|\(/y;
const close = /\)|\}\}?/y;
const member = `(?:\\??\\.[A-Za-z_$][\\w$-]{0,100}|\\[["']?[\\w.-]{0,100}["']?\\])`;
/** Terraform やコードの参照。値ではなく、値の置き場所を指す。 */
const root =
  '(?:var|local|module|data|each|self|secrets|env|ENV|process\\.env|import\\.meta\\.env|Deno\\.env|os\\.environ)';
const reference = new RegExp(
  `(?:${root}${member}{1,20}|\\$(?:[A-Z_][A-Z0-9_]*|(?:[a-z0-9]{1,30}_){0,5}(?:password|passwd|pass|pwd|secret|token|key)))(?=$|[\\s,;)}\\]"'\`|&?:=<>+\\\\]|!=)`,
  'y',
);
const call = new RegExp(`([A-Za-z_$][\\w$]{0,100}${member}{0,20})\\(`, 'y');
/** 参照とは限らない名前。cfg["名前"] など。 */
const path = new RegExp(`[A-Za-z_$][\\w$]{0,100}${member}{1,20}(?=$|[\\s,;)}])`, 'y');
const postfix = new RegExp(`${member}{1,20}(\\()?`, 'y');
const referenceCall = new RegExp(`^(?:${root}${member}{1,20}|(?:os\\.|System\\.)?getenv|env)$`);
/** 「env("名前", "値")」のように、2 つ目から後ろに既定値を取る関数。 */
const getter = /(?:^|\.)(?:getenv|env|get|fetch|getOrDefault|getProperty|lookup)$/;
/** どの引数も、そのまま値か値の一部になる関数。 */
const passing =
  /(?:^|\.)(?:coalesce|try|nvl|ifnull|default|string|str|tostring|trimspace|sensitive|nonsensitive|concat|replace|replaceall|format|append|prepend|padstart|padend)$/i;
/** 引数が値にならず、比べる相手になる関数。 */
const predicate =
  /(?:^|\.)(?:includes|contains|has|startsWith|endsWith|equals|indexOf|test|match)$/i;
/** getSecret("名前") のように、引数の名前が指す場所から値を取り出す関数。getBytes("値") は除く。 */
const retrieverVerb =
  /(?:^|\.)(?:[Gg]et|[Rr]ead|[Ff]etch|[Ll]oad|[Ff]ind|[Ll]ookup|[Rr]esolve|[Rr]etrieve|[Aa]ccess)(?:[A-Z_]\w*)?$/;
const retrieverNoun =
  /(?:^|\.)(?:readfile|config|settings?|secrets?|credentials?|param(?:eter)?s?|property|ssm|vault|keyring|keychain|file|open|require)$/i;
const isRetriever = (name: string): boolean =>
  (retrieverVerb.test(name) && !/(?:bytes|string|buffer)$/i.test(name)) || retrieverNoun.test(name);
/** 関数を知らなくても、値の置き場所と分かる名前。DB_PASSWORD など。 */
const isVariableName = (value: string): boolean =>
  /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(value) && secretField.test(value);
/**
 * 文字コードや暗号方式の名前を受け取る引数。番号は 0 から数える。警告するかどうかだけに使う。
 * ほかの引数に書いた「base64」は、既定値や変換元の値かもしれないので、値として扱う。
 */
const methodArguments: [name: RegExp, indexes: number[]][] = [
  [new RegExp(`^${root}${member}{1,20}\\.toString$`), [0]],
  [/(?:^|\.)(?:Buffer\.from|readFile(?:Sync)?)\(\)\.toString$/, [0]],
  [/(?:^|\.)create(?:Hash|Hmac|Cipheriv|Decipheriv|Sign|Verify)$/, [0]],
  [/(?:^|\.)create(?:Hash|Hmac)\(\)(?:\.update\(\))*\.digest$/, [0]],
  [/(?:^|\.)create(?:Hash|Hmac|Sign|Verify)\(\)(?:\.update\(\))*\.update$/, [1]],
  [/(?:^|\.)create(?:Cipheriv|Decipheriv)\(\)(?:\.update\(\))*\.update$/, [1, 2]],
  [/(?:^|\.)create(?:Cipheriv|Decipheriv)\(\)(?:\.update\(\))*\.final$/, [0]],
  [/(?:^|\.)(?:hashlib\.new|subtle\.digest|hash_hmac)$/, [0]],
  [/(?:^|\.)(?:MessageDigest|Mac|Cipher|Signature|SecretKeyFactory)\.getInstance$/, [0]],
  [/(?:^|\.)(?:Buffer\.from|readFile(?:Sync)?|createSecretKey|iconv\.(?:decode|encode))$/, [1]],
  [/(?:^|\.)pbkdf2(?:Sync)?$/, [4]],
];
/** 項目の値が、既定値や資格情報だと分かる名前。 */
const valueKey = /default|fallback|value$/i;
const operator = /\|\|=?|\?\?=?|&&=?|[=!]==?|[<>]=?|[?:+|,]|(?:or|and|if|else)(?!\w)/iy;
const comparison = /^(?:[=!]==?|[<>]=?|if)$/i;
/** 「token: refresh 値」のように、方式の名前の後ろに続く語。 */
const following = /\s{1,3}(?:"([^"\n]{4,200})"|'([^'\n]{4,200})'|([\w$+/.~-][!-~]{3,}))/y;
const adjacent = /"([^"\n]{4,200})"|'([^'\n]{4,200})'|([\w$+/.~-][!-~]{3,})/y;
/** 上限がないと、「password=」が空白なしで続く長い文で、終わりまで何度も読む。 */
const word = /[!-~]{1,4000}/y;
const argumentName = /[A-Za-z_$][\w$.]{0,200}(?=,)|\d{1,20}(?=,)/y;
/** 上限で切れた値の続き。途中までしか隠さないと、残りが見える。 */
const rest = /[!-~]*/y;
/** ${PW:-値} の値は、閉じるかっこまで。 */
const defaultRest = /[!-|~]*/y;
const nextAssignment = new RegExp(`${assignment}(?!=)`, 'iy');
const argumentEnd = /^\s*(?:[,)]|$)/;
const closers = new Set(',;)}]"\'`\\');
/** 語の後ろに付いた閉じる記号を除いた長さ。正規表現で除くと、記号が続く長い文で遅くなる。 */
const bareLength = (value: string): number => {
  let length = value.length;
  while (length > 0 && closers.has(value[length - 1]!)) length--;
  return length;
};

/** 「"prod" == var.env ? …」の左側。代入する値ではなく、比較の相手。 */
const compared = /\s{1,3}[=!]==?\s/y;
const isCompared = (value: string, text: string, end: number): boolean => {
  compared.lastIndex = end;
  return /["']$/.test(value) && compared.test(text) && !looksRandom(value);
};

type Range = [from: number, to: number];
/** 開いたかっこ。 */
interface Opened {
  /** 関数呼び出しなら、その名前。 */
  name: string;
  /** 中を読み始める位置。 */
  from: number;
  /** 何番目の引数を読んでいるか。 */
  index: number;
  /** 関数の引数に書いた配列かオブジェクトなら、閉じる記号と、それを置いた引数の種類。 */
  list?: { end: ']' | '}'; sign: string };
  /** オブジェクトの、いま読んでいる項目の名前。 */
  key?: string;
}
interface Written {
  /** 値とみなして、知らせる所。 */
  literals: Range[];
  /** 説明とも読めるので知らせない所。値かもしれないため、同じ語の ID は伏せる。 */
  doubts: Range[];
}
/**
 * 代入の右側の式を読み、直書きした値の範囲を返す。
 * 「||」の後ろのように値を置く所では、引用符で囲んだ語をすべて値とみなす。
 * 比較の相手や方式の名前の後ろのように、説明とも読める所では、秘密らしい語だけを値とみなす。
 */
function readExpression(
  text: string,
  start: number,
  limit = text.length,
): Written & { onlyReferences: boolean } {
  const literals: Range[] = [];
  const doubts: Range[] = [];
  const opened: Opened[] = [];
  let at = start;
  let sign = '';
  /** 参照や記号で始まる式か。そうでなければ、方式の名前などの普通の語で始まる文。 */
  let code: boolean | undefined;
  let references = 0;
  let known = true;
  let operand = true;
  let named: RegExpExecArray | null;
  /** かっこか関数呼び出しを含むか。 */
  let grouped = false;
  const take = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = at;
    const match = pattern.exec(text);
    if (match) at = pattern.lastIndex;
    return match;
  };
  const push = (name: string): void => {
    opened.push({ name, from: at, index: 0 });
  };
  const takeKey = (): void => {
    const call = opened.at(-1);
    if (call?.list?.end !== '}') return;
    take(gap);
    const key = take(/["']?([\w.-]{1,100})["']?\s{0,3}[=:](?!=)\s{0,3}/y);
    call.key = key?.[1];
    if (key) sign = 'property';
  };
  const enter = (name: string): void => {
    push(name);
    // ほかの関数は、引数に参照があるときだけ、参照を加工する式とみなす。
    if (referenceCall.test(name) || isRetriever(name)) references++;
    sign = passing.test(name) ? '||' : 'argument';
  };
  /** createHmac("sha256", 参照) の「sha256」のように、方式を指定する引数か。from は引用符の後ろ。 */
  const isMethod = (value: string, from: number): boolean => {
    const call = opened.at(-1);
    // 長い引数の後ろは読み返さず、値として扱う。関数が何重にも続く長い文で遅くなるため。
    if (!call?.name || call.list || from - call.from > 2000 || !isMethodName(value)) return false;
    const before = text.slice(call.from, from);
    return (
      /(?:^|,)\s*\\{0,3}["'`]$/.test(before.slice(-200)) &&
      // 「"sha256" == var.kind ? …」のような式の一部は除く。
      argumentEnd.test(text.slice(at, at + 200)) &&
      methodArguments.some(
        ([name, indexes]) => indexes.includes(call.index) && name.test(call.name),
      )
    );
  };
  const isLiteral = (value: string, quoted: boolean): boolean => {
    const { name, key } = opened.at(-1) ?? {};
    if (comparison.test(sign)) return looksRandom(value);
    // { region: "…" } のような設定と、{ default: "値" } を分ける。
    if (key !== undefined && sign === 'property' && !valueKey.test(key) && !secretField.test(key))
      return looksSecret(value);
    // 関数の引数。何をする関数か分からなければ、値とみなす。
    if (name && /^(?:argument|property|,)$/.test(sign)) {
      if (predicate.test(name)) return looksRandom(value);
      // 「env("名前")」の 1 つ目の引数は、値の置き場所の名前。
      if (sign === 'argument' && getter.test(name)) return looksRandom(value);
      if (sign === 'argument' && isRetriever(name) && isStoreName(value)) return false;
      if (isVariableName(value)) return false;
      return quoted || looksBareSecret(value);
    }
    if (sign === ',') return looksSecret(value);
    if (/^(?:\|\||\?\?)=?$/.test(sign)) return quoted || looksBareSecret(value);
    if (!quoted) return (/^[?:]$/.test(sign) && code ? looksBareSecret : looksSecret)(value);
    return sign === '' || code === true || looksSecret(value);
  };
  const add = (value: string, from: number, quoted: boolean): void => {
    if (isMethod(value, from)) {
      references++;
      return;
    }
    if (value.length < 4) return;
    const literal = isLiteral(value, quoted);
    // 「sha256」は記号とみなす語だが、値を渡す引数に書いたものは値。
    const isArgument = !!opened.at(-1)?.name && isMethodName(value);
    if (isSymbol(value) && !(literal && isArgument)) return;
    if (!literal && !quoted && isPlainWord(value)) return;
    const cut = at - from >= 4000 && at === from + value.length;
    if (cut) take(quoted ? defaultRest : rest);
    (literal ? literals : doubts).push([from, cut ? at : from + value.length]);
    if (literal) known = false;
  };
  /** 上限より長い文字列は、閉じる引用符だけを探す。 */
  const takeLongString = (): boolean => {
    const mark = text[at]!;
    if (!'"\'`'.includes(mark)) return false;
    const from = at + 1;
    let end = text.indexOf(mark, from + 4000);
    // 前の \ が奇数個のときだけ、引用符は文字の一部。
    const isEscaped = (): boolean => {
      let slashes = 0;
      while (text[end - 1 - slashes] === '\\') slashes++;
      return slashes % 2 === 1;
    };
    while (end > 0 && isEscaped()) end = text.indexOf(mark, end + 1);
    if (end < 0) return false;
    at = end + 1;
    code ??= true;
    add(text.slice(from, end), from, true);
    return true;
  };
  while (at < limit) {
    take(gap);
    if (at >= text.length) break;
    if (!operand) {
      if (opened.length) grouped = true;
      const list = opened.at(-1)?.list;
      if (list && take(list.end === ']' ? /\]/y : /\}/y)) {
        opened.pop();
        continue;
      }
      if (opened.length && !list && take(close)) {
        const closed = opened.pop()!;
        grouped = true;
        const next = take(postfix);
        if (next?.[1]) {
          // 何の結果に続く呼び出しかが分かるように、名前をつなぐ。
          const name = `${closed.name.slice(-200)}()${next[0].slice(0, -1)}`.replace(
            /(?:\.update\(\)){2,}/,
            '.update()',
          );
          push(name);
          sign = passing.test(name) ? '||' : 'argument';
          operand = true;
        }
        continue;
      }
      // 引数のない呼び出しと、最後の「,」の後ろには、語がない。
      const next = take(operator);
      if (!next) {
        // 「env("名前") 値」のように、かっこの後ろに演算子なしで並べた語。
        const [, double, single, bare] = (grouped && take(adjacent)) || [];
        const value = double ?? single ?? bare;
        sign = 'adjacent';
        code = false;
        if (value) add(value, at - value.length - (bare ? 0 : 1), !bare);
        break;
      }
      sign = next[0].toLowerCase();
      // 「"prod" == var.env」の左側も、比較の相手。
      const last = literals.at(-1);
      if (comparison.test(sign) && last && /^["'`\s]*$/.test(text.slice(last[1], next.index)))
        if (!looksRandom(text.slice(...last))) doubts.push(literals.pop()!);
      operand = true;
      // 「required ? …」は、方式の名前で始まっていても式。
      if (sign === '?') code = true;
      if (sign === ',') {
        const call = opened.at(-1);
        if (call) call.index++;
        take(gap);
        if (call?.list) {
          sign = call.list.sign;
          takeKey();
          continue;
        }
        // 次の項目の名前なら、この値の式は終わっている。関数の名前付きの引数は、値だけを読む。
        const key = /(?:\\?["'])?[\w.-]{1,100}(?:\\?["'])?\s{0,3}[=:](?!=)\s{0,3}/y;
        if (take(key) && !opened.at(-1)?.name) break;
      }
      continue;
    }
    // 書きかけの式では、演算子が続くことがある。後ろの値を見落とさないよう、読み進める。
    const extra =
      code === undefined ? null : take(/(?:\|\||\?\?|&&|[=!]==?|[?:+|,]|or|and|if|else)(?=\s)/iy);
    if (extra) {
      sign = extra[0];
      known = false;
      continue;
    }
    operand = false;
    // 次の代入は、そこから読み直す。ここで止めないと、代入が続く長い文で同じ所を何度も読む。
    nextAssignment.lastIndex = at;
    if (code !== undefined && nextAssignment.test(text)) break;
    if (take(defaultStart)) {
      push('');
      code ??= true;
      references++;
      sign = '||';
      if (text[at] === '$') {
        operand = true;
        continue;
      }
      nextAssignment.lastIndex = at;
      if (nextAssignment.test(text)) break;
      const raw = take(defaultValue)![1]!;
      const value = raw.slice(0, bareLength(raw));
      add(value, at - raw.length, true);
    } else if (opened.at(-1)?.name && take(/[[{](?!\{)/y)) {
      const { name } = opened.at(-1)!;
      push(name);
      const end = text[at - 1] === '[' ? ']' : '}';
      opened.at(-1)!.list = { end, sign };
      takeKey();
      // 空の配列とオブジェクトには、語がない。
      take(gap);
      operand = text[at] !== end;
    } else if (take(symbol)) {
      code ??= true;
      references++;
    } else if (take(open)) {
      push('');
      code ??= true;
      operand = true;
    } else {
      const quoted = take(string);
      if (quoted) {
        const value = quoted[2] ?? quoted[3] ?? quoted[4] ?? quoted[5]!;
        const mark = quoted[2] === undefined ? 1 : quoted[0].indexOf(quoted[1]!) + 1;
        code ??= true;
        add(value, quoted.index + mark, true);
        continue;
      }
      if (takeLongString()) continue;
      const called = take(call);
      if (called) {
        code ??= true;
        enter(called[1]!);
        operand = true;
        if (text[at] === ')') operand = false;
        continue;
      }
      if (take(reference)) {
        code ??= true;
        references++;
      } else if (code === undefined && (named = take(path))) {
        code = true;
        if (isSymbol(named[0])) references++;
        else known = false;
      } else {
        const from = at;
        // 引数の中では、「raw,"base64"」を 1 つの語として読まない。
        const whole = ((opened.at(-1)?.name && take(argumentName)) || take(word))?.[0];
        if (!whole) break;
        const value = whole.slice(0, bareLength(whole));
        if (!value) {
          at = from;
          operand = false;
          if (opened.length) continue;
          break;
        }
        at = from + value.length;
        const first = code === undefined;
        code ??= !/^[\w-]+$/.test(value);
        if (!isSymbol(value) || !code) known = false;
        else references++;
        if (first || (opened.length && sign === '')) {
          const next = code ? null : take(following);
          const phrase = next?.[1] ?? next?.[2];
          const after = phrase ?? next?.[3];
          if (after && isSymbol(value) && !isSymbol(after)) {
            const end = at - (phrase === undefined ? 0 : 1);
            const literal = looksSecret(after);
            if (literal || phrase !== undefined || !isPlainWord(after))
              (literal ? literals : doubts).push([end - after.length, end]);
            if (literal) break;
          }
          at = from + value.length;
        } else add(value, from, false);
      }
    }
    // 代入の直後の引用符は読み飛ばしているため、最初の語の後ろに閉じる引用符が残る。
    if (literals.length === 0 && !opened.length) take(/\\{0,3}["'`]/y);
  }
  return {
    literals,
    doubts,
    onlyReferences: known && references > 0 && bareLength(text.slice(at)) === 0,
  };
}

/** 式が始まり得る所。「Bearer」などの方式は読み飛ばす。 */
const expressionStart = new RegExp(
  `${assignment}|(?<![a-z])authorization${quote}\\s{0,3}(?:[=:：＝]|%3[AD])(?:\\s|%20){0,3}${quote}(?:(?:bearer|basic|token|digest|apikey|api-key|bot|negotiate)\\s{1,3})?|(?<![\\w-])--?(?:[a-z0-9]{1,30}[_-]){0,5}(?:${secretName})\\s{1,3}["']?|(?<![a-z])(?:bearer|basic)\\s{1,3}(?=\\$)`,
  'gi',
);
/** 「password is 値」と「POSTGRES_PASSWORD 値」。説明の文とも読めるため、秘密らしい語だけを値とみなす。 */
const stated = new RegExp(
  `(?:(?:${secretName})["']?\\s{1,3}is|(?<![\\w-])[a-z]\\w{0,60}_(?:${secretName}))\\s{1,3}["'\`]?([!-~]{4,})`,
  'gi',
);
/** Dockerfile の「ENV 名前 値」。行の残りが 1 語なら、普通の語でも値になる。 */
const dockerEnv = new RegExp(
  `^[ \\t]{0,20}ENV[ \\t]{1,3}\\w{0,60}(?:${secretName})[ \\t]{1,3}["']?([!-~]{4,})[ \\t]{0,20}$`,
  'gim',
);
const element = new RegExp(
  `<(?:[\\w-]{1,30}:)?[\\w.-]{0,60}(?:${secretName})(?:\\s[^<>]{0,200})?>\\s{0,20}([!-;=-~](?:[ -;=-~]{2,500})[!-;=-~])\\s{0,20}</`,
  'gi',
);
const shortAuthorization = new RegExp(
  `(?<![a-z])authorization${quote}\\s{0,3}(?:[=:：＝]|%3[AD])(?:\\s|%20){0,3}${quote}([!-~]{4,})`,
  'gi',
);
const cookie = /(?<![a-z])cookie["']?\s{0,3}[:=]\s{0,3}["']?([ -~]{4,4000})/gi;
const cookiePair = /(?:^|;)\s{0,3}([\w.-]{1,100})=([^;\s"']{4,})/g;
const sessionName = /sess|sid$|auth|jwt|csrf|xsrf|remember/i;

/** 代入の式の途中や、代入ではない書き方で、直書きした値の範囲。 */
function writtenLiterals(text: string): Written {
  const literals: Range[] = [];
  const doubts: Range[] = [];
  const starts = [...text.matchAll(expressionStart)];
  // 後ろの 10 個目の代入までに限る。限らないと、代入が続く長い文で同じ所を何度も読む。
  for (const [i, match] of starts.entries()) {
    const read = readExpression(text, match.index + match[0].length, starts[i + 10]?.index);
    literals.push(...read.literals);
    doubts.push(...read.doubts);
  }
  const add = (value: string, end: number, isValue: (value: string) => boolean): void => {
    if (isStand(value)) return;
    const literal = isValue(value);
    if (literal || !isPlainWord(value))
      (literal ? literals : doubts).push([end - value.length, end]);
  };
  const read = (pattern: RegExp, isValue: (value: string) => boolean): void => {
    for (const match of text.matchAll(pattern)) {
      const value = match[1]!;
      add(value, match.index + match[0].lastIndexOf(value) + value.length, isValue);
    }
  };
  read(stated, looksSecret);
  read(shortAuthorization, looksSecret);
  read(dockerEnv, () => true);
  read(element, () => true);
  for (const match of text.matchAll(cookie)) {
    const from = match.index + match[0].length - match[1]!.length;
    for (const pair of match[1]!.matchAll(cookiePair)) {
      const [whole, name, value] = pair as unknown as [string, string, string];
      add(
        value,
        from + pair.index + whole.length,
        sessionName.test(name) ? looksBareSecret : looksSecret,
      );
    }
  }
  return { literals, doubts };
}

/** 範囲を「…」に置き換える。 */
function hideRanges(text: string, ranges: Range[]): string {
  let shown = '';
  let end = 0;
  for (const [from, to] of ranges.sort(([a], [b]) => a - b)) {
    if (to <= end) continue;
    shown += from < end ? '' : `${text.slice(end, from)}…`;
    end = to;
  }
  return shown + text.slice(end);
}

/** 警告しない書き方も含めて、資格情報を書く所があるか。 */
const isAboutCredentials = (text: string): boolean =>
  [
    expressionStart,
    stated,
    dockerEnv,
    element,
    shortAuthorization,
    cookie,
    client,
    shortOption,
    login,
    scheme,
  ].some((pattern) => text.search(pattern) >= 0);
/**
 * 文に出る方式の名前を、書いた所によらずすべて置き換える。
 * 「sha256」が方式か値かを読み違えると、同じ語の ID から値が分かるので、ここでは見分けない。
 */
const replaceMethods = (text: string, to: string): string =>
  text.replace(/\w+(?:-\w+)*/g, (whole) =>
    isMethodName(whole) ? to : whole.replace(/\w+/g, (part) => (isMethodName(part) ? to : part)),
  );

export interface Scanned {
  masked: string;
  /** 資格情報らしいものがあり、知らせるか。 */
  found: boolean;
  /** masked に加えて、値かもしれないが知らせない所も隠した文。ID などを伏せるかの判定に使う。 */
  guarded: string;
}
/** 隠した文と、資格情報らしいものがあったか。利用者名だけの URL は、隠すが資格情報とはみなさない。 */
export function scanCredentials(text: string): Scanned {
  let found = false;
  let compares = false;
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
  const { literals, doubts } = writtenLiterals(text);
  if (literals.length) found = true;
  const mask = (shown: string, guard: boolean): string =>
    shown
      .replace(privateKey, () => {
        found = true;
        return '…';
      })
      // 「Bearer 値」は、方式の後ろだけを見る。
      .replace(authorization, (whole, name: string, value: string) =>
        hide(whole, name, value.replace(/^[a-z-]+\s+/i, '')),
      )
      .replace(assigned, (whole, name: string, value: string, at: number, all: string) => {
        if (guard || !isCompared(value, all, at + whole.length)) return hide(whole, name, value);
        compares = true;
        return whole;
      })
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
  const masked = mask(hideRanges(text, literals), false);
  const warned = found;
  const guarded =
    doubts.length || compares ? mask(hideRanges(text, [...literals, ...doubts]), true) : masked;
  // 「md5」のような 3 文字の語は、値の長さに足りない。長い語に置き換えて調べる。
  return {
    masked,
    found: warned,
    guarded:
      warned || masked !== text || isAboutCredentials(replaceMethods(text, 'method0name'))
        ? replaceMethods(guarded, '…')
        : guarded,
  };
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
export function scanNamed({ name, text }: Pick<NamedText, 'name' | 'text'>): Scanned {
  const scanned = scanCredentials(text);
  if (!secretField.test(name)) return scanned;
  const assigned = scanCredentials(`password=${text}`);
  if (assigned.found) return { masked: '…', found: true, guarded: '…' };
  return {
    ...scanned,
    guarded: assigned.guarded === assigned.masked ? scanned.guarded : assigned.guarded,
  };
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
