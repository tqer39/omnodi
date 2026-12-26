import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';

const viewers = [
  ['開発画面', `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}/viewer.html`],
  ['HTML', 'file://' + resolve('artifacts/saas.html')],
] as const;
// ルーペの間は図が 2 つあり、本体が先にある。
const transform = (page: Page) =>
  page
    .locator('.react-flow__viewport')
    .first()
    .evaluate((element) => (element as HTMLElement).style.transform);
const recordPressedNode = (page: Page) =>
  page.addInitScript(() =>
    window.addEventListener(
      'pointerdown',
      (event) => {
        const node = (event.target as Element).closest<HTMLElement>('.react-flow__node');
        (window as unknown as { pressedNode?: string }).pressedNode = node?.dataset.id;
      },
      true,
    ),
  );
/** 最後に押した所にあった部品の ID。 */
const pressedNode = (page: Page) =>
  page.evaluate(() => (window as unknown as { pressedNode?: string }).pressedNode);
/** 10 コマ続けて同じ位置になった図の位置。 */
const settled = (page: Page) =>
  page
    .locator('.react-flow__viewport')
    .first()
    .evaluate(
      (element) =>
        new Promise<string>((done) => {
          let last = '';
          let still = 0;
          const check = () => {
            const now = (element as HTMLElement).style.transform;
            still = now === last ? still + 1 : 0;
            last = now;
            if (still >= 10) done(now);
            else requestAnimationFrame(check);
          };
          check();
        }),
    );
/** 複数の指の操作を送る。touchEnd に渡すのは、離す指。 */
async function touches(page: Page) {
  const session = await page.context().newCDPSession(page);
  return (type: 'touchStart' | 'touchEnd', touchPoints: { x: number; y: number; id: number }[]) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints });
}
/** 図を大きく動かしてから差し替え、部品が出た瞬間か、図が動き出した瞬間に `press` を呼ぶ。 */
async function replace(
  page: Page,
  run: number,
  moment: '出た直後' | '移動中',
  press: (at: { x: number; y: number }) => Promise<void>,
) {
  const pane = (await page.locator('.react-flow__pane').first().boundingBox())!;
  await settled(page);
  // 差し替えた部品が、動き出す前から画面の中に見える向きへ寄せる。
  await page.mouse.move(pane.x + 30, pane.y + pane.height - 160);
  await page.mouse.down();
  await page.mouse.move(pane.x + 280, pane.y + pane.height - 220, { steps: 4 });
  await page.mouse.up();
  // 同じ形の図へ差し替えるので、前の部品の上に置いておけば、出た瞬間にそのまま押せる。
  const before = await page
    .locator('.react-flow__node[data-id="api"] .resource-label')
    .first()
    .boundingBox({ timeout: 1_000 })
    .catch(() => null);
  if (before) await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.evaluate(
    ({ run, moment }) => {
      const viewport = document.querySelector<HTMLElement>('.react-flow__viewport')!;
      const start = viewport.style.transform;
      (window as unknown as { pressAt: unknown }).pressAt = new Promise((done) => {
        const check = () => {
          const label = document.querySelector('.react-flow__node[data-id="api"] .resource-label');
          if (
            !label?.textContent?.includes(`選択対象${run}`) ||
            (moment === '移動中' && viewport.style.transform === start)
          )
            return;
          observer.disconnect();
          const box = label.getBoundingClientRect();
          done({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
        };
        const observer = new MutationObserver(check);
        observer.observe(document.body, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
        });
      });
    },
    { run, moment },
  );
  // 読み込みの完了を待つと、自動の移動が始まる前に押せない。
  const upload = page.locator('input[type=file]').setInputFiles({
    name: 'selection.infra',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      `diagram "選択${run}" {\n external.service api "選択対象${run}"\n external.service other "別のサービス"\n api -> other\n}`,
    ),
  });
  const at = await page.evaluate(
    () => (window as unknown as { pressAt: Promise<{ x: number; y: number }> }).pressAt,
  );
  await press(at);
  await upload;
}

for (const [name, url] of viewers) {
  for (const moment of ['出た直後', '移動中'] as const)
    test(`自動の全体表示と重なっても、押した部品を選び、離した後も動かさない（${moment}・${name}）`, async ({
      page,
    }) => {
      test.setTimeout(60_000);
      await recordPressedNode(page);
      await page.goto(url);
      await expect(page.locator('.react-flow__node').first()).toBeVisible();
      // 動き出しと押す操作の前後は毎回変わるので、くり返して確かめる。動いている部品は、位置を測ってから押すまでに
      // 外れることがあるので、部品の上で押せた回を数える。
      let hits = 0;
      for (let run = 0; hits < 6; run++) {
        expect(run, '部品の上で押せた回が少なすぎる').toBeLessThan(18);
        await replace(page, run, moment, async (at) => {
          if (moment === '移動中') await page.mouse.move(at.x, at.y);
          await page.mouse.down();
        });
        if ((await pressedNode(page)) !== 'api') {
          await page.mouse.up();
          continue;
        }
        hits++;
        const pressed = await transform(page);
        await page.waitForTimeout(150);
        expect(await transform(page), `${run} 回目：押している間は図を動かさない`).toBe(pressed);
        await page.mouse.up();
        await expect(page.locator('.detail-panel > h2')).toHaveText(`選択対象${run}`);
        // 続けて同じ所を押せるように、離した後も動かさない。
        expect(await settled(page), `${run} 回目`).toBe(pressed);
      }
    });

  for (const [action, holds, gap] of [
    ['二度押し', 150, 150],
    ['ゆっくりした二度押し', 150, 700],
    ['ダブルクリック', 80, 250],
  ] as const)
    test(`自動の全体表示と重なっても、${action}で選択を失わない（${name}）`, async ({ page }) => {
      test.setTimeout(60_000);
      await recordPressedNode(page);
      await page.goto(url);
      await expect(page.locator('.react-flow__node').first()).toBeVisible();
      let hits = 0;
      for (let run = 0; hits < 5; run++) {
        expect(run, '部品の上で押せた回が少なすぎる').toBeLessThan(15);
        await replace(page, run, '出た直後', () => page.mouse.down());
        const hit = (await pressedNode(page)) === 'api';
        await page.waitForTimeout(holds);
        await page.mouse.up();
        if (!hit) continue;
        hits++;
        await expect(page.locator('.detail-panel > h2')).toHaveText(`選択対象${run}`);
        await page.waitForTimeout(gap);
        const clickCount = action === 'ダブルクリック' ? 2 : 1;
        await page.mouse.down({ clickCount });
        await page.waitForTimeout(holds);
        await page.mouse.up({ clickCount });
        expect(await pressedNode(page), `${run} 回目：二度目も同じ部品を押す`).toBe('api');
        await settled(page);
        await expect(page.locator('.detail-panel > h2')).toHaveText(`選択対象${run}`);
      }
    });

  test(`自動の全体表示と重なって背景を押したら、離した後に全体を表示する（${name}）`, async ({
    page,
  }) => {
    await page.goto(url);
    await expect(page.locator('.react-flow__node').first()).toBeVisible();
    for (let run = 0; run < 4; run++) {
      const pane = (await page.locator('.react-flow__pane').first().boundingBox())!;
      await replace(page, run, '出た直後', async () => {
        await page.mouse.move(pane.x + 30, pane.y + pane.height - 160);
        await page.mouse.down();
      });
      await page.waitForTimeout(150);
      const pressed = await transform(page);
      await page.mouse.up();
      expect(await settled(page), `${run} 回目`).not.toBe(pressed);
      const nodes = page.locator('.react-flow__node');
      await expect(nodes).toHaveCount(2);
      const area = (await page.locator('.react-flow').boundingBox())!;
      for (const node of await nodes.all()) {
        const box = (await node.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(area.x);
        expect(box.x + box.width).toBeLessThanOrEqual(area.x + area.width);
      }
    }
  });

  for (const [order, lifted, kept] of [
    ['先に押した指から', 0, 1],
    ['後に押した指から', 1, 0],
  ] as const)
    test(`背景を 2 本の指で押し、${order}離しても、最後の指を離すまで全体表示を続けない（${name}）`, async ({
      page,
    }) => {
      await page.goto(url);
      await expect(page.locator('.react-flow__node').first()).toBeVisible();
      const send = await touches(page);
      for (let run = 0; run < 3; run++) {
        const pane = (await page.locator('.react-flow__pane').first().boundingBox())!;
        const y = pane.y + pane.height - 160;
        const fingers = [
          { x: pane.x + 30, y, id: 1 },
          { x: pane.x + 90, y, id: 2 },
        ] as const;
        await replace(page, run, '出た直後', async () => {
          await send('touchStart', [fingers[0]]);
        });
        await page.waitForTimeout(150);
        const held = await transform(page);
        await send('touchStart', [...fingers]);
        await send('touchEnd', [fingers[lifted]]);
        expect(await settled(page), `${run} 回目：1 本を押している間`).toBe(held);
        await send('touchEnd', [fingers[kept]]);
        expect(await settled(page), `${run} 回目：すべて離した後`).not.toBe(held);
      }
    });

  test(`背景を押している間に別の指で拡大ボタンに触れたら、離した後に全体表示を続けない（${name}）`, async ({
    page,
  }) => {
    await page.goto(url);
    await expect(page.locator('.react-flow__node').first()).toBeVisible();
    const send = await touches(page);
    for (let run = 0; run < 3; run++) {
      const pane = (await page.locator('.react-flow__pane').first().boundingBox())!;
      const button = (await page.locator('.react-flow__controls-zoomin').boundingBox())!;
      const held = { x: pane.x + 30, y: pane.y + pane.height - 160, id: 1 };
      const other = { x: button.x + button.width / 2, y: button.y + button.height / 2, id: 2 };
      await replace(page, run, '出た直後', async () => {
        await send('touchStart', [held]);
      });
      await page.waitForTimeout(150);
      const before = await transform(page);
      await send('touchStart', [held, other]);
      await send('touchEnd', [other]);
      await send('touchEnd', [held]);
      // 2 本目の指ではクリックにならず、図は動かない。位置の変化では、ボタンに触れたことを見分けられない。
      expect(await settled(page), `${run} 回目`).toBe(before);
    }
  });

  test(`背景を押している間にホイールを回したら、離した後に全体表示を続けない（${name}）`, async ({
    page,
  }) => {
    await page.goto(url);
    await expect(page.locator('.react-flow__node').first()).toBeVisible();
    // ルーペの間は縦のホイールで図が動かないので、位置の変化では操作を見分けられない。
    await page.getByRole('button', { name: 'ルーペ', exact: true }).click();
    for (let run = 0; run < 3; run++) {
      const pane = (await page.locator('.react-flow__pane').first().boundingBox())!;
      await replace(page, run, '出た直後', async () => {
        await page.mouse.move(pane.x + 30, pane.y + pane.height - 160);
        await page.mouse.down();
      });
      await page.waitForTimeout(150);
      const held = await transform(page);
      await page.mouse.wheel(0, 100);
      await page.waitForTimeout(100);
      await page.mouse.up();
      expect(await settled(page), `${run} 回目`).toBe(held);
    }
  });

  test(`フォーカスした部品を Enter と Space で選ぶ（${name}）`, async ({ page }) => {
    await page.goto(url);
    await expect(page.locator('.react-flow__node').first()).toBeVisible();
    await replace(page, 0, '出た直後', async () => {});
    await settled(page);
    for (const [key, id, label] of [
      ['Enter', 'api', '選択対象0'],
      ['Space', 'other', '別のサービス'],
    ] as const) {
      await page.locator(`.react-flow__node[data-id="${id}"]`).press(key);
      await expect(page.locator('.detail-panel > h2')).toHaveText(label);
    }
  });

  test(`自動の全体表示と重なって図を動かしたら、動かした位置を保つ（${name}）`, async ({
    page,
  }) => {
    await page.goto(url);
    await expect(page.locator('.react-flow__node').first()).toBeVisible();
    for (let run = 0; run < 4; run++) {
      const pane = (await page.locator('.react-flow__pane').first().boundingBox())!;
      await replace(page, run, '出た直後', async () => {
        await page.mouse.move(pane.x + 30, pane.y + pane.height - 160);
        await page.mouse.down();
      });
      await page.mouse.move(pane.x + 90, pane.y + pane.height - 200, { steps: 4 });
      const dragged = await transform(page);
      await page.mouse.up();
      expect(await settled(page), `${run} 回目`).toBe(dragged);
    }
  });
}
