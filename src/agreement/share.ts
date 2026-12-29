import type { Agreement } from '../core/model.js';
import type { AgreementViewState } from './view.js';
import { agreementTextLines } from '../core/agreement-view.js';
import { isAgreementIconType } from '../core/agreement-icons.js';
import type { AgreementIconType } from '../core/agreement-icons.js';
import { agreementIcon } from './icon-store.js';
import { attackTableNote, type AttackRow } from '../core/attack-reach.js';
import { drawAttackTable } from './attack-table.js';

declare const __AGREEMENT_TEMPLATE__: string;
export interface ShareData {
  agreement: Agreement;
  title: string;
  allowFree: boolean;
  initial?: AgreementViewState;
  /** 図で使うアイコンだけ。使わない図では持たず、HTML の大きさを変えない。 */
  icons?: Partial<Record<AgreementIconType, string>>;
}
/** 設計が使うアイコンの型。書き出す HTML にはこれだけを埋め込む。 */
export function usedAgreementIcons(agreement: Agreement): AgreementIconType[] {
  return [
    ...new Set(agreement.components.map((c) => c.icon).filter((icon) => isAgreementIconType(icon))),
  ].sort();
}
export function embedAgreement(
  template: string,
  data: ShareData,
  icon: (type: AgreementIconType) => string | undefined = () => undefined,
): string {
  if (!template.includes('__AGREEMENT_DATA__'))
    throw new Error('共有用テンプレートをビルドしてください。');
  const used = usedAgreementIcons(data.agreement);
  const icons = Object.fromEntries(used.map((type) => [type, icon(type)]));
  if (used.some((type) => !icons[type]))
    throw new Error('アイコンを読み込めません。mise run build を実行してください。');
  const encoded = JSON.stringify(used.length ? { ...data, icons } : data)
    .replace(/</g, '\\u003c')
    .replace(/&/g, '\\u0026');
  return template.replace('__AGREEMENT_DATA__', () => encoded);
}
export function sharedHTML(data: ShareData): string {
  if (typeof __AGREEMENT_TEMPLATE__ === 'undefined')
    throw new Error('共有用の画面をビルドしてください。');
  return embedAgreement(__AGREEMENT_TEMPLATE__, data, agreementIcon);
}
export function downloadFile(text: string, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** 外部 CSS を必要とせず、書き出し先でも破線と文字を保つ。 */
export function standaloneSVG(svg: SVGSVGElement): string {
  const bounds = svg.viewBox.baseVal;
  if (
    !svg.querySelector('.world') ||
    !Number.isFinite(bounds.width) ||
    !Number.isFinite(bounds.height) ||
    bounds.width <= 0 ||
    bounds.height <= 0
  )
    throw new Error('図を配置できないため SVG を書き出せません。章または観点を確認してください。');
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const properties = [
    'fill',
    'fill-opacity',
    'stroke',
    'stroke-width',
    'stroke-dasharray',
    'stroke-linecap',
    'stroke-linejoin',
    'opacity',
    'font-family',
    'font-size',
    'font-weight',
    'text-anchor',
    'dominant-baseline',
    'paint-order',
    'visibility',
    'display',
  ];
  const originals = [svg, ...svg.querySelectorAll('*')];
  const copies = [copy, ...copy.querySelectorAll('*')];
  originals.forEach((element, i) => {
    const style = getComputedStyle(element);
    copies[i].setAttribute(
      'style',
      properties.map((key) => `${key}:${style.getPropertyValue(key)}`).join(';'),
    );
  });
  copy
    .querySelectorAll('animateMotion, .flow-dot, .preview-layer')
    .forEach((node) => node.remove());
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const viewBox = svg.viewBox.baseVal;
  copy.setAttribute('width', String(viewBox.width));
  copy.setAttribute('height', String(viewBox.height));
  // 点検の範囲を先に、分岐の凡例を後に置き、どちらも図の下に足して図そのものは動かさない。
  const attack = svg.dataset.attackLegend
    ? (JSON.parse(svg.dataset.attackLegend) as { notes: string[]; rows: AttackRow[] })
    : undefined;
  const sections = [
    ...(attack
      ? [
          [
            '乗っ取りの届き方',
            [...attack.notes, ...(attack.rows.length ? [attackTableNote] : [])],
          ] as const,
        ]
      : []),
    ...(svg.dataset.inspectionLegend
      ? [['点検の範囲と印', JSON.parse(svg.dataset.inspectionLegend) as string[]] as const]
      : []),
    ...(svg.dataset.branchLegend
      ? [['分岐と終了の凡例', JSON.parse(svg.dataset.branchLegend) as string[]] as const]
      : []),
    ...(svg.dataset.redundantLegend
      ? [['1 台あれば動く組', JSON.parse(svg.dataset.redundantLegend) as string[]] as const]
      : []),
    ...(svg.dataset.annotationLegend
      ? [['注記の全文', JSON.parse(svg.dataset.annotationLegend) as string[]] as const]
      : []),
    ...(svg.dataset.sourceLegend
      ? [['アプリの処理', JSON.parse(svg.dataset.sourceLegend) as string[]] as const]
      : []),
  ];
  if (sections.length) {
    const rows = sections.flatMap(([heading, items]) => [
      { text: heading, heading: true },
      ...items
        .flatMap((row) =>
          agreementTextLines(row, Math.max(10, Math.floor((viewBox.width - 40) / 14))),
        )
        .map((text) => ({ text, heading: false })),
    ]);
    const color = getComputedStyle(svg.closest('.agreement') ?? svg).color;
    // 表は最後に置き、文字の行の位置を変えない。
    const table = attack?.rows.length
      ? drawAttackTable(
          attack.rows,
          { x: 20, y: viewBox.height + 24 + rows.length * 22, width: viewBox.width - 40 },
          { ink: color, line: getComputedStyle(svg).getPropertyValue('--line') },
        )
      : undefined;
    const height = viewBox.height + 64 + rows.length * 22 + (table?.height ?? 0);
    copy.setAttribute('viewBox', `0 0 ${viewBox.width} ${height}`);
    copy.setAttribute('height', String(height));
    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    group.setAttribute('class', 'branch-legend');
    rows.forEach((line, index) => {
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      text.setAttribute('x', '20');
      text.setAttribute('y', String(viewBox.height + 30 + index * 22));
      text.setAttribute(
        'style',
        `fill:${color};stroke:none;font-size:14px;text-anchor:start;font-weight:${line.heading ? 600 : 400}`,
      );
      text.textContent = line.text;
      group.append(text);
    });
    copy.append(group);
    if (table) copy.append(table.group);
  }
  const background = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  background.setAttribute('width', '100%');
  background.setAttribute('height', '100%');
  background.setAttribute(
    'fill',
    getComputedStyle(svg.closest('.agreement') ?? svg).backgroundColor,
  );
  copy.prepend(background);
  return new XMLSerializer().serializeToString(copy);
}
