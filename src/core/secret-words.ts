/**
 * 直書きの値らしい語と、普通の語・識別子の見分け。
 * 「token: refresh …」のように、値とも説明とも読める所に書かれた語に使う。
 */

/** 大文字・小文字・数字の細かい入れ替わり。AssumeRoleWithWebIdentity や cost12 は、1 続きが長いので当たらない。 */
export const looksRandom = (word: string): boolean => {
  if (/[A-Za-z]/.test(word) && /\d/.test(word) && /[!$%^&*]/.test(word) && word.length >= 8)
    return true;
  return word.split(/[^A-Za-z0-9]+/).some((part) => {
    const runs = part.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g)?.length ?? 0;
    return runs >= 4 && part.length / runs < (part.length >= 16 ? 3 : 2.25);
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
