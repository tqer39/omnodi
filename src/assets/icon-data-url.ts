// コメントの終わりを 1 通りに決め、コメントが続く応答でも判定を遅くしない。
const svgRoot =
  /^\s*(?:<\?xml[^>]*>\s*)?(?:(?:<!--(?:(?!-->)[\s\S])*-->|<!DOCTYPE[^>]*>)\s*)*<svg[\s>]/i;
const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Vite の開発サーバーが URL で渡すアイコンを、書き出しに埋め込む data URL にする。
 * 開発サーバーはないファイルにも 200 で HTML を返すことがあるため、成否に加えて形式と中身も確かめる。
 */
export async function iconDataURL(url: string): Promise<string> {
  const failure = (reason: string | number, cause?: unknown) =>
    new Error(`アイコンを読み込めません（${reason}）：${url}`, { cause });
  const disconnected = (cause: unknown): never => {
    throw failure('通信エラー', cause);
  };
  const response = await fetch(url).catch(disconnected);
  // 失敗の応答は本文を待たない。本文が止まると、取り直しもできなくなる。
  if (!response.ok) throw failure(response.status);
  const bytes = new Uint8Array(await response.arrayBuffer().catch(disconnected));
  const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (type === 'image/svg+xml') {
    const text = new TextDecoder().decode(bytes);
    if (svgRoot.test(text)) return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
  }
  if (type === 'image/png' && pngSignature.every((byte, i) => bytes[i] === byte))
    return `data:image/png;base64,${btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))}`;
  throw failure('画像ではない応答');
}
