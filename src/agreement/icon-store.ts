import type { AgreementIconType } from '../core/agreement-icons.js';

/**
 * 画面の入口だけがアイコン（SVG）を登録する。描画処理は SVG を直接読み込まないので、
 * Node で動くテストや CLI の書き出しは SVG の読み込み方を知らなくてよい。
 */
let icons: Partial<Record<AgreementIconType, string>> = {};
export function registerAgreementIcons(map: Partial<Record<AgreementIconType, string>>): void {
  icons = map;
}
const loading = new Map<AgreementIconType, Promise<void>>();
async function inline(type: AgreementIconType, url: string): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`アイコンを読み込めません（${response.status}）：${url}`);
  const text = await response.text();
  icons = { ...icons, [type]: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}` };
}
/**
 * Vite の開発サーバーはアイコンを URL で渡すため、読み込んで data URL に置き換える。
 * 書き出しの前に、その図で使う種類だけを待つ。使わないアイコンの失敗で書き出しを止めない。
 * 失敗は覚えず、次に呼んだときに読み直す。
 */
export function agreementIconsReady(types: readonly AgreementIconType[]): Promise<void> {
  return Promise.all(
    types.map((type) => {
      const url = icons[type];
      if (!url || url.startsWith('data:')) return undefined;
      let task = loading.get(type);
      if (!task) {
        task = inline(type, url).finally(() => loading.delete(type));
        loading.set(type, task);
      }
      return task;
    }),
  ).then(() => undefined);
}
export const agreementIcon = (type: AgreementIconType): string | undefined => icons[type];
