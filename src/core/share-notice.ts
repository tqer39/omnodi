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
/** 区切りの記号と _ で分けた、連続する部分。「c_値」と「meta.値」の「値」も含む。 */
const partsOf = (text: string): string[] => {
  const words = [...text.matchAll(/[A-Za-z0-9]+/g)];
  return words.flatMap((first, i) =>
    words.slice(i, i + 10).map((last) => text.slice(first.index, last.index + last[0].length)),
  );
};
/** ほかの語の一部ではなく、語の全体として含むか。 */
const hasWord = (text: string, word: string): boolean =>
  text
    .split(word)
    .some(
      (before, i, all) => i + 1 < all.length && !/\w$/.test(before) && !/^\w/.test(all[i + 1]!),
    );
/** 語が、どの文のどこにあるか。文の番号と位置で表す。 */
type WordIndex = Map<string, [text: number, at: number][]>;
const indexWords = (texts: string[]): WordIndex => {
  const index: WordIndex = new Map();
  for (const [i, text] of texts.entries())
    for (const match of text.matchAll(/\w+/g)) {
      const places = index.get(match[0]);
      if (places) places.push([i, match.index]);
      else index.set(match[0], [[i, match.index]]);
    }
  return index;
};
/**
 * ほかの語の一部ではなく、語の全体として含む文の番号。
 * 語の中でいちばん出てくる所が少ない部分から探すので、文の数が増えても遅くならない。
 */
const textsWith = (word: string, texts: string[], index: WordIndex): Set<number> => {
  let rarest: { offset: number; places: [number, number][] } | undefined;
  for (const match of word.matchAll(/\w+/g)) {
    const places = index.get(match[0]) ?? [];
    if (!rarest || places.length < rarest.places.length) rarest = { offset: match.index, places };
  }
  const found = new Set<number>();
  // JSON の ID は、記号や日本語だけでも書ける。索引にないので、全文を探す。
  if (!rarest) {
    for (const [i, text] of texts.entries()) if (hasWord(text, word)) found.add(i);
    return found;
  }
  for (const [i, at] of rarest.places) {
    const from = at - rarest.offset;
    const text = texts[i]!;
    if (
      from >= 0 &&
      text.startsWith(word, from) &&
      !/\w/.test(text[from - 1] ?? '') &&
      !/\w/.test(text[from + word.length] ?? '')
    )
      found.add(i);
  }
  return found;
};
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
    // 知らせない所も、値かもしれないので、同じ語の ID は伏せる。
  ].filter((f) => f.found || f.guarded !== f.masked);
  /** 伏せると文から消える語。ID ごとに全文を探すと、資格情報の多い図で遅いため、一度だけ集める。 */
  const collect = () => {
    const [before, after] = [hidden.map((h) => h.item.text), hidden.map((h) => h.guarded)];
    const parts = new Set<string>();
    for (const [i, text] of before.entries()) {
      const kept = new Set(partsOf(after[i]!));
      for (const part of partsOf(text)) if (!kept.has(part)) parts.add(part);
    }
    const [beforeWords, afterWords] = [indexWords(before), indexWords(after)];
    const hidesWhole = (word: string): boolean => {
      const kept = textsWith(word, after, afterWords);
      return [...textsWith(word, before, beforeWords)].some((i) => !kept.has(i));
    };
    return { parts, hidesWhole };
  };
  let secrets: ReturnType<typeof collect> | undefined;
  // 値と同じ語を ID や属性名にも書いていると、場所から値が分かる。
  const checked = new Map<string, boolean>();
  const shows = (word: string): boolean => {
    let shown = checked.get(word);
    if (shown === undefined) {
      const { parts, hidesWhole } = (secrets ??= collect());
      shown =
        maskCredentials(word) === word &&
        !hidesWhole(word) &&
        !partsOf(word).some(
          (text) =>
            parts.has(text) &&
            // 「password」のような情報の名前と短い部分は、値と同じでも値を表さない。
            scanNamed({ name: 'password', text }).found,
        );
      checked.set(word, shown);
    }
    return shown;
  };
  const name = (id: string, at?: SourceLocation): string =>
    shows(id)
      ? id
      : `（資格情報と同じ語か形のため、ID は伏せています${at ? `。${position(at)}` : ''}）`;
  const attribute = (path: string[]): string => {
    if (path.includes('facts')) return ' の fact';
    const names = path.filter((key) => !containers.includes(key));
    return names.length
      ? ` の ${names.map((key) => (shows(key) ? key : key.startsWith('meta.') ? 'meta.…' : '…')).join('.')}`
      : '';
  };
  return {
    texts: found.map(({ owner, item, guarded, found: secret }) => {
      const at = position(item.at ?? owner.at);
      const id = owner.id === undefined ? '' : shows(owner.id) ? ` ${owner.id}` : name(owner.id);
      return {
        text: item.text,
        path: item.path,
        place: `${owner.kind}${id}${attribute(item.path)}${at ? `（${at}）` : ''}`,
        secret,
        // 値かもしれない所がある文からは、語を抜き出して見せない。
        masked: guarded,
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
