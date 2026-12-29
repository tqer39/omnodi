import { boardNodes, boardRows, type AWSBoard } from './aws-board.js';
import { boardFailure, boardFlowGraph } from './aws-board-failure.js';
import {
  flowFailure,
  flowOutcomeLabels,
  splitReadingNote,
  type FlowOutcome,
} from './flow-stops.js';
import type { AgreementPoints } from './inspection.js';
import { agreementRedundancyNote, type AgreementRedundancy } from './agreement-redundancy.js';
import type { AgreementChapter } from './model.js';

/** 部品を 1 つ止めたときに影響する流れ。 */
export interface StopRow {
  /** まとめて示す組では複数。 */
  ids: string[];
  label: string;
  /** undefined は判断できない。問題なしには数えない。 */
  outcome?: FlowOutcome;
  /** 影響する流れの名前。 */
  flows: string[];
  /** 判断できない理由や、結果に添える 1 行。 */
  note?: string;
}
export interface StopTable {
  rows: StopRow[];
  /** 流れの入口。止める対象に数えないので、表の外に名前だけを出す。 */
  entries: string[];
}
const unknownLabel = '判断できない';
const outcomeOrder: (FlowOutcome | undefined)[] = ['stop', 'degraded', 'ok', undefined];
export const stopRowLabel = (row: StopRow): string =>
  row.outcome ? flowOutcomeLabels[row.outcome] : unknownLabel;
/** 影響の大きい順。同じ結果なら影響する流れの多い順、それも同じなら図に書いた順。 */
const sorted = (rows: StopRow[]): StopRow[] =>
  [...rows].sort(
    (a, b) =>
      outcomeOrder.indexOf(a.outcome) - outcomeOrder.indexOf(b.outcome) ||
      b.flows.length - a.flows.length,
  );
/** 同じ名前の部品があれば、ID を添えて区別する。 */
const names = (items: { id: string; label: string }[]) => (id: string) => {
  const label = items.find((n) => n.id === id)?.label ?? id;
  return items.filter((n) => n.label === label).length > 1 ? `${label}（${id}）` : label;
};
export function stopTableSummary(table: StopTable): string {
  return outcomeOrder
    .map((outcome) => {
      const label = outcome ? flowOutcomeLabels[outcome] : unknownLabel;
      return `${label} ${table.rows.filter((r) => r.outcome === outcome).length}`;
    })
    .join('・');
}

/** AWS 構成図。「止まったら」で部品を選んだときと同じ判定を、部品ごとに並べる。 */
export function boardStopTable(board: AWSBoard): StopTable {
  const nodes = boardNodes(board);
  const label = names(nodes);
  const graph = boardFlowGraph(board);
  const used = flowFailure(graph, new Set()).remaining;
  const onPath = new Set(
    graph.lines.filter((l) => used.has(l.id)).flatMap((l) => [l.source, l.target]),
  );
  const rows = nodes
    .filter((n) => !graph.entries.includes(n.id))
    .map((n): StopRow => {
      const row = { ids: [n.id], label: label(n.id), flows: [] };
      if (!graph.entries.length) return { ...row, note: '利用者が図にない' };
      if (!onPath.has(n.id)) return { ...row, note: '利用者から始まる流れに出てこない' };
      const failure = boardFailure(board, `node:${n.id}`);
      const notes = [
        ...(n.zone in boardRows && n.az.length > 1 && failure.outcome !== 'ok'
          ? ['1 つの AZ だけなら、残りの AZ で続く']
          : []),
        ...(failure.split ? [splitReadingNote] : []),
      ];
      return {
        ...row,
        outcome: failure.outcome,
        flows: failure.lost.map(({ entry, id }) =>
          entry === id ? `${label(entry)}へ戻る流れ` : `${label(entry)} → ${label(id)}`,
        ),
        ...(notes.length ? { note: notes.join('。') } : {}),
      };
    });
  return { rows: sorted(rows), entries: graph.entries.map(label) };
}

/**
 * 合意用の図のネットワーク観点。points は章の判定（印に使ったもの）で、同じ判定を 2 回しない。
 * components は図に出ている部品。merged は、図で 1 つの箱にまとめている組。
 */
export function agreementStopTable(
  chapter: AgreementChapter,
  components: { id: string; label: string }[],
  points: AgreementPoints,
  redundant: AgreementRedundancy[] = [],
  merged: AgreementRedundancy[] = [],
): StopTable {
  const label = names(components);
  const groupOf = (id: string) => redundant.find((r) => r.members.includes(id));
  const outcomes = points.outcomes ?? [];
  const allowed = chapter.steps.filter(
    (s) => s.perspective === 'network' && s.intent === 'allow' && s.source !== s.target,
  );
  const starts = new Set([...outcomes.map((o) => o.entry), ...points.unreached]);
  const flowName = (entry: string) => `${groupOf(entry)?.label ?? label(entry)}の流れ`;
  const entries: string[] = [];
  const rows = components.flatMap(({ id }): StopRow[] => {
    const group = groupOf(id);
    const single = !!group && merged.includes(group);
    if (single && group.members[0] !== id) return [];
    // 組は判定の間 1 つの部品とみなしているので、先頭の部品の結果を見る。
    const key = group?.members[0] ?? id;
    const row = {
      ids: single ? group.members : [id],
      label: single ? group.label : label(id),
      flows: [],
    };
    const found = outcomes.flatMap(({ entry, parts }) => {
      const outcome = parts.get(key);
      return outcome ? [{ entry, outcome }] : [];
    });
    if (!found.length && starts.has(key)) {
      entries.push(row.label);
      return [];
    }
    if (points.unknown) return [{ ...row, note: points.unknown }];
    if (!allowed.some((s) => s.source === id || s.target === id))
      return [{ ...row, note: 'ネットワークの許可の手順に出てこない' }];
    if (!found.length) return [{ ...row, note: 'この部品を通る流れの終点をたどれない' }];
    if (group)
      return [
        {
          ...row,
          outcome: 'ok',
          note: agreementRedundancyNote(group),
        },
      ];
    const worst = outcomeOrder.find((o) => found.some((f) => f.outcome === o))!;
    const affected = found.filter((f) => f.outcome !== 'ok');
    // 終点をたどれない流れが残る章では、影響が見つからなくても問題なしとは言えない。
    if (worst === 'ok' && points.unreached.length)
      return [{ ...row, note: '終点をたどれない流れがあり、影響がないとは言えない' }];
    const mixed = affected.some((f) => f.outcome !== worst);
    return [
      {
        ...row,
        outcome: worst,
        flows: [...affected]
          .sort((a, b) => outcomeOrder.indexOf(a.outcome) - outcomeOrder.indexOf(b.outcome))
          .map((f) => `${flowName(f.entry)}${mixed ? `（${flowOutcomeLabels[f.outcome]}）` : ''}`),
      },
    ];
  });
  return { rows: sorted(rows), entries };
}

/** 2 つの画面で同じ表を出す。文字の escape は画面側のものを使う。 */
export function stopTableHTML(table: StopTable, escape: (text: string) => string): string {
  if (!table.rows.length) return '';
  return `<section class="stop-table" aria-label="部品が止まったら影響する流れ"><h3>部品が止まったら影響する流れ</h3><p>${escape(stopTableSummary(table))}（部品の数）。部品を 1 つずつ、全体が止まったとして、図の線だけから判定しています。</p><table><thead><tr><th scope="col">部品</th><th scope="col">止まったら</th><th scope="col">影響する流れ</th></tr></thead><tbody>${table.rows
    .map(
      (r) =>
        `<tr class="${r.outcome ?? 'unknown'}" data-parts="${escape(r.ids.join(' '))}"><th scope="row">${escape(r.label)}</th><td>${stopRowLabel(r)}</td><td>${r.flows.length ? `<ul>${r.flows.map((f) => `<li>${escape(f)}</li>`).join('')}</ul>` : r.outcome ? 'なし' : ''}${r.note ? `<span>${escape(r.note)}</span>` : ''}</td></tr>`,
    )
    .join(
      '',
    )}</tbody></table>${table.entries.length ? `<p>流れの入口なので、止める対象に数えない部品：${escape(table.entries.join('、'))}</p>` : ''}</section>`;
}
