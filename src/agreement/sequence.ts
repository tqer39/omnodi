import type { Agreement, AgreementStep } from '../core/model.js';
import { agreementTextLines, tentative } from '../core/agreement-view.js';

const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** 再生済みの経路を保ち、未再生の確認表示だけを一時的に足す。 */
export function agreementSequence(
  agreement: Agreement,
  steps: AgreementStep[],
  route: number[],
  position: number,
  previewPosition?: number,
): string {
  const played = new Set(route);
  if (previewPosition !== undefined)
    route = [...new Set([...route, previewPosition])].sort((a, b) => a - b);
  if (!route.length) return '<p>再生すると、選んだ経路のやり取りがここに並びます。</p>';
  const participants = [...new Set(steps.flatMap((s) => [s.source, s.target]))];
  const name = (id: string) =>
    agreement.components.find((component) => component.id === id)?.label ?? id;
  const used = [...new Set(route.flatMap((at) => [steps[at - 1].source, steps[at - 1].target]))];
  const description = `選んだ経路のシーケンス図。やり取りする相手：${used.map(name).join('、')}。${route
    .map((at, index) => {
      const step = steps[at - 1];
      return `${index + 1}番目、${name(step.source)}から${name(step.target)}へ「${step.action}」。${step.intent === 'block' ? '止める設計で、宛先への到達を示しません。' : ''}${tentative(step.facts) ? '仮の情報があります。' : ''}${at === position ? '現在の処理です。' : ''}${at === previewPosition ? (played.has(at) ? '一覧で確認中です。' : '未再生の手順を一覧で確認中です。') : ''}`;
    })
    .join(' ')}`;
  const width = Math.max(360, participants.length * 160);
  const x = (id: string) => 80 + participants.indexOf(id) * 160;
  const nameLines = participants.map((id) =>
    agreementTextLines(agreement.components.find((c) => c.id === id)?.label ?? id, 10),
  );
  const header = 34 + Math.max(...nameLines.map((lines) => lines.length)) * 17;
  const stickyHeader = header <= 100;
  let cursor = header + 20;
  const rows = route.map((at) => {
    const step = steps[at - 1];
    const a = x(step.source),
      b = x(step.target);
    const columns = Math.max(10, Math.floor(Math.abs(b - a) / 14 - 2));
    const lines = agreementTextLines(`${at}. ${step.action}`, columns);
    if (step.intent === 'block') lines.push('（止める設計）');
    if (tentative(step.facts)) lines.push('（仮）');
    if (!played.has(at)) lines.push('（未再生・確認中）');
    const top = cursor;
    const y = top + lines.length * 17 + 8;
    cursor = y + (a === b ? 60 : 36);
    return { at, step, a, b, lines, top, y };
  });
  const height = cursor;
  const label = (id: string, index: number) => {
    const name = agreement.components.find((c) => c.id === id)?.label ?? id;
    return `<title>${escape(name)}</title><text x="${x(id)}" y="20" text-anchor="middle">${nameLines[
      index
    ]
      .map((line, i) => `<tspan x="${x(id)}" dy="${i ? 17 : 0}">${escape(line)}</tspan>`)
      .join('')}</text>`;
  };
  const labels = participants
    .map(
      (id, index) =>
        `<g>${label(id, index)}<path class="lifeline" d="M ${x(id)} ${header} V ${height}"/></g>`,
    )
    .join('');
  const messages = rows
    .map(({ at, step, a, b, lines, top, y }) => {
      const provisional = tentative(step.facts);
      const self = a === b;
      const blocked = step.intent === 'block';
      // 遮断は宛先のライフラインより手前で止め、到達する矢印と区別する。
      const endX = blocked ? (self ? a + 24 : b - Math.sign(b - a) * 24) : b;
      const endY = self ? y + 25 : y;
      const d = self ? `M ${a} ${y} h 46 v 25 H ${endX}` : `M ${a} ${y} H ${endX}`;
      // 太い帯が矢の先を隠さないよう、矢の長さだけ手前で止める。
      const head = blocked ? 0 : 14;
      const previewD = self
        ? `M ${a} ${y} h 46 v 25 H ${endX + head}`
        : `M ${a} ${y} H ${endX - Math.sign(b - a) * head}`;
      // 確認中の太い帯に隠れないよう、止まる印は帯より後に、地の色の縁を付けて描く。
      const stopD = `M ${endX - 6} ${endY - 6} l 12 12 m 0 -12 l -12 12`;
      const stop = blocked
        ? `${at === previewPosition ? `<path class="sequence-preview-stop-casing" d="${stopD}"/>` : ''}<path class="sequence-stop" d="${stopD}"/>`
        : '';
      return `<g class="${['sequence-message', at === position ? 'active' : '', provisional ? 'tentative' : '', at === previewPosition ? 'preview' : '', blocked ? 'sequence-blocked' : ''].filter(Boolean).join(' ')}" data-step="${escape(step.id)}" ${!played.has(at) ? 'data-preview-only="true"' : ''} data-source="${escape(step.source)}" data-target="${escape(step.target)}" ${at === position ? 'aria-current="step"' : ''}><title>${escape(`${step.source} → ${step.target}：${step.action}${blocked ? '。止める設計で、宛先への到達を示しません。' : ''}`)}</title><text x="${(a + b) / 2}" y="${top}" text-anchor="middle">${lines.map((line, j) => `<tspan x="${(a + b) / 2}" dy="${j ? 17 : 0}">${escape(line)}</tspan>`).join('')}</text><path class="sequence-line" d="${d}" ${blocked ? '' : 'marker-end="url(#sequence-arrow)"'}/>${at === previewPosition ? `<path class="sequence-preview-line" d="${previewD}" ${blocked ? '' : 'marker-end="url(#sequence-preview-arrow)"'}/>${at === position ? `<path class="sequence-preview-core-casing" d="${previewD}"/>` : ''}${at === position || provisional ? `<path class="sequence-preview-core" d="${previewD}"/>` : ''}` : ''}${stop}</g>`;
    })
    .join('');
  return `<div class="sequence-heading" data-sticky="${stickyHeader}" aria-hidden="true" style="width:${width}px;height:${header}px${stickyHeader ? '' : ';position:static'}"><svg viewBox="0 0 ${width} ${header}">${participants.map((id, index) => `<g>${label(id, index)}</g>`).join('')}</svg></div><svg class="sequence" role="img" aria-label="${escape(description)}" viewBox="0 0 ${width} ${height}" style="width:${width}px;height:${height}px;margin-top:-${header}px"><defs><marker id="sequence-preview-arrow" class="preview-marker" viewBox="0 0 10 10" refX="3" refY="5" markerUnits="userSpaceOnUse" markerWidth="20" markerHeight="20" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z"/></marker><marker id="sequence-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="12" markerHeight="12" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z"/></marker></defs>${labels}${messages}</svg>`;
}
