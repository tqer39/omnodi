import type { Agreement, AgreementStep } from '../core/model.js';
import { agreementTextLines, tentative } from '../core/agreement-view.js';

const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** 時間を縦、主体を横に固定し、再生済みの経路だけを表示する。 */
export function agreementSequence(
  agreement: Agreement,
  steps: AgreementStep[],
  route: number[],
  position: number,
): string {
  if (!route.length) return '<p>再生すると、選んだ経路のやり取りがここに並びます。</p>';
  const participants = [...new Set(steps.flatMap((s) => [s.source, s.target]))];
  const width = Math.max(360, participants.length * 160);
  const x = (id: string) => 80 + participants.indexOf(id) * 160;
  const nameLines = participants.map((id) =>
    agreementTextLines(agreement.components.find((c) => c.id === id)?.label ?? id, 10),
  );
  const header = 34 + Math.max(...nameLines.map((lines) => lines.length)) * 17;
  let cursor = header + 20;
  const rows = route.map((at) => {
    const step = steps[at - 1];
    const a = x(step.source),
      b = x(step.target);
    const lines = agreementTextLines(
      `${at}. ${step.action}`,
      Math.max(10, Math.abs(b - a) / 13 - 2),
    );
    if (tentative(step.facts)) lines.push('（仮）');
    const top = cursor;
    const y = top + lines.length * 17 + 8;
    cursor = y + (a === b ? 60 : 36);
    return { at, step, a, b, lines, top, y };
  });
  const height = cursor;
  const labels = participants
    .map((id, index) => {
      const name = agreement.components.find((c) => c.id === id)?.label ?? id;
      return `<g><title>${escape(name)}</title><text x="${x(id)}" y="20" text-anchor="middle">${nameLines[
        index
      ]
        .map((line, i) => `<tspan x="${x(id)}" dy="${i ? 17 : 0}">${escape(line)}</tspan>`)
        .join('')}</text><path class="lifeline" d="M ${x(id)} ${header} V ${height}"/></g>`;
    })
    .join('');
  const messages = rows
    .map(({ at, step, a, b, lines, top, y }) => {
      const provisional = tentative(step.facts);
      const self = a === b;
      const d = self ? `M ${a} ${y} h 46 v 25 h -46` : `M ${a} ${y} H ${b}`;
      return `<g class="sequence-message ${at === position ? 'active' : ''} ${provisional ? 'tentative' : ''}" data-step="${escape(step.id)}" data-source="${escape(step.source)}" data-target="${escape(step.target)}" ${at === position ? 'aria-current="step"' : ''}><title>${escape(`${step.source} → ${step.target}：${step.action}`)}</title><text x="${(a + b) / 2}" y="${top}" text-anchor="middle">${lines.map((line, j) => `<tspan x="${(a + b) / 2}" dy="${j ? 17 : 0}">${escape(line)}</tspan>`).join('')}</text><path d="${d}" marker-end="url(#sequence-arrow)"/></g>`;
    })
    .join('');
  return `<svg class="sequence" role="img" aria-label="選んだ経路のシーケンス図。横は登場主体、縦は時系列" viewBox="0 0 ${width} ${height}" style="width:${width}px;height:${height}px"><defs><marker id="sequence-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z"/></marker></defs>${labels}${messages}</svg>`;
}
