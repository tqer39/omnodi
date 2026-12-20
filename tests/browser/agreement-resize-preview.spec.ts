import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const settled = async (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
const base = `http://127.0.0.1:${process.env.INFRA_TEST_PORT ?? '5188'}`;
async function open(page: Page, source: string, surface: string, info: TestInfo) {
  if (surface === '本体') {
    await page.goto(`${base}/flow-editor.html`);
    await page.locator('#open').setInputFiles({
      name: 'fictional.infra',
      mimeType: 'text/plain',
      buffer: Buffer.from(source),
    });
  } else {
    const input = info.outputPath('fictional.infra'),
      output = info.outputPath('shared.html');
    writeFileSync(input, source);
    execFileSync(process.execPath, [
      'dist/cli.js',
      'html',
      input,
      '--style',
      'agreement',
      '--out',
      output,
    ]);
    await page.goto(pathToFileURL(output).href);
  }
}
for (const surface of ['本体', '共有 HTML']) {
  test(`広幅の一覧の高さ制限は400pxで解除し、再び広げても末尾を確認できる（${surface}）`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await open(page, readFileSync('examples/agreement-order.infra', 'utf8'), surface, info);
    await page.locator('.step-list li').first().focus();
    await page.keyboard.press('End');
    expect(
      await page.locator('.step-panel').evaluate((el) => getComputedStyle(el).maxHeight),
    ).not.toBe('none');
    await page.setViewportSize({ width: 400, height: 900 });
    await expect
      .poll(() => page.locator('.step-panel').evaluate((el) => getComputedStyle(el).maxHeight))
      .toBe('none');
    const full = await page
      .locator('.step-panel')
      .evaluate((el) => ({ height: el.clientHeight, content: el.scrollHeight }));
    expect(full.height).toBeGreaterThanOrEqual(full.content);
    for (const width of [400, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      await page.locator('.step-list li').first().focus();
      await page.keyboard.press('End');
      await expect
        .poll(() =>
          page
            .locator('.step-list li')
            .last()
            .evaluate(
              (el) =>
                el.getBoundingClientRect().bottom <=
                document.querySelector('.playback-panel')!.getBoundingClientRect().top,
            ),
        )
        .toBe(true);
      await expect(page.locator('#progress')).toHaveText('0 / 5');
    }
  });
  test(`同じ区分内のリサイズでもシーケンスの現在行へ追従する（${surface}）`, async ({
    page,
  }, info) => {
    const source = `diagram "架空の順番" { agreement {
      component a "利用者" role="利用者"
      component b "受付" role="受付"
      component c "確認" role="確認"
      component d "記録" role="記録"
      component e "通知" role="通知"
      flow order "順番" { chapter first "受付" components=[a,b,c,d,e] {
        step one a -> b perspective=process action="依頼する" description="依頼します。" intent=allow
        step two b -> c perspective=process action="確かめる" description="確かめます。" intent=allow
        step three c -> d perspective=process action="記録する" description="記録します。" intent=allow
        step four d -> e perspective=process action="知らせる" description="知らせます。" intent=allow
        step five e -> e perspective=process action="結果を確認する" description="結果を確認します。" intent=allow
      }}
    }}`;
    await page.setViewportSize({ width: 900, height: 900 });
    await open(page, source, surface, info);
    await page.locator('.step-list li').last().click();
    await page.mouse.move(0, 0);
    await page.locator('.canvas').focus();
    await expect(page.locator('.sequence-message.active')).toHaveAttribute('data-step', 'five');
    for (const width of [720, 600, 900]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      await expect
        .poll(() =>
          page.locator('.sequence-scroll').evaluate((panel) => {
            const row = panel.querySelector('.sequence-message.active');
            if (!row) return false;
            const a = row.getBoundingClientRect(),
              b = panel.getBoundingClientRect();
            return (
              a.left >= b.left - 1 &&
              a.right <= b.right + 1 &&
              a.top >= b.top - 1 &&
              a.bottom <= b.bottom + 1
            );
          }),
        )
        .toBe(true);
      await expect(page.locator('#progress')).toHaveText('5 / 5');
    }
  });
  for (const width of [1280, 400]) {
    test(`仮の確認表示は現在の確定線を変えず、未描画の線にも仮を付ける（${surface}、${width}px）`, async ({
      page,
    }, info) => {
      const source = `diagram "架空の受付" { agreement {
        component visitor "利用者" role="利用者"
        component desk "受付" role="窓口"
        component archive "保管先" role="記録先"
        flow intake "受付" { chapter first "受付" components=[visitor,desk,archive] {
          step firm visitor -> desk perspective=process action="渡す" description="資料を渡します。" intent=allow
          step provisional visitor -> desk perspective=process action="もう一度渡す" description="もう一度渡す案です。" intent=allow { fact protocol state=tentative value="通信方式の案" }
          step future desk -> archive perspective=process action="記録する" description="記録する案です。" intent=allow { fact protocol state=tentative value="通信方式の案" }
        }}
      }}`;
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      await open(page, source, surface, info);
      await page.locator('#next').click();
      await page.locator('.step-list li[data-position="2"]').hover();
      await expect(page.locator('.preview-provisional')).toHaveText('確認中：仮');
      await expect(page.locator('.preview-provisional')).toBeVisible();
      const clearLabel = () =>
        page.locator('.preview-provisional').evaluate((label) => {
          const bounds = (label as SVGGraphicsElement).getBBox();
          return [...document.querySelectorAll<SVGGraphicsElement>('.node rect, .step-badge')]
            .filter((shape) => getComputedStyle(shape).visibility !== 'hidden')
            .every((shape) => {
              const b = shape.getBBox();
              return (
                bounds.x + bounds.width <= b.x ||
                b.x + b.width <= bounds.x ||
                bounds.y + bounds.height <= b.y ||
                b.y + b.height <= bounds.y
              );
            });
        });
      expect(await clearLabel()).toBe(true);
      await expect(page.locator('.edge.active')).toHaveAttribute('data-current-step', 'firm');
      await expect(page.locator('.edge.active')).not.toHaveClass(/tentative/);
      await expect(page.locator('.edge.active .provisional')).toHaveCount(0);
      await page.locator('.step-list li[data-position="1"]').hover();
      await expect(page.locator('.preview-provisional')).toHaveCount(0);
      await page.getByRole('button', { name: '描き足し', exact: true }).click();
      await page.locator('.step-list li[data-position="3"]').hover();
      await expect(page.locator('.preview-provisional')).toHaveText('確認中：仮');
      await expect(
        page.locator('.preview-only-node[data-preview-component="archive"]'),
      ).toBeVisible();
      await expect(page.locator('.sequence-message[data-preview-only]')).toContainText('（仮）');
      await page.mouse.move(0, 0);
      await page.locator('.canvas').focus();
      await expect(page.locator('.preview-provisional,.preview-layer')).toHaveCount(0);
      await expect(page.locator('#progress')).toHaveText('1 / 3');
    });
  }
}
