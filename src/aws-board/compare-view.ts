import { boardMaxBytes, readAWSBoard, type AWSBoard } from '../core/aws-board.js';
import {
  absentAfter,
  absentBefore,
  changeTypeLabels,
  compareAWSBoards,
  compareScenarios,
  compareStatusLabels,
  comparisonSummary,
  type BoardChange,
  type BoardComparison,
  type CompareItem,
  type CompareScenario,
} from '../core/aws-board-compare.js';
import { boardSinglePoints } from '../core/aws-board-failure.js';
import { layoutAWSBoard, type BoardLayout } from '../core/aws-board-layout.js';
import { button, compareMarkLabels, drawBoard, esc } from './draw.js';

export interface NamedBoard {
  board: AWSBoard;
  name: string;
}
type Side = 'before' | 'after';
const sides = ['before', 'after'] as const;
const sideLabels: Record<Side, string> = { before: '修正前', after: '修正後' };
/** 図の見出しは 12px なので、画面上で 14px になる倍率で描く。 */
const figureScale = 14 / 12;

type Span = [left: number, right: number];
/** 図の中の場所。x と y は図の座標、top と keep は画面上の大きさ。 */
interface Spot {
  x: number;
  y: number;
  top?: number;
  /** 横に動かしても必ず見えるようにする範囲。 */
  keep?: Span;
}
interface Loaded extends NamedBoard {
  note?: string;
}
interface Result {
  comparison: BoardComparison;
  scenarios: CompareScenario[];
  figures: Record<
    Side,
    {
      layout: BoardLayout;
      points: ReturnType<typeof boardSinglePoints>;
      changes: Map<string, BoardChange['change']>;
      /** 印の行が高さの上限に入らず、印を付けずに描いた理由。 */
      plain?: string;
    }
  >;
}

/** CLI の compare と同じ読み方にする。DSL には点検の方針を書けないため、置き場所も点検する。 */
function readFileBoard(name: string, text: string): Loaded {
  const dsl = name.toLowerCase().endsWith('.infra');
  let discarded = 0;
  const board = readAWSBoard(text, dsl, (count) => {
    discarded = count;
  });
  if (dsl) board.mode = 'wa';
  layoutAWSBoard(board);
  return {
    board,
    name,
    ...(discarded ? { note: `図と点検に合わない例外 ${discarded} 件を外して読みました。` } : {}),
  };
}

function compute(before: AWSBoard, after: AWSBoard): Result {
  const comparison = compareAWSBoards(before, after);
  const figure = (board: AWSBoard, side: Side) => {
    const points = boardSinglePoints(board);
    const changes = new Map(
      comparison.changes.flatMap((c) =>
        c.type === 'part' && c[side] !== undefined ? [[c[side], c.change] as const] : [],
      ),
    );
    const marked = new Set(points.marks.keys());
    try {
      return { layout: layoutAWSBoard(board, marked, new Set(changes.keys())), points, changes };
    } catch {
      // 変更は表の一覧でも分かるので、止まる部品の印を先に残す。
    }
    try {
      return {
        layout: layoutAWSBoard(board, marked),
        points,
        changes: new Map(),
        plain: '図が高すぎるため、変更の印を図に付けていません。上の表で確かめてください。',
      };
    } catch {
      return {
        layout: layoutAWSBoard(board),
        points: { ...points, marks: new Map() },
        changes: new Map(),
        plain: '図が高すぎるため、▲/△ と変更の印を図に付けていません。上の表で確かめてください。',
      };
    }
  };
  return {
    comparison,
    scenarios: compareScenarios(before, after),
    figures: { before: figure(before, 'before'), after: figure(after, 'after') },
  };
}

const notesHTML = (notes: string[]) =>
  notes.length ? `<ul>${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
const rowHTML = (
  heading: string,
  before: string,
  after: string,
  notes: string[],
  className: string,
) =>
  // 狭い幅では行を格子に並べ替えるため、表としての役割を明示して残す。
  `<tr role="row" class="${className}"><th role="rowheader" scope="row">${heading}</th><td role="cell">${esc(before)}</td><td role="cell">${esc(after)}</td><td role="cell" class="compare-notes">${notesHTML(notes)}</td></tr>`;
const itemHTML = (item: CompareItem) =>
  rowHTML(
    `<span class="compare-status ${item.status}">${compareStatusLabels[item.status]}</span> ${esc(item.label)}`,
    item.before,
    item.after,
    item.notes,
    `compare-item ${item.status}`,
  ).replace('<tr ', `<tr data-item="${esc(item.id)}" `);
/** 図の中に 1 か所の位置があるのは部品と線だけ。枠と SG は表だけで示す。 */
const locatable = (change: BoardChange) => change.type === 'part' || change.type === 'line';
const changeHTML = (change: BoardChange, index: number, selected?: number) => {
  const text = `${compareMarkLabels[change.change]} ${changeTypeLabels[change.type]}：${change.label}`;
  return rowHTML(
    locatable(change)
      ? button(text, `compare-change:${index}`, `aria-pressed="${selected === index}"`)
      : esc(text),
    change.before === undefined ? absentBefore : 'ある',
    change.after === undefined ? absentAfter : 'ある',
    change.details,
    'compare-change',
  );
};

/**
 * 2 つの図を見比べる画面。判定はすべて compare と同じ処理の結果を使い、ここでは決めない。
 * 図は書き換えず、編集は呼び出し元の画面に戻って行う。
 */
export function mountComparison(
  root: HTMLElement,
  actions: { close: () => void; edit: (before: NamedBoard, after: AWSBoard) => void },
) {
  let open = false;
  const loaded: Partial<Record<Side, Loaded>> = {};
  const errors: Partial<Record<Side, string>> = {};
  const generation = { before: 0, after: 0 };
  let result: Result | undefined;
  let scenario = '';
  let selected: number | undefined;
  /** 狭い幅で出している方の図。 */
  let shown: Side = 'after';

  function setBoards(next: Partial<Record<Side, Loaded>>): void {
    Object.assign(loaded, next);
    selected = undefined;
    result =
      loaded.before && loaded.after ? compute(loaded.before.board, loaded.after.board) : undefined;
    if (!result?.scenarios.some((s) => s.item.id === scenario)) scenario = '';
  }
  function start(): void {
    open = true;
    root.innerHTML = '';
    for (const side of sides) {
      delete loaded[side];
      delete errors[side];
      generation[side]++;
    }
    scenario = '';
    shown = 'after';
  }
  function figureHTML(side: Side, { comparison, scenarios, figures }: Result): string {
    const { board, name } = loaded[side]!;
    const { layout, points, changes, plain } = figures[side];
    const chosen = scenarios.find((s) => s.item.id === scenario);
    const failure = chosen?.[side];
    const picked = selected === undefined ? undefined : comparison.changes[selected];
    const notes = [
      ...(plain ? [plain] : []),
      ...(points.unknown ? [`1 か所で止まる部品は判断できない：${points.unknown}`] : []),
      ...(chosen ? [`${chosen.item.label}：${chosen.item[side]}`] : []),
      ...(picked && picked[side] === undefined
        ? [
            `${picked.label}：${side === 'before' ? absentBefore : absentAfter}。もう片方の図に近い位置を出しています。`,
          ]
        : []),
    ];
    return `<section class="compare-figure ${shown === side ? 'shown' : ''}" data-side="${side}" aria-label="${sideLabels[side]}の図"><h3>${sideLabels[side]}：${esc(name)}</h3><div class="compare-figure-notes">${notes.map((n) => `<p>${esc(n)}</p>`).join('')}</div><div class="compare-scroll" tabindex="0" role="group" aria-label="${sideLabels[side]}の図のスクロール領域"><svg role="group" aria-label="${sideLabels[side]}の AWS 構成図" viewBox="0 0 ${layout.width} ${layout.height}" width="${layout.width * figureScale}" height="${layout.height * figureScale}">${drawBoard(board, layout, undefined, undefined, undefined, { marks: points.marks, failure }, { arrows: `compare-${side}-arrow`, changes })}</svg></div></section>`;
  }
  function resultHTML(current: Result): string {
    const { comparison, scenarios } = current;
    const option = (s: CompareScenario) => {
      const absent = !s.before ? absentBefore : !s.after ? absentAfter : '';
      return `<option value="${esc(s.item.id)}" ${s.item.id === scenario ? 'selected' : ''}>${esc(s.label)}${absent ? `（${absent}）` : ''}</option>`;
    };
    const options = (type: CompareScenario['type']) =>
      scenarios
        .filter((s) => s.type === type)
        .map(option)
        .join('');
    const chosen = scenarios.find((s) => s.item.id === scenario);
    return `<p>${esc(comparisonSummary(comparison))}</p><table class="compare-table" role="table"><caption>判定と変えたところ</caption><thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">項目</th><th role="columnheader" scope="col">修正前</th><th role="columnheader" scope="col">修正後</th><th role="columnheader" scope="col">内訳</th></tr></thead><tbody role="rowgroup">${comparison.items.map(itemHTML).join('')}</tbody><tbody role="rowgroup" class="compare-changes"><tr role="row"><th role="rowheader" colspan="4" scope="rowgroup">${comparison.changes.length ? `変えたところ ${comparison.changes.length} 件。部品と線は、押すと左右の図がその場所へ動きます。` : '図の違いはありません'}</th></tr>${comparison.changes.map((c, i) => changeHTML(c, i, selected)).join('')}</tbody></table><p class="compare-scope">${esc(comparison.scope)}</p><section class="compare-figures-area" aria-label="左右の図"><div class="compare-controls"><label>止まったら<select id="compare-scenario" data-focus="compare-scenario"><option value="">選ばない（通常の図）</option><optgroup label="AZ・リージョン">${options('zone')}</optgroup><optgroup label="部品">${options('part')}</optgroup></select></label><div class="compare-switch" role="group" aria-label="表示する図">${sides.map((side) => button(sideLabels[side], `compare-show:${side}`, `aria-pressed="${shown === side}"`)).join('')}</div></div><p class="compare-outcome" role="status">${chosen ? `<strong>${compareStatusLabels[chosen.item.status]}</strong> ${esc(chosen.item.label)}：修正前 ${esc(chosen.item.before)} → 修正後 ${esc(chosen.item.after)}${chosen.item.notes.length ? `（${esc(chosen.item.notes.join('、'))}）` : ''}` : ''}</p><p class="compare-legend">枠の外側の線：実線＝${compareMarkLabels.add}、破線＝${compareMarkLabels.remove}、点線＝${compareMarkLabels.modify}。赤い枠＝違反、▲＝止まると全体停止、△＝止まると一部停止。</p><div class="compare-figures">${sides.map((side) => figureHTML(side, current)).join('')}</div></section>`;
  }
  function render(focus?: string): void {
    root.hidden = !open;
    if (!open) {
      root.innerHTML = '';
      return;
    }
    const scroll = sides.map((side) => {
      const area = scroller(side);
      return area && ([area.scrollLeft, area.scrollTop] as const);
    });
    // 読み込みは終わる順が前後する。もう片方のファイルを選んでいる間に入力欄を作り直さない。
    if (!root.innerHTML)
      root.innerHTML = `<div class="compare-heading"><h1>2 つの案を比べる</h1>${button('修正後を編集', 'compare-edit')}${button('編集画面に戻る', 'compare-close')}</div><p>見るだけの画面です。ここで選んだ図はこの画面の中だけにあり、再読み込みすると消えます。</p><div class="compare-files">${sides.map((side) => `<div class="compare-file"><label><span>${sideLabels[side]}</span><input id="compare-${side}" data-focus="compare-${side}" type="file" accept=".json,.infra" /></label><div data-file="${side}"></div></div>`).join('')}</div><div class="compare-result"></div>`;
    root.querySelector<HTMLButtonElement>('[data-action="compare-edit"]')!.disabled = !result;
    for (const side of sides) {
      const file = loaded[side],
        error = errors[side];
      root.querySelector(`[data-file="${side}"]`)!.innerHTML =
        `<p>${file ? `<strong>${esc(file.name)}</strong>${file.note ? `　${esc(file.note)}` : ''}` : 'まだ選んでいません'}</p>${error ? `<p class="compare-error" role="alert">${esc(error)}</p>` : ''}`;
    }
    root.querySelector('.compare-result')!.innerHTML = result
      ? resultHTML(result)
      : '<p>保存ファイル（.json）か .infra を、修正前と修正後に 1 つずつ選んでください。</p>';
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
  const targetElement = (side: Side, target: string) =>
    root.querySelector<SVGGraphicsElement>(
      `[data-side="${side}"] [data-target="${CSS.escape(target)}"]`,
    );
  const selectedElements = () => {
    const change = selected === undefined ? undefined : result?.comparison.changes[selected];
    return sides.map((side) =>
      change?.[side] === undefined
        ? undefined
        : targetElement(side, `${change.type === 'part' ? 'node' : 'edge'}:${change[side]}`),
    );
  };
  /**
   * 希望の位置に近く、部品の名前が見えるところへ動かす。横長の部品は名前が中央にあり、
   * 狭い幅では枠だけが見えて、どの部品か分からなくなるため。
   */
  function place(
    side: Side,
    { left, top, keep, names }: { left: number; top: number; keep?: Span; names: number },
  ): void {
    const area = scroller(side)!;
    const width = area.clientWidth;
    const y = Math.max(0, Math.min(top, area.scrollHeight - area.clientHeight));
    const clamp = (x: number) => Math.max(0, Math.min(x, area.scrollWidth - width));
    const spans = [...area.querySelectorAll<SVGGraphicsElement>('.node-name')]
      .map((name) => name.getBBox())
      // 左端の列（VPC の外の利用者）より、VPC の中の部品を先に見せる。
      .filter(
        (b) =>
          b.x >= 112 &&
          b.y * figureScale >= y &&
          (b.y + b.height) * figureScale <= y + area.clientHeight,
      )
      .map((b): Span => [b.x * figureScale - 4, (b.x + b.width) * figureScale + 4]);
    const inside = ([a, b]: Span, x: number) => a >= x && b <= x + width;
    const wanted = clamp(left);
    const score = (x: number) => Math.min(names, spans.filter((s) => inside(s, x)).length);
    const best = [
      wanted,
      ...[...spans, ...(keep ? [keep] : [])].flatMap(([a, b]) => [clamp(a), clamp(b - width)]),
    ]
      .filter((x) => !keep || inside(keep, x))
      .sort((a, b) => score(b) - score(a) || Math.abs(a - wanted) - Math.abs(b - wanted))[0];
    area.scrollTo(best ?? wanted, y);
  }
  /** 「止まったら」を選んでいればその場所、選んでいなければ部品の名前が見える最初の位置を出す。 */
  function placeFigures(): void {
    const chosen = result!.scenarios.find((s) => s.item.id === scenario);
    if (chosen) reveal(scenarioSpots(chosen));
    else for (const side of sides) place(side, { left: 0, top: 0, names: Infinity });
  }
  /** 両方の図を同じ対象へ動かす。片方の図にしかなければ、もう片方は近い位置を出す。 */
  function reveal(targets: (Spot | undefined)[]): void {
    sides.forEach((side, i) => {
      const spot = targets[i];
      const area = scroller(side)!;
      if (spot) {
        place(side, {
          left: spot.x * figureScale - area.clientWidth / 2,
          top: spot.top ?? spot.y * figureScale - area.clientHeight / 2,
          ...(spot.keep ? { keep: spot.keep, names: Infinity } : { names: 0 }),
        });
        return;
      }
      const other = targets[1 - i]!;
      const [own, from] = [side, sides[1 - i]].map((s) => result!.figures[s].layout);
      // AZ の数が違うと図の幅も違うため、座標ではなく図の中の割合でそろえる。
      place(side, {
        left: (other.x / from.width) * own.width * figureScale - area.clientWidth / 2,
        top:
          other.top !== undefined
            ? (other.top / from.height) * own.height
            : (other.y / from.height) * own.height * figureScale - area.clientHeight / 2,
        names: 1,
      });
    });
  }
  const elementSpot = (element: SVGGraphicsElement | undefined | null): Spot | undefined => {
    const box = element?.getBBox();
    return box && { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  function scenarioSpots({ type, ...failures }: CompareScenario): (Spot | undefined)[] {
    return sides.map((side) => {
      const failure = failures[side];
      if (!failure) return undefined;
      if (type === 'part')
        return elementSpot(targetElement(side, `node:${[...failure.failed][0]}`));
      const { region, az } = failure.zones[0];
      const frame = result!.figures[side].layout.regions.find((r) => r.id === region)!;
      const column = frame.azs.findIndex((a) => a === az);
      // 復旧先の帯は AZ の列に分かれていないので、リージョンの枠を出す。
      const narrowed = column >= 0 && !frame.compact;
      const label = narrowed ? 256 + column * 200 : 128;
      return {
        x: narrowed ? 272 + column * 200 : frame.x + frame.width / 2,
        y: frame.y,
        top: (frame.y - 8) * figureScale,
        // 見出しの「AZ a（止まる）」は必ず見えるようにする。
        keep: [label * figureScale - 4, (label + 88) * figureScale],
      };
    });
  }
  function select(index: number): void {
    selected = index;
    const change = result!.comparison.changes[index];
    // 狭い幅では、その部品がある方の図を出す。
    if (change[shown] === undefined) shown = shown === 'before' ? 'after' : 'before';
    render(`compare-change:${index}`);
    reveal(selectedElements().map(elementSpot));
    root.querySelector('.compare-figures-area')!.scrollIntoView({ block: 'start' });
  }
  root.addEventListener('click', (event) => {
    // 直した同じ名前のファイルを選び直しても、読み直せるようにする。
    if (event.target instanceof HTMLInputElement && event.target.type === 'file')
      event.target.value = '';
    const command = (event.target as Element).closest<HTMLElement>('[data-action]')?.dataset.action;
    if (!command) return;
    // 編集画面も同じ属性で操作を受けるため、ここで止める。
    event.stopPropagation();
    const [action, value] = command.split(':');
    if (action === 'compare-change') select(Number(value));
    else if (action === 'compare-show') {
      shown = value as Side;
      render(command);
    } else if (action === 'compare-close' || (action === 'compare-edit' && result)) {
      open = false;
      const { before, after } = loaded;
      result = undefined;
      render();
      if (action === 'compare-edit') actions.edit(before!, after!.board);
      else actions.close();
    }
  });
  root.addEventListener('change', (event) => {
    event.stopPropagation();
    const target = event.target as HTMLInputElement;
    if (target.id === 'compare-scenario') {
      scenario = target.value;
      // 前に選んだ変更の場所ではなく、止まる場所を両方の図で出す。
      if (scenario) selected = undefined;
      render('compare-scenario');
      if (scenario) placeFigures();
      return;
    }
    const side = sides.find((s) => target.id === `compare-${s}`);
    const file = target.files?.[0];
    if (!side || !file) return;
    const started = ++generation[side];
    const finish = (error?: string, next?: Loaded) => {
      if (started !== generation[side] || !open) return;
      if (error) errors[side] = `${file.name}：${error}`;
      else delete errors[side];
      if (next) setBoards({ [side]: next });
      render();
      if (next && result) placeFigures();
    };
    if (file.size > boardMaxBytes) {
      finish('設計ファイルは 2 MB 以下にしてください。');
      return;
    }
    void file
      .text()
      .then((text) => finish(undefined, readFileBoard(file.name, text)))
      .catch((error: unknown) =>
        finish(error instanceof Error ? error.message : 'ファイルを読めませんでした。'),
      );
  });
  return {
    get open() {
      return open;
    },
    openFiles(): void {
      start();
      setBoards({});
      render('compare-before');
    },
    openBoards(before: NamedBoard, after: NamedBoard): void {
      start();
      setBoards({ before, after });
      render('compare-edit');
      placeFigures();
    },
  };
}
