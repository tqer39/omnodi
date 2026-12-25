import { codeLikeTerms } from './code-terms.js';
import { maskCredentials, namedTexts, scanNamed, type NamedText } from './credentials.js';

/**
 * 書き出しの知らせの種類。JSON の items[].code に出すので、名前と意味を変えない。
 * 文は変わることがあるため、読み手はこの値で見分ける。
 */
export type ShareNoticeCode =
  /** 書き出しから除いた。 */
  | 'share.removed'
  /** 除く指定があったが、除くものがなかった。 */
  | 'share.nothing-removed'
  /** 書き出しに残る。 */
  | 'share.kept'
  /** コードの情報の欄は残らない。 */
  | 'share.none'
  /** 除いた情報と同じ語が、図の文に残る。 */
  | 'share.text-removed'
  /** アドレスかファイル名に見える語が、図の文に残る。 */
  | 'share.text-code'
  /** 資格情報らしいものが、図の文に残る。値は出さない。 */
  | 'share.text-credential'
  /** 合意用の図が、この書き出しでは表示されない。 */
  | 'share.agreement-hidden';

export interface ShareNotice {
  code: ShareNoticeCode;
  text: string;
  /** 見出しの下に並べる中身。 */
  lines?: string[];
  /** 図の文から見つけた語。 */
  terms?: string[];
  /** 図の中の場所。 */
  places?: string[];
}

/** 図の中の場所と、そこに書いた値。 */
export interface SharedPlace {
  kind: string;
  id?: string;
  value: unknown;
}

const unique = (items: string[]): string[] => [...new Set(items)];
/** 図の文から、アドレスかファイル名に見える語を集める。資格情報は写さない。 */
export const writtenTerms = (texts: NamedText[]): string[] =>
  unique(
    texts.flatMap((item) => {
      const { text } = item;
      const { masked } = scanNamed(item);
      const terms = codeLikeTerms(masked);
      if (codeLikeTerms(text).length <= terms.length) return terms;
      // ? か # の後ろにある語は、値を出さずに URL で示す。
      const urls = (masked.match(/[…!#-&(-;=?-_a-~]+/g) ?? []).filter(
        (part) => part.includes('://') && /[?#]…/.test(part),
      );
      return [...terms, ...urls.map((part) => part.slice(part.search(/[a-z][a-z0-9+.-]*:\/\//i)))];
    }),
  );
export const textCodeNotice = (terms: string[]): ShareNotice[] =>
  terms.length
    ? [
        {
          code: 'share.text-code',
          terms,
          text: `注意：Terraform のアドレスかファイル名に見える語が、図の文に残ります。図の文は取り除かないので、共有してよいか確かめてください：${terms.join('、')}`,
        },
      ]
    : [];
const credentialNotice = (places: string[]): ShareNotice => ({
  code: 'share.text-credential',
  places,
  text: `注意：パスワードやトークンなどの資格情報らしいものが、図の文に残ります。書き出したものを渡さず、図から消して書き出し直してください。実際の値なら、その値を無効にして作り直してください。場所：${places.join('、')}`,
});
/** ほかの語の一部ではなく、語の全体として含むか。 */
const hasWord = (text: string, word: string): boolean =>
  text
    .split(word)
    .some(
      (before, i, all) => i + 1 < all.length && !/\w$/.test(before) && !/^\w/.test(all[i + 1]!),
    );
export const textCredentialNotice = (shared: SharedPlace[]): ShareNotice[] => {
  const hidden: { text: string; masked: string }[] = [];
  const found = shared.filter(({ value }) => {
    const secrets = namedTexts(value).flatMap((item) => {
      const { masked, found: secret } = scanNamed(item);
      return secret ? [{ text: item.text, masked }] : [];
    });
    hidden.push(...secrets);
    return secrets.length > 0;
  });
  // 値と同じ語を ID にも書いていると、場所から値が分かる。
  const revealing = (id: string): boolean =>
    maskCredentials(id) !== id ||
    hidden.some(({ text, masked }) => hasWord(text, id) && !hasWord(masked, id));
  const places = found.map(({ kind, id }) =>
    id === undefined ? kind : revealing(id) ? `${kind}（ID も資格情報と同じ語）` : `${kind} ${id}`,
  );
  return places.length ? [credentialNotice(unique(places))] : [];
};

/** 部品名やコードの文に書かれた資格情報を、知らせに写さない。 */
export const maskNotice = (notice: ShareNotice): ShareNotice => ({
  ...notice,
  text: maskCredentials(notice.text),
  ...(notice.lines ? { lines: notice.lines.map(maskCredentials) } : {}),
  ...(notice.terms ? { terms: unique(notice.terms.map(maskCredentials)) } : {}),
});

/** 構成と合意用の図の両方から出た同じ種類の知らせを、1 件にまとめる。 */
export function mergeNotices(notices: ShareNotice[]): ShareNotice[] {
  const all = (code: ShareNoticeCode) => notices.filter((notice) => notice.code === code);
  return notices.flatMap((notice) => {
    const same = all(notice.code);
    if (same.length < 2 || (!notice.terms && !notice.places)) return [notice];
    if (same[0] !== notice) return [];
    if (notice.places) return [credentialNotice(unique(same.flatMap((n) => n.places ?? [])))];
    return notice.code === 'share.text-code'
      ? textCodeNotice(unique(same.flatMap((n) => n.terms ?? [])))
      : [notice];
  });
}

export const shareNoticeLines = (notices: ShareNotice[]): string[] =>
  notices.flatMap(({ text, lines = [] }) => [text, ...lines.map((line) => `- ${line}`)]);
