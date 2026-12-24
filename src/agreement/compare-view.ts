import {
  compareAgreements,
  type AgreementComparison,
  type AgreementSide,
} from '../core/agreement-compare.js';
import { agreementDraftMaxBytes, type EditorOptions } from '../core/agreement-editor.js';
import { layoutAgreement, perspectiveLabels } from '../core/agreement-view.js';
import {
  absentAfter,
  absentBefore,
  compareMarkLabels,
  compareStatusLabels,
  comparisonSummary,
} from '../core/comparison.js';
import { agreementPerspectives } from '../core/model.js';
import type { Agreement, AgreementChapter, AgreementPerspective } from '../core/model.js';
import { sideLabels, sides, tableHTML, type Side } from '../compare/table.js';
import { button, esc } from '../html.js';
import { arrangeAgreementFigure, drawAgreementFigure } from './figure.js';

export interface NamedDesign {
  agreement: Agreement;
  options: EditorOptions;
  name: string;
}
interface Loaded extends NamedDesign {
  chapterId: string;
}
const chaptersOf = (agreement: Agreement) =>
  agreement.flows.flatMap((flow) => flow.chapters.map((chapter) => ({ flow, chapter })));
const absent: Record<Side, string> = { before: absentBefore, after: absentAfter };

/**
 * 合意用の 2 つの章を見比べる画面。判定はすべて compare と同じ処理の結果を使い、ここでは決めない。
 * 図は書き換えず、編集は呼び出し元の画面に戻って行う。
 */
export function mountAgreementComparison(
  root: HTMLElement,
  actions: {
    read: (name: string, text: string) => Omit<NamedDesign, 'name'>;
    close: () => void;
    edit: (after: NamedDesign, chapterId: string, perspective: AgreementPerspective) => void;
  },
) {
  let open = false;
  let loaded: Partial<Record<Side, Loaded>> = {};
  let errors: Partial<Record<Side, string>> = {};
  const generation = { before: 0, after: 0 };
  let perspective: AgreementPerspective = 'process';
  /** 選んだ観点。その手順がない章へ替えて別の観点を出しても、ある章へ戻れば出し直す。 */
  let preferred: AgreementPerspective = 'process';
  /** 観点ごとの比較。両方の図がそろうまでは undefined。 */
  let results: Record<AgreementPerspective, AgreementComparison> | undefined;
  let scenario = '';
  let selected: number | undefined;
  /** 狭い幅で出している方の図。 */
  let shown: Side = 'after';
  /** 手順の ID から、同じ線にまとめて描いた先頭の手順の ID を引く。 */
  const lineOf: Record<Side, Map<string, string>> = { before: new Map(), after: new Map() };
  const narrow = matchMedia('(max-width: 700px)');

  const chapterOf = ({ agreement, chapterId }: Loaded): AgreementChapter =>
    chaptersOf(agreement).find(({ chapter }) => chapter.id === chapterId)!.chapter;
  const hasSteps = (side: Side, view: AgreementPerspective) =>
    chapterOf(loaded[side]!).steps.some((s) => s.perspective === view);
  function update(): void {
    selected = undefined;
    const { before, after } = loaded;
    if (before && after) {
      const [x, y] = [before, after].map((l): AgreementSide => ({
        agreement: l.agreement,
        chapter: chapterOf(l),
      }));
      results = Object.fromEntries(
        agreementPerspectives.map((p) => [p, compareAgreements(x, y, p)]),
      ) as Record<AgreementPerspective, AgreementComparison>;
      const usable = (p: AgreementPerspective) => sides.some((side) => hasSteps(side, p));
      perspective = [preferred, ...agreementPerspectives].find(usable) ?? preferred;
    } else results = undefined;
    keepScenario();
  }
  function keepScenario(): void {
    if (!results?.[perspective].stops?.some((s) => s.id === scenario)) scenario = '';
  }
  /** もう片方と同じ ID の章があればそれを、なければ最初の章を選ぶ。 */
  function load(side: Side, design: NamedDesign, chapterId?: string): void {
    const chapters = chaptersOf(design.agreement).map(({ chapter }) => chapter);
    if (!chapters.length) throw new Error('この設計には章がないため比べられません。');
    const wanted = chapterId ?? loaded[side === 'before' ? 'after' : 'before']?.chapterId;
    loaded[side] = {
      ...design,
      chapterId: (chapters.find((c) => c.id === wanted) ?? chapters[0]).id,
    };
    root.querySelector(`#compare-${side}-chapter`)!.innerHTML = chaptersOf(design.agreement)
      .map(
        ({ flow, chapter }) =>
          `<option value="${esc(chapter.id)}">${esc(`${flow.label} / ${chapter.label}`)}</option>`,
      )
      .join('');
  }

  function figureHTML(side: Side): string {
    const comparison = results![perspective];
    const picked = selected === undefined ? undefined : comparison.changes[selected];
    const chosen = comparison.stops?.find((s) => s.id === scenario);
    const unknown = comparison.points?.[side === 'before' ? 0 : 1].unknown;
    const notes = [
      ...(hasSteps(side, perspective) ? [] : ['この章には、この観点の手順がありません。']),
      ...(unknown ? [`1 か所で止まる部品は判断できない：${unknown}`] : []),
      ...(chosen ? [`${chosen.label}：${chosen[side]}`] : []),
      ...(picked && picked[side] === undefined
        ? [`${picked.label}：${absent[side]}。もう片方の図に近い位置を出しています。`]
        : []),
    ];
    const prefix = `compare-${side}-`;
    return `<section class="compare-figure ${shown === side ? 'shown' : ''}" data-side="${side}" aria-label="${sideLabels[side]}の図"><h3>${sideLabels[side]}：${esc(chapterOf(loaded[side]!).label)}</h3><div class="compare-figure-notes">${notes.map((n) => `<p>${esc(n)}</p>`).join('')}</div><div class="compare-scroll" tabindex="0" role="group" aria-label="${sideLabels[side]}の図のスクロール領域"><svg role="img" aria-labelledby="${prefix}map-title ${prefix}map-description"></svg></div></section>`;
  }
  /** 文字の高さを測って描くので、画面に置いた後で呼ぶ。 */
  function drawFigure(side: Side): void {
    const { agreement } = loaded[side]!;
    const section = root.querySelector(`[data-side="${side}"]`)!;
    const svg = section.querySelector('svg')!;
    const comparison = results![perspective];
    const addNote = (text: string) => {
      const note = document.createElement('p');
      note.textContent = text;
      section.querySelector('.compare-figure-notes')!.append(note);
    };
    lineOf[side].clear();
    let layout: ReturnType<typeof layoutAgreement>;
    let arranged: ReturnType<typeof arrangeAgreementFigure>;
    try {
      layout = layoutAgreement(agreement, chapterOf(loaded[side]!), perspective, narrow.matches);
      // 変えた部品が箱の中に隠れないよう、1 台あれば動く組も 1 台ずつ描く。
      arranged = arrangeAgreementFigure(layout, false);
    } catch {
      svg.remove();
      addNote('線と番号が重ならない配置を作れないため、図を出せません。上の表で確かめてください。');
      return;
    }
    const marks = new Map<string, { className: string; text: string }>();
    for (const change of comparison.changes)
      if (change.type === 'part' && change[side] !== undefined)
        marks.set(change[side], {
          className: `change-${change.change}`,
          text: compareMarkLabels[change.change],
        });
    const failed = scenario.replace(/^part:/, '');
    if (failed) {
      const mark = marks.get(failed);
      marks.set(failed, {
        className: `${mark?.className ?? ''} failed`,
        text: `${mark ? `${mark.text}・` : ''}×止まる`,
      });
    }
    svg.style.width = `${layout.width}px`;
    svg.style.height = `${layout.height}px`;
    const figure = drawAgreementFigure(svg, {
      agreement,
      layout,
      ...arranged,
      perspective,
      detailed: false,
      parameterView: false,
      parameterable: true,
      position: 0,
      build: false,
      route: [],
      camera: { x: 0, y: 0, scale: 1 },
      reducedMotion: true,
      points: comparison.points?.[side === 'before' ? 0 : 1],
      sourceLegend: [],
      minPointFont: 0,
      idPrefix: `compare-${side}-`,
      marks,
    });
    for (const { s, indexes } of arranged.bundles.values())
      for (const i of indexes) lineOf[side].set(layout.steps[i].id, s.id);
    if (figure.overflowDetails.length)
      addNote(
        `図に入りきらない注記：${figure.overflowDetails.map((r) => r.fullText ?? r.text).join('／')}`,
      );
  }
  function resultHTML(): string {
    const comparison = results![perspective];
    const { stops = [] } = comparison;
    const chosen = stops.find((s) => s.id === scenario);
    const views = agreementPerspectives
      .map((p) =>
        button(
          `${perspectiveLabels[p]}（変えたところ ${results![p].changes.length} 件）`,
          `compare-perspective:${p}`,
          `aria-pressed="${p === perspective}" ${sides.some((side) => hasSteps(side, p)) ? '' : 'disabled'}`,
        ),
      )
      .join('');
    const summary =
      perspective === 'network'
        ? comparisonSummary(comparison)
        : 'この観点では、手順と部品の違いだけを比べます。▲/△ と「止まったら影響する流れ」は、ネットワークの観点で出します。';
    return `<div class="compare-perspectives" role="group" aria-label="観点">${views}</div><p>${esc(summary)}</p>${tableHTML(comparison, selected, '部品と手順は、押すと左右の図がその場所へ動きます。')}<p class="compare-scope">${esc(comparison.scope)}</p><section class="compare-figures-area" aria-label="左右の図"><div class="compare-controls">${
      stops.length
        ? `<label>止まったら<select id="compare-scenario" data-focus="compare-scenario"><option value="">選ばない（通常の図）</option>${stops
            .map((s) => {
              const missing = [s.before, s.after].find(
                (t) => t === absentBefore || t === absentAfter,
              );
              return `<option value="${esc(s.id)}" ${s.id === scenario ? 'selected' : ''}>${esc(s.label)}${missing ? `（${missing}）` : ''}</option>`;
            })
            .join('')}</select></label>`
        : ''
    }<div class="compare-switch" role="group" aria-label="表示する図">${sides.map((side) => button(sideLabels[side], `compare-show:${side}`, `aria-pressed="${shown === side}"`)).join('')}</div></div><p class="compare-outcome" role="status">${chosen ? `<strong>${compareStatusLabels[chosen.status]}</strong> ${esc(chosen.label)}：修正前 ${esc(chosen.before)} → 修正後 ${esc(chosen.after)}${chosen.notes.length ? `（${esc(chosen.notes.join('、'))}）` : ''}` : ''}</p><p class="compare-legend">部品の外側の枠：実線＝${compareMarkLabels.add}、破線＝${compareMarkLabels.remove}、点線＝${compareMarkLabels.modify}。${perspective === 'network' ? '▲＝止まると全体停止、△＝止まると一部停止。' : ''}1 台あれば動く組も、1 台ずつ描きます。</p><div class="compare-figures">${sides.map(figureHTML).join('')}</div></section>`;
  }
  function render(focus?: string): void {
    const scroll = sides.map((side) => {
      const area = scroller(side);
      return area && ([area.scrollLeft, area.scrollTop] as const);
    });
    root.querySelector<HTMLButtonElement>('[data-action="compare-edit"]')!.disabled = !results;
    for (const side of sides) {
      const file = loaded[side],
        error = errors[side];
      root.querySelector(`[data-file="${side}"]`)!.innerHTML =
        `<p>${file ? `<strong>${esc(file.name)}</strong>` : 'まだ選んでいません'}</p>${error ? `<p class="compare-error" role="alert">${esc(error)}</p>` : ''}`;
      const select = root.querySelector<HTMLSelectElement>(`#compare-${side}-chapter`)!;
      select.closest('label')!.hidden = !file;
      if (file) select.value = file.chapterId;
    }
    root.querySelector('.compare-result')!.innerHTML = results
      ? resultHTML()
      : '<p>保存した設計（.json）か .infra を選んでください。</p>';
    if (results) sides.forEach(drawFigure);
    sides.forEach((side, i) => {
      if (scroll[i]) scroller(side)?.scrollTo(...scroll[i]);
    });
    for (const target of selectedElements()) target?.classList.add('compare-selected');
    if (focus)
      root
        .querySelector<HTMLElement>(`[data-focus="${CSS.escape(focus)}"]`)
        ?.focus({ preventScroll: true });
  }
  const scroller = (side: Side) =>
    root.querySelector<HTMLElement>(`[data-side="${side}"] .compare-scroll`);
  const inFigure = (side: Side, selector: string) =>
    root.querySelector<SVGGraphicsElement>(`[data-side="${side}"] ${selector}`);
  const selectedElements = () => {
    const change = selected === undefined ? undefined : results?.[perspective].changes[selected];
    return sides.map((side) => {
      const id = change?.[side];
      if (id === undefined) return undefined;
      return change!.type === 'part'
        ? inFigure(side, `[data-mark="${CSS.escape(id)}"]`)
        : inFigure(side, `.edge[data-step="${CSS.escape(lineOf[side].get(id) ?? '')}"]`);
    });
  };
  /** 両方の図を同じ対象へ動かす。片方の図にしかなければ、もう片方は近い位置の部品を出す。 */
  function reveal(targets: (SVGGraphicsElement | null | undefined)[]): void {
    const center = (element: SVGGraphicsElement) => {
      const box = element.getBBox();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    // 線は長いので、手順の番号札が見える位置にする。
    const spots = targets.map((t) => t && center(t.querySelector('.step-badge') ?? t));
    sides.forEach((side, i) => {
      const area = scroller(side);
      const other = spots[1 - i];
      let spot = spots[i];
      if (!spot && other) {
        // 図の大きさが違うので、座標ではなく図の中の割合でそろえ、名前が切れないよう部品に合わせる。
        const sizes = [side, sides[1 - i]].map((s) => inFigure(s, 'svg')?.getBoundingClientRect());
        if (sizes[0] && sizes[1]) {
          const near = {
            x: (other.x / sizes[1].width) * sizes[0].width,
            y: (other.y / sizes[1].height) * sizes[0].height,
          };
          spot = [...area!.querySelectorAll<SVGGraphicsElement>('.node')]
            .map(center)
            .sort(
              (a, b) =>
                Math.hypot(a.x - near.x, a.y - near.y) - Math.hypot(b.x - near.x, b.y - near.y),
            )[0];
        }
      }
      if (spot) area?.scrollTo(spot.x - area.clientWidth / 2, spot.y - area.clientHeight / 2);
    });
  }
  /** 「止まったら」を選んでいればその部品、選んでいなければ図の始まりを出す。 */
  function placeFigures(): void {
    if (scenario) {
      const id = CSS.escape(scenario.replace(/^part:/, ''));
      reveal(sides.map((side) => inFigure(side, `.node[data-component="${id}"]`)));
    } else for (const side of sides) scroller(side)?.scrollTo(0, 0);
  }
  function select(index: number): void {
    selected = index;
    const change = results![perspective].changes[index];
    // 狭い幅では、その部品や手順がある方の図を出す。
    if (change[shown] === undefined) shown = shown === 'before' ? 'after' : 'before';
    render(`compare-change:${index}`);
    reveal(selectedElements());
    root.querySelector('.compare-figures-area')!.scrollIntoView({ block: 'start' });
  }
  function start(view: AgreementPerspective): void {
    open = true;
    root.hidden = false;
    loaded = {};
    errors = {};
    for (const side of sides) generation[side]++;
    results = undefined;
    scenario = '';
    selected = undefined;
    shown = 'after';
    perspective = preferred = view;
    root.innerHTML = `<div class="compare-heading"><h1>2 つの案を比べる</h1>${button('修正後を編集', 'compare-edit')}${button('編集画面に戻る', 'compare-close')}</div><p>見るだけの画面です。同じ設計の章を 2 つ選ぶか、別の設計のファイルを選びます。部品は ID で対応させるので、別の設計とは、複製して直したファイルどうしを比べてください。ここで選んだファイルは、この画面を閉じるか再読み込みすると消えます。</p><div class="compare-files">${sides.map((side) => `<div class="compare-file"><label><span>${sideLabels[side]}</span><input id="compare-${side}" data-focus="compare-${side}" type="file" accept=".json,.infra" /></label><div data-file="${side}"></div><label>${sideLabels[side]}の章<select id="compare-${side}-chapter" data-focus="compare-${side}-chapter"></select></label></div>`).join('')}</div><div class="compare-result"></div>`;
  }

  // 編集画面の入力とみなされないよう、この画面の操作はここで止める。
  root.addEventListener('input', (event) => event.stopPropagation());
  root.addEventListener('click', (event) => {
    // 直した同じ名前のファイルを選び直しても、読み直せるようにする。
    if (event.target instanceof HTMLInputElement && event.target.type === 'file')
      event.target.value = '';
    const command = (event.target as Element).closest<HTMLElement>('[data-action]')?.dataset.action;
    if (!command) return;
    const [action, value] = command.split(':');
    if (action === 'compare-change') select(Number(value));
    else if (action === 'compare-show') {
      shown = value as Side;
      render(command);
    } else if (action === 'compare-perspective') {
      perspective = preferred = value as AgreementPerspective;
      selected = undefined;
      keepScenario();
      render(command);
      placeFigures();
    } else if (action === 'compare-close' || (action === 'compare-edit' && results)) {
      const after = loaded.after;
      open = false;
      results = undefined;
      loaded = {};
      root.hidden = true;
      root.replaceChildren();
      if (action === 'compare-edit') actions.edit(after!, after!.chapterId, perspective);
      else actions.close();
    }
  });
  root.addEventListener('change', (event) => {
    event.stopPropagation();
    const target = event.target as HTMLInputElement | HTMLSelectElement;
    if (target.id === 'compare-scenario') {
      scenario = target.value;
      // 前に選んだ変更の場所ではなく、止まる部品を両方の図で出す。
      if (scenario) selected = undefined;
      render('compare-scenario');
      if (scenario) placeFigures();
      return;
    }
    const chapterSide = sides.find((s) => target.id === `compare-${s}-chapter`);
    if (chapterSide) {
      loaded[chapterSide]!.chapterId = target.value;
      update();
      render();
      placeFigures();
      return;
    }
    const side = sides.find((s) => target.id === `compare-${s}`);
    const file = target instanceof HTMLInputElement ? target.files?.[0] : undefined;
    if (!side || !file) return;
    const started = ++generation[side];
    const finish = (error?: string, text?: string) => {
      if (started !== generation[side] || !open) return;
      delete errors[side];
      try {
        if (error !== undefined) throw new Error(error);
        load(side, { ...actions.read(file.name, text!), name: file.name });
        update();
      } catch (cause) {
        errors[side] =
          `${file.name}：${cause instanceof Error ? cause.message : 'ファイルを読めませんでした。'}`;
      }
      render();
      if (!errors[side]) placeFigures();
    };
    if (file.size > agreementDraftMaxBytes) {
      finish('設計ファイルは 2 MB 以下にしてください。');
      return;
    }
    void file.text().then(
      (text) => finish(undefined, text),
      () => finish('ファイルを読めませんでした。'),
    );
  });
  // 狭い幅では図の並べ方が変わるので、描き直す。
  narrow.addEventListener('change', () => {
    if (!open) return;
    render();
    placeFigures();
  });
  return {
    /** 同じ設計の章を 2 つ比べる。見ている章を修正後、その前の章を修正前にする。 */
    openChapters(design: NamedDesign, chapterIndex: number, view: AgreementPerspective): void {
      start(view);
      const chapters = chaptersOf(design.agreement).map(({ chapter }) => chapter);
      const after = Math.max(1, chapterIndex);
      load('before', design, chapters[after - 1].id);
      load('after', design, chapters[after].id);
      update();
      render('compare-before-chapter');
    },
    /** 今の設計を修正後にして、比べるファイルを選んでもらう。 */
    openFiles(design: NamedDesign, chapterIndex: number, view: AgreementPerspective): void {
      start(view);
      const current = chaptersOf(design.agreement).at(chapterIndex);
      if (current) load('after', design, current.chapter.id);
      update();
      render('compare-before');
    },
  };
}
