import {
  addAgreementStep,
  emptyAgreement,
  readAgreementDraft,
  remainingAgreementFacts,
  writeAgreementDraft,
} from '../core/agreement-editor.js';
import { agreementPerspectives } from '../core/model.js';
import { agreementDiagnostics } from '../core/agreement.js';
import type { Agreement, AgreementPerspective } from '../core/model.js';
import { perspectiveLabels } from '../core/agreement-view.js';
import { mountAgreement } from './view.js';
import type { AgreementViewState } from './view.js';

const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
/** 編集の履歴と再生の寿命を分け、編集中のフォームや保存前の図を失わせない。 */
export function mountAgreementEditor(root: HTMLElement): void {
  let agreement = emptyAgreement();
  const history: { agreement: Agreement; viewState?: AgreementViewState }[] = [];
  let dispose: ReturnType<typeof mountAgreement> | undefined;
  let revision = 0;
  root.innerHTML = `<header class="editor-heading"><div><h1>白紙から流れを書く</h1><p>役割で書く。書いた順に、図で確かめる。</p></div><div class="editor-actions"><button type="button" id="undo" disabled>変更を取り消す</button><button type="button" id="save">ファイルに保存</button><label class="open-draft">保存した設計を開く<input type="file" id="open" accept=".json,application/json"></label></div></header>
    <section class="writing" aria-label="流れの入力"><form id="flow-form"><label>誰が<input name="source" list="roles" required maxlength="120" placeholder="利用者"></label><label>誰に<input name="target" list="roles" required maxlength="120" placeholder="受付 API"></label><label class="action-field">何をする<input name="action" required maxlength="240" placeholder="申し込みを送る"></label><label>観点<select name="perspective">${agreementPerspectives.map((p) => `<option value="${p}">${perspectiveLabels[p]}</option>`).join('')}</select></label><label>通信の意図<select name="intent"><option value="allow">届ける設計</option><option value="block">止める設計</option></select></label><label>流れの状態<select name="status"><option value="tentative">仮</option><option value="confirmed">確定</option></select></label><button type="submit">流れを追加</button></form><datalist id="roles"></datalist><p class="writing-help">同じ名前は同じ部品です。例：受付 API から記録と通知へ分岐できます。観点ごとに必要な流れを追加してください。区画だけを仮置きし、通信・認証・権限の値は補いません。</p><p id="editor-status" role="status" aria-live="polite"></p><p id="editor-error" role="alert"></p></section>
    <section class="draft-summary" aria-label="設計の残件"><p id="remaining"></p><details><summary>書いた流れと部品を見直す</summary><ol id="written-steps"></ol><h2>部品の区画</h2><p>確定するのは区画名だけです。CIDR・権限などの未定は残ります。</p><div id="component-facts"></div></details></section>
    <div id="agreement-root"></div>`;
  const el = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector<T>(selector)!;
  const form = el<HTMLFormElement>('#flow-form');
  const message = (text: string) => {
    el('#editor-status').textContent = text;
    el('#editor-error').textContent = '';
  };
  const error = (cause: unknown) => {
    el('#editor-status').textContent = '';
    el('#editor-error').textContent =
      cause instanceof Error ? cause.message : '設計を読み込めませんでした。';
  };
  function render(
    rebuildPanels = true,
    requestedPerspective?: AgreementPerspective,
    restored?: AgreementViewState | null,
  ): void {
    let viewState = restored === null ? undefined : (restored ?? dispose?.getState());
    // 処理の流れがない保存データでも、最初に書いた観点の図を開く。
    if (!viewState) requestedPerspective ??= agreement.flows[0]?.chapters[0]?.steps[0]?.perspective;
    if (!viewState && requestedPerspective)
      viewState = {
        chapterIndex: 0,
        perspective: requestedPerspective,
        position: 0,
        detailed: false,
        build: false,
        free: false,
        camera: { x: 0, y: 0, scale: 1 },
      };
    if (
      viewState &&
      requestedPerspective &&
      (viewState.perspective !== requestedPerspective || viewState.chapterIndex !== 0)
    )
      viewState = {
        ...viewState,
        chapterIndex: 0,
        perspective: requestedPerspective,
        position: 0,
        camera: { x: 0, y: 0, scale: 1 },
      };
    dispose?.();
    const preview = el('#agreement-root');
    if (agreement.flows.length)
      dispose = mountAgreement(preview, agreement, '書いた流れを確かめる', viewState);
    else {
      preview.innerHTML =
        '<section class="empty-draft"><h2>まずは、ひとつの流れから。</h2><p>上の 3 つの欄に入力すると、ここに部品と流れが並びます。5 件ほど書いたら、次へ・再生で順番を確かめてください。</p></section>';
      dispose = undefined;
    }
    el<HTMLButtonElement>('#undo').disabled = !history.length;
    const remaining = remainingAgreementFacts(agreement);
    el('#remaining').textContent =
      `設計全体の残件：仮 ${remaining.tentative} 件 / 未定 ${remaining.undecided} 件（保存した情報ごとの件数）`;
    el('#roles').innerHTML = agreement.components
      .map((c) => `<option value="${escape(c.label)}"></option>`)
      .join('');
    const steps = agreement.flows.flatMap((f) => f.chapters.flatMap((c) => c.steps));
    if (rebuildPanels)
      el('#written-steps').innerHTML = steps
        .map(
          (s, i) =>
            `<li><span>${escape(perspectiveLabels[s.perspective])}：${escape(s.description)}${s.intent === 'block' ? '（止める設計）' : ''}</span><label>流れの状態<select data-editor-step="${escape(s.id)}" aria-label="${i + 1}. ${escape(s.action)}の状態"><option value="undecided">未定</option><option value="tentative">仮</option><option value="confirmed">確定</option></select></label></li>`,
        )
        .join('');
    if (rebuildPanels)
      el('#component-facts').innerHTML = agreement.components
        .map((c) => {
          const zone = c.facts.find((f) => f.key === 'zone');
          return `<div class="component-edit" data-component-id="${escape(c.id)}"><strong>${escape(c.label)}</strong><label>区画名<input value="${escape(String(zone?.value ?? ''))}" maxlength="120" data-zone-name="${escape(c.id)}" aria-label="${escape(c.label)}の区画名"></label><label>区画の状態<select data-zone="${escape(c.id)}" aria-label="${escape(c.label)}の区画の状態">${['tentative', 'confirmed', 'undecided'].map((state, i) => `<option value="${state}" ${zone?.state === state ? 'selected' : ''}>${['仮', '確定', '未定'][i]}</option>`).join('')}</select></label></div>`;
        })
        .join('');
    // 編集した欄は置き換えず、blur の直後のクリックとキーボードフォーカスを保つ。
    for (const select of root.querySelectorAll<HTMLSelectElement>('select[data-editor-step]')) {
      select.value =
        steps
          .find((s) => s.id === select.dataset.editorStep)
          ?.facts.find((f) => f.key === 'flowStatus')?.state ?? 'undecided';
    }
    const componentRows = new Map(
      Array.from(
        root.querySelectorAll<HTMLElement>('[data-component-id]'),
        (row) => [row.dataset.componentId, row] as const,
      ),
    );
    for (const component of agreement.components) {
      const fact = component.facts.find((f) => f.key === 'zone');
      const row = componentRows.get(component.id)!;
      row.querySelector<HTMLInputElement>('input')!.value = String(fact?.value ?? '');
      row.querySelector<HTMLSelectElement>('select')!.value = fact?.state ?? 'undecided';
    }
  }
  function change(
    next: Agreement,
    rebuildPanels = true,
    requestedPerspective?: AgreementPerspective,
    restored?: AgreementViewState | null,
  ): void {
    const errors = agreementDiagnostics(next);
    if (errors.length) throw new Error(errors[0].message);
    history.push({ agreement, viewState: dispose?.getState() });
    agreement = next;
    revision++;
    render(rebuildPanels, requestedPerspective, restored);
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const fields = new FormData(form);
    try {
      if ((dispose?.getState().chapterIndex ?? 0) !== 0)
        throw new Error(
          '追加できるのは最初の章です。図の「章」で最初の章を選んでください。章の編集は次の段階で追加します。',
        );
      change(
        addAgreementStep(agreement, {
          source: String(fields.get('source')),
          target: String(fields.get('target')),
          action: String(fields.get('action')),
          perspective: fields.get('perspective') as AgreementPerspective,
          intent: fields.get('intent') as 'allow' | 'block',
          tentative: fields.get('status') === 'tentative',
        }),
        true,
        fields.get('perspective') as AgreementPerspective,
      );
      message('流れを追加しました。保存前の変更があります。');
      form.querySelector<HTMLInputElement>('[name=action]')!.value = '';
      form.querySelector<HTMLInputElement>('[name=source]')!.focus();
    } catch (cause) {
      error(cause);
    }
  });
  el('#undo').addEventListener('click', () => {
    const previous = history.pop();
    if (!previous) return;
    agreement = previous.agreement;
    revision++;
    render(true, undefined, previous.viewState ?? null);
    message('ひとつ前の変更を取り消しました。');
  });
  root.addEventListener('change', (event) => {
    const target = event.target as HTMLInputElement | HTMLSelectElement;
    if (!target.dataset.zone && !target.dataset.zoneName && !target.dataset.editorStep) return;
    const next = structuredClone(agreement);
    try {
      if (target.dataset.editorStep) {
        const step = next.flows
          .flatMap((f) => f.chapters.flatMap((c) => c.steps))
          .find((s) => s.id === target.dataset.editorStep)!;
        const fact = step.facts.find((f) => f.key === 'flowStatus');
        if (fact) {
          fact.state = target.value as 'tentative' | 'confirmed' | 'undecided';
          if (fact.state === 'undecided') delete fact.value;
          else fact.value ??= '記述した流れ';
        } else
          step.facts.push({
            key: 'flowStatus',
            state: target.value as 'tentative' | 'confirmed' | 'undecided',
            ...(target.value === 'undecided' ? {} : { value: '記述した流れ' }),
          });
      } else {
        const component = next.components.find(
          (c) => c.id === (target.dataset.zone ?? target.dataset.zoneName),
        )!;
        let fact = component.facts.find((f) => f.key === 'zone');
        if (!fact) {
          fact = { key: 'zone', state: 'undecided' };
          component.facts.push(fact);
        }
        if (target.dataset.zoneName) {
          if (!target.value.trim()) {
            error(new Error('区画名を入力するか、区画の状態を未定にしてください。'));
            render(false);
            return;
          }
          const value = target.value.trim();
          if (fact.value === value && fact.state !== 'undecided') {
            target.value = value;
            return;
          }
          fact.value = value;
          fact.state = 'tentative';
        } else {
          if (
            target.value === 'confirmed' &&
            (fact.value === undefined || fact.value === '検討中の区画')
          )
            throw new Error('仮置きした区画は、区画名を入力してから確定してください。');
          fact.state = target.value as 'tentative' | 'confirmed' | 'undecided';
          if (fact.state === 'undecided') delete fact.value;
          else if (fact.value === undefined) fact.value = '検討中の区画';
        }
      }
      change(next, false);
      message('設計を更新しました。保存前の変更があります。');
    } catch (cause) {
      error(cause);
      render(false);
    }
  });
  el('#save').addEventListener('click', () => {
    const url = URL.createObjectURL(
      new Blob([writeAgreementDraft(agreement)], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'omnodi-design.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    message('設計ファイルをダウンロードしました。「保存した設計を開く」で戻せます。');
  });
  el<HTMLInputElement>('#open').addEventListener('change', async (event) => {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const started = revision;
    try {
      if (file.size > 2_000_000) throw new Error('設計ファイルは 2 MB 以下にしてください。');
      const next = readAgreementDraft(await file.text());
      if (started !== revision)
        throw new Error('読み込み中に設計が変わりました。もう一度ファイルを選んでください。');
      change(next, true, undefined, null);
      message('保存した設計を開きました。入力順・部品・仮の状態を復元しました。');
    } catch (cause) {
      error(cause);
    } finally {
      input.value = '';
    }
  });
  render();
}
