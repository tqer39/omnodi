import {
  absentAfter,
  absentBefore,
  changeTypeLabels,
  compareMarkLabels,
  compareStatusLabels,
  stopsHeading,
  type CompareChange,
  type CompareItem,
  type Comparison,
} from '../core/comparison.js';
import { button, esc } from '../html.js';

export type Side = 'before' | 'after';
export const sides = ['before', 'after'] as const;
export const sideLabels: Record<Side, string> = { before: '修正前', after: '修正後' };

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
/** 図の中に 1 か所の位置があるのは部品・線・手順だけ。枠と SG は表だけで示す。 */
const locatable = (change: CompareChange) => ['part', 'line', 'step'].includes(change.type);
const changeHTML = (change: CompareChange, index: number, selected?: number) => {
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
const groupHTML = (heading: string, rows: string[], className: string) =>
  `<tbody role="rowgroup" class="${className}"><tr role="row"><th role="rowheader" colspan="4" scope="rowgroup">${heading}</th></tr>${rows.join('')}</tbody>`;

/** 比べた結果の表。hint には、押すと図が動くものを書く。 */
export function tableHTML(
  { items, stops, changes }: Comparison,
  selected: number | undefined,
  hint: string,
): string {
  return `<table class="compare-table" role="table"><caption>判定と変えたところ</caption><thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">項目</th><th role="columnheader" scope="col">修正前</th><th role="columnheader" scope="col">修正後</th><th role="columnheader" scope="col">内訳</th></tr></thead>${items.length ? `<tbody role="rowgroup">${items.map(itemHTML).join('')}</tbody>` : ''}${stops?.length ? groupHTML(stopsHeading, stops.map(itemHTML), 'compare-stops') : ''}${groupHTML(
    changes.length ? `変えたところ ${changes.length} 件。${hint}` : '図の違いはありません',
    changes.map((c, i) => changeHTML(c, i, selected)),
    'compare-changes',
  )}</table>`;
}
