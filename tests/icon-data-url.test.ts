import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  agreementIcon,
  agreementIconsReady,
  registerAgreementIcons,
} from '../src/agreement/icon-store.js';
import { iconDataURL } from '../src/assets/icon-data-url.js';

const url = '/icons/sample.svg';
const svg = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>';
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2]);
const reply = (body: BodyInit, type: string, status = 200) =>
  new Response(body, { status, headers: { 'Content-Type': type } });
const answer = (t: TestContext, ...results: (Response | Error)[]) =>
  t.mock.method(globalThis, 'fetch', async () => {
    const result = results.shift();
    if (!result) throw new Error('想定より多く取得しています。');
    if (result instanceof Error) throw result;
    return result;
  });

test('アイコンは、SVG と PNG を形式に合った data URL にする', async (t) => {
  const declared = `\uFEFF<?xml version="1.0"?>\n<!-- 架空 -->\n<!DOCTYPE svg>\n${svg}`;
  answer(
    t,
    reply(svg, 'image/svg+xml'),
    reply(declared, 'Image/SVG+XML; charset=utf-8'),
    reply(png, 'image/png'),
  );
  assert.equal(
    await iconDataURL(url),
    `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
  );
  assert.match(await iconDataURL(url), /^data:image\/svg\+xml;charset=utf-8,/);
  assert.equal(
    await iconDataURL(url),
    `data:image/png;base64,${Buffer.from(png).toString('base64')}`,
  );
});

for (const [name, response, message] of [
  ['503', () => reply(svg, 'image/svg+xml', 503), /アイコンを読み込めません（503）/],
  ['200 の HTML', () => reply('<!doctype html><svg></svg>', 'text/html'), /画像ではない応答/],
  [
    'SVG と名乗る HTML',
    () => reply('<html><svg></svg></html>', 'image/svg+xml'),
    /画像ではない応答/,
  ],
  ['PNG と名乗る文', () => reply('unavailable', 'image/png'), /画像ではない応答/],
  ['空の応答', () => reply('', 'image/svg+xml'), /画像ではない応答/],
  ['接続の切断', () => new TypeError('Failed to fetch'), /アイコンを読み込めません（通信エラー）/],
] as const)
  test(`アイコンの取得が${name}なら画像にせず、次に呼んだときに取り直す`, async (t) => {
    registerAgreementIcons({ 'aws.kms': url });
    const fetching = answer(t, response(), reply(svg, 'image/svg+xml'));
    await assert.rejects(agreementIconsReady(['aws.kms']), message);
    assert.equal(agreementIcon('aws.kms'), url);
    await agreementIconsReady(['aws.kms']);
    assert.match(agreementIcon('aws.kms')!, /^data:image\/svg\+xml/);
    assert.equal(fetching.mock.callCount(), 2);
  });

test('アイコンの本文の途中で接続が切れても、取り直せる', async (t) => {
  registerAgreementIcons({ 'aws.kms': url });
  const broken = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('<svg'));
      controller.error(new TypeError('terminated'));
    },
  });
  answer(t, reply(broken, 'image/svg+xml'), reply(svg, 'image/svg+xml'));
  await assert.rejects(agreementIconsReady(['aws.kms']), /通信エラー/);
  await agreementIconsReady(['aws.kms']);
  assert.match(agreementIcon('aws.kms')!, /^data:image\/svg\+xml/);
});

test(
  '失敗の応答は本文を待たずに断り、本文が止まっていても取り直せる',
  { timeout: 5000 },
  async (t) => {
    registerAgreementIcons({ 'aws.kms': url });
    answer(t, reply(new ReadableStream(), 'image/svg+xml', 503), reply(svg, 'image/svg+xml'));
    await assert.rejects(agreementIconsReady(['aws.kms']), /（503）/);
    await agreementIconsReady(['aws.kms']);
    assert.match(agreementIcon('aws.kms')!, /^data:image\/svg\+xml/);
  },
);

test('コメントが続く画像でない応答も、すぐに断る', async (t) => {
  answer(t, reply('<!--x-->'.repeat(30) + '<html>', 'image/svg+xml'));
  const start = performance.now();
  await assert.rejects(iconDataURL(url), /画像ではない応答/);
  assert.ok(performance.now() - start < 500);
});
