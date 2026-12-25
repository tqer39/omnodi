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
  /** 合意用の図が、この書き出しでは表示されない。 */
  | 'share.agreement-hidden';

export interface ShareNotice {
  code: ShareNoticeCode;
  text: string;
  /** 見出しの下に並べる中身。 */
  lines?: string[];
  /** 図の文から見つけた語。 */
  terms?: string[];
}

export const shareNoticeLines = (notices: ShareNotice[]): string[] =>
  notices.flatMap(({ text, lines = [] }) => [text, ...lines.map((line) => `- ${line}`)]);
