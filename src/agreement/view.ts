import {
  agreementAnnotations,
  agreementStrokeAllowance,
  agreementFactDetail,
} from '../core/agreement-details.js';
import { agreementPerspectives } from '../core/model.js';
import type {
  Agreement,
  AgreementPerspective,
  AgreementFact,
  AgreementStep,
} from '../core/model.js';
import {
  layoutAgreement,
  routeAgreement,
  perspectiveLabels,
  factLabels,
  simpleFactLabels,
  tentative,
  trustLabel,
  agreementLineKey,
  agreementTextLines,
  agreementTextWidth,
  agreementStepLabel,
  agreementStepBadgeWidth,
  agreementHeadingColumns,
  agreementHeading,
  agreementNodeBadge,
  agreementDescription,
  chapterPerspective,
  agreementPermissionKeys,
  agreementParameterRows,
  agreementParameterSubtitle,
  agreementNodeSubtitle,
  agreementSubtitleLines,
  agreementIconSize,
  agreementIconGap,
  hasAgreementParameters,
  agreementStackBounds,
} from '../core/agreement-view.js';
import type { AgreementNode } from '../core/agreement-view.js';
import { agreementRedundancies, agreementRedundancyNote } from '../core/agreement-redundancy.js';
import { isAgreementIconType } from '../core/agreement-icons.js';
import { agreementIcon } from './icon-store.js';
import {
  agreementPlayback,
  agreementLoopStart,
  rewindAgreementChoices,
} from '../core/agreement-playback.js';
import { agreementSequence } from './sequence.js';
import { hasAgreementTrace } from '../core/agreement-source.js';
import {
  agreementSourceBadge,
  agreementSourceLegend,
  agreementSourcePanel,
} from './source-panel.js';
import { agreementBranchLegend } from '../core/agreement-legend.js';
import {
  agreementSinglePoints,
  stopFlowSuffix,
  inspectAgreement,
  inspectionScopeLine,
  inspectionSummaryLine,
} from '../core/inspection.js';
import { stopImpactLabels } from '../core/flow-stops.js';
import { agreementStopTable, stopTableHTML } from '../core/stop-table.js';

const escape = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const wrap = agreementTextLines;
const svgText = (
  text: string,
  x: number,
  y: number,
  size: number,
  className = '',
  fontSize?: number,
  lines = wrap(text, size),
): string =>
  `<text class="${className}" x="${x}" y="${y}" ${fontSize ? `style="font-size:${fontSize}px"` : ''}>${lines
    .map(
      (line, i) =>
        `<tspan x="${x}" dy="${i ? (fontSize ? fontSize + 5 : 19) : 0}">${escape(line)}</tspan>`,
    )
    .join('')}</text>`;
/**
 * 印の注記の枠と、部品・線・番号札・ほかの注記の枠との座標の空き。
 * 見た目の空き 16px に、注記の枠線（0.5）と、相手のいちばん太い線（止める印 5、印付きの部品の枠 3.5）の半分ずつを足す。
 */
const pointNoteGap = 16 + 0.5 / 2 + 5 / 2;
/** 部品の中の名前・補助行・設定値の行の間。 */
const nodeTextGap = 2;
/** 図に描く箱。1 台あれば動く組をまとめた箱は、入っている部品と箱に書く文を持つ。 */
interface ShownNode extends AgreementNode {
  members: AgreementNode[];
  note?: string;
}
/** 1 行に入らなければ、まず「のうち」の後で分ける。 */
const noteLines = (note: string, columns: number): string[] =>
  agreementTextWidth(note) <= columns
    ? [note]
    : note.split(/(?<=のうち) /).flatMap((part) => wrap(part, columns));
/** 「やさしく」では組を 1 つの箱にする。箱は、くわしくで 1 台ずつ出す範囲をそのままおおう。 */
function shownNodes(layout: ReturnType<typeof layoutAgreement>, merge: boolean): ShownNode[] {
  const merged = (merge ? (layout.redundant ?? []) : []).flatMap((group) => {
    const bounds = agreementStackBounds(layout, group);
    return bounds ? [{ group, bounds }] : [];
  });
  return layout.nodes.flatMap((n): ShownNode[] => {
    const found = merged.find(({ group }) => group.members.includes(n.component.id));
    if (!found) return [{ ...n, members: [n] }];
    const { group, bounds } = found;
    if (group.members[0] !== n.component.id) return [];
    return [
      {
        ...n,
        ...bounds,
        component: { ...n.component, label: group.label },
        members: group.members.map((id) => layout.nodes.find((m) => m.component.id === id)!),
        note: agreementRedundancyNote(group),
      },
    ];
  });
}
export interface AgreementViewState {
  chapterIndex: number;
  perspective: AgreementPerspective;
  preferredPerspective?: AgreementPerspective;
  detailed: boolean;
  /** コードとの対応がない章では「くわしく」で表示し、対応がある章へ戻ると復元する。 */
  sourceView?: boolean;
  /** 「詳細」。設定値とアイコンを部品の中に出す。既存の保存状態には現れない。 */
  parameterView?: boolean;
  loop?: boolean;
  wideSteps?: boolean;
  /** ネットワーク観点で、1 か所で止まる部品に印を付ける。 */
  singlePoints?: boolean;
  build: boolean;
  free: boolean;
  position: number;
  choices?: Record<string, string>;
  choicesByContext?: Record<string, Record<string, string>>;
  camera: { x: number; y: number; scale: number };
}
/** DOM とイベントをこの入口に閉じ、既存の構成探索画面への影響を避ける。 */
export function mountAgreement(
  root: HTMLElement,
  agreement: Agreement,
  title = '合意用の設計',
  initial?: AgreementViewState,
  options: { allowFree?: boolean; printPrivateSource?: () => boolean } = {},
): (() => void) & { getState: () => AgreementViewState } {
  const chapters = agreement.flows.flatMap((flow) =>
    flow.chapters.map((chapter) => ({ flow, chapter })),
  );
  let disposed = false;
  let chapterIndex = Math.max(0, Math.min(initial?.chapterIndex ?? 0, chapters.length - 1));
  let preferredPerspective = initial?.preferredPerspective ?? initial?.perspective ?? 'process';
  let perspective = chapterPerspective(
    chapters[chapterIndex]?.chapter,
    preferredPerspective,
    initial?.perspective,
  );
  const traceable = hasAgreementTrace(chapters.flatMap(({ chapter }) => chapter.steps));
  let sourceView = traceable && (initial?.sourceView ?? false);
  const parameterable = hasAgreementParameters(agreement);
  let parameterView = parameterable && !sourceView && (initial?.parameterView ?? false);
  let detailed = sourceView || parameterView || (initial?.detailed ?? false);
  const sourceShown = () => sourceView && hasAgreementTrace(currentChapter()?.steps ?? []);
  const factLabel = (key: string): string => {
    const labels = detailed ? factLabels : simpleFactLabels;
    return Object.hasOwn(labels, key) ? labels[key] : key;
  };
  let build = initial?.build ?? false;
  let free = options.allowFree !== false && (initial?.free ?? false);
  let position = initial?.position ?? 0;
  const choicesByContext = structuredClone(initial?.choicesByContext ?? {});
  const contextKey = (index = chapterIndex, view = perspective) =>
    JSON.stringify([chapters[index]?.chapter.id, view]);
  let choices: Record<string, string> = {
    ...(choicesByContext[contextKey()] ?? (initial?.choicesByContext ? {} : initial?.choices)),
  };
  const saveChoices = () => {
    choicesByContext[contextKey()] = { ...choices };
  };
  const changeContext = (index: number, view = perspective) => {
    saveChoices();
    chapterIndex = index;
    perspective = view;
    choices = { ...choicesByContext[contextKey()] };
    canvas.scrollTo(0, 0);
  };
  let loop = initial?.loop ?? false;
  let wideSteps = initial?.wideSteps ?? false;
  let singlePoints = initial?.singlePoints ?? false;
  let playing = false;
  let hoverIndex: number | undefined, focusIndex: number | undefined;
  let remaining = 3200,
    due = 0;
  let listKey = '';
  let branchKey = '';
  let sourceKey = '';
  let rebuildingList = false;
  let followedKey = '';
  let followedSequenceKey = '';
  let focusFirst = false;
  let printing = false;
  // 印の注記の文字の大きさ。描いた後に画面上の縮小を測り直し、14px を割るときは描き直す。
  let pointFont = 0;
  let pointFontFloor = 0;
  const preview = () =>
    printing ? undefined : focusFirst ? (focusIndex ?? hoverIndex) : (hoverIndex ?? focusIndex);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let camera = initial ? { ...initial.camera } : { x: 0, y: 0, scale: 1 };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  root.innerHTML = `<header><h1>${escape(title)}</h1><label class="chapter-label">章<select aria-label="章"></select></label></header>
    <section class="agreement" aria-label="合意用の図">
      <div class="toolbar"><div role="group" aria-label="観点" aria-describedby="perspective-help" id="perspectives"></div><div role="group" aria-label="詳しさ" id="detail"></div></div>
      <p class="perspective-help" id="perspective-help">薄い文字の観点は、この章に手順がないため選べません。</p>
      <div class="toolbar secondary"><div role="group" aria-label="見せ方" id="presentation"></div><div role="group" aria-label="操作" id="interaction"></div><button id="single-points" aria-pressed="false" title="ネットワークの観点で、図の線だけから判定します">止まる部品の印 オフ</button><span id="tentative-count"></span></div>
      <p class="emphasis-key"><span class="current-key">太線：現在の手順</span><span class="preview-key" id="preview-status">太い帯と外枠：指している手順（手順 —）</span></p>
      <p class="inspection-scope" id="inspection-scope" hidden></p>
      <p class="reader-help">「やさしく」は非エンジニア向け、「くわしく」はエンジニア向け${parameterable ? '、「詳細」は設定値も表示' : ''}。説明が1つなら共通表示。</p>
      <div class="diagram-layout"><div class="diagram-main"><p class="map-scroll-note"><span></span> <button id="locate-step" type="button" disabled>いまの手順へ</button></p><div class="canvas" tabindex="0" aria-label="図。左右の矢印キーでステップを移動、Shiftと矢印キーでスクロールできます"><svg role="img" aria-labelledby="map-title map-description"></svg></div>
      <section class="sequence-panel" aria-label="シーケンス図"><h3>シーケンス図</h3><p>横に並ぶのは、やり取りする人や窓口です。上から下へ、やり取りの順に読みます。狭い幅では横に、長い図は縦にもスクロールできます。</p><div class="sequence-scroll" tabindex="0" aria-label="シーケンス図のスクロール"></div></section></div><aside class="step-panel" aria-label="処理の一覧"><div class="step-heading"><h3 aria-live="polite" aria-atomic="true">手順の説明</h3><button id="reading-width" aria-controls="agreement-steps">最大幅で読む</button></div><ol id="agreement-steps" class="step-list" role="listbox" aria-label="処理を選ぶ。上下キーで一時表示、Enterで移動"></ol></aside></div>
      <div class="playback-panel"><footer><div class="caption" aria-live="polite" aria-atomic="true"><h2></h2><p id="explanation"></p><div id="current-facts"></div></div><nav aria-label="ステップ再生"><button id="previous" aria-label="前のステップ">←</button><span id="progress"></span><button id="next" aria-label="次のステップ">→</button><button id="play"></button><button id="loop" aria-pressed="false" title="選んだ経路で、この章を繰り返します">ループ オフ</button></nav></footer>
      <section class="branch-panel" aria-label="判定と経路" aria-live="polite"></section></div>
    </section><section class="details" aria-label="図の説明"></section>`;
  const el = <T extends Element = HTMLElement>(selector: string): T =>
    root.querySelector<T>(selector)!;
  // 対応がない既存の図では、要素も文も増やさない。
  if (traceable) {
    el('.reader-help').append(
      '「アプリの処理」は、手順に対応する API・関数・分岐。対応がない章では選べません。',
    );
    el('.reader-help').id = 'source-help';
    el('.caption').insertAdjacentHTML(
      'beforeend',
      '<button id="source-jump" hidden>対応するコードを読む</button>',
    );
    el('.diagram-layout').insertAdjacentHTML(
      'afterend',
      '<section class="source-panel" id="source-panel" tabindex="-1" aria-label="アプリの処理" hidden></section>',
    );
    el<HTMLButtonElement>('#source-jump').onclick = () => {
      const panel = el<HTMLElement>('.source-panel');
      panel.scrollIntoView({ block: 'start', behavior: 'instant' });
      panel.focus({ preventScroll: true });
    };
  }
  function renderSource(steps: AgreementStep[], step?: AgreementStep): void {
    if (!traceable) return;
    const panel = el<HTMLElement>('.source-panel');
    const shown = sourceShown();
    panel.hidden = !shown;
    el('#source-jump').hidden = !shown || !step;
    const hidePrivate = printing && !options.printPrivateSource?.();
    const key = shown
      ? JSON.stringify([cachedKey, step?.id, step && choices[step.id], hidePrivate])
      : '';
    // 一覧の確認表示でも、押下中のリンクを置き換えない。
    if (key === sourceKey) return;
    sourceKey = key;
    const focused = panel.contains(document.activeElement);
    panel.innerHTML = shown
      ? agreementSourcePanel({
          agreement,
          steps,
          step,
          position,
          choice: step && choices[step.id],
          hidePrivate,
        })
      : '';
    // 読んでいたリンクが置き換わっても、キーボードで次の手順へ進める。
    if (focused && shown) panel.focus({ preventScroll: true });
  }
  const select = el<HTMLSelectElement>('select');
  select.innerHTML = chapters
    .map(
      ({ flow, chapter }, i) =>
        `<option value="${i}">${escape(`${flow.label} / ${chapter.label}`)}</option>`,
    )
    .join('');
  select.disabled = !chapters.length;
  select.value = String(chapterIndex);
  const svg = el<SVGSVGElement>('svg');
  const canvas = el<HTMLElement>('.canvas');
  const stop = (): void => {
    playing = false;
    clearTimeout(timer);
    remaining = 3200;
    timer = undefined;
  };
  const pauseTimer = (): void => {
    if (timer !== undefined) {
      remaining = Math.max(0, due - performance.now());
      clearTimeout(timer);
      timer = undefined;
    }
  };
  function schedule(delay = remaining): void {
    if (!playing || preview() !== undefined || document.hidden) return;
    clearTimeout(timer);
    due = performance.now() + delay;
    timer = setTimeout(() => {
      timer = undefined;
      remaining = 3200;
      go(1);
      if (playing) schedule();
    }, delay);
  }
  const resetPreview = () => {
    hoverIndex = undefined;
    focusIndex = undefined;
  };
  const resetCamera = (): void => {
    camera = { x: 0, y: 0, scale: 1 };
    pointers.clear();
  };
  const currentChapter = () => chapters[chapterIndex]?.chapter;
  const path = () => agreementPlayback(map().steps, choices);
  const waiting = () => {
    const step = map().steps[position - 1];
    return !!step?.decision && !step.outcomes?.includes(choices[step.id]);
  };
  const terminal = () => map().steps[position - 1]?.terminal === true;
  const adjacentChapter = (delta: number): number | undefined => {
    for (let i = chapterIndex + delta; i >= 0 && i < chapters.length; i += delta)
      if (
        chapters[i].flow === chapters[chapterIndex]?.flow &&
        chapters[i].chapter.steps.some(
          (s) => s.perspective === perspective || s.perspective === preferredPerspective,
        )
      )
        return i;
    return undefined;
  };
  let canvasViewportKey = '';
  let cachedKey = '';
  let cachedMap: ReturnType<typeof layoutAgreement> | undefined;
  let mapError = false;
  const map = () => {
    const key = `${chapterIndex}:${perspective}:${window.innerWidth <= 700}:${parameterView}`;
    if (!cachedMap || cachedKey !== key) {
      mapError = false;
      try {
        cachedMap = currentChapter()
          ? layoutAgreement(
              agreement,
              currentChapter()!,
              perspective,
              window.innerWidth <= 700,
              parameterView,
            )
          : { width: 960, height: 420, nodes: [], groups: [], steps: [] };
      } catch {
        mapError = true;
        cachedMap = { width: 960, height: 420, nodes: [], groups: [], steps: [] };
      }
      cachedKey = key;
    }
    return cachedMap;
  };
  function segments(
    id: string,
    choices: [string, string, boolean][],
    choose: (value: string) => void,
    disabled: (value: string) => boolean = () => false,
  ): void {
    const group = el(`#${id}`);
    // focusout の再描画でも、mousedown 中のボタンを置き換えて click を失わない。
    if (!group.childElementCount)
      group.innerHTML = choices
        .map(
          ([value, label, selected]) =>
            `<button data-value="${value}" aria-pressed="${selected}">${label}</button>`,
        )
        .join('');
    group.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
      const selected = choices.find(([value]) => value === button.dataset.value)?.[2] ?? false;
      button.setAttribute('aria-pressed', String(selected));
      button.disabled = disabled(button.dataset.value!);
      if (id === 'perspectives' && button.disabled)
        button.setAttribute('aria-describedby', 'perspective-help');
      else button.removeAttribute('aria-describedby');
      button.onclick = () => {
        if (button.disabled) return;
        const value = button.dataset.value!;
        choose(value);
        draw();
        group.querySelector<HTMLButtonElement>(`[data-value="${value}"]`)?.focus();
      };
    });
  }
  function factList(facts: AgreementFact[], keys: string[]): string {
    return keys
      .map((key) => {
        const fact = facts.find((f) => f.key === key);
        const value =
          key === 'trustLevel' && fact?.state !== 'undecided' ? trustLabel(fact?.value) : undefined;
        const text = value
          ? `${value}${fact?.state === 'tentative' ? '（仮）' : ''}`
          : agreementFactDetail(fact);
        return `<span class="fact ${fact?.state === 'tentative' ? 'tentative' : ''}">${escape(factLabel(key))}：${escape(text)}</span>`;
      })
      .join('');
  }
  /**
   * 部品の中身（アイコン・名前・補助行・設定値）を上から積み、まとまり全体を枠の中央へ置く。
   * 字体ごとに上下の幅が違うため、描いた後の実寸で決める。枠に入らず外した補助行の全文を返す。
   */
  function centerNodes(nodes: ShownNode[]): string[] {
    const omitted: string[] = [];
    // 測ってから動かすと、部品ごとに配置を計算し直さずに済む。
    const measured = nodes.map((n) => {
      const node = svg.querySelector<SVGGElement>(
        `.node[data-component="${CSS.escape(n.component.id)}"]`,
      )!;
      const texts = [
        ...node.querySelectorAll<SVGTextElement>('.node-label, .node-subtitle, .node-parameter'),
      ].map((element) => {
        const box = element.getBBox();
        // 「詳細」の行は配置が 1 行 18px で高さを確保している。字面の高さが違う字体でも行の間隔を変えない。
        const height = parameterView && !element.matches('.node-label') ? 16 : box.height;
        return { element, box, height };
      });
      return { n, node, texts, icon: node.querySelector<SVGImageElement>('.node-icon') };
    });
    for (const { n, node, texts, icon } of measured) {
      const iconHeight = icon ? agreementIconSize + agreementIconGap : 0;
      const total = () => iconHeight + texts.reduce((sum, t) => sum + t.height, 0);
      const subtitles = texts.filter((t) => t.element.matches('.node-subtitle'));
      if (!parameterView && subtitles.length && total() > n.height) {
        // 14px を下回る縮小はせず、補助情報は図の下の部品説明に残す。
        const full = subtitles[0].element.querySelector('title')!.textContent!;
        omitted.push(`${n.component.label}：${full}`);
        node.querySelector('title')!.textContent += `：${full}`;
        for (const t of subtitles) {
          t.element.remove();
          texts.splice(texts.indexOf(t), 1);
        }
      }
      // 字面の高い字体で行が枠から出るときは、行の間から詰める。
      const gap = Math.min(
        nodeTextGap,
        Math.max(0, n.height - 4 - total()) / Math.max(1, texts.length - 1),
      );
      let top = n.y + (n.height - total() - gap * (texts.length - 1)) / 2;
      icon?.setAttribute('y', String(top));
      top += iconHeight;
      for (const { element, box, height } of texts) {
        const y = top + (height - box.height) / 2;
        element.setAttribute('y', String(Number(element.getAttribute('y')) + y - box.y));
        top += height + gap;
      }
    }
    return omitted;
  }
  function draw(silent = false): void {
    if (disposed) return;
    root.classList.toggle('wide-steps', wideSteps);
    const widthButton = el<HTMLButtonElement>('#reading-width');
    if (window.innerWidth < 1240 && document.activeElement === widthButton)
      el<HTMLElement>('.sequence-scroll').focus({ preventScroll: true });
    widthButton.hidden = window.innerWidth < 1240;
    widthButton.textContent = wideSteps ? '通常の幅に戻す' : '最大幅で読む';
    const heading = el('.step-heading h3'),
      headingText = wideSteps && window.innerWidth >= 1240 ? '手順の説明（最大幅）' : '手順の説明';
    if (heading.textContent !== headingText) heading.textContent = headingText;
    const displayedPosition = position;
    const previewPosition = preview();
    el('.caption').setAttribute('aria-live', !silent ? 'polite' : 'off');
    el('#preview-status').textContent =
      `太い帯と外枠：指している手順（手順 ${previewPosition ?? '—'}）`;
    const focused = root.contains(document.activeElement)
      ? (document.activeElement as HTMLElement | null)
      : null;
    const focusValue = focused?.dataset.value;
    const focusGroup = focusValue ? focused?.parentElement?.id : undefined;
    const layout = map();
    let nodes: ShownNode[] = [];
    const mapWidth = el<HTMLElement>('.diagram-layout').clientWidth;
    root.classList.toggle(
      'wide-map',
      window.innerWidth >= 1240 &&
        layout.width > mapWidth - (window.innerWidth >= 1280 ? 300 : 260),
    );
    const route = path();
    const routePositions = new Set(route);
    const restrictBuild = build && layout.steps.some((step) => !!step.decision);
    svg.style.width = `${layout.width}px`;
    svg.style.height = `${layout.height}px`;
    const step = layout.steps[displayedPosition - 1];
    el<HTMLButtonElement>('#locate-step').disabled = !step;
    const crowded =
      layout.nodes.length > 8 && layout.nodes.some((n) => n.height < 50 || n.width < 100);
    segments(
      'perspectives',
      agreementPerspectives.map((p) => [p, perspectiveLabels[p], perspective === p]),
      (value) => {
        preferredPerspective = value as AgreementPerspective;
        changeContext(chapterIndex, preferredPerspective);
        position = 0;
        resetPreview();
        stop();
        resetCamera();
      },
      (value) => !currentChapter()?.steps.some((s) => s.perspective === value),
    );
    const noDisabledPerspective = !el('#perspectives').querySelector('button:disabled');
    el('#perspective-help').hidden = noDisabledPerspective;
    if (noDisabledPerspective) el('#perspectives').removeAttribute('aria-describedby');
    else el('#perspectives').setAttribute('aria-describedby', 'perspective-help');
    segments(
      'detail',
      [
        ['simple', 'やさしく', !detailed],
        ['full', 'くわしく', detailed && !sourceShown() && !parameterView],
        ...(parameterable
          ? [['parameters', '詳細', parameterView] as [string, string, boolean]]
          : []),
        ...(traceable
          ? [['source', 'アプリの処理', sourceShown()] as [string, string, boolean]]
          : []),
      ],
      (value) => {
        sourceView = value === 'source';
        parameterView = value === 'parameters';
        detailed = value !== 'simple';
      },
      (value) => value === 'source' && !hasAgreementTrace(currentChapter()?.steps ?? []),
    );
    if (traceable) el('#detail').setAttribute('aria-describedby', 'source-help');
    segments(
      'presentation',
      [
        ['map', '地図のまま', !build],
        ['build', '描き足し', build],
      ],
      (value) => {
        build = value === 'build';
      },
    );
    segments(
      'interaction',
      [
        ['fixed', '説明（固定）', !free],
        ...(options.allowFree === false
          ? []
          : [['free', '自由に動かす', free] as [string, string, boolean]]),
      ],
      (value) => {
        free = value === 'free';
        stop();
        resetCamera();
      },
    );
    root.classList.toggle('has-current', displayedPosition > 0);
    const pending = [
      ...layout.nodes.flatMap((n) => n.component.facts),
      ...layout.steps.flatMap((s) => s.facts),
    ].filter((f) => f.state === 'tentative').length;
    el('#tentative-count').textContent = `この図の仮の情報：残り ${pending} 件`;
    const pointsButton = el<HTMLButtonElement>('#single-points');
    pointsButton.disabled = perspective !== 'network';
    pointsButton.setAttribute('aria-pressed', String(singlePoints));
    pointsButton.textContent = `止まる部品の印 ${singlePoints ? 'オン' : 'オフ'}`;
    const inspecting = singlePoints && perspective === 'network' && !!currentChapter();
    const componentLabel = (id: string) =>
      agreement.components.find((c) => c.id === id)?.label ?? id;
    const redundant = inspecting
      ? agreementRedundancies(currentChapter()!, agreement.components)
      : [];
    const points = inspecting
      ? agreementSinglePoints(currentChapter()!, componentLabel, redundant)
      : undefined;
    // 印に使った判定をそのまま渡し、再描画のたびに同じ判定を 2 回しない。
    const inspection = inspecting
      ? inspectAgreement(agreement, currentChapter()!.id, points)
      : undefined;
    const scope = el('#inspection-scope');
    scope.hidden = !inspection;
    // 図を下へ押し出さないよう、決まった場所には範囲の 1 行だけを置き、件数と印の説明は title に持たせる。
    scope.textContent = inspection ? inspectionScopeLine(inspection) : '';
    if (inspection)
      scope.title = `${inspectionSummaryLine(inspection)}。${points?.unknown ? `判断できない：${points.unknown}。` : `二重枠と ${stopImpactLabels.stop.mark}：${stopImpactLabels.stop.text}・太枠と ${stopImpactLabels.partial.mark}：${stopImpactLabels.partial.text}。`}`;
    else scope.removeAttribute('title');
    const seenNodes = new Set(
      route
        .filter((i) => i <= displayedPosition)
        .flatMap((i) => [layout.steps[i - 1].source, layout.steps[i - 1].target]),
    );
    const visible = (id: string) =>
      !build ||
      (displayedPosition > 0 &&
        (seenNodes.has(id) || !layout.steps.some((s) => s.source === id || s.target === id)));
    const active = new Set(
      step ? [step.source, ...(step.intent === 'block' ? [] : [step.target])] : [],
    );
    const description = layout.steps
      .map(
        (s, i) =>
          `${i + 1}. ${agreement.components.find((c) => c.id === s.source)?.label}から${agreement.components.find((c) => c.id === s.target)?.label}へ、${s.action}。${agreementDescription(s, detailed)}${s.decision ? ` 判定条件：${s.decision}。結果：${s.outcomes?.join('、')}。` : ''}${s.branch ? ` 経路：${s.branch} の「${s.outcome}」。` : ''}${s.terminal ? ' この応答で経路を終了。' : ''}`,
      )
      .join(' ');
    const headings = layout.groups.map((original) => {
      const group = {
        ...original,
        label: detailed
          ? original.label
          : original.label
              .replace(/^区画：/, '場所：')
              .replace(/^信頼の段階：/, '信用の度合：')
              .replace(/^システム自身の権限$/, 'システムの操作権限')
              .replace(/^共通・区分未定$/, '共通・分類未定'),
      };
      return { group, heading: agreementHeading(group) };
    });
    const bundles = new Map<string, { s: (typeof layout.steps)[number]; indexes: number[] }>();
    layout.steps.forEach((s, i) => {
      const key = agreementLineKey(s);
      const bundle = bundles.get(key) ?? { s, indexes: [] };
      bundle.indexes.push(i);
      bundles.set(key, bundle);
    });
    try {
      if (mapError) throw new Error('配置に失敗しました。');
      for (const { s, indexes } of bundles.values()) routeAgreement(layout, s, indexes[0]);
      nodes = shownNodes(layout, !detailed);
    } catch {
      stop();
      svg.innerHTML = `<title id="map-title">${escape(perspectiveLabels[perspective])}</title><desc id="map-description">線と番号が重ならない配置を作れませんでした。</desc>`;
      el('h2').textContent = '図を配置できませんでした';
      el('#explanation').textContent =
        '線と番号が重ならない配置を作れませんでした。章または観点を切り替えてください。';
      el('#current-facts').textContent = '';
      el('#progress').textContent = `0 / ${layout.steps.length}`;
      for (const id of ['previous', 'next', 'play', 'locate-step'])
        el<HTMLButtonElement>(`#${id}`).disabled = true;
      el('#play').textContent = '再生';
      el('#play').setAttribute('aria-pressed', 'false');
      el('.details').textContent = '';
      el('.branch-panel').replaceChildren();
      el('.branch-panel').hidden = true;
      el('.branch-panel').setAttribute('aria-live', 'off');
      el('.sequence-scroll').replaceChildren();
      delete svg.dataset.branchLegend;
      delete svg.dataset.inspectionLegend;
      delete svg.dataset.redundantLegend;
      delete svg.dataset.sourceLegend;
      renderSource(layout.steps);
      branchKey = '';
      position = 0;
      resetPreview();
      listKey = '';
      rebuildingList = true;
      el('.step-list').replaceChildren();
      rebuildingList = false;
      el('.caption').setAttribute('aria-live', 'polite');
      return;
    }
    let content = `<title id="map-title">${escape(perspectiveLabels[perspective])}</title><desc id="map-description">${escape([...headings.map(({ group }) => group.label), description || 'この観点のステップはありません。', ...nodes.flatMap((n) => (n.note ? [`${n.component.label}：${n.note}`] : []))].join('。'))}</desc><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto"><path d="M0 0 L10 5 L0 10 Z"/></marker></defs><g class="world" transform="translate(${camera.x} ${camera.y}) scale(${camera.scale})">`;
    content += layout.groups
      .map(
        (g) =>
          `<g class="region ${g.tentative ? 'tentative' : ''}" data-group="${escape(g.id)}" ${build && displayedPosition === 0 ? 'visibility="hidden"' : ''}><rect x="${g.x}" y="${g.y}" width="${g.width}" height="${g.height}" rx="8"/></g>`,
      )
      .join('');
    content += [...bundles.values()]
      .sort(
        (a, b) =>
          Number(a.indexes.includes(displayedPosition - 1)) -
          Number(b.indexes.includes(displayedPosition - 1)),
      )
      .map(({ s, indexes }) => {
        const i = indexes[0];
        const line = routeAgreement(layout, s, i);
        const shownIndexes = restrictBuild
          ? indexes.filter((j) => routePositions.has(j + 1) && j < displayedPosition)
          : indexes;
        const hidden =
          build && !indexes.some((j) => routePositions.has(j + 1) && j < displayedPosition);
        const active = shownIndexes.includes(displayedPosition - 1);
        const status = (
          active
            ? tentative(step.facts)
            : shownIndexes.some((j) => tentative(layout.steps[j].facts))
        )
          ? 'tentative'
          : '';
        const arrowSegment = line.points
          .slice(1)
          .map((p, j) => ({
            a: line.points[j],
            b: p,
            length: Math.hypot(p.x - line.points[j].x, p.y - line.points[j].y),
          }))
          .sort((a, b) => b.length - a.length)
          .flatMap((segment) =>
            [0.5, 0.25, 0.75].map((t) => ({
              ...segment,
              x: segment.a.x + (segment.b.x - segment.a.x) * t,
              y: segment.a.y + (segment.b.y - segment.a.y) * t,
              room: Math.min(t, 1 - t) * segment.length,
            })),
          )
          .find(
            ({ x, y, room }) =>
              room >= 10 &&
              Math.hypot(x - line.endX, y - line.endY) >= 20 &&
              !(
                x > line.badge.x - 10 &&
                x < line.badge.x + line.badge.width + 10 &&
                y > line.badge.y - 10 &&
                y < line.badge.y + line.badge.height + 10
              ),
          );
        const directionArrow =
          active && reduced.matches && s.intent === 'block' && arrowSegment
            ? (() => {
                const { a, b, length, x, y } = arrowSegment;
                const dx = (b.x - a.x) / length,
                  dy = (b.y - a.y) / length;
                return `<g mask="url(#flow-mask)"><path class="flow-direction" d="M ${x + dx * 6} ${y + dy * 6} L ${x - dx * 5 + dy * 4} ${y - dy * 5 - dx * 4} L ${x - dx * 5 - dy * 4} ${y - dy * 5 + dx * 4} Z"/></g>`;
              })()
            : '';
        const numbers = shownIndexes.map((j) => j + 1);
        const all = numbers.join('・');
        const overviewLabel = shownIndexes.length ? agreementStepLabel(shownIndexes) : '';
        const label = active ? String(displayedPosition) : overviewLabel;
        const badgeWidth = agreementStepBadgeWidth(active ? [displayedPosition - 1] : shownIndexes);
        const badge = `<rect class="step-badge" x="${line.x - badgeWidth / 2}" y="${line.y - 11}" width="${badgeWidth}" height="22" rx="11"/><text x="${line.x}" y="${line.y + 4}">${label}</text>${status ? `<text class="provisional ${line.boundary ? 'stop-status' : ''}" x="${line.x}" y="${line.y + 27}">仮</text>` : ''}`;
        return `<g class="edge ${status} ${s.intent === 'block' ? 'blocked' : ''} ${active ? 'active' : step ? 'unrelated' : ''}" data-step="${escape(s.id)}" data-current-step="${active ? escape(step.id) : ''}" data-status-side="${line.statusTop ? 'top' : 'bottom'}" data-source="${escape(s.source)}" data-target="${escape(s.target)}" ${hidden ? 'visibility="hidden"' : ''}><title>ステップ ${all}${status ? '、仮の情報あり' : ''}</title><path d="${line.d}" ${s.intent === 'block' ? '' : 'marker-end="url(#arrow)"'}/>${active && !reduced.matches ? `<g mask="url(#flow-mask)"><circle class="flow-dot" r="4" aria-hidden="true"><animateMotion dur="1.6s" repeatCount="indefinite" path="${line.d}" ${s.intent === 'block' ? 'keyPoints="0;1;1" keyTimes="0;0.8;1" calcMode="linear"' : ''}/></circle></g>` : ''}${directionArrow}${s.intent === 'block' ? `<path class="stop-mark" d="M ${line.endX - 7} ${line.endY - 7} l14 14 m0 -14 l-14 14"/>` : ''}${line.leader ? `<path class="badge-leader" d="${line.leader.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ')}"/><circle class="badge-anchor" cx="${line.leader[0].x}" cy="${line.leader[0].y}" r="3"/>` : ''}${badge}</g>`;
      })
      .join('');
    const edgeKeys =
      perspective === 'process'
        ? ['protocol']
        : perspective === 'network'
          ? ['port', 'protocol']
          : perspective === 'authentication'
            ? ['authMethod', 'tokenType', 'permissionScope']
            : ['permission', 'encryption'];
    const diagramFacts = (facts: AgreementFact[], keys: string[], includeUnknown: boolean) =>
      [...keys]
        .sort(
          (a, b) =>
            Number(facts.some((f) => f.key === b && f.state !== 'undecided')) -
            Number(facts.some((f) => f.key === a && f.state !== 'undecided')),
        )
        .flatMap((key) => {
          const values = [
            ...new Set(
              facts
                .filter((f) => f.key === key && f.state !== 'undecided')
                .map((f) => agreementFactDetail(f)),
            ),
          ];
          if (!values.length && includeUnknown) values.push('未定');
          const label =
            (
              {
                protocol: '通信',
                authMethod: '認証',
                tokenType: 'トークン',
                permissionScope: '範囲',
                permission: '許可',
              } as Record<string, string>
            )[key] || factLabel(key);
          return values.map((value) => `${label}：${value}`);
        })
        .join('／');
    // 「詳細」では観点ごとの項目に加え、書かれた設定値をすべて出す。
    const withAll = (keys: string[], facts: AgreementFact[]) =>
      parameterView ? [...new Set([...keys, ...facts.map((f) => f.key)])] : keys;
    const requests: Parameters<typeof agreementAnnotations>[1] = [];
    if (detailed) {
      for (const { s, indexes } of bundles.values()) {
        const shownIndexes = restrictBuild
          ? indexes.filter((j) => routePositions.has(j + 1) && j < displayedPosition)
          : indexes;
        const current = shownIndexes.includes(displayedPosition - 1);
        if (build && !indexes.some((j) => routePositions.has(j + 1) && j < displayedPosition))
          continue;
        if ((crowded || step) && !current) continue;
        const actualFacts = current
          ? step.facts
          : shownIndexes.flatMap((i) => layout.steps[i].facts);
        const lineKeys = withAll(edgeKeys, actualFacts);
        const text = diagramFacts(actualFacts, lineKeys, current);
        if (text) {
          const line = routeAgreement(layout, s, indexes[0]);
          requests.push({
            id: current ? step.id : s.id,
            text: `${current ? displayedPosition : agreementStepLabel(shownIndexes)} ${text}`,
            provisional: actualFacts.some(
              (f) => lineKeys.includes(f.key) && f.state === 'tentative',
            ),
            anchor: { x: line.x, y: line.y },
            // 「詳細」の長い設定値も、狭い図では線と部品の間の空きに入る幅で折り返す。
            ...(parameterView
              ? {
                  words: true,
                  maxDistance: layout.width < 700 ? 110 : 200,
                  ...(layout.width < 700
                    ? { columns: Math.floor((layout.width / 2 - 60) / 14), maxLines: 4 }
                    : {}),
                }
              : {}),
          });
        }
      }
      if (perspective === 'network')
        for (const g of layout.groups) {
          const members = layout.nodes.filter((n) => n.group === g.id);
          if (build && !members.some((n) => visible(n.component.id))) continue;
          const current = members.some(
            (n) => active.has(n.component.id) || step?.target === n.component.id,
          );
          if ((crowded || step) && !current) continue;
          const facts = members.flatMap((n) =>
            n.component.facts.filter((f) => f.key === 'zoneReason'),
          );
          const knownReasons = [
            ...new Set(
              facts.filter((f) => f.state !== 'undecided').map((f) => agreementFactDetail(f)),
            ),
          ];
          const text = knownReasons.length
            ? `理由：${knownReasons.join('／')}`
            : step && current
              ? '理由：未定'
              : '';
          if (text)
            requests.push({
              id: g.id,
              text,
              fullText: `${g.label}：${text}`,
              provisional: tentative(facts),
              anchor: { x: g.x + g.width / 2, y: g.y + 54 },
              bounds: { x: g.x + 8, y: g.y + 6, width: g.width - 16, height: g.height - 12 },
              maxLines: window.innerWidth <= 700 ? 1 : 3,
            });
        }
      if (perspective === 'network')
        for (const n of layout.nodes) {
          if (build && !visible(n.component.id)) continue;
          const current =
            !!step && (step.source === n.component.id || step.target === n.component.id);
          if ((crowded || step) && !current) continue;
          const fact = n.component.facts.find((f) => f.key === 'redundancy');
          if ((!fact || fact.state === 'undecided') && !current) continue;
          requests.push({
            id: `node:${n.component.id}`,
            text: `${n.component.label}：冗長化：${agreementFactDetail(fact)}`,
            provisional: fact?.state === 'tentative',
            anchor: { x: n.x + n.width / 2, y: n.y + n.height + 20 },
          });
        }
    }
    // 印の注記は部品のすぐ上に寄せ、隣に置けたときだけ部品名を省く。全文は title と凡例に残す。
    const pointText = (id: string, named: boolean) => {
      const impact = points!.marks.get(id)!;
      const label = layout.nodes.find((n) => n.component.id === id)!.component.label;
      return `${stopImpactLabels[impact].mark} ${stopImpactLabels[impact].text}${stopFlowSuffix(points!.flows?.get(id), componentLabel)}${named ? `：${label}` : ''}`;
    };
    // 図は枠に合わせて縮むため、画面上で 14px を割らないよう図の座標での大きさを上げる。
    const shown = svg.getBoundingClientRect();
    const scale =
      shown.width > 0 && shown.height > 0
        ? Math.min(shown.width / layout.width, shown.height / layout.height)
        : 1;
    pointFont = 0;
    // 自由な拡大縮小（camera.scale）で縮めたときも、画面上で 14px を割らないようにする。
    const font = Math.max(14, Math.ceil(14 / Math.min(1, scale * camera.scale)), pointFontFloor);
    for (const n of layout.nodes) {
      const impact = points?.marks.get(n.component.id);
      if (!impact || (build && !visible(n.component.id))) continue;
      pointFont = font;
      requests.push({
        fontSize: font,
        // 手順の ID と重ならないよう、ID に使えない空白で区切り、種類は point で示す。
        id: `point ${n.component.id}`,
        point: n.component.id,
        // 描かれた枠線・線の外側の縁どうしで 16px 以上あける。
        gap: pointNoteGap,
        text: pointText(n.component.id, false),
        provisional: false,
        anchor: { x: n.x + n.width / 2, y: n.y - pointNoteGap - (font + 12) / 2 },
      });
    }
    const currentGroups = new Set(
      layout.nodes
        .filter((n) => step && (n.component.id === step.source || n.component.id === step.target))
        .map((n) => n.group),
    );
    const priority = (r: { id: string; point?: string }) =>
      r.point !== undefined ||
      r.id === step?.id ||
      currentGroups.has(r.id) ||
      r.id === `node:${step?.source}` ||
      r.id === `node:${step?.target}`;
    // 区画内に限る注記から場所を確保し、自由に置ける線の注記で空きを塞がない。
    requests.sort(
      (a, b) =>
        Number(priority(b)) - Number(priority(a)) || Number(!!b.bounds) - Number(!!a.bounds),
    );
    // 区画の枠線も線として扱い、注記を枠線に重ねない。icon や設定値を書いていない図は
    // 「詳細」を足す前と同じ置き方のまま変えない。
    const borders = (parameterable ? layout.groups : []).flatMap((g) => [
      { x: g.x, y: g.y, width: g.width, height: 1 },
      { x: g.x, y: g.y + g.height - 1, width: g.width, height: 1 },
      { x: g.x, y: g.y, width: 1, height: g.height },
      { x: g.x + g.width - 1, y: g.y, width: 1, height: g.height },
    ]);
    // まとめた箱は、部品の間の空きにも注記を置かせない。
    const merged = nodes.filter((n) => n.note);
    // 「詳細」は周りの描画と外側の縁どうしで 16px を空け、空けられない注記は全文欄に回す。
    if (parameterView) for (const r of requests) r.clearance = 16;
    // 印の注記を部品の隣とみなす空き。「詳細」は上の空きで置くので、その分まで隣とする。
    const pointNear = parameterView
      ? Math.max(pointNoteGap, 16 + agreementStrokeAllowance)
      : pointNoteGap;
    // 枠線を避けて置けない注記だけは、図の外へ追い出さずに枠線を避けない置き方へ戻す。
    const placeAll = (list: typeof requests) => {
      const placed = agreementAnnotations(layout, list, [...merged, ...borders]);
      const missing = list.filter(
        (r) => r.clearance === undefined && !placed.some((a) => a.id === r.id),
      );
      return missing.length && borders.length
        ? [...placed, ...agreementAnnotations(layout, missing, [...merged, ...placed])]
        : placed;
    };
    const place = () => {
      let placed = placeAll(requests);
      if (layout.nodes.length > 8 && placed.length < requests.length)
        placed = placeAll(requests.filter(priority));
      return placed;
    };
    let annotations = place();
    const apart = (a: (typeof annotations)[number]) => {
      const n = layout.nodes.find((n) => n.component.id === a.point)!;
      return (
        a.x + a.width < n.x ||
        a.x > n.x + n.width ||
        a.y - (n.y + n.height) > pointNear ||
        n.y - (a.y + a.height) > pointNear
      );
    };
    const distant = new Set([
      ...annotations.filter((a) => a.point !== undefined && apart(a)).map((a) => a.point!),
      ...requests
        .filter((r) => r.point !== undefined && !annotations.some((a) => a.id === r.id))
        .map((r) => r.point!),
    ]);
    if (distant.size) {
      for (const r of requests)
        if (r.point !== undefined && distant.has(r.point)) r.text = pointText(r.point, true);
      annotations = place();
    }
    // 印の注記は、置けたかどうかに関わらず、読み上げと一覧に部品名付きの全文を残す。
    for (const a of annotations)
      if (a.point !== undefined) {
        a.text = pointText(a.point, true);
        if (a.fullText !== undefined) a.fullText = a.text;
      }
    for (const r of requests) if (r.point !== undefined) r.text = pointText(r.point, true);
    const overflowDetails = requests.filter((r) => {
      const note = annotations.find((a) => a.id === r.id);
      return !note || note.shortened;
    });
    content += annotations
      .map(
        (a) =>
          `<g class="diagram-annotation ${a.provisional ? 'tentative' : ''} ${step && !priority(a) ? 'unrelated' : ''}" data-detail="${escape(a.id)}"${a.point === undefined ? '' : ` data-point="${escape(a.point)}"`} data-shortened="${a.shortened}"><title>${escape(a.fullText ?? a.text)}</title><rect x="${a.x}" y="${a.y}" width="${a.width}" height="${a.height}" rx="3"/><text class="diagram-detail-label" x="${a.x + 5}" y="${a.y + (a.fontSize ?? 14) + 2}" ${a.fontSize ? `style="font-size:${a.fontSize}px"` : ''}>${a.lines.map((l, i) => `<tspan x="${a.x + 5}" dy="${i ? (a.fontSize ?? 14) + 4 : 0}">${escape(l)}</tspan>`).join('')}</text></g>`,
      )
      .join('');
    const maskBoxes = [
      ...nodes,
      ...[...bundles.values()].map(({ s, indexes }) => routeAgreement(layout, s, indexes[0]).badge),
      ...annotations,
    ];
    content += `<defs><mask id="flow-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="${layout.width}" height="${layout.height}"><rect x="0" y="0" width="${layout.width}" height="${layout.height}" fill="white"/>${maskBoxes.map((b) => `<rect x="${b.x - 2}" y="${b.y - 2}" width="${b.width + 4}" height="${b.height + 4}" fill="black"/>`).join('')}</mask></defs>`;
    content += headings
      .map(
        ({ group: g, heading }) =>
          `<g ${build && displayedPosition === 0 ? 'visibility="hidden"' : ''}>${svgText(heading.text, g.x + 10, g.y + 22, agreementHeadingColumns(g.width), 'region-label', undefined, heading.lines)}</g>`,
      )
      .join('');
    const omittedSubtitles: string[] = [];
    content += nodes
      .map((n) => {
        const c = n.component;
        const has = (id: string) => n.members.some((m) => m.component.id === id);
        const shown = n.members.some((m) => visible(m.component.id));
        const provisional = tentative(c.facts);
        const labelChars = Math.max(2, (n.width - 16) / n.fontSize);
        // 折り返しの行末に残る空白で、行の中央がずれないようにする。
        const labelLines = wrap(c.label, labelChars).map((line) => line.trim());
        const nodeCurrent = !!step && (has(step.source) || has(step.target));
        const subFull = agreementNodeSubtitle(c);
        const subLines = agreementSubtitleLines(c, n.width);
        const subFont = 14;
        const impact = points?.marks.get(c.id);
        const nodeTitle = `<title>${escape(c.label)}${n.note ? `：${escape(n.note)}（${escape(n.members.map((m) => m.component.label).join('、'))}）` : ''}${impact ? `：${escape(stopImpactLabels[impact].detail + stopFlowSuffix(points!.flows?.get(c.id), componentLabel))}` : ''}${provisional ? '（仮の情報あり）' : ''}${step?.intent === 'block' && has(step.target) ? '（通信を止める先）' : ''}</title>`;
        const nodeClass = `node${impact ? ` single-point ${impact}` : ''} ${provisional ? 'tentative' : ''} ${n.members.some((m) => active.has(m.component.id)) ? 'active' : step && !has(step.target) ? 'unrelated' : ''} ${step?.intent === 'block' && has(step.target) ? 'blocked-target' : ''}`;
        const nodeInner =
          impact === 'stop'
            ? `<rect class="single-point-inner" x="${n.x + 4}" y="${n.y + 4}" width="${n.width - 8}" height="${n.height - 8}" rx="4"/>`
            : '';
        // くわしくで 1 台ずつに分かれる位置を、箱の左右の縁に短い線で示す。
        const seams = n.note
          ? n.members
              .slice(1)
              .map((m, i) => {
                const above = n.members[i];
                const y = (above.y + above.height + m.y) / 2;
                return `<path class="redundant-seam" d="M ${n.x} ${y} h8 M ${n.x + n.width} ${y} h-8"/>`;
              })
              .join('')
          : '';
        const nodeBadge = provisional
          ? (() => {
              const b = agreementNodeBadge(n);
              return `<text class="node-badge" x="${b.x + b.width / 2}" y="${b.y + b.height / 2}" dominant-baseline="central">仮</text>`;
            })()
          : '';
        const center = n.x + n.width / 2;
        const icon =
          c.icon && isAgreementIconType(c.icon) && agreementIcon(c.icon)
            ? `<image class="node-icon" href="${escape(agreementIcon(c.icon)!)}" x="${center - agreementIconSize / 2}" y="${n.y}" width="${agreementIconSize}" height="${agreementIconSize}" preserveAspectRatio="xMidYMid meet"/>`
            : '';
        // 縦の位置は、描いた後に文字の高さを測って中央へ揃える（centerNodes）。
        const nodeStart = `<g class="${nodeClass}" data-component="${escape(c.id)}" data-group="${escape(n.group)}" ${n.note ? `data-members="${escape(n.members.map((m) => m.component.id).join(' '))}" ` : ''}${parameterView ? 'data-parameters="true" ' : ''}${shown ? '' : 'visibility="hidden"'}>${nodeTitle}<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="7"/>${nodeInner}${seams}${icon}${svgText(c.label, center, n.y + n.fontSize, labelChars, 'node-label', n.fontSize, labelLines)}`;
        if (parameterView) {
          // 未定の設定値は、表示中の処理の両端の部品だけに出す。高さは配置で確保したまま変えない。
          // 全文は図の下の「未定の情報」に残る。
          const rows = agreementParameterRows(c, n.width).filter(
            (r) => !r.undecided || nodeCurrent,
          );
          const sub = agreementParameterSubtitle(c, n.width);
          if (visible(c.id))
            omittedSubtitles.push(
              ...rows.filter((r) => r.shortened).map((r) => `${c.label}：${r.full}`),
            );
          return `${nodeStart}${sub.lines.map((line) => `<text class="node-subtitle" style="font-size:${subFont}px" x="${center}" y="${n.y}"><title>${escape(sub.full)}</title>${escape(line)}</text>`).join('')}${rows
            .flatMap((r) => r.lines.map((line) => ({ ...r, line })))
            .map(
              (r) =>
                `<text class="node-parameter ${r.tentative ? 'tentative' : ''}" x="${center}" y="${n.y}"><title>${escape(r.full)}</title>${escape(r.line)}</text>`,
            )
            .join('')}${nodeBadge}</g>`;
        }
        const showSubtitle = detailed && (!crowded || nodeCurrent);
        if (detailed && !showSubtitle && visible(c.id))
          omittedSubtitles.push(`${c.label}：${subFull}`);
        if (n.note)
          return `${nodeStart}${noteLines(n.note, Math.max(2, (n.width - 24) / subFont))
            .map(
              (line) =>
                `<text class="node-subtitle" style="font-size:${subFont}px" x="${center}" y="${n.y}"><title>${escape(n.note!)}</title>${escape(line)}</text>`,
            )
            .join('')}${nodeBadge}</g>`;
        return `${nodeStart}${showSubtitle ? subLines.map((line) => `<text class="node-subtitle" style="font-size:${subFont}px" x="${center}" y="${n.y}"><title>${escape(subFull)}</title>${escape(line)}</text>`).join('') : ''}${nodeBadge}</g>`;
      })
      .join('');
    content += '</g>';
    // 新しい点を古い時刻で開始してから巻き戻すと、次の周期まで始点で待ってしまう。
    svg.setCurrentTime(0);
    svg.innerHTML = content;
    const legend = agreementBranchLegend(layout.steps);
    if (legend.length) svg.dataset.branchLegend = JSON.stringify(legend);
    else delete svg.dataset.branchLegend;
    if (inspection)
      svg.dataset.inspectionLegend = JSON.stringify([
        inspectionScopeLine(inspection),
        inspectionSummaryLine(inspection),
        // 判断できない流れも消さずに凡例へ残す。
        ...inspection.results
          .filter((r) => r.note)
          .map((r) => (r.status === 'unknown' ? `判断できない：${r.note}` : r.note!)),
        ...(points?.unknown
          ? []
          : [
              `二重枠と ${stopImpactLabels.stop.mark}：${stopImpactLabels.stop.detail}／太枠と ${stopImpactLabels.partial.mark}：${stopImpactLabels.partial.detail}`,
            ]),
      ]);
    else delete svg.dataset.inspectionLegend;
    // まとめられない配置では、理由を添えて 1 台ずつ示す。
    const redundantLegend = (detailed ? [] : (layout.redundant ?? [])).map((group) => {
      const done = nodes.some((n) => n.note && n.component.id === group.members[0]);
      return `${group.label}：${agreementRedundancyNote(group)}。${done ? '1 つの箱にまとめています。箱の左右の短い線は、1 台ずつに分かれる位置です。「くわしく」で 1 台ずつ見られます。' : '図の幅や線の形を保つため、1 台ずつ表示しています。'}`;
    });
    if (redundantLegend.length) svg.dataset.redundantLegend = JSON.stringify(redundantLegend);
    else delete svg.dataset.redundantLegend;
    omittedSubtitles.push(...centerNodes(nodes));
    const fullNotes = [
      ...new Set([...overflowDetails.map((r) => r.fullText ?? r.text), ...omittedSubtitles]),
    ];
    if (fullNotes.length) svg.dataset.annotationLegend = JSON.stringify(fullNotes);
    else delete svg.dataset.annotationLegend;
    const sourceLegend = sourceShown() ? agreementSourceLegend(agreement, layout.steps) : [];
    if (sourceLegend.length) svg.dataset.sourceLegend = JSON.stringify(sourceLegend);
    else delete svg.dataset.sourceLegend;
    // 字体ごとの基準線の差を吸収し、札の枠と経路を動かさず文字を中央へ置く。
    for (const badge of svg.querySelectorAll<SVGRectElement>('.step-badge')) {
      const text = badge.nextElementSibling as SVGTextElement;
      const frame = badge.getBBox(),
        bounds = text.getBBox();
      text.setAttribute(
        'y',
        String(
          Number(text.getAttribute('y')) + frame.y + (frame.height - bounds.height) / 2 - bounds.y,
        ),
      );
      const provisional = badge.parentElement!.querySelector<SVGTextElement>('.provisional');
      if (provisional) {
        const status = provisional.getBBox();
        provisional.setAttribute(
          'y',
          String(
            Number(provisional.getAttribute('y')) +
              (badge.parentElement!.getAttribute('data-status-side') === 'top'
                ? frame.y - 8 - status.y - status.height
                : frame.y + frame.height + 8 - status.y),
          ),
        );
      }
    }
    // 混植の字面が基準線からはみ出す字体でも、注記の背景枠は動かさない。
    for (const note of svg.querySelectorAll<SVGGElement>('.diagram-annotation')) {
      const text = note.querySelector<SVGTextElement>('text')!;
      const frame = note.querySelector<SVGRectElement>('rect')!.getBBox();
      const bounds = text.getBBox();
      if (bounds.y < frame.y || bounds.y + bounds.height > frame.y + frame.height) {
        text.setAttribute(
          'y',
          String(
            Number(text.getAttribute('y')) +
              frame.y +
              (frame.height - bounds.height) / 2 -
              bounds.y,
          ),
        );
      }
      if (bounds.x < frame.x || bounds.x + bounds.width > frame.x + frame.width) {
        const shift = frame.x + (frame.width - bounds.width) / 2 - bounds.x;
        text.setAttribute('x', String(Number(text.getAttribute('x')) + shift));
        for (const line of text.querySelectorAll('tspan'))
          line.setAttribute('x', String(Number(line.getAttribute('x')) + shift));
      }
    }
    if (document.hidden) svg.pauseAnimations();
    else if (!reduced.matches) svg.unpauseAnimations();
    svg.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
    el<HTMLElement>('.map-scroll-note span').textContent =
      window.innerWidth > 700 && !free
        ? '文字を小さくせずに表示します。縦にページを送って読めます。横幅が足りないときは図の枠を横に送れます（Shift＋矢印キーでも操作できます）。'
        : '文字を小さくせずに表示します。図がはみ出すときは、枠の中を縦横に送って読めます（Shift＋矢印キーでも操作できます）。';
    el<HTMLElement>('.map-scroll-note span').hidden =
      canvas.scrollWidth <= canvas.clientWidth &&
      canvas.scrollHeight <= canvas.clientHeight &&
      window.innerWidth <= 700;
    if (previewPosition !== undefined) {
      const previewStep = layout.steps[previewPosition - 1];
      if (previewStep) {
        const bundle = [...bundles.values()].find((b) => b.indexes.includes(previewPosition - 1))!;
        const line = routeAgreement(layout, previewStep, bundle.indexes[0]);
        const layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('class', 'preview-layer');
        layer.setAttribute('aria-hidden', 'true');
        layer.setAttribute('data-preview-step', previewStep.id);
        const previewBoxes = [
          ...svg.querySelectorAll<SVGGraphicsElement>(
            '.node rect, .step-badge, .diagram-annotation rect',
          ),
        ]
          .filter((shape) => getComputedStyle(shape).visibility !== 'hidden')
          .map((shape) => shape.getBBox());
        const blocked = previewStep.intent === 'block';
        const provisional = tentative(previewStep.facts);
        // 同じ線にいまの手順があるときは、その線の色を芯に、その番号を札に残す。
        const onCurrent = bundle.indexes.includes(displayedPosition - 1);
        const stopMark = `M ${line.endX - 7} ${line.endY - 7} l14 14 m0 -14 l-14 14`;
        // まとめた札（「5 ほか12件」など）を隠しきる幅で、指している手順の番号を大きく出す。
        const numberWidth = Math.max(
          32,
          agreementStepBadgeWidth([previewPosition - 1]),
          agreementStepBadgeWidth(bundle.indexes),
        );
        const number = `<rect class="preview-number ${onCurrent ? 'current' : ''}" x="${line.x - numberWidth / 2 - 2}" y="${line.y - 14}" width="${numberWidth + 4}" height="28" rx="14"/>${onCurrent ? '' : `<text class="preview-number-label" x="${line.x}" y="${line.y}" dominant-baseline="central">${previewPosition}</text>`}`;
        layer.innerHTML = `<defs><mask id="preview-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="${layout.width}" height="${layout.height}"><rect width="${layout.width}" height="${layout.height}" fill="white"/>${previewBoxes.map((b) => `<rect x="${b.x - 2}" y="${b.y - 2}" width="${b.width + 4}" height="${b.height + 4}" fill="black"/>`).join('')}</mask><marker id="preview-arrow" viewBox="0 0 10 10" refX="13" refY="5" markerUnits="userSpaceOnUse" markerWidth="20" markerHeight="20" orient="auto"><path d="M0 0 L10 5 L0 10 Z"/></marker></defs><g mask="url(#preview-mask)"><path class="preview-casing" d="${line.d}"/><path class="preview-edge ${onCurrent ? 'current' : ''}" d="${line.d}" ${blocked ? '' : 'marker-end="url(#preview-arrow)"'}/>${onCurrent ? `<path class="preview-core-casing" d="${line.d}"/>` : ''}${onCurrent || provisional ? `<path class="preview-core ${onCurrent ? 'current' : ''} ${blocked ? 'blocked' : ''} ${provisional ? 'tentative' : ''}" d="${line.d}"/>` : ''}</g>${blocked ? `<path class="preview-stop-casing" d="${stopMark}"/><path class="preview-stop" d="${stopMark}"/>` : ''}${number}`;
        for (const box of nodes.filter((n) =>
          n.members.some((m) => [previewStep.source, previewStep.target].includes(m.component.id)),
        )) {
          const id = box.component.id;
          const node = svg.querySelector<SVGGElement>(`.node[data-component="${id}"]`)!;
          if (!box.members.some((m) => visible(m.component.id))) {
            const copy = node.cloneNode(true) as SVGGElement;
            copy.removeAttribute('visibility');
            copy.setAttribute(
              'class',
              `preview-only-node ${node.classList.contains('tentative') ? 'tentative' : ''}`,
            );
            copy.removeAttribute('data-component');
            copy.setAttribute('data-preview-component', id);
            layer.append(copy);
          }
          const frame = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          frame.setAttribute('class', 'preview-node');
          for (const [key, value] of Object.entries({
            x: box.x - 4,
            y: box.y - 4,
            width: box.width + 8,
            height: box.height + 8,
            rx: 10,
          }))
            frame.setAttribute(key, String(value));
          layer.append(frame);
        }
        if (tentative(previewStep.facts)) {
          const [place] = agreementAnnotations(
            layout,
            [
              {
                id: 'preview-status',
                text: `手順${previewPosition} 確認中：仮`,
                provisional: false,
                anchor: { x: line.x, y: line.y },
                maxLines: 1,
              },
            ],
            previewBoxes.map((box) => ({
              x: box.x - 4,
              y: box.y - 4,
              width: box.width + 8,
              height: box.height + 8,
            })),
          );
          if (place && !place.shortened) {
            const owner = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            owner.setAttribute('class', 'preview-status-owner');
            owner.setAttribute('x', String(place.x + 5));
            owner.setAttribute('y', String(place.y + 17));
            owner.textContent = `手順${previewPosition}`;
            layer.append(owner);
            const status = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            status.setAttribute('class', 'preview-provisional');
            status.style.textAnchor = 'start';
            status.setAttribute(
              'x',
              String(place.x + 5 + 38 + String(previewPosition).length * 8.4),
            );
            status.setAttribute('y', String(place.y + 17));
            status.textContent = '確認中：仮';
            layer.append(status);
          } else el('#preview-status').textContent += '、仮の情報あり';
        }
        // 確定中の図を変えず、重なる線と部品の確認表示だけを最後に描く。
        svg.querySelector('.world')!.append(layer);
      }
    }
    root.classList.toggle('free', free);
    el('h2').textContent = step
      ? `${displayedPosition}. ${layout.nodes.find((n) => n.component.id === step.source)?.component.label} → ${layout.nodes.find((n) => n.component.id === step.target)?.component.label}：${step.action}${tentative(step.facts) ? '（仮）' : ''}`
      : build
        ? '描き足し：次へ進むと図が増えます'
        : `${perspectiveLabels[perspective]}の全体像`;
    el('#explanation').textContent = step
      ? `${agreementDescription(step, detailed)}${step.intent === 'block' ? (routeAgreement(layout, step, displayedPosition - 1).boundary ? ` 境界で止める設計です${layout.groups.some((g) => [layout.nodes.find((n) => n.component.id === step.source)?.group, layout.nodes.find((n) => n.component.id === step.target)?.group].includes(g.id) && g.tentative) ? '（仮）' : ''}。` : ' 止める設計です。停止する境界は未定です。') : ''}${step.facts.some((f) => f.state === 'tentative' && agreementPermissionKeys.includes(f.key)) ? ' 許可が必要（仮）。' : ''}`
      : !layout.steps.length
        ? 'この章には、この観点のステップがありません。'
        : perspective === 'process'
          ? layout.corridors || window.innerWidth <= 700
            ? '番号の順に読みます。番号札から線をたどってください。'
            : '番号は処理の順番です。隣の列へ進み、分岐先は縦に並びます。'
          : detailed
            ? '番号の順に説明します。線は設計上の意図で、通信成立や実効権限を示しません。'
            : '番号の順に読みます。線は「どこへ届けるか・どこで止めるか」を表します。実際につながるか、操作する許可があるかは、別に確かめる必要があります。';
    el('#progress').textContent =
      `${Math.max(0, route.indexOf(displayedPosition) + 1)} / ${route.length}`;
    el<HTMLButtonElement>('#previous').disabled =
      position === 0 && adjacentChapter(-1) === undefined;
    el<HTMLButtonElement>('#next').disabled =
      waiting() ||
      (loop && !layout.steps.length) ||
      (!loop &&
        (terminal() || (position === (route.at(-1) ?? 0) && adjacentChapter(1) === undefined)));
    el<HTMLButtonElement>('#play').disabled =
      waiting() ||
      (!loop && terminal()) ||
      (!layout.steps.length && (loop || adjacentChapter(1) === undefined));
    el('#play').textContent = playing ? '一時停止' : '再生';
    el('#play').setAttribute('aria-pressed', String(playing));
    el('#loop').setAttribute('aria-pressed', String(loop));
    el('#loop').textContent = loop ? 'ループ オン' : 'ループ オフ';
    const branchPanel = el('.branch-panel');
    branchPanel.setAttribute('aria-live', !silent ? 'polite' : 'off');
    const decisionStep = layout.steps[position - 1];
    const lastDecision = route
      .filter((i) => i < position)
      .map((i) => layout.steps[i - 1])
      .reverse()
      .find((s) => !!s.decision);
    const newBranchKey = `${cachedKey}:${position}:${JSON.stringify(choices)}`;
    const branchChanged = branchKey !== newBranchKey;
    // 一覧からボタンへフォーカスが移る途中でも、押下中のボタンを置き換えない。
    if (branchChanged) {
      branchKey = newBranchKey;
      el('.playback-panel').scrollTop = 0;
      const caption = el<HTMLElement>('.caption');
      // キー操作のスクロールアニメーションも止め、次の説明を先頭から読めるようにする。
      caption.style.overflow = 'clip';
      caption.scrollTop = 0;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (!disposed) {
            caption.style.overflow = '';
            caption.scrollTop = 0;
          }
        }),
      );
      branchPanel.scrollTop = 0;
      branchPanel.replaceChildren();
      if (decisionStep?.decision) {
        const condition = document.createElement('p');
        condition.textContent = `判定条件：${decisionStep.decision}`;
        branchPanel.append(condition);
        for (const outcome of decisionStep.outcomes ?? []) {
          const button = document.createElement('button');
          button.textContent = outcome;
          button.setAttribute('aria-pressed', String(choices[decisionStep.id] === outcome));
          button.onclick = () => {
            stop();
            resetPreview();
            choices = {
              ...rewindAgreementChoices(layout.steps, choices, decisionStep.id),
              [decisionStep.id]: outcome,
            };
            go(1);
            canvas.focus({ preventScroll: true });
          };
          branchPanel.append(button);
        }
      }
      if (terminal()) {
        const message = document.createElement('p');
        message.textContent = 'この応答で経路は終了です。';
        branchPanel.append(message);
      }
      if (lastDecision && lastDecision !== decisionStep) {
        const back = document.createElement('button');
        back.textContent = '直前の分岐に戻る';
        back.onclick = () => {
          stop();
          resetPreview();
          choices = rewindAgreementChoices(layout.steps, choices, lastDecision.id);
          position = layout.steps.indexOf(lastDecision) + 1;
          draw();
          canvas.focus({ preventScroll: true });
        };
        branchPanel.append(back);
      }
      branchPanel.hidden = !branchPanel.childElementCount;
    }
    el('.sequence-scroll').innerHTML = agreementSequence(
      agreement,
      layout.steps,
      route.filter((i) => i <= displayedPosition),
      displayedPosition,
      previewPosition,
    );
    const sequence = el('.sequence-scroll');
    const message = sequence.querySelector(
      previewPosition === undefined ? '.sequence-message.active' : '.sequence-message.preview',
    );
    const sequenceKey = `${cachedKey}:${displayedPosition}:${previewPosition ?? ''}`;
    if (message && followedSequenceKey !== sequenceKey) {
      const row = message.getBoundingClientRect(),
        panel = sequence.getBoundingClientRect();
      const top =
        panel.top +
        (sequence.querySelector('.sequence-heading[data-sticky="true"]')?.getBoundingClientRect()
          .height ?? 0);
      if (row.top < top) sequence.scrollTop += row.top - top;
      else if (row.bottom > panel.bottom) sequence.scrollTop += row.bottom - panel.bottom;
      if (row.left < panel.left || row.right > panel.right)
        sequence.scrollLeft += (row.left + row.right - panel.left - panel.right) / 2;
    }
    followedSequenceKey = sequenceKey;
    const keys =
      perspective === 'process'
        ? ['protocol']
        : perspective === 'network'
          ? ['permission', 'protocol', 'port']
          : perspective === 'authentication'
            ? ['authMethod', 'tokenType', 'permissionScope']
            : ['permission', 'encryption'];
    const componentKeys =
      perspective === 'process'
        ? ['product']
        : perspective === 'network'
          ? ['zone', 'zoneReason', 'redundancy']
          : perspective === 'security'
            ? ['trustLevel']
            : [];
    // 表示枠の高さは画面で決まる。詳しさだけの切り替えでは測り直さず、スクロールの位置を保つ。
    const viewportKey = `${chapterIndex}:${perspective}:${parameterView}:${window.innerWidth}:${window.innerHeight}`;
    if (window.innerWidth > 700) {
      canvas.style.maxHeight = '';
      canvasViewportKey = '';
    } else if (!printing && canvas.offsetParent !== null && canvasViewportKey !== viewportKey) {
      canvasViewportKey = viewportKey;
      canvas.style.maxHeight = '';
      for (let pass = 0; pass < 2; pass++) {
        const available =
          window.innerHeight -
          Math.max(0, canvas.getBoundingClientRect().top) -
          (getComputedStyle(el('.playback-panel')).position === 'fixed'
            ? el('.playback-panel').getBoundingClientRect().height
            : 0) -
          8;
        canvas.style.maxHeight = `${Math.max(180, available)}px`;
        el<HTMLElement>('.map-scroll-note span').hidden =
          canvas.scrollWidth <= canvas.clientWidth &&
          canvas.scrollHeight <= canvas.clientHeight &&
          window.innerWidth <= 700;
      }
    }
    el('#current-facts').innerHTML =
      detailed && step ? factList(step.facts, withAll(keys, step.facts)) : '';
    if (sourceShown() && step)
      el('#current-facts').insertAdjacentHTML('afterbegin', agreementSourceBadge(step));
    renderSource(layout.steps, step);
    const stopTable = points
      ? stopTableHTML(
          agreementStopTable(
            currentChapter()!,
            layout.nodes.map((n) => n.component),
            points,
            redundant,
            redundant.filter((g) => nodes.some((n) => n.note && n.component.id === g.members[0])),
          ),
          escape,
        )
      : '';
    const redundantNotes = redundantLegend
      .map((text) => `<p class="redundant-note">${escape(text)}</p>`)
      .join('');
    el('.details').innerHTML =
      `${inspection ? `<section class="inspection-details" aria-label="止まる部品の点検"><p><strong>${escape(inspectionSummaryLine(inspection))}</strong></p><p>${escape(scope.title)}</p>${inspection.results.map((r) => `<p>${escape(r.label)}：${escape(r.note ?? '')}</p>`).join('')}${stopTable}</section>` : ''}<p class="design-note">図に書かれた情報を表示しています。${reduced.matches ? '視差効果を減らす設定：動きなし。' : ''}</p>${redundantNotes}${detailed ? `<div class="component-details">${layout.nodes.map((n) => `<p><strong>${escape(n.component.label)}</strong>　${escape(n.component.role)} ${factList([...n.component.facts, ...(n.component.product ? [{ key: 'product', state: 'confirmed' as const, value: n.component.product }] : [])], withAll([...new Set([...componentKeys, 'product'])], n.component.facts))}</p>`).join('')}</div>` : ''}`;
    const newListKey = `${cachedKey}:${detailed}:${sourceShown()}:${parameterView}:${route.join(',')}`;
    if (listKey !== newListKey) {
      listKey = newListKey;
      rebuildingList = true;
      el('.step-list').innerHTML = `${layout.steps
        .filter((_s, i) => route.includes(i + 1))
        .map(
          (s) =>
            `<li role="option" tabindex="-1" data-position="${layout.steps.indexOf(s) + 1}" value="${layout.steps.indexOf(s) + 1}" class="${tentative(s.facts) ? 'tentative' : ''}"><span class="step-indicator" aria-hidden="true">▶</span><strong>${escape(s.action)}</strong>${tentative(s.facts) ? '（仮）' : ''}：${escape(agreementDescription(s, detailed))} ${s.intent === 'block' ? '<b class="block-label">止める設計</b>' : ''}${sourceShown() ? agreementSourceBadge(s) : ''}${
              detailed
                ? factList(s.facts, withAll(keys, s.facts))
                : factList(
                    s.facts,
                    keys.filter(
                      (key) => !s.facts.some((f) => f.key === key && f.state !== 'undecided'),
                    ),
                  ) +
                  s.facts
                    .filter(
                      (f) => agreementPermissionKeys.includes(f.key) && f.state === 'tentative',
                    )
                    .map(() => '<span class="fact tentative">許可が必要（仮）</span>')
                    .join('')
            }</li>`,
        )
        .join('')}`;
      if (focused?.dataset.position) {
        const list = el('.step-list');
        // 次章に同じ番号がなくても、フォーカスを図の外へ落とさない。
        const destination =
          list.querySelector<HTMLElement>(`[data-position="${focused.dataset.position}"]`) ??
          list.querySelector<HTMLElement>(`[data-position="${position || 1}"]`) ??
          canvas;
        destination.focus({ preventScroll: true });
      }
      rebuildingList = false;
    }
    el('.step-list')
      .querySelectorAll<HTMLElement>('li')
      .forEach((row) => {
        const current = Number(row.dataset.position) === displayedPosition;
        if (current) row.setAttribute('aria-current', 'step');
        else row.removeAttribute('aria-current');
        row.classList.toggle('current', current);
        row.classList.toggle('preview', Number(row.dataset.position) === previewPosition);
        row.setAttribute('aria-selected', String(Number(row.dataset.position) === position));
        row.tabIndex = Number(row.dataset.position) === (focusIndex ?? (position || 1)) ? 0 : -1;
      });

    if (preview() === undefined) {
      const key = `${cachedKey}:${detailed}:${position}:${window.innerWidth >= 1240}:${wideSteps}`;
      if (key !== followedKey && window.innerWidth >= 1240 && !wideSteps) {
        const row = el('.step-list').querySelector<HTMLElement>('[aria-current="step"]');
        if (row) {
          if (
            !root.classList.contains('wide-map') ||
            (el('.step-panel').getBoundingClientRect().top <
              el('.playback-panel').getBoundingClientRect().top - 80 &&
              el('.step-panel').getBoundingClientRect().bottom > 0)
          )
            revealRow(row, false, false);
        } else if (position === 0) {
          el('.step-panel').style.maxHeight = '';
          el('.step-panel').scrollTop = 0;
        }
      }
      followedKey = key;
    }
    if (overflowDetails.length)
      el('.details').insertAdjacentHTML(
        'beforeend',
        `<section class="annotation-details ${requests.some((r) => !annotations.some((a) => a.id === r.id)) ? 'detail-overflow' : ''}" aria-label="注記の全文"><p>注記の全文（図で省略した情報）</p><ul>${overflowDetails.map((r) => `<li data-detail-full="${escape(r.id)}">${escape(r.fullText ?? r.text)}</li>`).join('')}</ul></section>`,
      );
    if (focusGroup && focusValue) {
      const target = el(`#${focusGroup}`).querySelector<HTMLButtonElement>(
        `[data-value="${focusValue}"]`,
      );
      (target?.disabled ? canvas : target)?.focus({ preventScroll: true });
    } else if (focused instanceof HTMLButtonElement && focused.disabled)
      canvas.focus({ preventScroll: true });
    const unresolved = layout.nodes.flatMap((n) =>
      [
        ...new Set([
          ...componentKeys,
          'product',
          ...n.component.facts.filter((f) => f.state === 'undecided').map((f) => f.key),
        ]),
      ].flatMap((key) => {
        const fact = n.component.facts.find((f) => f.key === key);
        if (key === 'product' && !fact && n.component.product) return [];
        return !fact || fact.state === 'undecided'
          ? [`${n.component.label}：${factLabel(key)}は未定`]
          : [];
      }),
    );
    unresolved.push(
      ...layout.steps.flatMap((s, i) =>
        [
          ...new Set([
            ...edgeKeys,
            ...s.facts.filter((f) => f.state === 'undecided').map((f) => f.key),
          ]),
        ]
          .filter((key) => !s.facts.some((f) => f.key === key && f.state !== 'undecided'))
          .map((key) => `処理${i + 1}：${factLabel(key)}は未定`),
      ),
    );
    if (unresolved.length)
      el('.details').insertAdjacentHTML(
        'beforeend',
        `<section class="undecided-information" aria-label="未定の情報"><p>未定の情報</p><ul>${unresolved.map((text) => `<li>${escape(text)}</li>`).join('')}</ul></section>`,
      );
    const pendingFacts = [
      ...layout.nodes.flatMap((n) =>
        n.component.facts
          .filter((f) => f.state === 'tentative')
          .map((f) => ({ owner: n.component.label, fact: f })),
      ),
      ...layout.steps.flatMap((s) =>
        s.facts.filter((f) => f.state === 'tentative').map((f) => ({ owner: s.action, fact: f })),
      ),
    ];
    if (silent)
      requestAnimationFrame(() => {
        if (!disposed && preview() === undefined) {
          el('.caption').setAttribute('aria-live', 'polite');
          el('.branch-panel').setAttribute('aria-live', 'polite');
        }
      });
    if (pendingFacts.length)
      el('.details').insertAdjacentHTML(
        'beforeend',
        `<section aria-label="仮の情報"><p>仮の情報 ${pendingFacts.length} 件</p><ul class="pending-facts">${pendingFacts.map(({ owner, fact }) => `<li class="fact tentative">${escape(owner)}：${escape(factLabel(fact.key))} — ${escape(agreementFactDetail(fact))}</li>`).join('')}</ul></section>`,
      );
    const caption = el<HTMLElement>('.caption');
    caption.tabIndex =
      window.innerWidth <= 700 &&
      window.innerHeight <= 600 &&
      caption.scrollHeight > caption.clientHeight + 1
        ? 0
        : -1;
    if (branchChanged && waiting()) {
      const panel = el('.playback-panel');
      panel.scrollTop += Math.max(
        0,
        branchPanel.getBoundingClientRect().bottom - panel.getBoundingClientRect().bottom,
      );
      const button = branchPanel.querySelector('button');
      if (button)
        branchPanel.scrollTop += Math.max(
          0,
          button.getBoundingClientRect().bottom - branchPanel.getBoundingClientRect().bottom + 4,
        );
    }
    // 描く前の見積もりは前の図の枠で測るため、描いた後の実際の縮小で確かめる。
    const needed = neededPointFont();
    if (needed > pointFont && pointFont && !pointFontFloor) {
      pointFontFloor = needed;
      draw(true);
      pointFontFloor = 0;
    }
  }
  /** 今の図の縮小で、印の注記が画面上 14px 以上になる図の座標での大きさ。 */
  function neededPointFont(): number {
    const scale = svg.getScreenCTM()?.a;
    return scale ? Math.max(14, Math.ceil(14 / Math.min(1, scale * camera.scale))) : 14;
  }
  function go(delta: number): void {
    resetPreview();
    const first = delta > 0 ? agreementLoopStart(map().steps, choices, position, loop) : undefined;
    if (first !== undefined) {
      position = first;
      draw();
      return;
    }
    if (delta > 0 && (waiting() || terminal())) {
      stop();
      draw();
      return;
    }
    const route = path();
    const adjacent = adjacentChapter(delta > 0 ? 1 : -1);
    if (
      ((delta > 0 && position === (route.at(-1) ?? 0)) || (delta < 0 && position === 0)) &&
      adjacent !== undefined
    ) {
      changeContext(
        adjacent,
        chapterPerspective(chapters[adjacent].chapter, preferredPerspective, perspective),
      );
      select.value = String(chapterIndex);
      resetCamera();
      position = delta > 0 ? (path()[0] ?? 0) : (path().at(-1) ?? 0);
    } else {
      const index = route.indexOf(position);
      position = delta > 0 ? (route[index + 1] ?? position) : (route[index - 1] ?? 0);
    }
    if (
      waiting() ||
      (!(loop && playing) &&
        (terminal() || (position === (path().at(-1) ?? 0) && adjacentChapter(1) === undefined)))
    )
      stop();
    draw();
  }
  el<HTMLButtonElement>('#previous').onclick = () => {
    stop();
    go(-1);
  };
  el<HTMLButtonElement>('#next').onclick = () => {
    stop();
    go(1);
  };
  el<HTMLButtonElement>('#play').onclick = () => {
    if (playing) {
      stop();
      draw();
      return;
    }
    resetPreview();
    if (waiting() || (!loop && terminal())) return;
    if (agreementLoopStart(map().steps, choices, position, loop) !== undefined) {
      position = 0;
    } else if (!loop && position === (path().at(-1) ?? 0) && adjacentChapter(1) === undefined) {
      const first = chapters.findIndex(
        ({ flow, chapter }) =>
          flow === chapters[chapterIndex]?.flow &&
          chapter.steps.some(
            (s) => s.perspective === perspective || s.perspective === preferredPerspective,
          ),
      );
      if (first >= 0) {
        changeContext(
          first,
          chapterPerspective(chapters[first].chapter, preferredPerspective, perspective),
        );
        select.value = String(first);
      }
      position = 0;
      for (const [index, item] of chapters.entries())
        if (item.flow === chapters[chapterIndex]?.flow)
          for (const view of agreementPerspectives)
            delete choicesByContext[contextKey(index, view)];
      choices = {};
    }
    free = false;
    resetCamera();
    playing = true;
    go(1);
    if (playing) schedule(3200);
  };
  el<HTMLButtonElement>('#single-points').onclick = () => {
    singlePoints = !singlePoints;
    draw(true);
    el<HTMLButtonElement>('#single-points').focus();
  };
  el<HTMLButtonElement>('#loop').onclick = () => {
    loop = !loop;
    if (
      !loop &&
      playing &&
      (terminal() || (position === path().at(-1) && adjacentChapter(1) === undefined))
    )
      stop();
    draw(true);
  };
  el<HTMLButtonElement>('#reading-width').onclick = () => {
    wideSteps = !wideSteps;
    root.classList.toggle('wide-steps', wideSteps);
    el<HTMLElement>('.step-panel').style.maxHeight = '';
    followedKey = '';
    followedSequenceKey = '';
    el('.step-panel').scrollIntoView({ block: 'start', behavior: 'instant' });
    draw(true);
    const current = el('.step-list').querySelector<HTMLElement>('[aria-current="step"]');
    if (wideSteps && current) revealRow(current);
  };
  select.onchange = () => {
    stop();
    resetPreview();
    const nextIndex = Number(select.value);
    changeContext(nextIndex, chapterPerspective(chapters[nextIndex].chapter, preferredPerspective));
    position = 0;
    resetCamera();
    draw();
  };
  const list = el<HTMLOListElement>('.step-list');
  function revealRow(row: HTMLElement, inPage = false, allowPage = true): void {
    if (window.innerWidth < 1240 || wideSteps || inPage) {
      const bounds = row.getBoundingClientRect();
      const bottom =
        Math.min(window.innerHeight, el('.playback-panel').getBoundingClientRect().top) - 8;
      const top =
        wideSteps && window.innerWidth >= 1240 && !inPage
          ? el('.step-heading').getBoundingClientRect().height + 8
          : 8;
      if (bounds.height > bottom - top) {
        if (bounds.top < top || bounds.top >= bottom) window.scrollBy(0, bounds.top - top);
      } else if (bounds.bottom > bottom) window.scrollBy(0, bounds.bottom - bottom);
      else if (bounds.top < top) window.scrollBy(0, bounds.top - top);
      return;
    }
    const panel = el<HTMLElement>('.step-panel');
    let top = panel.getBoundingClientRect().top;
    let bottom =
      Math.min(window.innerHeight, el('.playback-panel').getBoundingClientRect().top) - 8;
    const minimum =
      el('.step-heading').getBoundingClientRect().height +
      Math.max(
        ...[...list.children].map((child) => Math.min(child.getBoundingClientRect().height, 160)),
      ) +
      16;
    if (top >= bottom - minimum && allowPage) {
      window.scrollBy(0, top - 8);
      top = panel.getBoundingClientRect().top;
      bottom = Math.min(window.innerHeight, el('.playback-panel').getBoundingClientRect().top) - 8;
    }
    // 固定操作部に覆われる部分を一覧のスクロール領域に含めない。
    panel.style.maxHeight = `${Math.max(minimum, bottom - top)}px`;
    const a = row.getBoundingClientRect(),
      b = panel.getBoundingClientRect();
    const visibleTop = Math.max(b.top, el('.step-heading').getBoundingClientRect().bottom) + 8;
    if (a.top < visibleTop || a.height > b.bottom - visibleTop - 8)
      panel.scrollTop += a.top - visibleTop;
    else if (a.bottom > b.bottom - 8) panel.scrollTop += a.bottom - b.bottom + 8;
  }
  for (const selector of ['.sequence-scroll', '#reading-width']) {
    el<HTMLElement>(selector).onfocus = (event) => {
      const target = event.currentTarget as HTMLElement;
      if (target.matches(':focus-visible'))
        requestAnimationFrame(() => {
          if (!disposed && document.activeElement === target && !target.hidden)
            revealRow(target, true);
        });
    };
  }

  const rowPosition = (target: EventTarget | null): number | undefined => {
    const row = target instanceof Element ? target.closest<HTMLElement>('.step-list li') : null;
    return row && list.contains(row) ? Number(row.dataset.position) : undefined;
  };
  function previewChanged(): void {
    if (preview() !== undefined) pauseTimer();
    else if (playing && timer === undefined) schedule();
    draw(true);
  }
  list.onpointerover = (e) => {
    if (e.pointerType === 'touch') return;
    const before = preview();
    focusFirst = false;
    hoverIndex = rowPosition(e.target);
    if (before !== preview()) previewChanged();
  };
  list.onpointerout = (e) => {
    if (e.pointerType === 'touch') return;
    const before = preview();
    hoverIndex = rowPosition(e.relatedTarget);
    if (before !== preview()) {
      if (
        preview() === undefined &&
        !(e.relatedTarget instanceof Element && e.relatedTarget.closest('.step-panel'))
      )
        followedKey = '';
      previewChanged();
    }
  };
  list.addEventListener('focusin', (e) => {
    if (rebuildingList) return;
    const before = preview();
    focusFirst = true;
    focusIndex = rowPosition(e.target);
    if (before !== preview()) previewChanged();
    if (e.target instanceof HTMLElement) {
      const target = e.target;
      if (target.matches(':focus-visible')) {
        if (window.innerWidth >= 1240 && !wideSteps) revealRow(target);
        else
          requestAnimationFrame(() => {
            if (!disposed && document.activeElement === target) revealRow(target);
          });
      }
    }
  });
  list.addEventListener('focusout', (e) => {
    if (rebuildingList) return;
    const before = preview();
    focusIndex = rowPosition(e.relatedTarget);
    if (before !== preview()) {
      if (preview() === undefined) followedKey = '';
      previewChanged();
    }
  });
  const commitRow = (target: EventTarget | null, keyboard = false) => {
    const next = rowPosition(target);
    if (next !== undefined) {
      stop();
      focusIndex = keyboard ? next : undefined;
      position = next;
      if (waiting() || terminal()) stop();
      draw();
    }
  };
  list.onclick = (e) => commitRow(e.target);
  list.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      commitRow(e.target, true);
    } else if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      const index = rowPosition(e.target) ?? 1;
      const route = path();
      const next =
        e.key === 'Home'
          ? route[0]
          : e.key === 'End'
            ? route.at(-1)
            : route[
                Math.max(
                  0,
                  Math.min(
                    route.length - 1,
                    route.indexOf(index) + (e.key === 'ArrowDown' ? 1 : -1),
                  ),
                )
              ];
      const row = list.querySelector<HTMLElement>(`[data-position="${next}"]`);
      row?.focus({ preventScroll: window.innerWidth >= 1240 });
      if (row && (window.innerWidth < 1240 || wideSteps)) revealRow(row);
    }
  };
  const visibilityChange = () => {
    if (document.hidden) {
      pauseTimer();
      svg.pauseAnimations();
    } else {
      if (!reduced.matches) svg.unpauseAnimations();
      if (playing && timer === undefined) schedule();
    }
  };
  document.addEventListener('visibilitychange', visibilityChange);
  el<HTMLButtonElement>('#locate-step').onclick = () => {
    const badge = svg.querySelector<SVGGraphicsElement>('.edge.active .step-badge');
    if (!badge) return;
    if (window.innerWidth > 700) {
      badge.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      return;
    }
    canvas.scrollIntoView({ block: 'start', behavior: 'instant' });
    const bounds = badge.getBoundingClientRect(),
      frame = canvas.getBoundingClientRect();
    canvas.scrollBy({
      left: bounds.x + bounds.width / 2 - frame.x - canvas.clientWidth / 2,
      top: bounds.y + bounds.height / 2 - frame.y - canvas.clientHeight / 3,
      behavior: 'instant',
    });
  };
  const keydown = (event: KeyboardEvent): void => {
    if (event.target instanceof Element && event.target.closest('.sequence-scroll')) return;
    if (event.target instanceof HTMLSelectElement || event.altKey || event.ctrlKey || event.metaKey)
      return;
    if (
      event.target === canvas &&
      event.shiftKey &&
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
    ) {
      event.preventDefault();
      const vertical =
        event.key === 'ArrowUp'
          ? -window.innerHeight * 0.8
          : event.key === 'ArrowDown'
            ? window.innerHeight * 0.8
            : 0;
      if (window.innerWidth > 700 && !free && vertical) {
        window.scrollBy({ top: vertical, behavior: 'instant' });
        return;
      }
      canvas.scrollBy({
        left:
          event.key === 'ArrowLeft'
            ? -canvas.clientWidth * 0.8
            : event.key === 'ArrowRight'
              ? canvas.clientWidth * 0.8
              : 0,
        top:
          event.key === 'ArrowUp'
            ? -canvas.clientHeight * 0.8
            : event.key === 'ArrowDown'
              ? canvas.clientHeight * 0.8
              : 0,
        behavior: 'instant',
      });
      return;
    }
    if (free && event.target === canvas && ['+', '-', '0'].includes(event.key)) {
      event.preventDefault();
      if (event.key === '0') resetCamera();
      else
        camera.scale = Math.max(
          0.5,
          Math.min(3, camera.scale * (event.key === '+' ? 1.15 : 1 / 1.15)),
        );
      paintCamera();
      return;
    }
    const movementKey = event.key.toLowerCase();
    if (free && event.target === canvas && ['w', 'a', 's', 'd'].includes(movementKey)) {
      event.preventDefault();
      camera.x += movementKey === 'a' ? 30 : movementKey === 'd' ? -30 : 0;
      camera.y += movementKey === 'w' ? 30 : movementKey === 's' ? -30 : 0;
      paintCamera();
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      stop();
      go(event.key === 'ArrowRight' ? 1 : -1);
    }
  };
  root.addEventListener('keydown', keydown);
  const pointers = new Map<number, { x: number; y: number }>();
  const paintCamera = (): void => {
    svg
      .querySelector('.world')
      ?.setAttribute('transform', `translate(${camera.x} ${camera.y}) scale(${camera.scale})`);
    // 縮小の割合が変わったら、印の注記の大きさを合わせて描き直す。
    if (pointFont && neededPointFont() !== pointFont) draw(true);
  };
  canvas.onpointerdown = (event) => {
    if (!free) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    canvas.setPointerCapture(event.pointerId);
  };
  canvas.onpointermove = (event) => {
    const old = pointers.get(event.pointerId);
    if (!free || !old) return;
    const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      const before = Math.hypot(old.x - other.x, old.y - other.y);
      const after = Math.hypot(event.clientX - other.x, event.clientY - other.y);
      camera.scale = Math.max(0.5, Math.min(3, (camera.scale * after) / Math.max(1, before)));
    } else {
      const ratio = 1 / (svg.getScreenCTM()?.a ?? 1);
      camera.x += (event.clientX - old.x) * ratio;
      camera.y += (event.clientY - old.y) * ratio;
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    paintCamera();
  };
  canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
      (event) => {
        pointers.delete(event.pointerId);
      };
  const wheel = (event: WheelEvent): void => {
    if (!free) return;
    event.preventDefault();
    if (event.ctrlKey || (!event.shiftKey && Math.abs(event.deltaY) >= Math.abs(event.deltaX)))
      camera.scale = Math.max(0.5, Math.min(3, camera.scale * Math.exp(-event.deltaY * 0.01)));
    else {
      const ratio = 1 / (svg.getScreenCTM()?.a ?? 1);
      camera.x -= event.deltaX * ratio;
      camera.y -= event.deltaY * ratio;
    }
    paintCamera();
  };
  canvas.addEventListener('wheel', wheel, { passive: false });
  const motionChange = (): void => draw();
  reduced.addEventListener('change', motionChange);
  const resize = (): void => {
    resetCamera();
    el('.step-panel').style.maxHeight = '';
    followedKey = '';
    followedSequenceKey = '';
    draw();
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.matches('.step-list li:focus-visible'))
      revealRow(focused);
  };
  let listScrollFrame = 0,
    listVisibleKey = '';
  const followList = (): void => {
    if (listScrollFrame) return;
    listScrollFrame = requestAnimationFrame(() => {
      listScrollFrame = 0;
      if (
        window.innerWidth < 1240 ||
        wideSteps ||
        !root.classList.contains('wide-map') ||
        preview() !== undefined
      )
        return;
      const key = `${cachedKey}:${position}:${detailed}:${window.innerHeight}`;
      if (key === listVisibleKey) return;
      const bounds = el('.step-panel').getBoundingClientRect();
      if (bounds.top < 0 || bounds.top > el('.playback-panel').getBoundingClientRect().top - 240)
        return;
      const row = list.querySelector<HTMLElement>('[aria-current="step"]');
      if (row) {
        revealRow(row, false, false);
        listVisibleKey = key;
      }
    });
  };
  window.addEventListener('scroll', followList, { passive: true });
  window.addEventListener('resize', resize);
  // 文字の読み込みや周りの欄の高さの変化でも図の枠は変わるため、枠の大きさの変化を見て測り直す。
  const pointFontWatcher = new ResizeObserver(() =>
    requestAnimationFrame(() => {
      if (pointFont && neededPointFont() !== pointFont) draw(true);
    }),
  );
  pointFontWatcher.observe(svg);
  const beforePrint = () => {
    printing = true;
    draw(true);
  };
  const afterPrint = () => {
    printing = false;
    draw(true);
  };
  window.addEventListener('beforeprint', beforePrint);
  window.addEventListener('afterprint', afterPrint);
  position = Math.max(0, Math.min(position, map().steps.length));
  if (!path().includes(position)) position = 0;
  draw();
  const dispose = () => {
    disposed = true;
    stop();
    document.removeEventListener('visibilitychange', visibilityChange);
    root.removeEventListener('keydown', keydown);
    canvas.removeEventListener('wheel', wheel);
    reduced.removeEventListener('change', motionChange);
    window.removeEventListener('resize', resize);
    pointFontWatcher.disconnect();
    window.removeEventListener('scroll', followList);
    cancelAnimationFrame(listScrollFrame);
    window.removeEventListener('beforeprint', beforePrint);
    window.removeEventListener('afterprint', afterPrint);
    root.replaceChildren();
  };
  return Object.assign(dispose, {
    getState: (): AgreementViewState => {
      saveChoices();
      return {
        chapterIndex,
        perspective,
        preferredPerspective,
        detailed,
        ...(sourceView ? { sourceView } : {}),
        ...(parameterView ? { parameterView } : {}),
        loop,
        wideSteps,
        ...(singlePoints ? { singlePoints } : {}),
        build,
        free,
        position,
        choices: { ...choices },
        choicesByContext: structuredClone(choicesByContext),
        camera: { ...camera },
      };
    },
  });
}
