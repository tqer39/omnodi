import { codeLikeTerms } from './code-terms.js';
import { maskCredentials, namedTexts, scanNamed } from './credentials.js';
import type { SourceLocation } from './model.js';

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
  /** 図の文から見つけた語。資格情報らしい形と一緒に書かれた語は入れない。 */
  terms?: string[];
  /** 図の中の場所。ID・属性名・行と列だけで表す。 */
  places?: string[];
}

/** 図の中の要素と、そこに書いた値。 */
export interface SharedPlace {
  kind: string;
  id?: string;
  value: unknown;
  at?: SourceLocation;
}
/** 図に書いた文と、文を写さずに示す場所。 */
export interface PlacedText {
  text: string;
  /** 値までの欄の名前。 */
  path: string[];
  place: string;
  /** 資格情報らしいものがあるか。 */
  secret: boolean;
  /** 資格情報らしい所と、URL の ? より後ろを隠した文。text と同じなら、語を抜き出して見せられる。 */
  masked: string;
}
export interface PlacedTexts {
  texts: PlacedText[];
  /** ID か、資格情報らしい語なら、伏せたことと位置。 */
  name: (id: string, at?: SourceLocation) => string;
  /** 知らせに写してよい語か。 */
  shows: (word: string) => boolean;
}

const unique = (items: string[]): string[] => [...new Set(items)];
/** ほかの語の一部ではなく、語の全体として含むか。 */
const hasWord = (text: string, word: string): boolean =>
  text
    .split(word)
    .some(
      (before, i, all) => i + 1 < all.length && !/\w$/.test(before) && !/^\w/.test(all[i + 1]!),
    );
const position = (at: SourceLocation | undefined): string =>
  at ? `${at.line} 行 ${at.column} 列` : '';
const containers = ['attributes', 'items', 'sources', 'facts'];

/**
 * 利用者が書いた文は、知らせに写さない。どこにあるかを ID・属性名・行と列で示す。
 * context は書き出す前の図。書き出しから除いた値と同じ語も、ID として写さないために読む。
 */
export function placeTexts(shared: SharedPlace[], context?: unknown): PlacedTexts {
  const found = shared.flatMap((owner) =>
    namedTexts(owner.value).map((item) => ({ owner, item, ...scanNamed(item) })),
  );
  const hidden = [
    ...found,
    ...namedTexts(context).map((item) => ({ item, ...scanNamed(item) })),
  ].filter((f) => f.found);
  // 値と同じ語を ID や属性名にも書いていると、場所から値が分かる。
  const shows = (word: string): boolean =>
    maskCredentials(word) === word &&
    !hidden.some(({ item, masked }) => hasWord(item.text, word) && !hasWord(masked, word));
  const name = (id: string, at?: SourceLocation): string =>
    shows(id)
      ? id
      : `（資格情報と同じ語か形のため、ID は伏せています${at ? `。${position(at)}` : ''}）`;
  const attribute = (path: string[]): string => {
    if (path.includes('facts')) return ' の fact';
    const names = path.filter((key) => !containers.includes(key));
    return names.length ? ` の ${names.map((key) => (shows(key) ? key : '…')).join('.')}` : '';
  };
  return {
    texts: found.map(({ owner, item, masked, found: secret }) => {
      const at = position(item.at ?? owner.at);
      const id = owner.id === undefined ? '' : shows(owner.id) ? ` ${owner.id}` : name(owner.id);
      return {
        text: item.text,
        path: item.path,
        place: `${owner.kind}${id}${attribute(item.path)}${at ? `（${at}）` : ''}`,
        secret,
        masked,
      };
    }),
    name,
    shows,
  };
}

/** 語を含む文の場所と、写してよい語。 */
export const wordNotice = (
  code: 'share.text-code' | 'share.text-removed',
  terms: string[],
  places: string[],
): ShareNotice[] => {
  if (!places.length) return [];
  const head =
    code === 'share.text-code'
      ? 'Terraform のアドレスかファイル名に見える語が、図の文に残ります。図の文は取り除かないので、共有してよいか確かめてください'
      : '取り除いた対応と同じ語が、図の題名・部品・手順の文に残ります。共有してよいか確かめてください';
  const words = terms.length ? `：${terms.join('、')}` : '';
  return [{ code, terms, places, text: `注意：${head}${words}。場所：${places.join('、')}` }];
};
export const textCodeNotice = (
  texts: PlacedText[],
  { shows }: PlacedTexts,
  /** ほかの知らせに出した語。 */
  known: ReadonlySet<string> = new Set(),
): ShareNotice[] => {
  const found = texts.flatMap((item) => {
    // 語が資格情報の一部にしかなければ、資格情報の知らせだけにする。
    const terms = codeLikeTerms(item.secret ? item.masked : item.text).filter(
      (term) => !known.has(term),
    );
    return terms.length ? [{ item, terms }] : [];
  });
  return wordNotice(
    'share.text-code',
    unique(
      found.flatMap(({ item, terms }) => (item.masked === item.text ? terms.filter(shows) : [])),
    ),
    unique(found.map(({ item }) => item.place)),
  );
};
const credentialNotice = (places: string[]): ShareNotice => ({
  code: 'share.text-credential',
  places,
  text: `注意：パスワードやトークンなどの資格情報らしいものが、図の文に残ります。書き出したものを渡さず、図から消して書き出し直してください。実際の値なら、その値を無効にして作り直してください。場所：${places.join('、')}`,
});
export const textCredentialNotice = ({ texts }: PlacedTexts): ShareNotice[] => {
  const places = unique(texts.filter((t) => t.secret).map((t) => t.place));
  return places.length ? [credentialNotice(places)] : [];
};

/** ここまでで写していないはずの資格情報を、念のため隠す。 */
export const maskNotice = (notice: ShareNotice): ShareNotice => ({
  ...notice,
  text: maskCredentials(notice.text),
  ...(notice.lines ? { lines: notice.lines.map(maskCredentials) } : {}),
  ...(notice.terms ? { terms: unique(notice.terms.map(maskCredentials)) } : {}),
});

/** 構成と合意用の図の両方から出た同じ種類の知らせを、1 件にまとめる。 */
export function mergeNotices(notices: ShareNotice[]): ShareNotice[] {
  return notices.flatMap((notice) => {
    const { code } = notice;
    if (code !== 'share.text-code' && code !== 'share.text-credential') return [notice];
    const same = notices.filter((other) => other.code === code);
    if (same[0] !== notice) return [];
    const places = unique(same.flatMap((n) => n.places ?? []));
    return code === 'share.text-credential'
      ? [credentialNotice(places)]
      : wordNotice(code, unique(same.flatMap((n) => n.terms ?? [])), places);
  });
}

export const shareNoticeLines = (notices: ShareNotice[]): string[] =>
  notices.flatMap(({ text, lines = [] }) => [text, ...lines.map((line) => `- ${line}`)]);
