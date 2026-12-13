import { mountAgreementEditor } from '../agreement/editor.js';

export const entryPages = {
  aws: './aws-board.html',
  actual: './viewer.html',
  other: './viewer.html',
} as const;
export function mountEntry(root: HTMLElement, pages: { legacy?: string; aws?: string } = {}): void {
  if (root.id === 'agreement-root') root.id = 'purpose-root';
  root.innerHTML = `<main class="purpose-entry"><h1>Omnodi</h1><p class="entry-lead">何を図にしますか。</p><section><h2>合意を取る</h2><p>誰が、誰に、何をする。役割から流れを書いて、同じ設計を 4 つの観点で説明します。</p><button data-entry="agreement">白紙から書く</button><button data-entry="open">保存した設計を開く</button></section><section><h2>AWS 構成図を作る</h2><p>要件から考える、または AWS の部品を置いて構成を作ります。</p><button data-entry="aws">AWS 構成図を作る</button></section><section><h2>実際の構成を見る</h2><p>Terraform や既存の .infra を、今の画面で探索します。</p><button data-entry="actual">実際の構成を見る</button></section><section><h2>そのほかの図</h2><p>UML、業務フロー、因果ループ、脆弱性情報などを今の画面で開きます。</p><button data-entry="other">そのほかの図</button></section></main>`;
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-entry]'))
    button.addEventListener('click', () => {
      const choice = button.dataset.entry;
      if (choice === 'actual' || choice === 'other' || choice === 'aws') {
        const html = choice === 'aws' ? pages.aws : pages.legacy;
        if (html) {
          root.innerHTML =
            '<nav class="purpose-nav"><button type="button">用途を選ぶ</button></nav>';
          root.querySelector('button')!.addEventListener('click', () => {
            if (
              window.confirm(
                '開いている画面を閉じ、用途の選択へ戻りますか。必要な設計は先にファイルへ保存してください。',
              )
            )
              location.reload();
          });
          const frame = document.createElement('iframe');
          frame.title = choice === 'aws' ? 'AWS 構成図' : '今の構成探索画面';
          frame.style.cssText = 'display:block;width:100%;height:calc(100dvh - 48px);border:0';
          frame.srcdoc = html;
          root.append(frame);
        } else location.href = entryPages[choice];
        return;
      }
      root.innerHTML =
        '<nav class="purpose-nav"><a href="./index.html">用途を選ぶ</a></nav><main id="design-root"></main>';
      root.querySelector<HTMLAnchorElement>('.purpose-nav a')!.href = location.href;
      const target = root.querySelector<HTMLElement>('#design-root')!;
      target.id = 'flow-editor';
      const canLeave = mountAgreementEditor(target);
      root
        .querySelector<HTMLAnchorElement>('.purpose-nav a')!
        .addEventListener('click', (event) => {
          if (!canLeave()) event.preventDefault();
        });
      if (choice === 'open') {
        target.querySelector<HTMLDetailsElement>('.file-menu')!.open = true;
        target.querySelector<HTMLInputElement>('#open')!.click();
      }
    });
}
