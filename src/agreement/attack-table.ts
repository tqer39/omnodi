import {
  attackCells,
  attackTableHeadings,
  attackTableNote,
  type AgreementAttackView,
  type AttackRow,
} from '../core/attack-reach.js';
import { agreementTextLines } from '../core/agreement-view.js';
import { esc as escape } from '../html.js';

/** 図の下の説明と表。狭い画面では CSS で行ごとに縦に並べるので、表の役割を明示する。 */
export function attackTableHTML(view: AgreementAttackView, notes: string[]): string {
  const table = view.rows.length
    ? `<h3>機密データに届くまでの台数</h3><p>${attackTableNote}</p><table role="table"><thead role="rowgroup"><tr role="row">${attackTableHeadings.map((h) => `<th role="columnheader" scope="col">${h}</th>`).join('')}</tr></thead><tbody role="rowgroup">${view.rows
        .map(
          (row) =>
            `<tr role="row" class="${row.status}" data-target="${escape(row.target)}">${attackCells(
              row,
            )
              .map((cell, i) => {
                const text = cell.map((line) => `<span>${escape(line)}</span>`).join('');
                return i
                  ? `<td role="cell" data-label="${attackTableHeadings[i]}">${text}</td>`
                  : `<th role="rowheader" scope="row" data-label="${attackTableHeadings[i]}">${text}</th>`;
              })
              .join('')}</tr>`,
        )
        .join('')}</tbody></table>`
    : '';
  return `<section class="attack-table" aria-label="乗っ取りの届き方">${notes.map((n) => `<p>${escape(n)}</p>`).join('')}${table}</section>`;
}

const lineHeight = 22;
const cellPadding = 8;
/** 4 列を横に並べる最小の幅。これより狭い図では、見出しを付けて縦に並べる。 */
const minTableWidth = 600;
/** SVG の図の下に置く表。描いた高さを返す。 */
export function drawAttackTable(
  rows: AttackRow[],
  area: { x: number; y: number; width: number },
  colors: { ink: string; line: string },
): { group: SVGGElement; height: number } {
  const create = <K extends keyof SVGElementTagNameMap>(
    name: K,
    attributes: Record<string, string | number>,
  ) => {
    const element = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
    return element;
  };
  const group = create('g', { class: 'attack-table' });
  const wide = area.width >= minTableWidth;
  const widths = (wide ? [0.17, 0.19, 0.3, 0.34] : [1]).map((w) => w * area.width);
  const lines = [
    ...(wide ? [{ cells: attackTableHeadings.map((h) => [h as string]), heading: true }] : []),
    ...rows.map((row) => ({
      cells: wide
        ? attackCells(row)
        : [
            attackCells(row).flatMap((c, i) =>
              c.map((text) => `${attackTableHeadings[i]}：${text}`),
            ),
          ],
      heading: false,
    })),
  ];
  let y = area.y;
  for (const { cells, heading } of lines) {
    const wrapped = cells.map((cell, i) =>
      cell.flatMap((text) =>
        agreementTextLines(text, Math.floor((widths[i] - cellPadding * 2) / 14)),
      ),
    );
    const height = Math.max(...wrapped.map((l) => l.length)) * lineHeight + cellPadding;
    let x = area.x;
    wrapped.forEach((texts, i) => {
      group.append(
        create('rect', {
          x,
          y,
          width: widths[i],
          height,
          style: `fill:none;stroke:${colors.line};stroke-width:1`,
        }),
      );
      texts.forEach((value, j) => {
        const text = create('text', {
          x: x + cellPadding,
          y: y + 19 + j * lineHeight,
          style: `fill:${colors.ink};stroke:none;font-size:14px;text-anchor:start;font-weight:${heading || (wide && !i) ? 600 : 400}`,
        });
        text.textContent = value;
        group.append(text);
      });
      x += widths[i];
    });
    y += height;
  }
  return { group, height: y - area.y };
}
