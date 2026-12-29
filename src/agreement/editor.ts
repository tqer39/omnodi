import {
  addAgreementStep,
  emptyAgreement,
  readAgreementSession,
  defaultEditorOptions,
  placeAgreementComponent,
  agreementFromAnswers,
  AgreementHistory,
  remainingAgreementFacts,
  writeAgreementDraft,
  agreementDraftMaxBytes,
} from '../core/agreement-editor.js';
import { agreementPerspectives } from '../core/model.js';
import type { Agreement, AgreementPerspective } from '../core/model.js';
import type { EditorOptions } from '../core/agreement-editor.js';
import { perspectiveLabels, factLabels, factText } from '../core/agreement-view.js';
import { mountAgreementComparison, type NamedDesign } from './compare-view.js';
import { mountAgreement } from './view.js';
import type { AgreementViewState } from './view.js';
import { downloadFile, sharedHTML, standaloneSVG, usedAgreementIcons } from './share.js';
import { agreementIconsReady } from './icon-store.js';
import {
  hasAgreementCodeInfo,
  prepareAgreementShare,
  withoutLocation,
} from '../core/agreement-source.js';
import { parseDSL } from '../core/parser.js';
import { serializeDSL } from '../core/serialize.js';

const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const factLabel = (key: string): string => (Object.hasOwn(factLabels, key) ? factLabels[key] : key);
/** 編集の履歴と再生の寿命を分け、編集中のフォームや保存前の図を失わせない。 */
export function mountAgreementEditor(root: HTMLElement): () => boolean {
  let agreement = emptyAgreement();
  let options = defaultEditorOptions();
  let selectedSource = '';
  const history = new AgreementHistory<{
    agreement: Agreement;
    options: EditorOptions;
    viewState?: AgreementViewState;
  }>();
  let dispose: ReturnType<typeof mountAgreement> | undefined;
  let revision = 0;
  let dslBase: string | undefined;
  let inputTouched = false;
  root.addEventListener('input', () => {
    inputTouched = true;
  });
  root.innerHTML = `<header class="editor-heading"><div><h1>白紙から流れを書く</h1><p>役割で書く。書いた順に、図で確かめる。</p></div><div class="editor-actions"><button type="button" id="undo" disabled>変更を取り消す</button><details class="file-menu"><summary>メニュー</summary><div class="file-menu-content"><label class="open-draft">保存した設計を開く<input type="file" id="open" accept=".json,.infra,application/json"></label><button type="button" id="compare-files">別の設計と比べる</button><button type="button" id="save">ファイルに保存</button><button type="button" id="edit-dsl">DSL を編集</button><fieldset><legend>ダウンロード・印刷</legend><label><input id="hide-free" type="checkbox" checked>共有 HTML に「自由に動かす」を出さない</label><div id="source-sharing" hidden><label><input id="include-private-source" type="checkbox"><span>非公開のコードとの対応も含める</span></label><div id="source-sharing-summary" role="status" tabindex="0" aria-label="書き出しに含まれるコードの情報"></div><p>印刷も同じ指定に従います。「ファイルに保存」と DSL は再編集用で、常にすべての対応を含みます。</p></div><button type="button" id="export-html">HTML をダウンロード</button><button type="button" id="export-svg">この観点・章の SVG をダウンロード</button><button type="button" id="print">印刷</button></fieldset></div></details></div></header>
    <section id="dsl-panel" hidden><label>DSL の編集<textarea id="dsl-source" rows="12" spellcheck="false"></textarea></label><button id="apply-dsl" type="button">DSL を反映</button><button id="close-dsl" type="button">閉じる</button></section>
    <section class="writing" aria-label="流れの入力"><form id="flow-form"><label>誰が<input name="source" list="roles" required maxlength="120" placeholder="利用者"></label><label>誰に<input name="target" list="roles" required maxlength="120" placeholder="受付 API"></label><label class="action-field">何をする<input name="action" required maxlength="240" placeholder="申し込みを送る"></label><label>観点<select name="perspective">${agreementPerspectives.map((p) => `<option value="${p}">${perspectiveLabels[p]}</option>`).join('')}</select></label><label>通信の意図<select name="intent"><option value="allow">届ける設計</option><option value="block">止める設計</option></select></label><label>流れの状態<select name="status"><option value="tentative">仮</option><option value="confirmed">確定</option></select></label><button type="submit">流れを追加</button></form><datalist id="roles"></datalist><p class="writing-help">同じ名前は同じ部品です。例：受付 API から記録と通知へ分岐できます。観点ごとに必要な流れを追加してください。区画だけを仮置きし、通信・認証・権限の値は補いません。</p><p id="editor-status" role="status" aria-live="polite"></p><p id="editor-error" role="alert"></p></section>
    <section class="draft-summary" aria-label="設計の残件"><p id="remaining"></p><details><summary>書いた流れと部品を見直す</summary><ol id="written-steps"></ol><h2>部品の区画</h2><p>確定するのは区画名だけです。CIDR・権限などの未定は残ります。</p><div id="component-facts"></div></details></section>
    <div id="agreement-root"></div>
    <div id="agreement-comparison" hidden></div>`;
  const el = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector<T>(selector)!;
  el('.writing').insertAdjacentHTML(
    'beforebegin',
    `<section class="editor-options" aria-label="設計方法"><label>作り方<select id="design-method"><option value="flow">流れを書く</option><option value="components">部品を置く</option><option value="questions">質問に答える</option></select></label><label>書かれていない情報<select id="placement-method"><option value="tentative">仮に置いておく</option><option value="manual">自分で置く</option></select></label><p>途中で切り替えられます。自分で置く場合、新しい部品の区画は未定のまま残ります。既存の情報は保持します。</p></section>
    <section id="component-method" class="writing" hidden><h2>役割で部品を置く</h2><form id="component-form"><label>部品名<input name="label" required maxlength="120"></label><label>役割<select name="role"><option>API</option><option>データベース</option><option>利用者</option><option>キュー</option><option>ファイル保存</option><option>外部サービス</option></select></label><button>部品を置く</button></form><p>送り手、受け手の順に部品を選び、下の「何をする」を書いて接続します。位置は自動で並びます。接続前の部品も保存できます。</p><div id="placed-components" role="group" aria-label="接続する部品"></div><p id="connection-selection" role="status"></p></section>
    <section id="question-method" class="writing" hidden><h2>質問から流れを作る</h2><form id="question-form"><label>誰が使いますか<input name="source" value="利用者" required maxlength="120"></label><label>受け付ける役割は何ですか<input name="service" value="受付 API" required maxlength="120"></label><label>記録を保存しますか<select name="storage"><option value="yes">保存する</option><option value="no">保存しない</option></select></label><label>本人確認が必要ですか<select name="authentication"><option value="no">まだ決めない</option><option value="yes">必要</option></select></label><button>ひな形を追加</button></form><p>回答した流れを仮として追加します。製品・通信方式・権限の値は補いません。</p></section>`,
  );
  el('.draft-summary').insertAdjacentHTML(
    'beforeend',
    `<details><summary>認証・セキュリティなどの未定を置く</summary><p>設計上の値です。通信成立や実効権限は保証しません。</p><form id="fact-form"><label>対象<select name="owner"></select></label><label>情報<select name="key"></select></label><label>値<input name="value" maxlength="240"><select name="choice" hidden aria-label="値を選ぶ"></select></label><label>状態<select name="state"><option value="tentative">仮</option><option value="confirmed">確定</option><option value="undecided">未定</option></select></label><button>情報を置く</button></form><ul id="placed-facts"></ul></details>`,
  );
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
  const includePrivate = () => el<HTMLInputElement>('#include-private-source').checked;
  const share = () => prepareAgreementShare(agreement, includePrivate());
  function renderSharing(): void {
    // 編集すると行が動くため、画面では位置を出さない。
    const { notice } = prepareAgreementShare(withoutLocation(agreement), includePrivate());
    el('#source-sharing').hidden = !hasAgreementCodeInfo(agreement) && !notice.length;
    el('#source-sharing-summary').innerHTML = notice
      .map((line) => `<p>${escape(line)}</p>`)
      .join('');
  }
  el('#include-private-source').addEventListener('change', renderSharing);
  const designDiagram = () => ({
    version: 1 as const,
    title: '合意用の設計',
    resources: [],
    connections: [],
    views: [],
    diagnostics: [],
    agreement,
  });
  const hasDSLDraft = () =>
    dslBase !== undefined && el<HTMLTextAreaElement>('#dsl-source').value !== dslBase;
  const requireAppliedDSL = () => {
    if (hasDSLDraft())
      throw new Error('DSL に未反映の変更があります。DSL を反映してから操作してください。');
  };
  const fromDSL = (source: string): Agreement => {
    const result = parseDSL(source);
    if (!result.diagram?.agreement || result.diagnostics.some((d) => d.severity === 'error'))
      throw new Error('合意用の DSL を確認してください。現在の設計は保持しています。');
    // 既存構成を黙って捨てる読み込みを避ける。
    if (
      result.diagram.resources.length ||
      result.diagram.connections.length ||
      result.diagram.views.length ||
      Object.keys(result.diagram).some(
        (key) =>
          ![
            'version',
            'title',
            'resources',
            'connections',
            'views',
            'diagnostics',
            'agreement',
          ].includes(key),
      )
    )
      throw new Error('実際の構成やそのほかの図は、用途の入口から今の画面で開いてください。');
    return readAgreementSession(writeAgreementDraft(result.diagram.agreement, options)).agreement;
  };
  el('#edit-dsl').addEventListener('click', () => {
    if (!hasDSLDraft()) {
      dslBase = serializeDSL(designDiagram());
      el<HTMLTextAreaElement>('#dsl-source').value = dslBase;
    }
    el('#dsl-panel').hidden = false;
    el<HTMLDetailsElement>('.file-menu').open = false;
    el('#dsl-source').focus();
  });
  el('#close-dsl').addEventListener('click', () => {
    el('#dsl-panel').hidden = true;
  });
  el('#close-dsl').insertAdjacentHTML(
    'beforebegin',
    '<button id="reset-dsl" type="button">下書きを現在の設計に戻す</button>',
  );
  el('#reset-dsl').addEventListener('click', () => {
    dslBase = serializeDSL(designDiagram());
    el<HTMLTextAreaElement>('#dsl-source').value = dslBase;
    message('DSL の下書きを現在の設計に戻しました。');
  });
  el('#apply-dsl').addEventListener('click', () => {
    try {
      change(
        fromDSL(el<HTMLTextAreaElement>('#dsl-source').value),
        true,
        undefined,
        null,
        options,
        true,
      );
      dslBase = el<HTMLTextAreaElement>('#dsl-source').value;
      message('DSL を反映しました。');
    } catch (cause) {
      error(cause);
    }
  });
  el('#export-html').addEventListener('click', async () => {
    try {
      requireAppliedDSL();
      if (!agreement.flows.length) throw new Error('流れを書いてから書き出してください。');
      // 押した時点の設計と指定で書き出す。アイコンの読み込みを待つ間に編集されても変えない。
      const state = dispose?.getState();
      const data = {
        agreement: share().agreement,
        title: '合意用の設計',
        allowFree: !el<HTMLInputElement>('#hide-free').checked,
        // 乗っ取りの届き方を表示中なら、同じ章と観点で印と表を出す。詳しさなどは引き継がない。
        ...(state?.attackReach && state.perspective === 'security'
          ? {
              initial: {
                chapterIndex: state.chapterIndex,
                perspective: state.perspective,
                attackReach: true,
                detailed: false,
                position: 0,
                build: false,
                free: false,
                camera: { x: 0, y: 0, scale: 1 },
              },
            }
          : {}),
      };
      // 使うアイコンだけを待つ。使わない図とアイコンは、読み込みに失敗しても書き出しを止めない。
      await agreementIconsReady(usedAgreementIcons(data.agreement));
      downloadFile(sharedHTML(data), 'omnodi-agreement.html', 'text/html;charset=utf-8');
      message('共有用 HTML をダウンロードしました。');
    } catch (cause) {
      error(cause);
    }
  });
  el('#export-svg').addEventListener('click', async () => {
    if (!dispose) {
      error(new Error('流れを書いてから書き出してください。'));
      return;
    }
    const holder = document.createElement('div');
    holder.style.cssText = `position:fixed;left:-10000px;width:${root.clientWidth}px`;
    document.body.append(holder);
    let release: ReturnType<typeof mountAgreement> | undefined;
    try {
      requireAppliedDSL();
      // 押した時点の設計と表示中の観点・章で書き出す。アイコンを待つ間の操作で変えない。
      const state = dispose.getState();
      const shared = share().agreement;
      await agreementIconsReady(usedAgreementIcons(shared));
      release = mountAgreement(holder, shared, '合意用の設計', {
        ...state,
        position: 0,
        build: false,
        free: false,
        camera: { x: 0, y: 0, scale: 1 },
      });
      downloadFile(
        standaloneSVG(holder.querySelector('svg')!),
        `omnodi-${state.perspective}-${state.chapterIndex + 1}.svg`,
        'image/svg+xml;charset=utf-8',
      );
      message('表示中の観点・章の全体像を SVG にしました。');
    } catch (cause) {
      error(cause);
    } finally {
      release?.();
      holder.remove();
    }
  });
  el('#print').addEventListener('click', () => {
    try {
      requireAppliedDSL();
      window.print();
    } catch (cause) {
      error(cause);
    }
  });
  function render(
    rebuildPanels = true,
    requestedPerspective?: AgreementPerspective,
    restored?: AgreementViewState | null,
  ): void {
    const appended = requestedPerspective !== undefined;
    if (dslBase !== undefined && !hasDSLDraft()) {
      dslBase = serializeDSL(designDiagram());
      el<HTMLTextAreaElement>('#dsl-source').value = dslBase;
    }
    el<HTMLSelectElement>('#design-method').value = options.method;
    el<HTMLSelectElement>('#placement-method').value = options.placement;
    el('#component-method').hidden = options.method !== 'components';
    el('#question-method').hidden = options.method !== 'questions';
    form.hidden = options.method === 'questions';
    el('.writing-help').textContent =
      `同じ名前は同じ部品です。観点ごとに必要な流れを追加してください。${options.placement === 'manual' ? '区画も未定のまま保持します。' : '区画だけを仮置きします。'}通信・認証・権限の値は補いません。追加先は最初の流れの最後の章です。`;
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
      appended &&
      requestedPerspective &&
      (viewState.perspective !== requestedPerspective ||
        viewState.chapterIndex !== agreement.flows[0].chapters.length - 1)
    )
      viewState = {
        ...viewState,
        chapterIndex: agreement.flows[0].chapters.length - 1,
        perspective: requestedPerspective,
        preferredPerspective: requestedPerspective,
        position: 0,
        camera: { x: 0, y: 0, scale: 1 },
      };
    dispose?.();
    const preview = el('#agreement-root');
    if (agreement.flows.length)
      dispose = mountAgreement(preview, agreement, '書いた流れを確かめる', viewState, {
        printPrivateSource: includePrivate,
        compareChapters: () => compare('openChapters'),
      });
    else {
      preview.innerHTML =
        '<section class="empty-draft"><h2>まずは、ひとつの流れから。</h2><p>上の 3 つの欄に入力すると、ここに部品と流れが並びます。5 件ほど書いたら、次へ・再生で順番を確かめてください。</p></section>';
      dispose = undefined;
    }
    el<HTMLButtonElement>('#undo').disabled = !history.length;
    renderSharing();
    const remaining = remainingAgreementFacts(agreement);
    el('#remaining').textContent =
      `設計全体の残件：仮 ${remaining.tentative} 件 / 未定 ${remaining.undecided} 件（保存した情報ごとの件数）`;
    el('#roles').innerHTML = agreement.components
      .map((c) => `<option value="${escape(c.label)}"></option>`)
      .join('');
    const steps = agreement.flows.flatMap((f) => f.chapters.flatMap((c) => c.steps));
    el('#placed-components').innerHTML = agreement.components
      .map(
        (c) =>
          `<button type="button" data-connect="${escape(c.id)}">${escape(c.label)}（${escape(c.role)}）</button>`,
      )
      .join('');
    const owners = [...agreement.components, ...steps.map((s) => ({ ...s, label: s.description }))];
    if (rebuildPanels) {
      const selectedOwner = el<HTMLSelectElement>('#fact-form [name=owner]').value;
      const selectedKey = el<HTMLSelectElement>('#fact-form [name=key]').value;
      el<HTMLSelectElement>('#fact-form [name=owner]').innerHTML = owners
        .map((o) => `<option value="${escape(o.id)}">${escape(o.label)}</option>`)
        .join('');
      if (owners.some((o) => o.id === selectedOwner))
        el<HTMLSelectElement>('#fact-form [name=owner]').value = selectedOwner;
      renderFactKeys(selectedKey);
    }
    el('#placed-facts').innerHTML = owners
      .flatMap((o) =>
        o.facts.map(
          (f) =>
            `<li>${escape(o.label)}：${escape(factLabel(f.key))} — ${escape(factText(f))}</li>`,
        ),
      )
      .join('');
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
    nextOptions = options,
    applyingDSL = false,
  ): void {
    if (!applyingDSL) requireAppliedDSL();
    // 再び開ける大きさを確かめてから履歴と図を置き換える。
    writeAgreementDraft(next, nextOptions);
    history.push({ agreement, options, viewState: dispose?.getState() });
    agreement = next;
    options = nextOptions;
    // 確かめていない内容まで含めないよう、設計が変わるたびに選び直してもらう。
    el<HTMLInputElement>('#include-private-source').checked = false;
    selectedSource = '';
    el('#connection-selection').textContent = '';
    if (restored === null)
      for (const name of ['source', 'target', 'action'])
        form.querySelector<HTMLInputElement>(`[name=${name}]`)!.value = '';
    revision++;
    render(rebuildPanels, requestedPerspective, restored);
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const fields = new FormData(form);
    try {
      change(
        addAgreementStep(agreement, {
          source: String(fields.get('source')),
          target: String(fields.get('target')),
          action: String(fields.get('action')),
          perspective: fields.get('perspective') as AgreementPerspective,
          intent: fields.get('intent') as 'allow' | 'block',
          tentative: fields.get('status') === 'tentative',
          placement: options.placement,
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
    try {
      requireAppliedDSL();
    } catch (cause) {
      error(cause);
      return;
    }
    const previous = history.pop();
    if (!previous) return;
    agreement = previous.agreement;
    options = previous.options;
    el<HTMLInputElement>('#include-private-source').checked = false;
    selectedSource = '';
    el('#connection-selection').textContent = '';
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
    try {
      requireAppliedDSL();
    } catch (cause) {
      error(cause);
      return;
    }
    const url = URL.createObjectURL(
      new Blob([writeAgreementDraft(agreement, options)], { type: 'application/json' }),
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
      if (file.size > agreementDraftMaxBytes)
        throw new Error('設計ファイルは 2 MB 以下にしてください。');
      const text = await file.text();
      const next = readDesign(file.name, text);
      if (started !== revision)
        throw new Error('読み込み中に設計が変わりました。もう一度ファイルを選んでください。');
      change(next.agreement, true, undefined, null, next.options);
      message('保存した設計を開きました。入力順・部品・仮の状態を復元しました。');
    } catch (cause) {
      error(cause);
    } finally {
      input.value = '';
    }
  });
  function readDesign(name: string, text: string) {
    return name.toLowerCase().endsWith('.infra')
      ? { agreement: fromDSL(text), options }
      : readAgreementSession(text);
  }
  const comparison = mountAgreementComparison(el('#agreement-comparison'), {
    read: readDesign,
    close: () => leaveComparison(),
    edit: (after, chapterId, perspective) => {
      const chapterIndex = after.agreement.flows
        .flatMap((f) => f.chapters)
        .findIndex((c) => c.id === chapterId);
      const known = dispose?.getState();
      // 見ていた章と観点のままなら、読んでいた手順の位置も残す。
      const state: AgreementViewState =
        after.agreement === agreement &&
        known?.chapterIndex === chapterIndex &&
        known.perspective === perspective
          ? known
          : {
              detailed: false,
              build: false,
              free: false,
              ...known,
              chapterIndex,
              perspective,
              preferredPerspective: perspective,
              position: 0,
              camera: { x: 0, y: 0, scale: 1 },
              choices: {},
              choicesByContext: {},
            };
      if (after.agreement === agreement) {
        leaveComparison(state);
        return;
      }
      leaveComparison();
      try {
        change(after.agreement, true, undefined, state, after.options);
        focusCompareEntry();
        message(
          `修正後の設計「${after.name}」を開きました。「変更を取り消す」で、編集していた設計に戻せます。`,
        );
      } catch (cause) {
        error(cause);
      }
    },
  });
  function compare(how: 'openChapters' | 'openFiles'): void {
    try {
      requireAppliedDSL();
    } catch (cause) {
      error(cause);
      return;
    }
    // 隠れている間に再生が進まないよう、描き直して止める。
    render(false);
    const design: NamedDesign = { agreement, options, name: '編集中の設計' };
    const state = dispose?.getState();
    el<HTMLDetailsElement>('.file-menu').open = false;
    root.classList.add('comparing');
    comparison[how](design, state?.chapterIndex ?? 0, state?.perspective ?? 'process');
  }
  /** 隠れている間は大きさを測れないので、戻ったときに図を描き直す。 */
  function leaveComparison(state?: AgreementViewState): void {
    root.classList.remove('comparing');
    render(false, undefined, state);
    focusCompareEntry();
  }
  /** 図を描き直すとボタンも作り直されるので、そのたびに呼ぶ。 */
  function focusCompareEntry(): void {
    (root.querySelector<HTMLElement>('#compare-chapters') ?? el('.file-menu > summary')).focus();
  }
  el('#compare-files').addEventListener('click', () => compare('openFiles'));
  function renderFactKeys(selectedKey?: string): void {
    const owner = el<HTMLSelectElement>('#fact-form [name=owner]').value;
    const item = [
      ...agreement.components,
      ...agreement.flows.flatMap((f) => f.chapters.flatMap((c) => c.steps)),
    ].find((o) => o.id === owner);
    const keys = !item
      ? []
      : agreement.components.some((c) => c.id === owner)
        ? ['product', 'cidr', 'trustLevel', 'zoneReason', 'redundancy']
        : [
            'protocol',
            'port',
            'authMethod',
            'tokenType',
            'permission',
            'permissionScope',
            'encryption',
            'authenticationKind',
          ];
    el<HTMLSelectElement>('#fact-form [name=key]').innerHTML = keys
      .map((key) => `<option value="${key}">${escape(factLabels[key] ?? key)}</option>`)
      .join('');
    if (selectedKey && keys.includes(selectedKey))
      el<HTMLSelectElement>('#fact-form [name=key]').value = selectedKey;
    renderFactValue();
  }
  function renderFactValue(): void {
    const key = el<HTMLSelectElement>('#fact-form [name=key]').value;
    const ownerId = el<HTMLSelectElement>('#fact-form [name=owner]').value;
    const owner = [
      ...agreement.components,
      ...agreement.flows.flatMap((f) => f.chapters.flatMap((c) => c.steps)),
    ].find((o) => o.id === ownerId);
    const product = agreement.components.find((c) => c.id === ownerId)?.product;
    const fact =
      owner?.facts.find((f) => f.key === key) ??
      (key === 'product' && product ? { state: 'confirmed', value: product } : undefined);
    const input = el<HTMLInputElement>('#fact-form [name=value]');
    input.value = fact?.state === 'undecided' ? '' : String(fact?.value ?? '');
    // テキスト欄が改行を除いた場合も、表示されたままなら元の値を保持する。
    input.dataset.originalDisplay = input.value;
    el<HTMLSelectElement>('#fact-form [name=state]').value = fact?.state ?? 'undecided';
    const choices =
      key === 'authenticationKind'
        ? [
            ['identity', '本人確認'],
            ['system', 'システム自身の権限'],
          ]
        : key === 'trustLevel'
          ? [
              ['external', '外部'],
              ['public', '公開'],
              ['internal', '内部'],
              ['confidential', '機密'],
            ]
          : [];
    el<HTMLInputElement>('#fact-form [name=value]').hidden = !!choices.length;
    const select = el<HTMLSelectElement>('#fact-form [name=choice]');
    select.hidden = !choices.length;
    select.innerHTML =
      '<option value="">選んでください</option>' +
      choices.map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
    if (choices.some(([value]) => value === fact?.value)) select.value = String(fact!.value);
  }
  for (const id of ['design-method', 'placement-method'])
    el(`#${id}`).addEventListener('change', () => {
      const nextOptions = {
        method: el<HTMLSelectElement>('#design-method').value,
        placement: el<HTMLSelectElement>('#placement-method').value,
      } as EditorOptions;
      try {
        change(agreement, true, undefined, undefined, nextOptions);
        message('作り方を切り替えました。既存の情報は保持します。');
      } catch (cause) {
        error(cause);
        render();
      }
    });
  el('#component-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget as HTMLFormElement);
    try {
      change(
        placeAgreementComponent(
          agreement,
          String(fields.get('label')),
          String(fields.get('role')),
          options.placement,
        ),
      );
      message('部品を置きました。送り手と受け手を選んで接続できます。');
    } catch (cause) {
      error(cause);
    }
  });
  el('#placed-components').addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-connect]');
    const component = agreement.components.find((c) => c.id === button?.dataset.connect);
    if (!component) return;
    if (!selectedSource) {
      selectedSource = component.id;
      form.querySelector<HTMLInputElement>('[name=source]')!.value = component.label;
      el('#connection-selection').textContent =
        `送り手：${component.label}。次に受け手を選んでください。`;
    } else {
      form.querySelector<HTMLInputElement>('[name=target]')!.value = component.label;
      el('#connection-selection').textContent =
        `受け手：${component.label}。「何をする」を書いて流れを追加してください。`;
      selectedSource = '';
      form.querySelector<HTMLInputElement>('[name=action]')!.focus();
    }
  });
  el('#question-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget as HTMLFormElement);
    try {
      const next = agreementFromAnswers(
        agreement,
        {
          source: String(fields.get('source')),
          service: String(fields.get('service')),
          storage: fields.get('storage') === 'yes',
          authentication: fields.get('authentication') === 'yes',
        },
        options.placement,
      );
      change(next, true, next.flows[0].chapters.at(-1)!.steps.at(-1)!.perspective);
      message('回答から仮の流れを追加しました。');
    } catch (cause) {
      error(cause);
    }
  });
  el('#fact-form [name=owner]').addEventListener('change', () => renderFactKeys());
  el('#fact-form [name=key]').addEventListener('change', renderFactValue);
  el('#fact-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget as HTMLFormElement);
    try {
      const next = structuredClone(agreement);
      const owner = [
        ...next.components,
        ...next.flows.flatMap((f) => f.chapters.flatMap((c) => c.steps)),
      ].find((o) => o.id === fields.get('owner'));
      if (!owner) throw new Error('対象の部品または流れを選んでください。');
      const key = String(fields.get('key'));
      if (['zone', 'flowStatus'].includes(key) || !Object.hasOwn(factLabels, key))
        throw new Error('編集する情報を選んでください。');
      const component = next.components.find((c) => c.id === owner.id);
      if (key === 'product' && component) delete component.product;
      let fact = owner.facts.find((f) => f.key === key);
      if (!fact) {
        fact = { key, state: 'undecided' };
        owner.facts.push(fact);
      }
      fact.state = fields.get('state') as 'tentative' | 'confirmed' | 'undecided';
      if (fact.state === 'undecided') delete fact.value;
      else {
        const choice = ['authenticationKind', 'trustLevel'].includes(fact.key);
        const input = String(fields.get(choice ? 'choice' : 'value'));
        const originalDisplay = choice
          ? String(fact.value ?? '')
          : el<HTMLInputElement>('#fact-form [name=value]').dataset.originalDisplay;
        // 状態だけの変更で、旧ファイルの数値・真偽値・配列を文字列へ変えない。
        if (input !== originalDisplay || fact.value === undefined) {
          const value = input.trim();
          if (!value) throw new Error('値を入力するか未定を選んでください。');
          fact.value = value;
        }
      }
      change(next);
      message('情報を更新しました。');
    } catch (cause) {
      error(cause);
    }
  });
  render();
  return () =>
    (!agreement.components.length && !hasDSLDraft() && !inputTouched) ||
    window.confirm(
      '開いている設計と入力欄を閉じ、用途の選択へ戻りますか。必要な設計は先にファイルへ保存してください。',
    );
}
