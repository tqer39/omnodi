import {
  boardGroups,
  boardIssues,
  boardNodes,
  boardRows,
  boardStates,
  canPlace,
  type AWSBoard,
  type BoardKind,
} from '../core/aws-board.js';
import type { BoardChange } from '../core/aws-board-compare.js';
import type { BoardFailure } from '../core/aws-board-failure.js';
import { boardLabelLines, boardMarkHeight, type BoardLayout } from '../core/aws-board-layout.js';
import { stopImpactLabels, type StopImpact } from '../core/flow-stops.js';

export const esc = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[s]!,
  );
export const button = (text: string, action: string, attrs = '') =>
  `<button type="button" data-action="${esc(action)}" data-focus="${esc(action)}" ${attrs}>${esc(text)}</button>`;
const colors = ['#2563eb', '#0d9488', '#b45309', '#9333ea', '#be185d', '#0369a1'];
/** 色が見分けられなくても分かるよう、変更の種類を記号と文字で付ける。 */
export const compareMarkLabels: Record<BoardChange['change'], string> = {
  add: '＋追加',
  remove: '−削除',
  modify: '変更',
};
export interface BoardCompareMarks {
  /** 1 つのページに図を 2 つ描くとき、矢印の定義が混ざらないようにする接頭辞。 */
  arrows: string;
  changes: ReadonlyMap<string, BoardChange['change']>;
}

/** 図を SVG の中身の文字列にする。編集画面と比べる画面で同じ描き方を使う。 */
export function drawBoard(
  board: AWSBoard,
  layout: BoardLayout,
  selected?: string,
  selectedEdge?: string,
  picked?: BoardKind,
  resilience: { marks?: Map<string, StopImpact>; failure?: BoardFailure } = {},
  compare?: BoardCompareMarks,
): string {
  const { marks, failure } = resilience;
  const arrows = compare?.arrows ?? 'board-arrow';
  /** 見るだけの図では、押しても何も起きない要素をボタンにしない。 */
  const role = compare ? 'role="img"' : 'role="button" tabindex="0"';
  const target = (action: string) =>
    compare
      ? `data-target="${esc(action)}"`
      : `data-action="${esc(action)}" data-focus="${esc(action)}"`;
  const zoneDown = (region: string, az?: string) =>
    failure?.zones.some((z) => z.region === region && (z.az === undefined || z.az === az));
  const nodes = boardNodes(board),
    issues = boardIssues(board),
    groups = boardGroups(board);
  const primary = layout.regions[0];
  let svg = `<defs>${colors.map((color, i) => `<marker id="${arrows}-${i}" viewBox="0 0 10 10" refX="10" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${color}" /></marker>`).join('')}</defs>`;
  for (const frame of layout.regions) {
    svg += `<rect class="region-frame" x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" rx="10"/>${frame.label.map((line, i) => `<text class="boundary-label" x="128" y="${frame.y + 12 + i * 16}">${esc(line)}</text>`).join('')}<rect class="vpc-frame" x="120" y="${frame.vpcY}" width="${frame.width - 120}" height="${frame.y + frame.height - frame.vpcY - 8}" rx="8"/>${frame.vpcLabel.map((line, i) => `<text class="boundary-label" x="128" y="${frame.vpcY + 16 + i * 16}">${esc(line)}</text>`).join('')}`;
    if (frame.compact)
      svg += `<text class="boundary-label" x="192" y="${frame.azY}">復旧先・${frame.azs.length} AZ（所属は部品で確認）</text>`;
    else
      svg += frame.azs
        .map(
          (az, i) =>
            `<text class="boundary-label ${zoneDown(frame.id, az) ? 'failed-label' : ''}" x="${256 + i * 200}" y="${frame.azY}">AZ ${az}${zoneDown(frame.id, az) ? '（止まる）' : ''}</text>`,
        )
        .join('');
  }
  svg += `<text class="boundary-label" x="8" y="${primary.azY}">インターネット</text><text class="boundary-label" x="${primary.x + primary.width - 96}" y="${primary.azY}">VPC の外</text>`;
  for (const cell of layout.cells) {
    const allowed = picked && canPlace(board, picked, cell.zone);
    const label = `${cell.zone in boardRows ? boardRows[cell.zone as keyof typeof boardRows] : cell.zone === 'external' ? '外部' : 'VPC の外'}${cell.az === 'both' ? '' : cell.az === 'all' ? '・3 つの AZ' : `・AZ ${cell.az}`}に置く`;
    const down =
      cell.zone !== 'external' &&
      failure?.zones.some(
        (z) =>
          z.region === cell.region &&
          (z.az === undefined || (z.az === cell.az && cell.zone in boardRows)),
      );
    svg += `<rect class="board-cell ${allowed ? 'placeable' : ''} ${down ? 'failed-zone' : ''}" x="${cell.x}" y="${cell.y}" width="${cell.width}" height="${cell.height}" rx="8" ${allowed ? `role="button" tabindex="0" aria-label="${label}${cell.region === primary.id ? '' : '（リージョン 2）'}" data-action="place:${cell.zone}" data-az="${cell.az}" data-region="${esc(cell.region)}" data-focus="place:${cell.zone}:${cell.az}${cell.region === primary.id ? '' : ':' + esc(cell.region)}"` : ''}/>`;
    if (cell.region !== primary.id)
      svg += `<text class="boundary-label" x="${cell.x + 8}" y="${cell.y + 16}">${cell.zone in boardRows ? boardRows[cell.zone as keyof typeof boardRows] : 'VPC の外'}</text>`;
    if (cell.az === 'a')
      svg += `<text class="boundary-label" x="128" y="${cell.y + 24}">${boardRows[cell.zone as keyof typeof boardRows]}</text>`;
  }
  for (const [i, path] of layout.paths.entries()) {
    const edge = board.diagram.connections.find((e) => e.id === path.id)!;
    const label = `${nodes.find((n) => n.id === edge.source)!.label}から${nodes.find((n) => n.id === edge.target)!.label}への線`;
    const passage = failure?.blocked.has(edge.id)
      ? 'blocked'
      : failure?.remaining.has(edge.id)
        ? 'remaining'
        : '';
    svg += `<g class="board-edge ${edge.attributes.purpose === 'replication' ? 'replication' : ''} ${selectedEdge === edge.id ? 'selected' : ''} ${passage}" ${role} aria-label="${esc(label)}${passage === 'blocked' ? '（通れない）' : passage === 'remaining' ? '（残る経路）' : ''}" ${target(`edge:${edge.id}`)}><path class="edge-halo" d="${path.d}"/><path class="edge-line" stroke="${colors[i % colors.length]}" d="${path.d}" marker-end="url(#${arrows}-${i % colors.length})"/><path class="edge-hit" d="${path.d}"/></g>`;
  }
  for (const node of nodes) {
    const b = layout.boxes.get(node.id)!;
    const lines = boardLabelLines(node.label, b.width);
    const compact = node.region !== primary.id;
    const azLabel =
      node.zone in boardRows
        ? `AZ ${node.az === 'both' ? 'a/c' : node.az === 'all' ? 'a/b/c' : [...node.az].join('/')}`
        : '';
    const detailLines = compact
      ? [boardStates[node.state!] ?? '状態未指定', azLabel].filter(Boolean)
      : [node.state ? boardStates[node.state] : '', primary.azs.length === 3 ? azLabel : ''].filter(
          Boolean,
        );
    const impact = marks?.get(node.id);
    const change = compare?.changes.get(node.id);
    const status = failure?.failed.has(node.id)
      ? 'failed'
      : failure?.reduced.has(node.id)
        ? 'reduced'
        : '';
    const statusText =
      status === 'failed'
        ? '（止まる）'
        : status === 'reduced'
          ? '（止まった AZ の分を失い、残りの AZ で続く）'
          : '';
    const center =
      b.y +
      (b.height - (node.groups.length ? 24 : 0) - detailLines.length * 16) / 2 +
      (((impact ? 1 : 0) + (change ? 1 : 0)) * boardMarkHeight) / 2;
    const mark = impact
      ? `<text class="node-mark ${impact}" x="${b.x + b.width / 2}" y="${b.y + 19 + (change ? boardMarkHeight : 0)}">${stopImpactLabels[impact].mark} ${b.width >= 192 ? stopImpactLabels[impact].text : impact === 'stop' ? '全体停止' : '一部停止'}</text>`
      : '';
    // 違反の赤枠と ▲/△ の枠を隠さないよう、変更の枠は外側に重ねる。
    const changed = change
      ? `<rect class="change-box" x="${b.x - 5}" y="${b.y - 5}" width="${b.width + 10}" height="${b.height + 10}" rx="9"/><text class="change-mark" x="${b.x + b.width / 2}" y="${b.y + 19}">${compareMarkLabels[change]}</text>`
      : '';
    const tagSlot = (b.width - 8) / Math.max(1, node.groups.length);
    svg += `<g class="board-node ${node.state === 'stopped' ? 'stopped' : ''} ${selected === node.id ? 'selected' : ''} ${issues.some((i) => i.node === node.id) ? 'violation' : ''} ${impact ? `single-point ${impact}` : ''} ${status}${change ? ` change-${change}` : ''}" ${role} aria-label="${esc(node.label)}（${node.id}）${change ? `。${compareMarkLabels[change]}` : ''}${impact ? `。${stopImpactLabels[impact].detail}` : ''}${statusText}" ${target(`node:${node.id}`)}><title>${esc(node.label)}${impact ? `：${stopImpactLabels[impact].detail}` : ''}${statusText}</title><rect class="node-box" x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="6"/>${changed}${mark}${lines.map((line, i) => `<text class="node-name" dominant-baseline="central" x="${b.x + b.width / 2}" y="${center + (i - (lines.length - 1) / 2) * 18}">${esc(line)}</text>`).join('')}${detailLines.map((line, i) => `<text class="node-state" x="${b.x + b.width / 2}" y="${b.y + b.height - (node.groups.length ? 28 : 8) - (detailLines.length - 1 - i) * 16}">${esc(line)}</text>`).join('')}${node.groups.map((id, i) => `<g class="sg-tag"><rect x="${b.x + 4 + i * tagSlot}" y="${b.y + b.height - 20}" width="${tagSlot - 4}" height="16" rx="4"/><text x="${b.x + 4 + i * tagSlot + (tagSlot - 4) / 2}" y="${b.y + b.height - 8}">${esc([...groups.find((g) => g.id === id)!.label].slice(0, Math.min(3, Math.floor((tagSlot - 4) / 11))).join(''))}</text><title>SG：${esc(groups.find((g) => g.id === id)!.label)}</title></g>`).join('')}</g>`;
  }
  return svg;
}
