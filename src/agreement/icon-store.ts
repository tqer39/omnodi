import type { AgreementIconType } from '../core/agreement-icons.js';

/**
 * 画面の入口だけがアイコン（SVG）を登録する。描画処理は SVG を直接読み込まないので、
 * Node で動くテストや CLI の書き出しは SVG の読み込み方を知らなくてよい。
 */
let icons: Partial<Record<AgreementIconType, string>> = {};
export function registerAgreementIcons(map: Partial<Record<AgreementIconType, string>>): void {
  icons = map;
}
let pending: Promise<void> | undefined;
/**
 * Vite の開発サーバーはアイコンを URL で渡すため、読み込んで data URL に置き換える。
 * 書き出しの前に待ち、HTML と SVG に外部の参照を残さない。失敗は覚えず、次に呼んだときに読み直す。
 */
export function agreementIconsReady(): Promise<void> {
  const entries = Object.entries(icons);
  if (entries.every(([, url]) => url.startsWith('data:'))) return Promise.resolve();
  pending ??= Promise.all(
    entries.map(async ([type, url]) => {
      if (url.startsWith('data:')) return [type, url] as const;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`アイコンを読み込めません（${response.status}）：${url}`);
      const text = await response.text();
      return [type, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`] as const;
    }),
  ).then(
    (inlined) => {
      registerAgreementIcons(Object.fromEntries(inlined));
      pending = undefined;
    },
    (cause: unknown) => {
      pending = undefined;
      throw cause;
    },
  );
  return pending;
}
export const agreementIcon = (type: AgreementIconType): string | undefined => icons[type];
