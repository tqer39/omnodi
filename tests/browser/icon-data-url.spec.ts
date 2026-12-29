import { test as base, expect, type Page } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const app = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;
// 画面の先読みと混ざらないよう、画面を動かさずにモジュールだけを読み込む。
const blank = `${app}/src/assets/manifest.json`;
const wrap = (inner: string, attributes = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="8" height="8" ${attributes}>${inner}</svg>`;
const good = wrap('<circle r="4"/>');
const png = readFileSync('src/assets/gcp-cloud.png');
type Reply = (response: ServerResponse) => void;
const send =
  (body: string | Buffer, type = 'image/svg+xml', status = 200): Reply =>
  (response) => {
    response.writeHead(status, { 'Content-Type': type });
    response.end(body);
  };
/** 見出しと途中までの本文を送り、閉じない。 */
const hang =
  (type: string, status = 200): Reply =>
  (response) => {
    response.writeHead(status, { 'Content-Type': type });
    response.write('<svg');
  };

/** 並べた順に応答する、架空のアイコンの置き場。 */
const test = base.extend<{ icons: { url: string; replies: Reply[]; count: () => number } }>({
  icons: async ({ page }, use) => {
    const replies: Reply[] = [];
    let requests = 0;
    const server = createServer((_, response) => {
      requests++;
      response.setHeader('Access-Control-Allow-Origin', '*');
      const reply = replies.shift();
      if (reply) reply(response);
      else response.destroy();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    await page.goto(blank);
    await use({
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/sample.svg`,
      replies,
      count: () => requests,
    });
    server.closeAllConnections();
    server.close();
  },
});
/** 画面と同じモジュールで data URL にする。断ったときは知らせの文を返す。 */
const convert = (page: Page, url: string): Promise<string> =>
  page.evaluate(async (target) => {
    const path = '/src/assets/icon-data-url.ts';
    const { iconDataURL } = await import(path);
    return iconDataURL(target).catch((cause: Error) => cause.message);
  }, url);
/** 合意用の画面の取得。URL のままなら、失敗を成功として覚えていない。 */
const ready = (page: Page, url?: string): Promise<{ error: string; icon: string }> =>
  page.evaluate(async (target) => {
    const path = '/src/agreement/icon-store.ts';
    const store = await import(path);
    if (target) store.registerAgreementIcons({ 'aws.kms': target });
    const error = await store.agreementIconsReady(['aws.kms']).then(
      () => '',
      (cause: Error) => cause.message,
    );
    return { error, icon: store.agreementIcon('aws.kms') };
  }, url);

test('同梱のアイコンは、すべて画像として埋め込める', async ({ page }) => {
  await page.goto(blank);
  const files = readdirSync('src/assets', { recursive: true, encoding: 'utf8' }).filter((name) =>
    /\.(?:svg|png)$/.test(name),
  );
  expect(files.length).toBeGreaterThan(100);
  const rejected = await page.evaluate(async (names) => {
    const path = '/src/assets/icon-data-url.ts';
    const { iconDataURL } = await import(path);
    const errors: string[] = [];
    for (const name of names)
      await iconDataURL(`/src/assets/${name}`).catch((e: Error) => errors.push(e.message));
    return errors;
  }, files);
  expect(rejected).toEqual([]);
});

test('SVG と PNG は、中身を変えずに形式に合った data URL にする', async ({ page, icons }) => {
  const rich = `\uFEFF<?xml version="1.0"?><!-- 架空 -->${wrap(
    '<defs><style>.a{fill:url(#g)}</style><linearGradient id="g"><stop offset="0"/></linearGradient><path id="p" d="M0 0h8v8z"/></defs><use xlink:href="#p" class="a"/><rect width="1" height="1" fill="url( \'#g\' )"/>',
  )}`;
  icons.replies.push(
    send(good, 'Image/SVG+XML; charset=utf-8'),
    send(rich),
    send(png, 'image/png'),
  );
  const svg = 'data:image/svg+xml;charset=utf-8,';
  expect(await convert(page, icons.url)).toBe(svg + encodeURIComponent(good));
  expect(await convert(page, icons.url)).toBe(svg + encodeURIComponent(rich.slice(1)));
  expect(await convert(page, icons.url)).toBe(`data:image/png;base64,${png.toString('base64')}`);
});

const cut = Buffer.from(png);
cut.fill(0, 200, 400);
for (const [name, reply, reason] of [
  ['503', send(good, 'image/svg+xml', 503), '503'],
  ['200 の HTML', send('<!doctype html><svg></svg>', 'text/html'), '画像ではない応答'],
  ['空の SVG', send(''), '壊れた画像'],
  ['SVG と名乗る HTML', send('<html><svg></svg></html>'), '壊れた画像'],
  ['途中で終わる SVG のタグ', send('<svg unavailable'), '壊れた画像'],
  ['閉じていない SVG', send(good.replace('</svg>', '')), '壊れた画像'],
  ['名前空間のない SVG', send('<svg><circle r="4"/></svg>'), '壊れた画像'],
  ['UTF-8 でない SVG', send(Buffer.from([...Buffer.from(good), 0xff])), '壊れた画像'],
  ['PNG と名乗る文', send('unavailable', 'image/png'), '壊れた画像'],
  ['署名だけの PNG', send(png.subarray(0, 8), 'image/png'), '壊れた画像'],
  ['途中で切れた PNG', send(png.subarray(0, 4000), 'image/png'), '壊れた画像'],
  ['終わりのない PNG', send(png.subarray(0, -12), 'image/png'), '壊れた画像'],
  ['中身の壊れた PNG', send(cut, 'image/png'), '壊れた画像'],
  ['大きすぎる SVG', send(wrap(`<!--${'x'.repeat(300_000)}-->`)), '大きすぎる応答'],
  [
    '本文の途中の切断',
    ((r) => {
      hang('image/svg+xml')(r);
      setTimeout(() => r.destroy(), 50);
    }) as Reply,
    '通信エラー',
  ],
  // 見出しだけで断れるものは、本文が閉じなくても待たない。
  ['本文を閉じない HTML', hang('text/html'), '画像ではない応答'],
  ['本文を閉じない 503', hang('image/svg+xml', 503), '503'],
] as const)
  test(`合意用の画面は、${name}を断って覚えず、次に取り直す`, async ({ page, icons }) => {
    icons.replies.push(reply, send(good));
    const failed = await ready(page, icons.url);
    expect(failed.error).toContain(`アイコンを読み込めません（${reason}）`);
    expect(failed.icon).toBe(icons.url);
    expect(await ready(page)).toEqual({
      error: '',
      icon: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(good)}`,
    });
    expect(icons.count()).toBe(2);
  });

test('合意用の画面は、接続の切断を断って覚えず、次に取り直す', async ({ page, icons }) => {
  // Firefox と WebKit は切断されると自分で取り直すので、応答を足すまで切断し続ける。
  const failed = await ready(page, icons.url);
  expect(failed.error).toContain('アイコンを読み込めません（通信エラー）');
  expect(failed.icon).toBe(icons.url);
  icons.replies.push(send(good));
  expect((await ready(page)).icon).toMatch(/^data:image\/svg\+xml/);
});

for (const [name, reply] of [
  ['本文', hang('image/svg+xml')],
  ['見出し', () => undefined],
] as const)
  test(`${name}が届かないアイコンは時間で打ち切り、次に取り直す`, async ({ page, icons }) => {
    await page.clock.install();
    icons.replies.push(reply, send(good));
    const waiting = ready(page, icons.url);
    await expect.poll(icons.count).toBe(1);
    await page.clock.runFor(10_000);
    expect((await waiting).error).toContain('アイコンを読み込めません（時間切れ）');
    expect((await ready(page)).icon).toMatch(/^data:image\/svg\+xml/);
    expect(icons.count()).toBe(2);
  });

test('画像の読み込みが終わらなくても時間で打ち切り、次に取り直す', async ({ page, icons }) => {
  await page.clock.install();
  icons.replies.push(send(good), send(good));
  await page.evaluate(() => {
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = () => {
      HTMLImageElement.prototype.decode = decode;
      document.title = 'decoding';
      return new Promise(() => undefined);
    };
  });
  const waiting = ready(page, icons.url);
  await expect(page).toHaveTitle('decoding');
  await page.clock.runFor(10_000);
  const failed = await waiting;
  expect(failed.error).toContain('アイコンを読み込めません（時間切れ）');
  expect(failed.icon).toBe(icons.url);
  expect((await ready(page)).icon).toMatch(/^data:image\/svg\+xml/);
  expect(icons.count()).toBe(2);
});

const outside = 'https://icons.example.com/sample';
for (const [name, svg] of [
  ['text', wrap('<text>x</text>')],
  ['filter', wrap('<filter id="f"/>')],
  ['埋め込みの image', wrap(`<image href="data:image/png;base64,${png.toString('base64')}"/>`)],
  ['script', wrap('<script>globalThis.sample = 1</script>')],
  ['イベント属性', wrap('<circle r="4" onclick="sample()"/>')],
  ['ルートのイベント属性', wrap('', 'onload="sample()"')],
  [
    'foreignObject',
    wrap('<foreignObject><p xmlns="http://www.w3.org/1999/xhtml"/></foreignObject>'),
  ],
  ['SVG でない要素', wrap('<p xmlns="http://www.w3.org/1999/xhtml">x</p>')],
  ['外部の image', wrap(`<image href="${outside}.png"/>`)],
  ['外部の use', wrap(`<use href="${outside}.svg#a"/>`)],
  ['外部の xlink:href', wrap(`<use xlink:href="${outside}.svg#a"/>`)],
  [
    '別の接頭辞の xlink:href',
    wrap(`<use xmlns:x="http://www.w3.org/1999/xlink" x:href="//icons.example.com/a#a"/>`),
  ],
  ['javascript: のリンク', wrap('<a href="javascript:sample()"><circle r="4"/></a>')],
  ['属性を書き換える動き', wrap('<use href="#a"><set attributeName="href" to="sample"/></use>')],
  ['外部の url()', wrap(`<rect fill="url(${outside}.svg#g)"/>`)],
  ['引用符と空白つきの url()', wrap(`<rect style="fill:URL(  '${outside}.svg#g')"/>`)],
  ['CSS のエスケープ', wrap(`<style>rect{fill:\\75rl(${outside})}</style>`)],
  ['CSS の @import', wrap(`<style>@import "${outside}.css";</style>`)],
  ['CSS の image-set', wrap(`<style>rect{mask:image-set("${outside}.png" 1x)}</style>`)],
  ['xml:base', wrap('<use href="#a"/>', `xml:base="${outside}"`)],
  ['xml-stylesheet', `<?xml-stylesheet href="${outside}.css"?>${good}`],
  ['DOCTYPE', `<!DOCTYPE svg SYSTEM "${outside}.dtd">${good}`],
  ['実体の宣言', `<!DOCTYPE svg [<!ENTITY a "x">]>${wrap('<title>&a;</title>')}`],
] as const)
  test(`描くだけの要素と属性でない SVG を断る（${name}）`, async ({ page, icons }) => {
    icons.replies.push(send(svg));
    expect(await convert(page, icons.url)).toContain(
      'アイコンを読み込めません（使えない内容を含む画像）',
    );
  });
