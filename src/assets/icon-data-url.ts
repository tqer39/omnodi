const maxBytes = 256 * 1024;
const timeoutMs = 10_000;
const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const svgNamespace = 'http://www.w3.org/2000/svg';
/** 同梱のアイコンに要る、描くだけの要素。script・foreignObject・image・a・動きは入れない。 */
const drawingElements = new Set(
  (
    'svg g defs symbol use title desc style path rect circle ellipse line polyline polygon ' +
    'linearGradient radialGradient stop clipPath mask marker pattern'
  ).split(' '),
);
/** CSS から外を読む書き方。検査をすり抜けるエスケープも断る。 */
const unsafeCSS = /[@\\]|url\(\s*(?!\s|["']?#)|(?:image-set|image|src)\(/i;

class IconError extends Error {}
const broken = () => new IconError('壊れた画像');

function checkSVG(text: string): void {
  // 実体の展開と外部の DTD を避けるため、解析の前に断る。
  if (/<!DOCTYPE/i.test(text)) throw new IconError('使えない内容を含む画像');
  const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = parsed.documentElement;
  if (
    root.localName !== 'svg' ||
    root.namespaceURI !== svgNamespace ||
    parsed.querySelector('parsererror')
  )
    throw broken();
  const safe =
    [root, ...root.querySelectorAll('*')].every(
      (element) =>
        element.namespaceURI === svgNamespace &&
        drawingElements.has(element.localName) &&
        !(element.localName === 'style' && unsafeCSS.test(element.textContent)) &&
        [...element.attributes].every(
          ({ name, localName, value }) =>
            !/^on/i.test(localName) &&
            name !== 'xml:base' &&
            (localName !== 'href' || value.trim().startsWith('#')) &&
            !unsafeCSS.test(value),
        ),
    ) && !parsed.createTreeWalker(parsed, NodeFilter.SHOW_PROCESSING_INSTRUCTION).nextNode();
  if (!safe) throw new IconError('使えない内容を含む画像');
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

/** ブラウザーは途中で切れた PNG も読み込めたとみなすため、終わりまで揃っているかを自分で確かめる。 */
function checkPNG(bytes: Uint8Array<ArrayBuffer>): void {
  if (!pngSignature.every((byte, i) => bytes[i] === byte)) throw broken();
  const view = new DataView(bytes.buffer);
  let offset = pngSignature.length;
  for (let type = ''; type !== 'IEND';) {
    // 1 つの区切りは、長さ 4・種類 4・中身・CRC 4 バイト。
    if (offset + 12 > bytes.length) throw broken();
    const end = offset + 8 + view.getUint32(offset);
    if (end + 4 > bytes.length) throw broken();
    if (crc32(bytes.subarray(offset + 4, end)) !== view.getUint32(end)) throw broken();
    type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    offset = end + 4;
  }
}

async function readBody(response: Response): Promise<Uint8Array<ArrayBuffer>> {
  const reader = response.body?.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const part = await reader?.read();
    if (!part || part.done) break;
    size += part.value.length;
    if (size > maxBytes) throw new IconError('大きすぎる応答');
    chunks.push(part.value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

async function load(url: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(url, { signal });
  // 見出しで断れる応答は本文を読まない。本文が止まると、取り直しもできなくなる。
  if (!response.ok) throw new IconError(String(response.status));
  const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'image/svg+xml' && type !== 'image/png') throw new IconError('画像ではない応答');
  const bytes = await readBody(response);
  let data: string;
  if (type === 'image/png') {
    checkPNG(bytes);
    data = `data:image/png;base64,${btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))}`;
  } else {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw broken();
    }
    checkSVG(text);
    data = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
  }
  const image = new Image();
  image.src = data;
  await image.decode().catch(() => {
    throw broken();
  });
  return data;
}

/**
 * Vite の開発サーバーが URL で渡すアイコンを、書き出しに埋め込む data URL にする。
 * 開発サーバーはないファイルにも 200 で HTML を返すことがあるため、成否に加えて形式と中身も確かめる。
 * 書き出した図に実行できるコードや外部への参照を残さないよう、描くだけの SVG でなければ断る。
 */
export async function iconDataURL(url: string): Promise<string> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // 画像の読み込み（decode）は中断できないので、取得の中断とは別に、待つこと自体を期限で終える。
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new IconError('時間切れ')), timeoutMs);
  });
  try {
    return await Promise.race([load(url, controller.signal), deadline]);
  } catch (cause) {
    const reason = cause instanceof IconError ? cause.message : '通信エラー';
    throw new Error(`アイコンを読み込めません（${reason}）：${url}`, { cause });
  } finally {
    clearTimeout(timer);
    // 断った応答や打ち切った応答の残りを受け取り続けない。
    controller.abort();
  }
}
