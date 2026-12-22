import type {
  Agreement,
  AgreementSource,
  AgreementStep,
  AgreementTrace,
  AgreementTraceItem,
  AgreementTraceState,
} from '../core/model.js';
import {
  agreementSourceLink,
  agreementTraceItemState,
  agreementTraceLabels,
  agreementTraceState,
  hasAgreementTrace,
  isPublicTrace,
} from '../core/agreement-source.js';

const escape = (value: string): string =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
type Status = AgreementTraceState | 'missing';
const marks: Record<Status, string> = {
  confirmed: '✓',
  tentative: '?',
  unavailable: '—',
  missing: '・',
};
const label = (status: Status): string =>
  status === 'missing' ? '対応の記載なし' : agreementTraceLabels[status];
const statusOf = (step: AgreementStep): Status =>
  step.trace ? agreementTraceState(step.trace) : 'missing';
/** 色が見えなくても区別できるよう、記号・文字・枠線を一緒に変える。 */
const badge = (status: Status): string =>
  `<span class="source-status ${status}" data-source-status="${status}"><span aria-hidden="true">${marks[status]}</span> ${label(status)}</span>`;
export const agreementSourceBadge = (step: AgreementStep): string => badge(statusOf(step));

const disclaimer =
  '「コードで確認」は、このコミットのコードを読んで対応付けたという意味です。実行して動作を確かめたものではありません。';
const displayName = (item: AgreementTraceItem): string => item.function ?? item.id ?? '';
const place = (item: AgreementTraceItem): string =>
  item.file && item.lines
    ? `${item.file}:${item.lines[0]}${item.lines[1] === item.lines[0] ? '' : `–${item.lines[1]}`}`
    : '';

function revision(source: AgreementSource): string {
  const repository = escape(source.repository);
  const base = source.repository.replace(/\/+$/, '').replace(/\.git$/, '');
  return `<p class="source-revision">調べたコミット：<a href="${escape(`${base}/tree/${source.commit}`)}" target="_blank" rel="noopener noreferrer">${repository}</a> <code>${escape(source.commit)}</code>${source.visibility === 'public' ? '' : ' <strong>（非公開として扱うリポジトリ）</strong>'}</p>`;
}

export interface SourcePanelState {
  agreement: Agreement;
  /** 今の章・観点の手順。凡例の件数も画面と同じ範囲で数える。 */
  steps: AgreementStep[];
  step?: AgreementStep;
  position: number;
  choice?: string;
  hidePrivate?: boolean;
}

export function agreementSourcePanel(state: SourcePanelState): string {
  const { agreement, steps, step } = state;
  const trace = step?.trace;
  const sources = agreement.sources ?? [];
  const hidden = (item: AgreementTrace) => !!state.hidePrivate && !isPublicTrace(agreement, item);
  const used = new Set(steps.flatMap((s) => (s.trace?.source ? [s.trace.source] : [])));
  const shown = sources.filter(
    (source) =>
      (trace?.source ? source.id === trace.source : used.has(source.id)) &&
      (!state.hidePrivate || source.visibility === 'public'),
  );
  const counts = (['confirmed', 'tentative', 'unavailable', 'missing'] as const)
    .map((status) => ({ status, count: steps.filter((s) => statusOf(s) === status).length }))
    .filter(({ status, count }) => status !== 'missing' || count)
    .map(({ status, count }) => `<li>${badge(status)} ${count} 手順</li>`)
    .join('');
  const header = `<div class="source-heading"><h3>アプリの処理</h3>${step ? agreementSourceBadge(step) : ''}</div>${shown.map(revision).join('')}<p class="source-note">${disclaimer}</p>`;
  const footer = `<ul class="source-legend" aria-label="この章・観点の内訳">${counts}</ul>`;
  if (!step)
    return `${header}<p>手順へ進むと、対応する API・関数・処理の順番を表示します。</p>${footer}`;
  const title = `<p class="source-step"><strong>${state.position}. ${escape(step.action)}</strong></p>`;
  if (!trace)
    return `${header}${title}<p>この手順には、コードとの対応が書かれていません。コードがないという意味ではありません。</p>${footer}`;
  if (hidden(trace))
    return `${header}${title}<p>非公開のコードとの対応は、印刷に含めません。</p>${footer}`;

  const source = sources.find((s) => s.id === trace.source);
  const stated = trace.items.some((item) => item.state !== undefined);
  const entry = (item: AgreementTraceItem): string => {
    const link = source && agreementSourceLink(source, item);
    const status = agreementTraceItemState(trace, item);
    return `<li class="${status}">${displayName(item) ? `<strong>${escape(displayName(item))}</strong>：` : ''}${escape(item.description)}${stated ? ` ${badge(status)}` : ''}${item.response ? `<br>応答：${escape(item.response)}` : ''}${item.reason ? `<br>推測の理由：${escape(item.reason)}` : ''}${place(item) ? `<br>${link ? `<a href="${escape(link)}" target="_blank" rel="noopener noreferrer">${escape(place(item))}</a>` : escape(place(item))}` : ''}</li>`;
  };
  const list = (items: AgreementTraceItem[], tag = 'ul'): string =>
    items.length ? `<${tag}>${items.map(entry).join('')}</${tag}>` : '';
  const calls = trace.items.filter((item) => item.kind === 'call');
  const checks = trace.items.filter((item) => item.kind === 'check');
  const results = trace.items.filter((item) => item.kind === 'result');
  const parts = [
    `<dl><dt>API</dt><dd>${trace.endpoint ? escape(trace.endpoint) : '記載なし'}</dd></dl>`,
  ];
  if (trace.reason)
    parts.push(
      `<p class="source-reason"><strong>${trace.state === 'tentative' ? '推測の理由' : 'コードがない理由'}</strong>：${escape(trace.reason)}</p>`,
    );
  if (calls.length) parts.push(`<h4>アプリの中の処理順</h4>${list(calls, 'ol')}`);
  const byOutcome = step.decision && trace.state !== 'unavailable' ? (step.outcomes ?? []) : [];
  if (byOutcome.length)
    parts.push(
      `<h4>どこで分岐が決まるか</h4><p>判定条件：${escape(step.decision!)}</p>${byOutcome
        .map((outcome) => {
          const items = [...checks, ...results].filter((item) => item.outcome === outcome);
          return `<section class="source-outcome" data-outcome="${escape(outcome)}"><h5>結果「${escape(outcome)}」${state.choice === outcome ? '<span class="source-choice">（選択中）</span>' : ''}</h5>${list(items) || '<p>この結果になる箇所は書かれていません。</p>'}</section>`;
        })
        .join('')}<p>結果は読み手が選びます。この画面でコードを実行して判定してはいません。</p>`,
    );
  const rest = (items: AgreementTraceItem[]) =>
    items.filter((item) => !byOutcome.length || item.outcome === undefined);
  if (rest(checks).length) parts.push(`<h4>確かめている条件</h4>${list(rest(checks))}`);
  if (rest(results).length) parts.push(`<h4>結果</h4>${list(rest(results))}`);
  return `${header}${title}${parts.join('')}${footer}`;
}

/** 静止画ではリンクや選択を使えないため、章・観点の対応を文字の一覧で残す。 */
export function agreementSourceLegend(agreement: Agreement, steps: AgreementStep[]): string[] {
  if (!hasAgreementTrace(steps)) return [];
  const used = new Set(steps.flatMap((step) => (step.trace?.source ? [step.trace.source] : [])));
  return [
    ...(agreement.sources ?? [])
      .filter((source) => used.has(source.id))
      .map((source) => `調べたコミット：${source.repository} @ ${source.commit}`),
    disclaimer,
    ...steps.flatMap((step, index) => {
      const trace = step.trace;
      return [
        `${index + 1}. ${step.action}：${label(statusOf(step))}${trace?.endpoint ? `　API：${trace.endpoint}` : ''}${trace?.reason ? `　理由：${trace.reason}` : ''}`,
        ...(trace?.items ?? []).map(
          (item) =>
            `　・${displayName(item) ? `${displayName(item)}：` : ''}${item.description}${item.state ? `（${agreementTraceLabels[item.state]}）` : ''}${item.outcome ? `　結果：${item.outcome}` : ''}${item.response ? `　応答：${item.response}` : ''}${item.reason ? `　理由：${item.reason}` : ''}${place(item) ? `　${place(item)}` : ''}`,
        ),
      ];
    }),
  ];
}
