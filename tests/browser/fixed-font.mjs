import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * CLI を `node --import ./tests/browser/fixed-font.mjs dist/cli.js svg …` で動かすときに読み込む。
 * 製品のコードは変えず、CLI が開くブラウザーの字体だけを検査用のものに差し替える。
 * 字体の名前は製品の CSS の 1 番目と同じにするので、書き出す SVG の font-family も変わらない。
 */
const family = 'Hiragino Kaku Gothic ProN';
const font = readFileSync(
  new URL('../fixtures/agreement-svg/fixed.woff', import.meta.url),
).toString('base64');
// バイト列から作る FontFace はその場で使えるので、図を描く前の script で足せば最初の描画から効く。
const script = `<script>{
  const bytes = Uint8Array.from(atob('${font}'), (c) => c.charCodeAt(0));
  document.fonts.add(new FontFace('${family}', bytes, { weight: '100 900' }));
}</script>`;

const launch = chromium.launch.bind(chromium);
chromium.launch = async (options) => {
  // Linux の既定では字面の補正で文字の幅が丸められ、ほかの環境と変わる。
  const browser = await launch({ ...options, args: ['--font-render-hinting=none'] });
  const newPage = browser.newPage.bind(browser);
  browser.newPage = async (pageOptions) => {
    const page = await newPage(pageOptions);
    const setContent = page.setContent.bind(page);
    page.setContent = async (html, contentOptions) => {
      if (!html.includes('<head>')) throw new Error('字体を差し込む <head> がありません');
      await setContent(
        html.replace('<head>', () => `<head>${script}`),
        contentOptions,
      );
      const ready = await page.evaluate(
        (name) =>
          [...document.fonts].some((f) => f.family.includes(name) && f.status === 'loaded') &&
          globalThis
            .getComputedStyle(document.querySelector('#agreement-root svg text'))
            .fontFamily.includes(name),
        family,
      );
      if (!ready) throw new Error('検査用の字体を読み込めませんでした');
    };
    return page;
  };
  return browser;
};
