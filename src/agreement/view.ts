import { agreementPerspectives } from '../core/model.js';
import type { Agreement, AgreementPerspective, AgreementFact } from '../core/model.js';
import {
  layoutAgreement,
  routeAgreement,
  perspectiveLabels,
  factLabels,
  factText,
  tentative,
  trustLabel,
  agreementLineKey,
  agreementTextLines,
} from '../core/agreement-view.js';

const escape = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const wrap = agreementTextLines;
const svgText = (text: string, x: number, y: number, size: number, className = ''): string =>
  `<text class="${className}" x="${x}" y="${y}">${wrap(text, size)
    .map((line, i) => `<tspan x="${x}" dy="${i ? 19 : 0}">${escape(line)}</tspan>`)
    .join('')}</text>`;
const factLabel = (key: string): string => (Object.hasOwn(factLabels, key) ? factLabels[key] : key);
const stopLabelPoint = (line: ReturnType<typeof routeAgreement>) => ({
  x: line.endX + (line.boundarySide === 'left' ? 14 : -26),
  y: line.endY + 11,
});
const stepNumberLabel = (indexes: number[]): string => {
  const first = indexes[0],
    numbers = indexes.map((i) => i + 1),
    all = numbers.join('・');
  return indexes.length === 1
    ? String(first + 1)
    : indexes.every((i, k) => i === first + k)
      ? `${first + 1}–${numbers.at(-1)}`
      : all.length <= 13
        ? all
        : `${first + 1} ほか${indexes.length - 1}件`;
};

/** DOM とイベントをこの入口に閉じ、既存のビューアーを変更しない。 */
export function mountAgreement(
  root: HTMLElement,
  agreement: Agreement,
  title = '合意用の設計',
): () => void {
  const chapters = agreement.flows.flatMap((flow) =>
    flow.chapters.map((chapter) => ({ flow, chapter })),
  );
  let chapterIndex = 0;
  let perspective: AgreementPerspective = 'process';
  let detailed = false;
  let build = false;
  let free = false;
  let position = 0;
  let playing = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let camera = { x: 0, y: 0, scale: 1 };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  root.innerHTML = `<header><h1>${escape(title)}</h1><label class="chapter-label">章<select aria-label="章"></select></label></header>
    <section class="agreement" aria-label="合意用の図">
      <div class="toolbar"><div role="group" aria-label="観点" id="perspectives"></div><div role="group" aria-label="詳しさ" id="detail"></div></div>
      <div class="toolbar secondary"><div role="group" aria-label="見せ方" id="presentation"></div><div role="group" aria-label="操作" id="interaction"></div><span id="tentative-count"></span></div>
      <div class="canvas" tabindex="0" aria-label="図。左右の矢印キーでステップを移動できます"><svg role="img" aria-labelledby="map-title map-description"></svg></div>
      <footer><div class="caption" aria-live="polite" aria-atomic="true"><h2></h2><p id="explanation"></p><div id="current-facts"></div></div><nav aria-label="ステップ再生"><button id="previous" aria-label="前のステップ">←</button><span id="progress"></span><button id="next" aria-label="次のステップ">→</button><button id="play"></button></nav></footer>
    </section><section class="details" aria-label="図の説明"></section>`;
  const el = <T extends Element = HTMLElement>(selector: string): T =>
    root.querySelector<T>(selector)!;
  const select = el<HTMLSelectElement>('select');
  select.innerHTML = chapters
    .map(
      ({ flow, chapter }, i) =>
        `<option value="${i}">${escape(`${flow.label} / ${chapter.label}`)}</option>`,
    )
    .join('');
  select.disabled = !chapters.length;
  const svg = el<SVGSVGElement>('svg');
  const canvas = el<HTMLElement>('.canvas');
  const stop = (): void => {
    playing = false;
    clearInterval(timer);
    timer = undefined;
  };
  const resetCamera = (): void => {
    camera = { x: 0, y: 0, scale: 1 };
    pointers.clear();
  };
  const currentChapter = () => chapters[chapterIndex]?.chapter;
  let cachedKey = '';
  let cachedMap: ReturnType<typeof layoutAgreement> | undefined;
  const stopTextPositions = new Map<string, { x: number; y: number }>();
  const map = () => {
    const key = `${chapterIndex}:${perspective}:${window.innerWidth <= 700}`;
    if (!cachedMap || cachedKey !== key) {
      cachedKey = key;
      cachedMap = currentChapter()
        ? layoutAgreement(agreement, currentChapter()!, perspective, window.innerWidth <= 700)
        : { width: 1160, height: 420, nodes: [], groups: [], steps: [] };
    }
    return cachedMap;
  };
  function segments(
    id: string,
    choices: [string, string, boolean][],
    choose: (value: string) => void,
  ): void {
    const group = el(`#${id}`);
    group.innerHTML = choices
      .map(
        ([value, label, selected]) =>
          `<button data-value="${value}" aria-pressed="${selected}">${label}</button>`,
      )
      .join('');
    group.querySelectorAll<HTMLButtonElement>('button').forEach(
      (button) =>
        (button.onclick = () => {
          const value = button.dataset.value!;
          choose(value);
          draw();
          group.querySelector<HTMLButtonElement>(`[data-value="${value}"]`)?.focus();
        }),
    );
  }
  function factList(facts: AgreementFact[], keys: string[]): string {
    return keys
      .map((key) => {
        const fact = facts.find((f) => f.key === key);
        const value =
          key === 'trustLevel' && fact?.state !== 'undecided' ? trustLabel(fact?.value) : undefined;
        const text = value
          ? `${value}${fact?.state === 'tentative' ? '（仮）' : ''}`
          : factText(fact);
        return `<span class="fact ${fact?.state === 'tentative' ? 'tentative' : ''}">${escape(factLabel(key))}：${escape(text)}</span>`;
      })
      .join('');
  }
  function draw(): void {
    const focused = root.contains(document.activeElement)
      ? (document.activeElement as HTMLElement | null)
      : null;
    const focusValue = focused?.dataset.value;
    const focusGroup = focusValue ? focused?.parentElement?.id : undefined;
    const layout = map();
    canvas.style.setProperty(
      '--map-height',
      `${(layout.height * canvas.clientWidth) / layout.width}px`,
    );
    const step = layout.steps[position - 1];
    segments(
      'perspectives',
      agreementPerspectives.map((p) => [p, perspectiveLabels[p], perspective === p]),
      (value) => {
        perspective = value as AgreementPerspective;
        position = 0;
        stop();
        resetCamera();
      },
    );
    segments(
      'detail',
      [
        ['simple', 'やさしく', !detailed],
        ['full', 'くわしく', detailed],
      ],
      (value) => {
        detailed = value === 'full';
      },
    );
    segments(
      'presentation',
      [
        ['map', '地図のまま', !build],
        ['build', '描き足し', build],
      ],
      (value) => {
        build = value === 'build';
      },
    );
    segments(
      'interaction',
      [
        ['fixed', '説明（固定）', !free],
        ['free', '自由に動かす', free],
      ],
      (value) => {
        free = value === 'free';
        stop();
        resetCamera();
      },
    );
    const pending = [
      ...layout.nodes.flatMap((n) => n.component.facts),
      ...layout.steps.flatMap((s) => s.facts),
    ].filter((f) => f.state === 'tentative').length;
    el('#tentative-count').textContent = `仮の情報：残り ${pending} 件`;
    const seenNodes = new Set(layout.steps.slice(0, position).flatMap((s) => [s.source, s.target]));
    const visible = (id: string) =>
      !build ||
      (position > 0 &&
        (seenNodes.has(id) || !layout.steps.some((s) => s.source === id || s.target === id)));
    const active = new Set(
      step ? [step.source, ...(step.intent === 'block' ? [] : [step.target])] : [],
    );
    const description = layout.steps
      .map(
        (s, i) =>
          `${i + 1}. ${agreement.components.find((c) => c.id === s.source)?.label}から${agreement.components.find((c) => c.id === s.target)?.label}へ、${s.action}。${s.description}`,
      )
      .join(' ');
    let content = `<title id="map-title">${escape(perspectiveLabels[perspective])}</title><desc id="map-description">${escape(description || 'この観点のステップはありません。')}</desc><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10 Z"/></marker></defs><g class="world" transform="translate(${camera.x} ${camera.y}) scale(${camera.scale})">`;
    content += layout.groups
      .map(
        (g) =>
          `<g class="region ${g.tentative ? 'tentative' : ''}" ${build && position === 0 ? 'visibility="hidden"' : ''}><rect x="${g.x}" y="${g.y}" width="${g.width}" height="${g.height}" rx="8"/></g>`,
      )
      .join('');
    const bundles = new Map<string, { s: (typeof layout.steps)[number]; indexes: number[] }>();
    const stopTexts: string[] = [];
    layout.steps.forEach((s, i) => {
      const key = agreementLineKey(s);
      const bundle = bundles.get(key) ?? { s, indexes: [] };
      bundle.indexes.push(i);
      bundles.set(key, bundle);
    });
    const badgePositions = new Map<string, { x: number; y: number }>();
    const occupied: { left: number; right: number; top: number; bottom: number }[] = [];
    const stopPositions = [...bundles.values()]
      .filter((b) => b.s.intent === 'block')
      .map((b) => routeAgreement(layout, b.s, b.indexes[0]));
    for (const { s, indexes } of bundles.values()) {
      const line = routeAgreement(layout, s, indexes[0]);
      if (line.boundary) {
        badgePositions.set(agreementLineKey(s), { x: line.x, y: line.y });
        continue;
      }
      const [start, finish] = line.span!;
      const halfWidth = Math.max(11, (stepNumberLabel(indexes).length * 8 + 10) / 2);
      const extra = indexes.some((i) => tentative(layout.steps[i].facts)) ? 22 : 0;
      const candidates = [0, -30, 30, -60, 60, -90, 90]
        .map((delta) => line.x + delta)
        .filter((x) => x >= Math.min(start, finish) + 12 && x <= Math.max(start, finish) - 12);
      const x =
        candidates.find(
          (candidate) =>
            occupied.every(
              (p) =>
                candidate + halfWidth + extra + 3 < p.left ||
                candidate - halfWidth - 3 > p.right ||
                line.y + 14 < p.top ||
                line.y - 14 > p.bottom,
            ) &&
            stopPositions.every(
              (p) =>
                Math.abs(p.endY - line.y) >= 24 ||
                candidate + halfWidth + extra < p.endX - 11 ||
                candidate - halfWidth > p.endX + 11,
            ),
        ) ?? line.x;
      badgePositions.set(agreementLineKey(s), { x, y: line.y });
      occupied.push({
        left: x - halfWidth,
        right: x + halfWidth + extra,
        top: line.y - 11,
        bottom: line.y + 11,
      });
    }
    content += [...bundles.values()]
      .sort(
        (a, b) =>
          Number(a.indexes.includes(position - 1)) - Number(b.indexes.includes(position - 1)),
      )
      .map(({ s, indexes }) => {
        const i = indexes[0];
        const line = routeAgreement(layout, s, i);
        line.x = badgePositions.get(agreementLineKey(s))!.x;
        const hidden = build && (position === 0 || i >= position);
        const active = indexes.includes(position - 1);
        const status = indexes.some((j) => tentative(layout.steps[j].facts)) ? 'tentative' : '';
        const numbers = indexes.map((j) => j + 1);
        const all = numbers.join('・');
        const overviewLabel = stepNumberLabel(indexes);
        const label = active ? String(position) : overviewLabel;
        const badgeWidth = Math.max(22, overviewLabel.length * 8 + 10);
        const badge = line.boundary
          ? status
            ? (stopTexts.push(
                `<text class="stop-status ${active ? 'active' : ''}" data-label-key="${escape(`${cachedKey}:${agreementLineKey(s)}`)}" x="${stopLabelPoint(line).x}" y="${stopLabelPoint(line).y}" ${hidden ? 'visibility="hidden"' : ''}>仮</text>`,
              ),
              '')
            : ''
          : `<rect class="step-badge" x="${line.x - badgeWidth / 2}" y="${line.y - 11}" width="${badgeWidth}" height="22" rx="11"/><text x="${line.x}" y="${line.y + 4}">${label}</text>${status ? `<text class="provisional" x="${line.x + badgeWidth / 2 + 5}" y="${line.y + 4}">仮</text>` : ''}`;
        return `<g class="edge ${status} ${s.intent === 'block' ? 'blocked' : ''} ${active ? 'active' : ''}" data-step="${escape(s.id)}" ${hidden ? 'visibility="hidden"' : ''}><title>ステップ ${all}${status ? '、仮の情報あり' : ''}</title><path d="${line.d}" ${s.intent === 'block' ? '' : 'marker-end="url(#arrow)"'}/>${s.intent === 'block' ? `<path class="stop-mark" d="M ${line.endX - 7} ${line.endY - 7} l14 14 m0 -14 l-14 14"/>` : ''}${badge}</g>`;
      })
      .join('');
    content += layout.groups
      .map(
        (g) =>
          `<g ${build && position === 0 ? 'visibility="hidden"' : ''}>${svgText(g.label, g.x + 10, g.y + 22, Math.floor((g.width - 20) / 14), 'region-label')}</g>`,
      )
      .join('');
    content += layout.nodes
      .map((n) => {
        const c = n.component;
        const provisional = tentative(c.facts);
        const labelLines = wrap(c.label, Math.max(4, Math.floor((n.width - 16) / 17)));
        const labelY = n.y + (n.height - labelLines.length * 19) / 2 + 15;
        return `<g class="node ${provisional ? 'tentative' : ''} ${active.has(c.id) ? 'active' : ''} ${step?.intent === 'block' && step.target === c.id ? 'blocked-target' : ''}" data-component="${escape(c.id)}" ${visible(c.id) ? '' : 'visibility="hidden"'}><title>${escape(c.label)}${provisional ? '（仮の情報あり）' : ''}${step?.intent === 'block' && step.target === c.id ? '（通信を止める先）' : ''}</title><rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="7"/>${svgText(c.label, n.x + n.width / 2, labelY, Math.max(4, Math.floor((n.width - 16) / 17)), 'node-label')}${provisional ? `<text class="node-badge" x="${n.x + n.width - 12}" y="${n.y - 6}">仮</text>` : ''}</g>`;
      })
      .join('');
    content += stopTexts.join('') + '</g>';
    svg.innerHTML = content;
    svg.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
    // 実フォントの寸法で仮の注記を避け、線は文字の背後に通す。
    const boxes = [
      ...svg.querySelectorAll<SVGGraphicsElement>(
        '.node,.region-label,.step-badge,.provisional,.stop-mark',
      ),
    ].map((e) => e.getBBox());
    for (const label of svg.querySelectorAll<SVGTextElement>('.stop-status')) {
      const key = label.dataset.labelKey!;
      const cached = stopTextPositions.get(key);
      if (cached) {
        label.setAttribute('x', String(cached.x));
        label.setAttribute('y', String(cached.y));
        continue;
      }
      const box = label.getBBox(),
        originX = Number(label.getAttribute('x')),
        originY = Number(label.getAttribute('y'));
      let placed = false;
      for (let radius = 0; radius <= 160 && !placed; radius += 8) {
        for (let dx = -radius; dx <= radius && !placed; dx += 8)
          for (const dy of [radius - Math.abs(dx), -radius + Math.abs(dx)]) {
            const x = box.x + dx,
              y = box.y + dy;
            if (
              x < 2 ||
              y < 2 ||
              x + box.width > layout.width - 2 ||
              y + box.height > layout.height - 2 ||
              boxes.some(
                (b) =>
                  x < b.x + b.width + 3 &&
                  x + box.width > b.x - 3 &&
                  y < b.y + b.height + 3 &&
                  y + box.height > b.y - 3,
              )
            )
              continue;
            const position = { x: originX + dx, y: originY + dy };
            stopTextPositions.set(key, position);
            label.setAttribute('x', String(position.x));
            label.setAttribute('y', String(position.y));
            boxes.push(new DOMRect(x, y, box.width, box.height));
            placed = true;
            break;
          }
      }
    }
    root.classList.toggle('free', free);
    el('h2').textContent = step
      ? `${position}. ${layout.nodes.find((n) => n.component.id === step.source)?.component.label} → ${layout.nodes.find((n) => n.component.id === step.target)?.component.label}：${step.action}${tentative(step.facts) ? '（仮）' : ''}`
      : build
        ? '描き足し：次へ進むと図が増えます'
        : `${perspectiveLabels[perspective]}の全体像`;
    el('#explanation').textContent = step
      ? `${step.description}${step.intent === 'block' ? (routeAgreement(layout, step, position - 1).boundary ? ` 境界で止める設計です${layout.groups.some((g) => [layout.nodes.find((n) => n.component.id === step.source)?.group, layout.nodes.find((n) => n.component.id === step.target)?.group].includes(g.id) && g.tentative) ? '（仮）' : ''}。` : ' 止める設計です。停止する境界は未定です。') : ''}${step.facts.some((f) => f.state === 'tentative' && ['permission', 'permissionScope'].includes(f.key)) ? ' 許可が必要（仮）。' : ''}`
      : !layout.steps.length
        ? 'この章には、この観点のステップがありません。'
        : perspective === 'process'
          ? '左から右へ、段があるときは上段から順に読みます。番号は処理の順番です。'
          : '番号の順に説明します。線は設計上の意図で、通信成立や実効権限を示しません。';
    el('#progress').textContent = `${position} / ${layout.steps.length}`;
    el<HTMLButtonElement>('#previous').disabled = position === 0;
    el<HTMLButtonElement>('#next').disabled = position === layout.steps.length;
    el<HTMLButtonElement>('#play').disabled = !layout.steps.length;
    el('#play').textContent = playing ? '一時停止' : '再生';
    el('#play').setAttribute('aria-pressed', String(playing));
    const keys =
      perspective === 'process'
        ? ['protocol']
        : perspective === 'network'
          ? ['permission', 'protocol', 'port']
          : perspective === 'authentication'
            ? ['authMethod', 'tokenType', 'permissionScope']
            : ['permission', 'encryption'];
    const componentKeys =
      perspective === 'process'
        ? ['product']
        : perspective === 'network'
          ? ['zone', 'zoneReason', 'redundancy']
          : perspective === 'security'
            ? ['trustLevel']
            : [];
    const shown = layout.steps;
    el('#current-facts').innerHTML = detailed && step ? factList(step.facts, keys) : '';
    el('.details').innerHTML =
      `<p class="design-note">設計上の意図です。${reduced.matches ? '視差効果を減らす設定：動きなし。' : ''}</p>${detailed ? `<div class="component-details">${layout.nodes.map((n) => `<p><strong>${escape(n.component.label)}</strong>　${escape(n.component.role)} ${factList([...n.component.facts, ...(n.component.product ? [{ key: 'product', state: 'confirmed' as const, value: n.component.product }] : [])], componentKeys)}</p>`).join('')}</div>` : ''}<ol class="step-list">${shown
        .map(
          (s) =>
            `<li value="${layout.steps.indexOf(s) + 1}" class="${tentative(s.facts) ? 'tentative' : ''}"><strong>${escape(s.action)}</strong>${tentative(s.facts) ? '（仮）' : ''}：${escape(s.description)} ${s.intent === 'block' ? '<b class="block-label">止める設計</b>' : ''}${
              detailed
                ? factList(s.facts, keys)
                : s.facts
                    .filter(
                      (f) =>
                        ['permission', 'permissionScope'].includes(f.key) &&
                        f.state === 'tentative',
                    )
                    .map(() => '<span class="fact tentative">許可が必要（仮）</span>')
                    .join('')
            }</li>`,
        )
        .join('')}</ol>`;
    if (focusGroup && focusValue)
      el(`#${focusGroup}`)
        .querySelector<HTMLButtonElement>(`[data-value="${focusValue}"]`)
        ?.focus({ preventScroll: true });
    else if (focused instanceof HTMLButtonElement && focused.disabled)
      canvas.focus({ preventScroll: true });
    const pendingFacts = [
      ...layout.nodes.flatMap((n) =>
        n.component.facts
          .filter((f) => f.state === 'tentative')
          .map((f) => ({ owner: n.component.label, fact: f })),
      ),
      ...layout.steps.flatMap((s) =>
        s.facts.filter((f) => f.state === 'tentative').map((f) => ({ owner: s.action, fact: f })),
      ),
    ];
    if (pendingFacts.length)
      el('.details').insertAdjacentHTML(
        'beforeend',
        `<section aria-label="仮の情報"><p>仮の情報 ${pendingFacts.length} 件</p><ul class="pending-facts">${pendingFacts.map(({ owner, fact }) => `<li class="fact tentative">${escape(owner)}：${escape(factLabel(fact.key))} — ${escape(factText(fact))}</li>`).join('')}</ul></section>`,
      );
  }
  function go(delta: number): void {
    position = Math.max(0, Math.min(map().steps.length, position + delta));
    if (position === map().steps.length) stop();
    draw();
  }
  el<HTMLButtonElement>('#previous').onclick = () => {
    stop();
    go(-1);
  };
  el<HTMLButtonElement>('#next').onclick = () => {
    stop();
    go(1);
  };
  el<HTMLButtonElement>('#play').onclick = () => {
    if (playing) {
      stop();
      draw();
      return;
    }
    if (position === map().steps.length) position = 0;
    free = false;
    resetCamera();
    playing = true;
    go(1);
    if (playing) timer = setInterval(() => go(1), 3200);
  };
  select.onchange = () => {
    stop();
    chapterIndex = Number(select.value);
    position = 0;
    resetCamera();
    draw();
  };
  const keydown = (event: KeyboardEvent): void => {
    if (event.target instanceof HTMLSelectElement || event.altKey || event.ctrlKey || event.metaKey)
      return;
    if (free && event.target === canvas && ['+', '-', '0'].includes(event.key)) {
      event.preventDefault();
      if (event.key === '0') resetCamera();
      else
        camera.scale = Math.max(
          0.5,
          Math.min(3, camera.scale * (event.key === '+' ? 1.15 : 1 / 1.15)),
        );
      paintCamera();
      return;
    }
    const movementKey = event.key.toLowerCase();
    if (free && event.target === canvas && ['w', 'a', 's', 'd'].includes(movementKey)) {
      event.preventDefault();
      camera.x += movementKey === 'a' ? 30 : movementKey === 'd' ? -30 : 0;
      camera.y += movementKey === 'w' ? 30 : movementKey === 's' ? -30 : 0;
      paintCamera();
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      stop();
      go(event.key === 'ArrowRight' ? 1 : -1);
    }
  };
  root.addEventListener('keydown', keydown);
  const pointers = new Map<number, { x: number; y: number }>();
  const paintCamera = (): void => {
    svg
      .querySelector('.world')
      ?.setAttribute('transform', `translate(${camera.x} ${camera.y}) scale(${camera.scale})`);
  };
  canvas.onpointerdown = (event) => {
    if (!free) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    canvas.setPointerCapture(event.pointerId);
  };
  canvas.onpointermove = (event) => {
    const old = pointers.get(event.pointerId);
    if (!free || !old) return;
    const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      const before = Math.hypot(old.x - other.x, old.y - other.y);
      const after = Math.hypot(event.clientX - other.x, event.clientY - other.y);
      camera.scale = Math.max(0.5, Math.min(3, (camera.scale * after) / Math.max(1, before)));
    } else {
      const ratio = 1 / (svg.getScreenCTM()?.a ?? 1);
      camera.x += (event.clientX - old.x) * ratio;
      camera.y += (event.clientY - old.y) * ratio;
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    paintCamera();
  };
  canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
      (event) => {
        pointers.delete(event.pointerId);
      };
  const wheel = (event: WheelEvent): void => {
    if (!free) return;
    event.preventDefault();
    if (event.ctrlKey || (!event.shiftKey && Math.abs(event.deltaY) >= Math.abs(event.deltaX)))
      camera.scale = Math.max(0.5, Math.min(3, camera.scale * Math.exp(-event.deltaY * 0.01)));
    else {
      const ratio = 1 / (svg.getScreenCTM()?.a ?? 1);
      camera.x -= event.deltaX * ratio;
      camera.y -= event.deltaY * ratio;
    }
    paintCamera();
  };
  canvas.addEventListener('wheel', wheel, { passive: false });
  const motionChange = (): void => draw();
  reduced.addEventListener('change', motionChange);
  const resize = (): void => {
    resetCamera();
    draw();
  };
  window.addEventListener('resize', resize);
  draw();
  return () => {
    stop();
    root.removeEventListener('keydown', keydown);
    canvas.removeEventListener('wheel', wheel);
    reduced.removeEventListener('change', motionChange);
    window.removeEventListener('resize', resize);
    root.replaceChildren();
  };
}
