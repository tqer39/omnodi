import type { Locator, Page } from '@playwright/test';

/**
 * 構成図の配置と、自動の全体表示の動きが終わるまで待つ。
 * 図を開いたり差し替えたりすると、部品が出た 2 コマ後に全体表示の移動が始まる。その間に押すと、押した所と
 * 離した所が別の要素になり、クリックは成功したように見えて何も選ばれない。
 * 動き出す前を止まったと取り違えないよう、10 コマ続けて同じ位置になるまで見る。
 */
export async function settledDiagram(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      new Promise<boolean>((resolve) => {
        let last: string | undefined;
        let still = 0;
        const check = () => {
          const viewport = document.querySelector<HTMLElement>('.react-flow__viewport');
          const now = document.querySelector('.layout-status')
            ? undefined
            : viewport?.style.transform;
          still = now !== undefined && now === last ? still + 1 : 0;
          last = now;
          if (still >= 10) resolve(true);
          else requestAnimationFrame(check);
        };
        check();
      }),
  );
}

/** 図が止まってから、部品の名前を押して選ぶ。 */
export async function clickResource(node: Locator): Promise<void> {
  await node.waitFor();
  await settledDiagram(node.page());
  await node.locator('.resource-label').click();
}
