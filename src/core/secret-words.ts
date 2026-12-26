/**
 * 直書きの値らしい語と、普通の語・識別子の見分け。
 * 「token: refresh …」のように、値とも説明とも読める所に書かれた語に使う。
 */

/** 数字を含む方式の名前。HmacSHA256 や ChaCha20Poly1305 を、値と間違えないように除く。 */
const algorithm =
  /sha-?\d{1,3}|md5|(?:aes|rsa|chacha|poly|ed|curve|x|p|secp)-?\d{2,5}(?:[kr]1)?|pbkdf2|argon2|base64|utf-?\d+/gi;
/**
 * 長さや文字の種類が、秘密らしいか。AssumeRoleWithWebIdentity や cost12 は当たらない。
 * 知らない語を誤って知らせるほうが、値を見逃すより軽いので、迷う語は当たる側に倒す。
 */
export const looksRandom = (word: string): boolean => {
  if (/[A-Za-z]/.test(word) && /\d/.test(word) && /[!$%^&*]/.test(word) && word.length >= 8)
    return true;
  return word.split(/[^A-Za-z0-9]+/).some((part) => {
    const runs = part.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g)?.length ?? 0;
    // 大文字・小文字・数字の細かい入れ替わり。
    if (runs >= 4 && part.length / runs < (part.length >= 16 ? 3 : 2.25)) return true;
    const rest = part.replace(algorithm, '');
    const digits = rest.match(/\d/g)?.length ?? 0;
    const letters = rest.length - digits;
    // 16 進数、3 種類の文字が混ざる語、文字と数字の混ざる長い語。
    return (
      /^(?=.*\d)(?=.*[a-f])[\da-f]{12,}$/i.test(rest) ||
      (rest.length >= 8 &&
        (digits >= 3 || /[a-z]\d[a-z]/.test(rest)) &&
        /[a-z]/.test(rest) &&
        /[A-Z]/.test(rest)) ||
      (rest.length >= 16 && digits >= 4 && letters >= 4)
    );
  });
};
/** 略語より長い、大文字だけの 1 語。SECRETS_MANAGER のような定数の名前は除く。 */
const isShouted = (word: string): boolean =>
  /(?<![A-Za-z0-9])[A-Z]{7,}\d*(?![A-Za-z0-9])/.test(word) &&
  !/^[A-Z]+\d*(?:[_-][A-Z]+\d*)+[^A-Za-z0-9]*$/.test(word);
export const looksSecret = (word: string): boolean =>
  !word.includes('://') && (looksRandom(word) || isShouted(word));
/** 値を置く所に、引用符なしで書いた語。hunter2 や 123456 のような短い値も含め、文字だけの識別子は除く。 */
export const looksBareSecret = (word: string): boolean =>
  looksSecret(word) ||
  /^\d{4,}\W*$/.test(word) ||
  (!word.includes('://') &&
    !/^[a-z]+=./.test(word) &&
    /[A-Za-z]/.test(word) &&
    /[\d!$%^&*@#][^.,:;)!?]|\d/.test(word));
/** 引用符なしで書いた、普通の英単語・略語・情報の名前・別の代入。 */
export const isPlainWord = (word: string): boolean =>
  /^(?:[A-Za-z][a-z]*(?:[-'/][a-z]+)*|[A-Z]{2,6})[.,:;)!?]*$/.test(word) ||
  /^[a-z]+=./.test(word) ||
  /^[a-z_-]*(?:password|passwd|secret|token|key|credentials?)$/.test(word) ||
  word.includes('://');
/** 文字コード・符号化・暗号・認証の方式の名前。同じ語を値にも書けるので、これだけで値ではないとみなさない。 */
export const isMethodName = (word: string): boolean =>
  /^(?:utf-?(?:8|16|32)(?:-?[lb]e)?|ucs-?2|(?:us-)?ascii|latin-?1|iso-8859-\d{1,2}|shift[_-]?jis|euc-jp|windows-125\d|binary|hex|base(?:16|32|58|64)(?:-?url)?|gzip|deflate|(?:pbkdf2-?with-?)?(?:hmac|rsa|ecdsa)?[-_]?(?:with[-_]?)?sha[-_]?(?:1|224|256|384|512)(?:[-_]?with[-_]?(?:rsa|ecdsa))?|md5|aes-?(?:128|192|256)(?:[-_]?(?:gcm|cbc|ctr|ecb))?|chacha20(?:[-_]?poly1305)?|[ex]d?25519|bcrypt|scrypt|argon2(?:id|i|d)?|pbkdf2|oidc|oauth2?|saml|jwt|[hrep]s(?:256|384|512))$/i.test(
    word,
  );
/** 環境変数の名前、秘密の保存先のパス、設定の名前の形か。hunter2 のように、区切りがなく数字を含む語は除く。 */
export const isStoreName = (word: string): boolean =>
  !looksRandom(word) &&
  (/^[A-Za-z]+$/.test(word) ||
    (/^[\w./:~@+-]+$/.test(word) && /[A-Za-z]/.test(word) && /\w[./:_-]+\w/.test(word)));
