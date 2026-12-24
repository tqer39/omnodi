import {
  generateAWSRequirements,
  initialAnswers,
  requirementQuestions,
  recommendAWS,
  uninspectedRequirements,
  type RequirementAnswers,
} from '../core/aws-requirements.js';
import { questionsHTML, recommendationHTML } from './requirements-view.js';
import {
  addBoardNode,
  boardGroups,
  setBoardReplication,
  boardAZs,
  boardRegions,
  boardStates,
  configureBoard,
  changeBoardRegion,
  boardIssues,
  boardKinds,
  boardMaxBytes,
  boardNodes,
  boardRows,
  canPlace,
  connectBoardNodes,
  deleteBoardEdge,
  deleteBoardNode,
  editAWSBoard,
  emptyAWSBoard,
  exceptBoardIssue,
  fixBoardIssue,
  moveBoardNode,
  readAWSBoard,
  toggleBoardGroup,
  writeAWSBoard,
  type AWSBoard,
  type BoardAZ,
  type BoardKind,
  type BoardZone,
} from '../core/aws-board.js';
import {
  boardLabelLines,
  boardMarkHeight,
  layoutAWSBoard,
  type BoardLayout,
} from '../core/aws-board-layout.js';
import {
  boardFailure,
  boardScenarios,
  boardSinglePoints,
  type BoardFailure,
} from '../core/aws-board-failure.js';
import {
  flowOutcomeLabels,
  splitReadingNote,
  stopImpactLabels,
  type StopImpact,
} from '../core/flow-stops.js';
import {
  checkStatusLabels,
  inspectAWSBoard,
  inspectionScopeLine,
  inspectionSummaryLine,
} from '../core/inspection.js';
import { boardStopTable, stopTableHTML } from '../core/stop-table.js';

const esc = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[s]!,
  );
const button = (text: string, action: string, attrs = '') =>
  `<button type="button" data-action="${esc(action)}" data-focus="${esc(action)}" ${attrs}>${esc(text)}</button>`;
const colors = ['#2563eb', '#0d9488', '#b45309', '#9333ea', '#be185d', '#0369a1'];
const securityKinds = ['waf', 'kms', 'secrets', 'vault', 'lockedvault'];
const securityLabels: Record<string, string> = {
  'security-waf': 'WAF の関連付け',
  'security-entry': '公開入口の保護',
  'security-backup': 'バックアップの経路',
  'security-immutable': 'ロック予定の保管先',
  'security-kms': 'KMS の管理先',
  'security-secrets': '秘密の保管先',
};

export function mountAWSBoard(root: HTMLElement): void {
  let board = emptyAWSBoard();
  let answers = initialAnswers();
  let requirementsOpen = false;
  // 印も筋書きも、選ぶまでは従来の図と配置を変えない。
  let showPoints = false;
  let scenario = '';
  const layoutFor = (b: AWSBoard) =>
    layoutAWSBoard(b, showPoints ? new Set(boardSinglePoints(b).marks.keys()) : undefined);
  /**
   * 編集や元に戻すときの配置。印の行が入らないだけなら編集は捨てず、印をオフにした配置にして理由を返す。
   * 印がなくても置けない図は、これまでどおり例外にして元の図を保つ。
   */
  const layoutKeepingEdit = (b: AWSBoard): { layout: BoardLayout; pointsOff?: string } => {
    try {
      return { layout: layoutFor(b) };
    } catch (error) {
      if (!showPoints) throw error;
      const plain = layoutAWSBoard(b);
      return {
        layout: plain,
        pointsOff: `${error instanceof Error ? error.message : '印を付けられませんでした。'}図の変更は反映し、止まる部品の印をオフにしました。`,
      };
    }
  };
  let layout = layoutFor(board);
  let selected: string | undefined,
    picked: BoardKind | undefined,
    linking: string | undefined,
    selectedEdge: string | undefined;
  let exceptionKey: string | undefined;
  let revision = 0;
  let loadGeneration = 0;
  let showChecks = false;
  let renderedSelection: string | undefined;
  let hoveredIssue: string | undefined, focusedIssue: string | undefined;
  let lastIssueInteraction: 'pointer' | 'focus' = 'pointer';
  const history: AWSBoard[] = [];
  const nameDrafts = new Map<string, string>();
  const reasonDrafts = new Map<string, string>();
  root.innerHTML = `<header><div><span class="brand">Omnodi</span><h1>AWS 構成図</h1></div><section id="board-boundaries" class="tools" aria-label="構成の枠"></section><div class="tools">${button('取り消す', 'undo', 'aria-label="変更を取り消す"')}${button('保存', 'save', 'aria-label="ファイルに保存"')}${button('開く', 'open', 'aria-label="保存した設計を開く"')}${button('違反 0 件', 'checks', 'aria-controls="board-checks"')}<input id="board-open" type="file" accept=".json,.infra" hidden /></div></header><div id="board-message" role="alert"></div><section id="board-modes" class="modes" aria-label="設計の自由度"></section><div class="board-workbench"><section class="workspace"><div id="board-palette" class="palette" aria-label="置く部品"></div><div class="guide-row"><p id="board-guide" role="status"></p><div id="board-resilience-controls" class="resilience-controls" role="group" aria-label="止まる部品と障害の筋書き"></div></div><section id="board-resilience" class="resilience" aria-label="止まる部品と障害の筋書きの結果"></section><div class="board-scroll" tabindex="0" aria-label="図のスクロール領域"><svg id="board-svg" role="group" aria-label="AWS 構成図"></svg></div></section><aside id="board-side" class="board-side"><section id="board-inspector" aria-label="選んだ部品の編集"></section><section id="board-checks" aria-label="図から分かる違反の点検"></section></aside></div><footer>${button('悪い例を入れる', 'example')}${button('白紙に戻す', 'clear')}<span>状態と破線の複製は設計上の意図です。保存していない設計は、再読み込みすると失われます。</span></footer>`;
  root.insertAdjacentHTML(
    'afterbegin',
    `<nav class="board-entry" aria-label="AWS 構成図の入口">${button('白紙から作る', 'start-blank')}${button('要件から始める', 'start-requirements')}${button('保存した設計を開く', 'open')}</nav><section id="board-requirements" hidden></section><details id="board-saved-requirements" hidden><summary>答えと勧めた水準</summary><div></div></details>`,
  );
  const el = <T extends Element = HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
  root.querySelector('header')!.insertBefore(el('board-modes'), el('board-boundaries'));
  function report(message: string): void {
    el('board-message').textContent = message;
  }
  function resetInteraction(): void {
    answers = structuredClone(board.requirements?.answers ?? initialAnswers());
    selected = selectedEdge = picked = linking = exceptionKey = undefined;
    showChecks = false;
    hoveredIssue = focusedIssue = undefined;
    nameDrafts.clear();
    reasonDrafts.clear();
  }
  function highlightIssue(prefer?: 'pointer' | 'focus'): void {
    lastIssueInteraction = prefer ?? lastIssueInteraction;
    const id =
      lastIssueInteraction === 'focus'
        ? (focusedIssue ?? hoveredIssue)
        : (hoveredIssue ?? focusedIssue);
    for (const node of root.querySelectorAll<SVGElement>('.board-node'))
      node.classList.toggle('inspection-highlight', node.dataset.action === `node:${id}`);
  }
  let ensureFrame = 0;
  function revealSelection(): void {
    cancelAnimationFrame(ensureFrame);
    ensureFrame = requestAnimationFrame(() => {
      const narrow = matchMedia('(max-width: 1099px)').matches;
      const side = el('board-side');
      const active = root.dataset.panel !== 'none';
      // 入口や保存した要件の高さを差し引き、図の下端を実 viewport に収める。
      const workbench = root.querySelector<HTMLElement>('.board-workbench')!;
      root.style.setProperty(
        '--workbench-height',
        `${Math.max(440, innerHeight - workbench.getBoundingClientRect().top - root.querySelector('footer')!.getBoundingClientRect().height - 24)}px`,
      );
      root.style.setProperty(
        '--panel-space',
        narrow && active ? `${side.getBoundingClientRect().height + 24}px` : '0px',
      );
      if (!narrow || !selected) return;
      const node = root.querySelector<SVGElement>(`[data-focus="node:${CSS.escape(selected)}"]`);
      node?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const box = node?.getBoundingClientRect(),
        panel = side.getBoundingClientRect();
      if (box && box.bottom > panel.top - 12) window.scrollBy(0, box.bottom - panel.top + 12);
    });
  }
  window.addEventListener('resize', revealSelection);
  root.addEventListener('toggle', revealSelection, true);
  function apply(next: () => AWSBoard, focus?: string, after?: () => void): boolean {
    try {
      const candidate = next();
      if (writeAWSBoard(candidate) === writeAWSBoard(board)) {
        after?.();
        report('');
        render(focus);
        return true;
      }
      const candidateLayout = layoutKeepingEdit(candidate);
      history.push(board);
      board = candidate;
      layout = candidateLayout.layout;
      if (candidateLayout.pointsOff) showPoints = false;
      revision++;
      after?.();
      report(candidateLayout.pointsOff ?? '');
      render(focus);
      return true;
    } catch (error) {
      render(focus);
      report(
        error instanceof Error ? error.message : '変更を反映できません。元の図を保持しました。',
      );
      return false;
    }
  }
  function render(focus?: string): void {
    el('board-requirements').hidden = !requirementsOpen;
    for (const part of root.querySelectorAll<HTMLElement>(
      'header, #board-modes, .board-workbench, footer',
    ))
      part.hidden = requirementsOpen;
    if (requirementsOpen) el('board-requirements').innerHTML = questionsHTML(answers);
    el('board-saved-requirements').hidden = requirementsOpen || !board.requirements;
    if (board.requirements)
      el('board-saved-requirements').querySelector('div')!.innerHTML = recommendationHTML(
        board.requirements.answers,
        board.requirements.recommendation,
      );
    hoveredIssue = focusedIssue = undefined;
    const active = document.activeElement as HTMLElement | null;
    const restore = focus ?? active?.dataset.focus;
    const nodes = boardNodes(board),
      issues = boardIssues(board),
      groups = boardGroups(board);
    if (!nodes.some((n) => n.id === selected)) selected = undefined;
    const issueKeys = new Set(
      issues.map((issue) => `${issue.node}/${issue.rule}/${issue.placement}`),
    );
    for (const key of reasonDrafts.keys()) if (!issueKeys.has(key)) reasonDrafts.delete(key);
    if (exceptionKey && !issueKeys.has(exceptionKey)) exceptionKey = undefined;
    for (const id of nameDrafts.keys()) if (!nodes.some((n) => n.id === id)) nameDrafts.delete(id);
    if (!nodes.some((n) => n.id === linking)) linking = undefined;
    if (!board.diagram.connections.some((e) => e.id === selectedEdge)) selectedEdge = undefined;
    root.querySelector<HTMLButtonElement>('[data-action="undo"]')!.disabled = history.length === 0;
    root.querySelector<HTMLButtonElement>('[data-action="checks"]')!.textContent =
      `${board.mode === 'free' && !board.requirements ? '点検しない' : `違反 ${issues.length} 件`}・例外 ${board.exceptions.length}`;
    root.dataset.panel = selected || selectedEdge ? 'edit' : showChecks ? 'checks' : 'none';
    root.style.setProperty('--board-height', String(layout.height));
    root.style.setProperty('--board-width', String(layout.width));
    const mixedAZs = new Set(boardRegions(board).map((r) => boardAZs(board, r.id).length)).size > 1;
    el('board-boundaries').innerHTML =
      `<label>AZ 数<select id="board-az-count" data-focus="az-count">${mixedAZs ? '<option value="" selected disabled>リージョンごとに異なる</option>' : ''}<option value="2" ${!mixedAZs && boardAZs(board).length === 2 ? 'selected' : ''}>2 AZ</option><option value="3" ${!mixedAZs && boardAZs(board).length === 3 ? 'selected' : ''}>3 AZ</option></select></label><label>リージョン数<select id="board-region-count" data-focus="region-count"><option value="1" ${boardRegions(board).length === 1 ? 'selected' : ''}>1 リージョン</option><option value="2" ${boardRegions(board).length === 2 ? 'selected' : ''}>2 リージョン</option></select></label>`;
    el('board-modes').innerHTML = [
      [
        'free',
        'フリー',
        board.requirements
          ? 'どのサブネットにも置ける。勧めた水準との差は点検する'
          : 'どのサブネットにも置ける。設計の点検はしない',
      ],
      ['wa', 'Well-Architected', '置ける場所を絞り、図から分かる違反を点検する'],
    ]
      .map(
        ([id, label, description]) =>
          `<button data-action="mode:${id}" data-focus="mode:${id}" aria-label="${label}" aria-pressed="${board.mode === id}"><strong>${label}</strong><span>${description}</span></button>`,
      )
      .join('');
    el('board-palette').innerHTML =
      Object.entries(boardKinds)
        .filter(([id]) => !securityKinds.includes(id))
        .map(([id, kind]) => button(kind.label, `pick:${id}`, `aria-pressed="${picked === id}"`))
        .join('') +
      `<details class="security-palette" ${picked && securityKinds.includes(picked) ? 'open' : ''}><summary>セキュリティ対策の部品</summary><div>${Object.entries(
        boardKinds,
      )
        .filter(([id]) => securityKinds.includes(id))
        .map(([id, kind]) => button(kind.label, `pick:${id}`, `aria-pressed="${picked === id}"`))
        .join('')}</div></details><span>SG は部品の印で表示します</span>`;
    el('board-guide').innerHTML = picked
      ? `${boardKinds[picked].label} を置く場所を選びます。 ${button('配置をやめる', 'cancel')}`
      : linking
        ? `${esc(nodes.find((n) => n.id === linking)!.label)} からつなぐ先を選びます。 ${button('接続をやめる', 'cancel')}`
        : '部品を選んで置き、押すと編集できます。';
    const svg = el<SVGSVGElement>('board-svg');
    svg.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
    svg.setAttribute('width', String(layout.width));
    svg.setAttribute('height', String(layout.height));
    const scenarios = boardScenarios(board);
    if (!scenarios.some((s) => s.id === scenario)) scenario = '';
    const failure = scenario ? boardFailure(board, scenario) : undefined;
    const points = showPoints ? boardSinglePoints(board) : undefined;
    const resilience = resilienceHTML(board, scenarios, scenario, failure, points);
    el('board-resilience-controls').innerHTML = resilience.controls;
    el('board-resilience').innerHTML = resilience.status;
    svg.innerHTML = drawBoard(board, layout, selected, selectedEdge, picked, {
      marks: points?.marks,
      failure,
    });
    const node = nodes.find((n) => n.id === selected);
    let inspector: string;
    if (picked || linking) inspector = button('選択をやめる', 'cancel');
    else if (node) {
      inspector = `<div class="edit-heading"><strong>${esc(node.label)}</strong><span>${boardKinds[node.kind].label} / ${esc(node.id)}</span></div><form id="board-rename"><label>部品名<input id="board-name" data-focus="name" data-node="${node.id}" value="${esc(nameDrafts.get(node.id) ?? node.label)}" maxlength="80" aria-describedby="board-name-limit" required /></label><small id="board-name-limit">40 文字まで</small><button data-focus="rename-submit">名前を変更</button></form><div class="edit-row">`;
      if (node.zone in boardRows) {
        inspector += `<label>サブネットの用途<select id="board-row" data-focus="row">${Object.entries(
          boardRows,
        )
          .map(
            ([id, label]) =>
              `<option value="${id}" ${node.zone === id ? 'selected' : ''} ${!canPlace(board, node.kind, id as BoardZone) ? 'disabled' : ''}>${label}</option>`,
          )
          .join('')}</select></label><div role="group" aria-label="AZ の変更">${[
          ...boardAZs(board, node.region).map((az) => [az, `AZ ${az}`]),
          ['both', boardAZs(board, node.region).length === 3 ? 'AZ a/c' : '2 つの AZ'],
          ...(boardAZs(board, node.region).length === 3
            ? [
                ['ab', 'AZ a/b'],
                ['bc', 'AZ b/c'],
                ['all', '3 つの AZ'],
              ]
            : []),
        ]
          .map(([id, label]) => button(label, `az:${id}`, `aria-pressed="${node.az === id}"`))
          .join('')}</div>`;
      }
      if (node.zone !== 'external')
        inspector += `<label>リージョン<select id="board-node-region" data-focus="node-region">${boardRegions(
          board,
        )
          .map(
            (r) =>
              `<option value="${esc(r.id)}" ${r.id === node.region ? 'selected' : ''}>${esc(r.label)}</option>`,
          )
          .join(
            '',
          )}</select></label><label>状態（設計上の意図）<select id="board-state" data-focus="state"><option value="">未指定</option>${Object.entries(
          boardStates,
        )
          .map(
            ([id, label]) =>
              `<option value="${id}" ${node.state === id ? 'selected' : ''}>${label}</option>`,
          )
          .join('')}</select></label>`;
      inspector += `${button('つなぐ', 'connect')}${button('部品を消す', 'delete-node')}${button('選択をやめる', 'cancel')}</div>`;
      if (node.zone in boardRows)
        inspector += `<fieldset><legend>セキュリティグループ（複数選択）</legend>${groups.map((g) => `<label><input data-focus="sg:${g.id}" data-group="${g.id}" type="checkbox" ${node.groups.includes(g.id) ? 'checked' : ''} />${esc(g.label)}</label>`).join('')}</fieldset>`;
    } else if (selectedEdge) {
      const edge = board.diagram.connections.find((e) => e.id === selectedEdge)!;
      inspector = `<p>${esc(nodes.find((n) => n.id === edge.source)!.label)} → ${esc(nodes.find((n) => n.id === edge.target)!.label)}</p><label><input id="board-replication" data-focus="replication" type="checkbox" ${edge.attributes.purpose === 'replication' ? 'checked' : ''} ${edge.attributes.purpose && edge.attributes.purpose !== 'replication' ? 'disabled' : ''}/>複製の線（設計上の意図）</label>${edge.attributes.purpose && edge.attributes.purpose !== 'replication' ? `<p>既存の接続の目的「${esc(String(edge.attributes.purpose))}」を保持しています。複製の印には置き換えません。</p>` : ''}${button('線を消す', 'delete-edge')}${button('選択をやめる', 'cancel')}`;
    } else inspector = '<p class="muted">部品を押すと、名前、AZ、SG、接続を変更できます。</p>';
    el('board-inspector').innerHTML = inspector;
    if (selected !== renderedSelection) el('board-side').scrollTop = 0;
    renderedSelection = selected;
    const inspection = inspectAWSBoard(board);
    el('board-checks').innerHTML =
      `<p class="inspection-scope">${esc(inspectionScopeLine(inspection))}</p><h2>${board.mode === 'free' && !board.requirements ? 'フリー：点検していません' : issues.length ? `図から分かる違反 ${issues.length} 件` : '図から分かる違反はありません'}</h2>${inspectionGroupsHTML(inspection)}<p class="muted">Well-Architected の配置の点検対象は、ALB の用途、RDS の用途、ECS・EC2 の用途、VPC 内の部品の単一 AZ 配置の 4 項目だけです。運用やコストなど、図から分からない項目は点検していません。設計上の接続は、通信成立や実効権限を証明しません。</p>${board.requirements ? `<p class="muted">勧めた水準との差は境界数・所属 AZ・復旧先の部品と状態・明示された複製線、WAF と公開 ALB の関連付け、各リージョンの KMS・秘密の保管先、DB からバックアップ保管先と別リージョンへの経路、ロック予定の保管先を点検します。${uninspectedRequirements}</p>` : ''}${issues.map((issue, i) => `<article class="issue" data-node="${esc(issue.node)}" tabindex="0"><span>${esc(issue.message)}</span><div>${issue.fix ? button(issue.fix, `fix:${i}`) : ''}${button('理由を残して例外にする', `except:${i}`)}</div>${exceptionKey === `${issue.node}/${issue.rule}/${issue.placement}` ? `<form id="board-except" data-index="${i}"><label>例外にする理由<textarea id="board-reason" data-focus="reason" maxlength="1000" required>${esc(reasonDrafts.get(exceptionKey!) ?? '')}</textarea></label><button>理由を保存して例外にする</button>${button('やめる', 'cancel-exception')}</form>` : ''}</article>`).join('')}<h3>理由付きの例外 ${board.exceptions.length} 件${board.mode === 'free' ? '（保存中）' : ''}</h3>${board.exceptions.map((e, i) => `<article class="exception"><strong>${esc(nodes.find((n) => n.id === e.node)?.label ?? '水準との差')}：${securityLabels[e.rule] ?? (e.rule.startsWith('level-') ? '勧めた水準' : e.rule === 'single-az' ? '1 つの AZ' : 'サブネットの用途')}</strong><p>${esc(e.reason)}</p>${button('例外を取り消す', `revoke:${i}`)}</article>`).join('')}${showChecks ? stopTableHTML(boardStopTable(board), esc) : ''}`;
    if (restore)
      root
        .querySelector<HTMLElement>(`[data-focus="${CSS.escape(restore)}"]`)
        ?.focus({ preventScroll: true });
    const name = root.querySelector<HTMLInputElement>('#board-name');
    if (name)
      name.setCustomValidity(
        [...name.value].length > 40 ? '部品名は 40 文字までにしてください。' : '',
      );
    highlightIssue();
    revealSelection();
  }
  root.addEventListener('click', (event) => {
    const target = (event.target as Element).closest<HTMLElement>('[data-action]');
    if (!target) return;
    const command = target.dataset.action!;
    const separator = command.indexOf(':');
    const action = separator < 0 ? command : command.slice(0, separator);
    const value = separator < 0 ? '' : command.slice(separator + 1);
    if (action === 'start-requirements') {
      requirementsOpen = true;
      render();
    } else if (action === 'back-to-board') {
      requirementsOpen = false;
      render();
    } else if (action === 'start-blank') {
      apply(
        () => emptyAWSBoard(),
        undefined,
        () => {
          requirementsOpen = false;
          resetInteraction();
        },
      );
    } else if (action === 'generate-requirements') {
      apply(
        () => generateAWSRequirements(answers),
        undefined,
        () => {
          requirementsOpen = false;
          resetInteraction();
        },
      );
    } else if (action === 'points') {
      // 配置が作れたときだけ切り替え、表示と内部の設定をずらさない。
      showPoints = !showPoints;
      try {
        layout = layoutFor(board);
        report('');
      } catch (error) {
        showPoints = !showPoints;
        report(error instanceof Error ? error.message : '印を付けられませんでした。');
      }
      render('points');
    } else if (action === 'checks') {
      showChecks = !(showChecks && !selected && !selectedEdge);
      selected = selectedEdge = undefined;
      render();
      if (showChecks) el('board-checks').scrollIntoView({ block: 'start' });
    } else if (action === 'mode')
      apply(() =>
        editAWSBoard(board, (d) => {
          d.mode = value as AWSBoard['mode'];
        }),
      );
    else if (action === 'pick') {
      picked = picked === value ? undefined : (value as BoardKind);
      selected = linking = selectedEdge = undefined;
      showChecks = false;
      render();
    } else if (action === 'place' && picked) {
      const kind = picked;
      let added: string | undefined;
      apply(
        () => {
          const next = addBoardNode(
            board,
            kind,
            value as BoardZone,
            target.dataset.az as BoardAZ,
            target.dataset.region,
          );
          added = boardNodes(next).at(-1)!.id;
          return next;
        },
        undefined,
        () => {
          selected = added;
          picked = undefined;
        },
      );
      if (added && selected === added)
        root
          .querySelector<HTMLElement>(`[data-focus="node:${CSS.escape(added)}"]`)
          ?.focus({ preventScroll: true });
    } else if (action === 'node' && picked) {
      const node = boardNodes(board).find((n) => n.id === value)!;
      if (!canPlace(board, picked, node.zone)) return;
      let az = node.az;
      if (['both', 'ab', 'bc', 'all'].includes(az) && node.zone in boardRows) {
        if (event.detail === 0) {
          const cell = layout.cells.find((c) => c.region === node.region && c.zone === node.zone)!;
          root
            .querySelector<SVGElement>(
              `[data-action="place:${node.zone}"][data-region="${CSS.escape(node.region)}"][data-az="${cell.az}"]`,
            )
            ?.focus();
          return;
        }
        const svg = el<SVGSVGElement>('board-svg'),
          matrix = svg.getScreenCTM();
        const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix!.inverse());
        const cells = layout.cells.filter((c) => c.region === node.region && c.zone === node.zone);
        const hit = cells.find((c) => point.x >= c.x && point.x <= c.x + c.width);
        az = (
          hit ??
          cells.reduce((nearest, c) =>
            Math.abs(point.x - (c.x + c.width / 2)) <
            Math.abs(point.x - (nearest.x + nearest.width / 2))
              ? c
              : nearest,
          )
        ).az;
      }
      let added: string | undefined;
      apply(
        () => {
          const next = addBoardNode(board, picked!, node.zone, az, node.region);
          added = boardNodes(next).at(-1)!.id;
          return next;
        },
        undefined,
        () => {
          selected = added;
          picked = undefined;
        },
      );
    } else if (action === 'node' && !picked) {
      if (linking) {
        const from = linking;
        apply(
          () => connectBoardNodes(board, from, value),
          `node:${value}`,
          () => {
            linking = undefined;
            selected = value;
          },
        );
      } else {
        selected = selected === value ? undefined : value;
        selectedEdge = undefined;
        render(`node:${value}`);
      }
    } else if (action === 'edge' && !picked && !linking) {
      selectedEdge = value;
      selected = undefined;
      render(`edge:${value}`);
    } else if (action === 'cancel') {
      selected = picked = linking = selectedEdge = undefined;
      showChecks = false;
      render();
    } else if (action === 'connect') {
      linking = selected;
      selected = undefined;
      showChecks = false;
      const target = boardNodes(board).find((node) => node.id !== linking);
      render(target ? `node:${target.id}` : 'cancel');
    } else if (action === 'az' && selected) {
      const node = boardNodes(board).find((n) => n.id === selected)!;
      // 用途違反を残したまま AZ だけを直す操作も許す。
      apply(() =>
        editAWSBoard(board, (d) => {
          const next = { ...d, mode: 'free' as const };
          d.diagram = moveBoardNode(next, node.id, node.zone, value as BoardAZ).diagram;
        }),
      );
    } else if (action === 'delete-node' && selected) apply(() => deleteBoardNode(board, selected!));
    else if (action === 'delete-edge' && selectedEdge)
      apply(() => deleteBoardEdge(board, selectedEdge!));
    else if (action === 'fix') apply(() => fixBoardIssue(board, boardIssues(board)[Number(value)]));
    else if (action === 'except') {
      const issue = boardIssues(board)[Number(value)];
      exceptionKey = `${issue.node}/${issue.rule}/${issue.placement}`;
      render('reason');
    } else if (action === 'cancel-exception') {
      if (exceptionKey) reasonDrafts.delete(exceptionKey);
      exceptionKey = undefined;
      render();
    } else if (action === 'revoke')
      apply(() =>
        editAWSBoard(board, (d) => {
          d.exceptions.splice(Number(value), 1);
        }),
      );
    else if (action === 'undo' && history.length) {
      let restored: BoardLayout;
      let pointsOff: string | undefined;
      try {
        ({ layout: restored, pointsOff } = layoutKeepingEdit(history.at(-1)!));
      } catch (error) {
        report(error instanceof Error ? error.message : '元に戻せませんでした。');
        return;
      }
      const previousAnswers = JSON.stringify(board.requirements?.answers);
      board = history.pop()!;
      if (JSON.stringify(board.requirements?.answers) !== previousAnswers)
        answers = structuredClone(board.requirements?.answers ?? initialAnswers());
      layout = restored;
      if (pointsOff) showPoints = false;
      revision++;
      report(pointsOff ?? '');
      selected = picked = linking = selectedEdge = exceptionKey = undefined;
      render('undo');
    } else if (action === 'clear') apply(() => emptyAWSBoard(), undefined, resetInteraction);
    else if (action === 'example') apply(() => example(board.mode), undefined, resetInteraction);
    else if (action === 'open') el<HTMLInputElement>('board-open').click();
    else if (action === 'save') {
      const url = URL.createObjectURL(
        new Blob([writeAWSBoard(board)], { type: 'application/json' }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = 'aws-design.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  });
  root.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    if (form.id === 'board-rename' && selected)
      apply(
        () =>
          editAWSBoard(board, (d) => {
            d.diagram.resources.find((n) => n.id === selected)!.label =
              el<HTMLInputElement>('board-name').value.trim();
          }),
        'name',
        () => {
          nameDrafts.delete(selected!);
        },
      );
    else if (form.id === 'board-except') {
      const issue = boardIssues(board)[Number(form.dataset.index)];
      apply(
        () => exceptBoardIssue(board, issue, el<HTMLTextAreaElement>('board-reason').value),
        undefined,
        () => {
          reasonDrafts.delete(`${issue.node}/${issue.rule}/${issue.placement}`);
          exceptionKey = undefined;
        },
      );
    }
  });
  root.addEventListener('input', (event) => {
    const target = event.target as HTMLInputElement;
    if (target.id === 'requirement-country') {
      answers.country = target.value;
      revision++;
      el('requirement-recommendation').innerHTML = recommendationHTML(answers);
      root.querySelector<HTMLButtonElement>('[data-action="generate-requirements"]')!.disabled =
        !!recommendAWS(answers).hold;
    } else if (target.id === 'board-name') {
      nameDrafts.set(target.dataset.node!, target.value);
      revision++;
      target.setCustomValidity(
        [...target.value].length > 40 ? '部品名は 40 文字までにしてください。' : '',
      );
    } else if (target.id === 'board-reason' && exceptionKey) {
      reasonDrafts.set(exceptionKey, target.value);
      revision++;
    }
  });
  root.addEventListener('change', (event) => {
    const target = event.target as HTMLInputElement;
    if (target.name.startsWith('req-')) {
      revision++;
      answers[target.name.slice(4) as keyof Omit<RequirementAnswers, 'country'>] = Number(
        target.value,
      );
      render();
      root
        .querySelector<HTMLInputElement>(`input[name="${target.name}"][value="${target.value}"]`)
        ?.focus();
    } else if (target.id === 'board-scenario') {
      scenario = target.value;
      render('scenario');
    } else if (target.id === 'board-replication' && selectedEdge)
      apply(() => setBoardReplication(board, selectedEdge!, target.checked));
    else if (target.id === 'board-az-count' || target.id === 'board-region-count')
      apply(() =>
        configureBoard(
          board,
          (Number(el<HTMLSelectElement>('board-az-count').value) || undefined) as 2 | 3 | undefined,
          Number(el<HTMLSelectElement>('board-region-count').value) as 1 | 2,
        ),
      );
    else if (target.id === 'board-node-region' && selected)
      apply(() => changeBoardRegion(board, selected!, target.value));
    else if (target.id === 'board-state' && selected)
      apply(() =>
        editAWSBoard(board, (d) => {
          const r = d.diagram.resources.find((r) => r.id === selected)!;
          if (target.value) r.attributes.role = target.value;
          else delete r.attributes.role;
        }),
      );
    else if (target.dataset.group && selected)
      apply(() => toggleBoardGroup(board, selected!, target.dataset.group!));
    else if (target.id === 'board-row' && selected) {
      const node = boardNodes(board).find((n) => n.id === selected)!;
      apply(() => moveBoardNode(board, node.id, target.value as BoardZone, node.az));
    } else if (target.id === 'board-open') {
      const file = target.files?.[0];
      target.value = '';
      if (!file) return;
      const generation = ++loadGeneration;
      if (file.size > boardMaxBytes) {
        report('設計ファイルは 2 MB 以下にしてください。');
        return;
      }
      const started = revision;
      void file
        .text()
        .then((text) => {
          if (generation !== loadGeneration) return;
          if (revision !== started) {
            report(
              '読み込み中に編集されたため、ファイルを開き直してください。現在の図を保持しました。',
            );
            return;
          }
          let discardedExceptions = 0;
          const opened = apply(
            () =>
              readAWSBoard(text, file.name.toLowerCase().endsWith('.infra'), (count) => {
                discardedExceptions = count;
              }),
            undefined,
            () => {
              requirementsOpen = false;
              resetInteraction();
            },
          );
          if (
            opened &&
            !file.name.toLowerCase().endsWith('.infra') &&
            JSON.parse(text).format === 'omnodi-aws-board-2' &&
            board.requirements
          )
            report(
              'v2 の回答を保ち、セキュリティを最優先にする新しい推奨へ移行しました。図は補完していません。追加対策との差を点検してください。',
            );
          if (opened && discardedExceptions)
            report(
              `現在の図と点検に合わない例外 ${discardedExceptions} 件を外して開きました。点検結果を確認してください。`,
            );
        })
        .catch(() => {
          if (generation === loadGeneration)
            report('ファイルを読めませんでした。現在の図を保持しました。');
        });
    }
  });
  root.addEventListener('keydown', (event) => {
    if (
      (event.key === 'Enter' || event.key === ' ') &&
      (event.target as Element).closest('svg [data-action]')
    ) {
      event.preventDefault();
      (event.target as Element).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    } else if (event.key === 'Escape') {
      selected = picked = linking = selectedEdge = exceptionKey = undefined;
      showChecks = false;
      render();
    } else if (
      (event.metaKey || event.ctrlKey) &&
      event.key === 'z' &&
      !(event.target as Element).matches('input,textarea,select')
    ) {
      event.preventDefault();
      root.querySelector<HTMLButtonElement>('[data-action="undo"]')!.click();
    }
  });
  for (const type of ['pointerover', 'pointermove'] as const)
    root.addEventListener(type, (event) => {
      hoveredIssue = (event.target as Element).closest<HTMLElement>('.issue')?.dataset.node;
      highlightIssue('pointer');
    });
  root.addEventListener('pointerout', (event) => {
    hoveredIssue = (event.relatedTarget as Element | null)?.closest?.<HTMLElement>('.issue')
      ?.dataset.node;
    highlightIssue('pointer');
  });
  root.addEventListener('focusin', (event) => {
    focusedIssue = (event.target as Element).closest<HTMLElement>('.issue')?.dataset.node;
    highlightIssue('focus');
  });
  root.addEventListener('focusout', (event) => {
    focusedIssue = (event.relatedTarget as Element | null)?.closest?.<HTMLElement>('.issue')
      ?.dataset.node;
    highlightIssue('focus');
  });
  render();
}

/**
 * 「違反」は直し方と例外を持つ配置・水準の点検だけを数え、見出しとボタンの件数にそろえる。
 * 止まる部品などの影響の点検は、違反と分けて同じ 3 状態で示す。
 */
function inspectionGroupsHTML(inspection: ReturnType<typeof inspectAWSBoard>): string {
  const list = (results: typeof inspection.results) =>
    `<ul class="inspection-results">${results.map((r) => `<li class="${r.status}"><strong>${checkStatusLabels[r.status]}</strong> ${esc(r.label)}${r.note ? `<span>${esc(r.note)}</span>` : ''}</li>`).join('')}</ul>`;
  const violations = inspection.results.filter((r) => r.group === 'violation');
  const others = inspection.results.filter((r) => r.group === 'other');
  return `${violations.length ? `<p class="inspection-summary">違反の点検 ${violations.length} 項目：${esc(inspectionSummaryLine(inspection, violations))}</p>${list(violations)}` : ''}${others.length ? `<h3>影響と要件の確認（違反の件数に含めない）</h3><p class="inspection-summary">${esc(inspectionSummaryLine(inspection, others))}</p>${list(others)}` : ''}`;
}

function resilienceHTML(
  board: AWSBoard,
  scenarios: ReturnType<typeof boardScenarios>,
  scenario: string,
  failure?: BoardFailure,
  points?: ReturnType<typeof boardSinglePoints>,
): { controls: string; status: string } {
  const label = (id: string) => boardNodes(board).find((n) => n.id === id)?.label ?? id;
  const option = (s: (typeof scenarios)[number]) =>
    `<option value="${esc(s.id)}" ${s.id === scenario ? 'selected' : ''}>${esc(s.label)}</option>`;
  const required = scenarios.filter((s) => s.required);
  const failureAnswer = board.requirements
    ? requirementQuestions.failure.options[board.requirements.answers.failure]
    : '';
  const groups = [
    required.length
      ? `<optgroup label="要件の耐えたい障害：${esc(failureAnswer)}">${required.map(option).join('')}</optgroup>`
      : '',
    `<optgroup label="AZ・リージョン">${scenarios
      .filter((s) => !s.required && !s.id.startsWith('node:'))
      .map(option)
      .join('')}</optgroup>`,
    `<optgroup label="部品">${scenarios
      .filter((s) => !s.required && s.id.startsWith('node:'))
      .map(option)
      .join('')}</optgroup>`,
  ].join('');
  const controls = `${button(`止まる部品の印 ${points ? 'オン' : 'オフ'}`, 'points', `aria-pressed="${!!points}"`)}<label>止まったら<select id="board-scenario" data-focus="scenario"><option value="">選ばない（通常の図）</option>${groups}</select></label>`;
  let html = '';
  if (points) {
    const count = (impact: StopImpact) =>
      [...points.marks.values()].filter((v) => v === impact).length;
    html += `<p class="resilience-note">${
      points.unknown
        ? `判断できない：${esc(points.unknown)}`
        : `${stopImpactLabels.stop.mark} ${stopImpactLabels.stop.text} ${count('stop')} 件・${stopImpactLabels.partial.mark} ${stopImpactLabels.partial.text} ${count('partial')} 件。1 つの AZ だけにある VPC 内の部品を、図の線だけで判定しています。${points.split.size ? `${splitReadingNote}：${[...points.split].map((id) => esc(label(id))).join('、')}。` : ''}`
    }</p>`;
  }
  if (failure)
    html += `<p class="resilience-result ${failure.outcome ?? 'unknown'}" role="status">${
      failure.outcome
        ? `<strong>結果：${flowOutcomeLabels[failure.outcome]}</strong> 経路 ${failure.paths} 本のうち ${failure.paths - failure.lostPaths} 本が残ります。${failure.failed.size ? `止まる部品：${[...failure.failed].map((id) => esc(label(id))).join('、')}。` : ''}${failure.reduced.size ? `AZ の分を失って続く部品：${[...failure.reduced].map((id) => esc(label(id))).join('、')}。` : ''}${failure.split ? `${splitReadingNote}。` : ''}`
        : '<strong>結果：判断できない</strong> 利用者から終点までの線が図にありません。'
    } 図の線と配置だけから判断し、実際の切り替えや処理能力は読んでいません。</p>`;
  return { controls, status: html };
}

function drawBoard(
  board: AWSBoard,
  layout: BoardLayout,
  selected?: string,
  selectedEdge?: string,
  picked?: BoardKind,
  resilience: { marks?: Map<string, StopImpact>; failure?: BoardFailure } = {},
): string {
  const { marks, failure } = resilience;
  const zoneDown = (region: string, az?: string) =>
    failure?.zones.some((z) => z.region === region && (z.az === undefined || z.az === az));
  const nodes = boardNodes(board),
    issues = boardIssues(board),
    groups = boardGroups(board);
  const primary = layout.regions[0];
  let svg = `<defs>${colors.map((color, i) => `<marker id="board-arrow-${i}" viewBox="0 0 10 10" refX="10" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${color}" /></marker>`).join('')}</defs>`;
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
    svg += `<g class="board-edge ${edge.attributes.purpose === 'replication' ? 'replication' : ''} ${selectedEdge === edge.id ? 'selected' : ''} ${passage}" role="button" tabindex="0" aria-label="${esc(label)}${passage === 'blocked' ? '（通れない）' : passage === 'remaining' ? '（残る経路）' : ''}" data-action="edge:${esc(edge.id)}" data-focus="edge:${esc(edge.id)}"><path class="edge-halo" d="${path.d}"/><path class="edge-line" stroke="${colors[i % colors.length]}" d="${path.d}" marker-end="url(#board-arrow-${i % colors.length})"/><path class="edge-hit" d="${path.d}"/></g>`;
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
      (impact ? boardMarkHeight / 2 : 0);
    const mark = impact
      ? `<text class="node-mark ${impact}" x="${b.x + b.width / 2}" y="${b.y + 19}">${stopImpactLabels[impact].mark} ${b.width >= 192 ? stopImpactLabels[impact].text : impact === 'stop' ? '全体停止' : '一部停止'}</text>`
      : '';
    const tagSlot = (b.width - 8) / Math.max(1, node.groups.length);
    svg += `<g class="board-node ${node.state === 'stopped' ? 'stopped' : ''} ${selected === node.id ? 'selected' : ''} ${issues.some((i) => i.node === node.id) ? 'violation' : ''} ${impact ? `single-point ${impact}` : ''} ${status}" role="button" tabindex="0" aria-label="${esc(node.label)}（${node.id}）${impact ? `。${stopImpactLabels[impact].detail}` : ''}${statusText}" data-action="node:${node.id}" data-focus="node:${node.id}"><title>${esc(node.label)}${impact ? `：${stopImpactLabels[impact].detail}` : ''}${statusText}</title><rect class="node-box" x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="6"/>${mark}${lines.map((line, i) => `<text class="node-name" dominant-baseline="central" x="${b.x + b.width / 2}" y="${center + (i - (lines.length - 1) / 2) * 18}">${esc(line)}</text>`).join('')}${detailLines.map((line, i) => `<text class="node-state" x="${b.x + b.width / 2}" y="${b.y + b.height - (node.groups.length ? 28 : 8) - (detailLines.length - 1 - i) * 16}">${esc(line)}</text>`).join('')}${node.groups.map((id, i) => `<g class="sg-tag"><rect x="${b.x + 4 + i * tagSlot}" y="${b.y + b.height - 20}" width="${tagSlot - 4}" height="16" rx="4"/><text x="${b.x + 4 + i * tagSlot + (tagSlot - 4) / 2}" y="${b.y + b.height - 8}">${esc([...groups.find((g) => g.id === id)!.label].slice(0, Math.min(3, Math.floor((tagSlot - 4) / 11))).join(''))}</text><title>SG：${esc(groups.find((g) => g.id === id)!.label)}</title></g>`).join('')}</g>`;
  }
  return svg;
}

function example(mode: AWSBoard['mode']): AWSBoard {
  let board = emptyAWSBoard();
  board.mode = 'free';
  for (const [kind, zone, az] of [
    ['user', 'external', 'both'],
    ['alb', 'public', 'both'],
    ['ecs', 'application', 'a'],
    ['rds', 'public', 'c'],
    ['s3', 'service', 'both'],
  ] as const)
    board = addBoardNode(board, kind, zone, az);
  for (const [from, to] of [
    ['user1', 'alb1'],
    ['alb1', 'ecs1'],
    ['ecs1', 'rds1'],
    ['ecs1', 's31'],
  ])
    board = connectBoardNodes(board, from, to);
  board = toggleBoardGroup(board, 'ecs1', 'sg2');
  board = toggleBoardGroup(board, 'ecs1', 'sg4');
  board.mode = mode;
  return board;
}
