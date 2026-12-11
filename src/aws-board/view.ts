import {
  addBoardNode,
  boardGroups,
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
import { layoutAWSBoard, type BoardLayout } from '../core/aws-board-layout.js';

const esc = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[s]!,
  );
const button = (text: string, action: string, attrs = '') =>
  `<button type="button" data-action="${esc(action)}" data-focus="${esc(action)}" ${attrs}>${esc(text)}</button>`;
const colors = ['#2563eb', '#0d9488', '#b45309', '#9333ea', '#be185d', '#0369a1'];

export function mountAWSBoard(root: HTMLElement): void {
  let board = emptyAWSBoard();
  let layout = layoutAWSBoard(board);
  let selected: string | undefined,
    picked: BoardKind | undefined,
    linking: string | undefined,
    selectedEdge: string | undefined;
  let exceptionKey: string | undefined;
  let revision = 0;
  let loadGeneration = 0;
  const history: AWSBoard[] = [];
  const nameDrafts = new Map<string, string>();
  const reasonDrafts = new Map<string, string>();
  root.innerHTML = `<header><div><span class="brand">Omnodi</span><h1>AWS 構成図</h1></div><div class="tools">${button('変更を取り消す', 'undo')}${button('ファイルに保存', 'save')}${button('保存した設計を開く', 'open')}<input id="board-open" type="file" accept=".json,.infra" hidden /></div></header><div id="board-message" role="alert"></div><section id="board-modes" class="modes" aria-label="設計の自由度"></section><section class="workspace"><div id="board-palette" class="palette" aria-label="置く部品"></div><p id="board-guide" role="status"></p><div class="board-scroll" tabindex="0" aria-label="図のスクロール領域"><svg id="board-svg" role="group" aria-label="AWS 構成図"></svg></div><section id="board-inspector" aria-label="選んだ部品の編集"></section></section><section id="board-checks" aria-label="図から分かる違反の点検"></section><footer>${button('悪い例を入れる', 'example')}${button('白紙に戻す', 'clear')}<span>保存していない設計は、再読み込みすると失われます。</span></footer>`;
  const el = <T extends Element = HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
  function report(message: string): void {
    el('board-message').textContent = message;
  }
  function apply(next: () => AWSBoard, focus?: string, after?: () => void): boolean {
    try {
      const candidate = next();
      if (writeAWSBoard(candidate) === writeAWSBoard(board)) {
        after?.();
        report('');
        render(focus);
        return true;
      }
      const candidateLayout = layoutAWSBoard(candidate);
      history.push(board);
      board = candidate;
      layout = candidateLayout;
      revision++;
      after?.();
      report('');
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
    const active = document.activeElement as HTMLElement | null;
    const restore = focus ?? active?.dataset.focus;
    const nodes = boardNodes(board),
      issues = boardIssues(board),
      groups = boardGroups(board);
    if (!nodes.some((n) => n.id === selected)) selected = undefined;
    for (const id of nameDrafts.keys()) if (!nodes.some((n) => n.id === id)) nameDrafts.delete(id);
    if (!nodes.some((n) => n.id === linking)) linking = undefined;
    if (!board.diagram.connections.some((e) => e.id === selectedEdge)) selectedEdge = undefined;
    root.querySelector<HTMLButtonElement>('[data-action="undo"]')!.disabled = history.length === 0;
    el('board-modes').innerHTML = [
      ['free', 'フリー', 'どのサブネットにも置ける。設計の点検はしない'],
      ['wa', 'Well-Architected', '置ける場所を絞り、図から分かる違反を点検する'],
    ]
      .map(
        ([id, label, description]) =>
          `<button data-action="mode:${id}" data-focus="mode:${id}" aria-label="${label}" aria-pressed="${board.mode === id}"><strong>${label}</strong><span>${description}</span></button>`,
      )
      .join('');
    el('board-palette').innerHTML =
      Object.entries(boardKinds)
        .map(([id, kind]) => button(kind.label, `pick:${id}`, `aria-pressed="${picked === id}"`))
        .join('') + '<span>SG は部品の印で表示します</span>';
    el('board-guide').textContent = picked
      ? `${boardKinds[picked].label} を置く場所を図から選んでください。`
      : linking
        ? `${nodes.find((n) => n.id === linking)!.label} からつなぐ先の部品を選んでください。`
        : '上の部品を押して置き始めます。部品や線を押すと編集できます。';
    const svg = el<SVGSVGElement>('board-svg');
    svg.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
    svg.setAttribute('width', String(layout.width));
    svg.setAttribute('height', String(layout.height));
    svg.innerHTML = drawBoard(board, layout, selected, selectedEdge, picked);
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
          ['a', 'AZ a'],
          ['c', 'AZ c'],
          ['both', '2 つの AZ'],
        ]
          .map(([id, label]) => button(label, `az:${id}`, `aria-pressed="${node.az === id}"`))
          .join('')}</div>`;
      }
      inspector += `${button('つなぐ', 'connect')}${button('部品を消す', 'delete-node')}${button('選択をやめる', 'cancel')}</div>`;
      if (node.zone in boardRows)
        inspector += `<fieldset><legend>セキュリティグループ（複数選択）</legend>${groups.map((g) => `<label><input data-focus="sg:${g.id}" data-group="${g.id}" type="checkbox" ${node.groups.includes(g.id) ? 'checked' : ''} />${esc(g.label)}</label>`).join('')}</fieldset>`;
    } else if (selectedEdge) {
      const edge = board.diagram.connections.find((e) => e.id === selectedEdge)!;
      inspector = `<p>${esc(nodes.find((n) => n.id === edge.source)!.label)} → ${esc(nodes.find((n) => n.id === edge.target)!.label)}</p>${button('線を消す', 'delete-edge')}${button('選択をやめる', 'cancel')}`;
    } else inspector = '<p class="muted">部品を押すと、名前、AZ、SG、接続を変更できます。</p>';
    el('board-inspector').innerHTML = inspector;
    el('board-checks').innerHTML =
      `<h2>${board.mode === 'free' ? 'フリー：点検していません' : issues.length ? `図から分かる違反 ${issues.length} 件` : '図から分かる違反はありません'}</h2><p class="muted">Well-Architected の点検対象は、RDS の用途、ECS・EC2 の用途、VPC 内の部品の単一 AZ 配置の 3 項目だけです。運用やコストなど、図から分からない項目は点検していません。設計上の接続は、通信成立や実効権限を証明しません。</p>${issues.map((issue, i) => `<article class="issue"><span>${esc(issue.message)}</span><div>${button(issue.fix, `fix:${i}`)}${button('理由を残して例外にする', `except:${i}`)}</div>${exceptionKey === `${issue.node}/${issue.rule}` ? `<form id="board-except" data-index="${i}"><label>例外にする理由<textarea id="board-reason" data-focus="reason" maxlength="1000" required>${esc(reasonDrafts.get(exceptionKey!) ?? '')}</textarea></label><button>理由を保存して例外にする</button>${button('やめる', 'cancel-exception')}</form>` : ''}</article>`).join('')}<h3>理由付きの例外 ${board.exceptions.length} 件${board.mode === 'free' ? '（保存中）' : ''}</h3>${board.exceptions.map((e, i) => `<article class="exception"><strong>${esc(nodes.find((n) => n.id === e.node)!.label)}：${e.rule === 'single-az' ? '1 つの AZ' : 'サブネットの用途'}</strong><p>${esc(e.reason)}</p>${button('例外を取り消す', `revoke:${i}`)}</article>`).join('')}`;
    if (restore)
      root
        .querySelector<HTMLElement>(`[data-focus="${CSS.escape(restore)}"]`)
        ?.focus({ preventScroll: true });
    const name = root.querySelector<HTMLInputElement>('#board-name');
    if (name)
      name.setCustomValidity(
        [...name.value].length > 40 ? '部品名は 40 文字までにしてください。' : '',
      );
  }
  root.addEventListener('click', (event) => {
    const target = (event.target as Element).closest<HTMLElement>('[data-action]');
    if (!target) return;
    const command = target.dataset.action!;
    const separator = command.indexOf(':');
    const action = separator < 0 ? command : command.slice(0, separator);
    const value = separator < 0 ? '' : command.slice(separator + 1);
    if (action === 'mode')
      apply(() =>
        editAWSBoard(board, (d) => {
          d.mode = value as AWSBoard['mode'];
        }),
      );
    else if (action === 'pick') {
      picked = picked === value ? undefined : (value as BoardKind);
      selected = linking = selectedEdge = undefined;
      render();
    } else if (action === 'place' && picked) {
      const kind = picked;
      let added: string | undefined;
      apply(
        () => {
          const next = addBoardNode(board, kind, value as BoardZone, target.dataset.az as BoardAZ);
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
      render();
    } else if (action === 'connect') {
      linking = selected;
      selected = undefined;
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
      exceptionKey = `${issue.node}/${issue.rule}`;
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
      board = history.pop()!;
      layout = layoutAWSBoard(board);
      revision++;
      report('');
      selected = picked = linking = selectedEdge = exceptionKey = undefined;
      render('undo');
    } else if (action === 'clear')
      apply(
        () => emptyAWSBoard(),
        undefined,
        () => {
          nameDrafts.clear();
          reasonDrafts.clear();
        },
      );
    else if (action === 'example')
      apply(
        () => example(board.mode),
        undefined,
        () => {
          nameDrafts.clear();
          reasonDrafts.clear();
        },
      );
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
          reasonDrafts.delete(`${issue.node}/${issue.rule}`);
          exceptionKey = undefined;
        },
      );
    }
  });
  root.addEventListener('input', (event) => {
    const target = event.target as HTMLInputElement;
    if (target.id === 'board-name') {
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
    if (target.dataset.group && selected)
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
          apply(
            () => readAWSBoard(text, file.name.toLowerCase().endsWith('.infra')),
            undefined,
            () => {
              nameDrafts.clear();
              reasonDrafts.clear();
            },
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
  render();
}

function drawBoard(
  board: AWSBoard,
  layout: BoardLayout,
  selected?: string,
  selectedEdge?: string,
  picked?: BoardKind,
): string {
  const nodes = boardNodes(board),
    issues = boardIssues(board),
    groups = boardGroups(board);
  const region = board.diagram.resources.find((r) => r.type === 'region')!;
  const vpc = board.diagram.resources.find((r) => r.type === 'vpc')!;
  const regionName = [region.label, region.attributes.region]
    .filter((s) => typeof s === 'string')
    .join(' / ');
  let svg = `<defs>${colors.map((color, i) => `<marker id="board-arrow-${i}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${color}" /></marker>`).join('')}</defs><rect class="region-frame" x="184" y="8" width="928" height="${layout.height - 16}" rx="12"/><text class="boundary-label" x="1096" y="24" text-anchor="end">${esc(regionName)}</text><rect class="vpc-frame" x="200" y="32" width="688" height="${layout.height - 56}" rx="8"/><text class="boundary-label" x="216" y="48">${esc(vpc.label)}</text><text class="boundary-label" x="384" y="64">AZ a</text><text class="boundary-label" x="688" y="64">AZ c</text><text class="boundary-label" x="16" y="64">インターネット</text><text class="boundary-label" x="944" y="64">VPC の外</text>`;
  for (const cell of layout.cells) {
    const allowed = picked && canPlace(board, picked, cell.zone);
    const label = `${cell.zone in boardRows ? boardRows[cell.zone as keyof typeof boardRows] : cell.zone === 'external' ? '外部' : 'VPC の外'}${cell.az === 'both' ? '' : `・AZ ${cell.az}`}に置く`;
    svg += `<rect class="board-cell ${allowed ? 'placeable' : ''}" x="${cell.x}" y="${cell.y}" width="${cell.width}" height="${cell.height}" rx="8" ${allowed ? `role="button" tabindex="0" aria-label="${label}" data-action="place:${cell.zone}" data-az="${cell.az}" data-focus="place:${cell.zone}:${cell.az}"` : ''}/>`;
    if (cell.az === 'a')
      svg += `<text class="boundary-label" x="216" y="${cell.y + 24}">${boardRows[cell.zone as keyof typeof boardRows]}</text>`;
  }
  for (const [i, path] of layout.paths.entries()) {
    const edge = board.diagram.connections.find((e) => e.id === path.id)!;
    const label = `${nodes.find((n) => n.id === edge.source)!.label}から${nodes.find((n) => n.id === edge.target)!.label}への線`;
    svg += `<g class="board-edge ${selectedEdge === edge.id ? 'selected' : ''}" role="button" tabindex="0" aria-label="${esc(label)}" data-action="edge:${esc(edge.id)}" data-focus="edge:${esc(edge.id)}"><path class="edge-halo" d="${path.d}"/><path class="edge-line" stroke="${colors[i % colors.length]}" d="${path.d}" marker-end="url(#board-arrow-${i % colors.length})"/><path class="edge-hit" d="${path.d}"/></g>`;
  }
  for (const node of nodes) {
    const b = layout.boxes.get(node.id)!;
    const chars = [...node.label],
      perLine = Math.floor((b.width - 24) / 16);
    const lines = Array.from({ length: Math.ceil(chars.length / perLine) }, (_, i) =>
      chars.slice(i * perLine, (i + 1) * perLine).join(''),
    );
    // 長い名前も部品の外に出さず全文を編集欄・読み上げ名に残す。
    const maxLines = Math.floor((b.height - (node.groups.length ? 32 : 8)) / 18);
    const displayed = lines.slice(0, maxLines);
    if (lines.length > maxLines)
      displayed[maxLines - 1] = displayed[maxLines - 1].slice(0, -1) + '…';
    svg += `<g class="board-node ${selected === node.id ? 'selected' : ''} ${issues.some((i) => i.node === node.id) ? 'violation' : ''}" role="button" tabindex="0" aria-label="${esc(node.label)}（${node.id}）" data-action="node:${node.id}" data-focus="node:${node.id}"><title>${esc(node.label)}</title><rect class="node-box" x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="8"/>${displayed.map((line, i) => `<text class="node-name" x="${b.x + b.width / 2}" y="${b.y + 22 + i * 18}">${esc(line)}</text>`).join('')}${node.groups.map((id, i) => `<g class="sg-tag"><rect x="${b.x + 8 + (i * (b.width - 16)) / 4}" y="${b.y + b.height - 26}" width="${(b.width - 24) / 4}" height="20" rx="5"/><text x="${b.x + 8 + (i * (b.width - 16)) / 4 + (b.width - 24) / 8}" y="${b.y + b.height - 12}">${esc(groups.find((g) => g.id === id)!.label.slice(0, 3))}</text><title>SG：${esc(groups.find((g) => g.id === id)!.label)}</title></g>`).join('')}</g>`;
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
