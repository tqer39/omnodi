import { expect, type Page } from '@playwright/test';

/** SVG の実際の文字枠と線幅を使い、隠れた要素を除いて交差を検査する。 */
export async function expectAgreementGeometry(page: Page): Promise<void> {
  await expect(page.locator('#map-title')).toHaveText(
    await page.locator('#perspectives [aria-pressed="true"]').innerText(),
  );
  const scale = await page
    .locator('.canvas svg')
    .evaluate((svg) => (svg as SVGGraphicsElement).getScreenCTM()?.a ?? 0);
  expect(scale).toBeGreaterThanOrEqual(1);
  const collisions = await page.locator('.canvas svg').evaluate((svg) => {
    const world = svg.querySelector('.world')!;
    type Box = { x: number; y: number; width: number; height: number };
    type Point = { x: number; y: number };
    const visible = (element: Element) => getComputedStyle(element).visibility !== 'hidden';
    // rect は属性の倍精度座標を使う。getBBox の単精度丸めで接点を内部と誤判定しないため。
    const box = (element: Element): Box =>
      element.tagName === 'rect'
        ? (Object.fromEntries(
            ['x', 'y', 'width', 'height'].map((key) => [key, Number(element.getAttribute(key))]),
          ) as Box)
        : (element as SVGGraphicsElement).getBBox();
    const overlap = (a: Box, b: Box) =>
      a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
    const segmentHits = (a: Point, b: Point, r: Box, margin: number) => {
      let lo = 0,
        hi = 1;
      for (const [start, delta, min, max] of [
        [a.x, b.x - a.x, r.x - margin, r.x + r.width + margin],
        [a.y, b.y - a.y, r.y - margin, r.y + r.height + margin],
      ]) {
        if (delta === 0) {
          if (start <= min || start >= max) return false;
        } else {
          const first = (min - start) / delta,
            last = (max - start) / delta;
          lo = Math.max(lo, Math.min(first, last));
          hi = Math.min(hi, Math.max(first, last));
        }
      }
      return lo < hi && hi > 0 && lo < 1;
    };
    const labels = [
      ...world.querySelectorAll('.step-badge,.provisional,.node-badge,.diagram-annotation rect'),
    ].filter(visible);
    const nodes = [...world.querySelectorAll('.node rect')].filter(visible);
    const headings = [...world.querySelectorAll('.region-label')].filter(visible);
    const paths = [...world.querySelectorAll<SVGPathElement>('.edge > path:first-of-type')]
      .filter(visible)
      .map((element) => {
        const values = element
          .getAttribute('d')!
          .match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)!
          .map(Number);
        const points: Point[] = [];
        for (let i = 0; i < values.length; i += 2) points.push({ x: values[i], y: values[i + 1] });
        return {
          element,
          points,
          edge: element.closest('.edge')!,
          margin: parseFloat(getComputedStyle(element).strokeWidth) / 2,
        };
      });
    const segments = paths.flatMap((line, owner) =>
      line.points.slice(1).map((b, i) => ({ a: line.points[i], b, owner, margin: line.margin })),
    );
    for (const element of [...world.querySelectorAll<SVGPathElement>('.badge-leader')].filter(
      visible,
    )) {
      const a = element.getPointAtLength(0),
        b = element.getPointAtLength(element.getTotalLength());
      segments.push({
        a: { x: a.x, y: a.y },
        b: { x: b.x, y: b.y },
        owner: paths.findIndex((p) => p.edge === element.closest('.edge')),
        margin: parseFloat(getComputedStyle(element).strokeWidth) / 2,
      });
    }
    const overlapping: string[] = [];
    for (const [i, a] of segments.entries())
      for (const b of segments.slice(i + 1)) {
        const dx = a.b.x - a.a.x,
          dy = a.b.y - a.a.y,
          length = Math.hypot(dx, dy);
        if (!length) continue;
        const otherDx = b.b.x - b.a.x,
          otherDy = b.b.y - b.a.y;
        if (Math.abs(dx * otherDy - dy * otherDx) > 1e-6) continue;
        const distance = Math.abs(dx * (b.a.y - a.a.y) - dy * (b.a.x - a.a.x)) / length;
        const project = (p: Point) => ((p.x - a.a.x) * dx + (p.y - a.a.y) * dy) / length;
        const shared =
          Math.min(length, Math.max(project(b.a), project(b.b))) -
          Math.max(0, Math.min(project(b.a), project(b.b)));
        const required = Math.max(24, 16 + a.margin + b.margin);
        if (shared > 1e-6 && distance < required - 1e-6)
          overlapping.push(
            `平行な線 ${a.owner}/${b.owner} の中心が24px未満または外縁の空きが16px未満: ${distance}`,
          );
      }
    const failures: string[] = [...overlapping];
    // まとめた箱は、入っているどの部品の線の端にもなる。
    const holds = (node: Element, id: string | null) => {
      const owner = node.closest('[data-component]');
      const ids = owner?.getAttribute('data-members')?.split(' ') ?? [
        owner?.getAttribute('data-component'),
      ];
      return ids.includes(id ?? undefined);
    };
    const identify = (element: Element) =>
      `${element.closest('[data-step]')?.getAttribute('data-step') ?? element.closest('[data-component]')?.getAttribute('data-component')}:${element.getAttribute('class')}`;
    for (const [i, label] of labels.entries()) {
      const bounds = box(label);
      for (const other of labels.slice(i + 1)) {
        if (overlap(bounds, box(other))) failures.push(`${identify(label)} × ${identify(other)}`);
        const owner = label.closest('.edge');
        if (owner && other.closest('.edge') === owner) continue;
        if (label.matches('.step-badge') && other.matches('.step-badge')) {
          const expanded = {
            x: bounds.x - 16,
            y: bounds.y - 16,
            width: bounds.width + 32,
            height: bounds.height + 32,
          };
          if (overlap(expanded, box(other))) failures.push('番号札どうしの空きが16px未満');
        }
      }
      for (const node of nodes)
        if (overlap(bounds, box(node)))
          failures.push(`${identify(label)} × 部品 ${identify(node)}`);
      for (const heading of headings)
        if (overlap(bounds, box(heading))) failures.push(`${identify(label)} × 区画名`);
      for (const line of paths) {
        if (
          label.matches('.provisional') &&
          line.edge === label.closest('.edge') &&
          line.points.slice(1).some((p, j) => segmentHits(line.points[j], p, bounds, 4))
        )
          failures.push('仮の文字と自分の線の交差');
        if (
          line.edge !== label.closest('.edge') &&
          line.points
            .slice(1)
            .some((point, j) => segmentHits(line.points[j], point, bounds, line.margin))
        )
          failures.push(`${identify(label)} × 線 ${identify(line.element)}`);
        else if (
          label.matches('.step-badge') &&
          line.edge !== label.closest('.edge') &&
          line.points
            .slice(1)
            .some((point, j) => segmentHits(line.points[j], point, bounds, 16 + line.margin))
        )
          failures.push(
            `番号札と別の線の外縁の空きが16px未満 ${identify(label)} × ${identify(line.element)}`,
          );
        const end = line.points.at(-1)!;
        if (overlap(bounds, { x: end.x - 10, y: end.y - 10, width: 20, height: 20 }))
          failures.push(`${identify(label)} × 矢印 ${identify(line.element)}`);
      }
      for (const mark of [...world.querySelectorAll('.stop-mark')].filter(visible))
        if (overlap(bounds, box(mark))) failures.push(`${identify(label)} × 停止印`);
    }
    const leavesFrame = (r: Box, p: Point, q: Point) =>
      (Math.abs(p.x - r.x) < 1e-6 && q.x < p.x && p.y >= r.y && p.y <= r.y + r.height) ||
      (Math.abs(p.x - r.x - r.width) < 1e-6 && q.x > p.x && p.y >= r.y && p.y <= r.y + r.height) ||
      (Math.abs(p.y - r.y) < 1e-6 && q.y < p.y && p.x >= r.x && p.x <= r.x + r.width) ||
      (Math.abs(p.y - r.y - r.height) < 1e-6 && q.y > p.y && p.x >= r.x && p.x <= r.x + r.width);
    for (const line of paths) {
      const source = nodes.find((n) => holds(n, line.edge.getAttribute('data-source')));
      const target = nodes.find((n) => holds(n, line.edge.getAttribute('data-target')));
      const start = line.points[0],
        end = line.points.at(-1)!;
      const after = line.points.find((p) => Math.hypot(p.x - start.x, p.y - start.y) > 1e-6),
        before = [...line.points]
          .reverse()
          .find((p) => Math.hypot(p.x - end.x, p.y - end.y) > 1e-6);
      if (!source || !after || !leavesFrame(box(source), start, after))
        failures.push('送り手の枠の外へ接続していない');
      if (
        !line.edge.classList.contains('blocked') &&
        (!target || !before || !leavesFrame(box(target), end, before))
      )
        failures.push('受け手の枠の外から接続していない');
    }
    const regions = [...world.querySelectorAll('.region rect')].filter(visible);
    const onNode = (p: Point, n: Box) =>
      ((Math.abs(p.x - n.x) < 1e-6 || Math.abs(p.x - n.x - n.width) < 1e-6) &&
        p.y >= n.y &&
        p.y <= n.y + n.height) ||
      ((Math.abs(p.y - n.y) < 1e-6 || Math.abs(p.y - n.y - n.height) < 1e-6) &&
        p.x >= n.x &&
        p.x <= n.x + n.width);
    for (const [i, line] of paths.entries())
      for (const other of paths.slice(i + 1)) {
        const gap = Math.max(
          24,
          16 +
            (parseFloat(getComputedStyle(line.element).strokeWidth) +
              parseFloat(getComputedStyle(other.element).strokeWidth)) /
              2,
        );
        for (const a of line.points)
          for (const b of other.points)
            if (
              Math.hypot(a.x - b.x, a.y - b.y) < gap - 0.01 &&
              !nodes.some((n) => onNode(a, box(n)) && onNode(b, box(n)))
            )
              failures.push('別の線の端・曲がり角が中心24pxまたは外縁の空き16px未満');
      }
    for (const segment of segments) {
      const line = paths[segment.owner];
      if (!line) continue;
      const componentGroup = (id: string | null) =>
        nodes
          .find((n) => holds(n, id))
          ?.closest('[data-group]')
          ?.getAttribute('data-group');
      const sourceGroup = componentGroup(line.edge.getAttribute('data-source'));
      const targetGroup = line.edge.classList.contains('blocked')
        ? undefined
        : componentGroup(line.edge.getAttribute('data-target'));
      for (const region of regions) {
        const bounds = box(region);
        const own = [sourceGroup, targetGroup].includes(
          region.closest('[data-group]')?.getAttribute('data-group'),
        );
        const required = 16 + segment.margin + parseFloat(getComputedStyle(region).strokeWidth) / 2;
        if (!own) {
          if (segmentHits(segment.a, segment.b, bounds, required))
            failures.push('関係のない区画と線の空きが16px未満');
          continue;
        }
        for (const border of [
          { x: bounds.x, y: bounds.y, width: 0, height: bounds.height },
          { x: bounds.x + bounds.width, y: bounds.y, width: 0, height: bounds.height },
          { x: bounds.x, y: bounds.y, width: bounds.width, height: 0 },
          { x: bounds.x, y: bounds.y + bounds.height, width: bounds.width, height: 0 },
        ]) {
          if (!segmentHits(segment.a, segment.b, border, required)) continue;
          const vertical = border.width === 0;
          const a = vertical ? segment.a.x - border.x : segment.a.y - border.y;
          const b = vertical ? segment.b.x - border.x : segment.b.y - border.y;
          const t = a / (a - b);
          const cross = vertical
            ? segment.a.y + (segment.b.y - segment.a.y) * t
            : segment.a.x + (segment.b.x - segment.a.x) * t;
          const start = vertical ? border.y : border.x;
          const extent = vertical ? border.height : border.width;
          if (Math.abs(a - b) < 1e-6 || a * b > 0 || cross < start || cross > start + extent)
            failures.push('区画枠に沿う線の空きが16px未満');
        }
      }
    }
    const badgeGroups = paths
      .map((line) =>
        [...line.edge.querySelectorAll<SVGGraphicsElement>('.step-badge,.provisional')]
          .filter(visible)
          .map(box),
      )
      .filter((group) => group.length)
      .map((group) => ({
        x: Math.min(...group.map((b) => b.x)),
        y: Math.min(...group.map((b) => b.y)),
        right: Math.max(...group.map((b) => b.x + b.width)),
        bottom: Math.max(...group.map((b) => b.y + b.height)),
      }));
    for (const [i, b] of badgeGroups.entries())
      for (const c of badgeGroups.slice(i + 1))
        if (b.x < c.right + 16 && b.right + 16 > c.x && b.y < c.bottom + 16 && b.bottom + 16 > c.y)
          failures.push('仮の状態を含む番号札どうしの空きが16px未満');
    for (const line of paths) {
      for (const [i, end] of line.points.slice(1).entries()) {
        for (const node of nodes) {
          if (
            (i === 0 && holds(node, line.edge.getAttribute('data-source'))) ||
            (i === line.points.length - 2 &&
              !line.edge.classList.contains('blocked') &&
              holds(node, line.edge.getAttribute('data-target')))
          )
            continue;
          if (segmentHits(line.points[i], end, box(node), 16 + line.margin))
            failures.push('主線と部品の空きが16px未満');
        }
      }
    }
    const stops = [...world.querySelectorAll<SVGGraphicsElement>('.stop-mark')].filter(visible);
    for (const [i, mark] of stops.entries()) {
      const b = box(mark),
        half = parseFloat(getComputedStyle(mark).strokeWidth) / 2;
      const expanded = {
        x: b.x - half - 16,
        y: b.y - half - 16,
        width: b.width + 2 * half + 32,
        height: b.height + 2 * half + 32,
      };
      for (const other of stops.slice(i + 1))
        if (overlap(expanded, box(other))) failures.push('停止印どうしの空きが16px未満');
      for (const node of nodes)
        if (overlap(expanded, box(node))) failures.push('停止印と部品の空きが16px未満');
      for (const label of labels.filter((l) => l.matches('.step-badge')))
        if (overlap(expanded, box(label))) failures.push('停止印と番号札の空きが16px未満');
    }
    const area = (svg as SVGSVGElement).viewBox.baseVal;
    for (const label of labels) {
      const r = box(label);
      if (r.x < 0 || r.y < 0 || r.x + r.width > area.width || r.y + r.height > area.height)
        failures.push(
          `札・仮の文字・注記が図の外 ${identify(label)} ${JSON.stringify(r)} / ${area.width}x${area.height}`,
        );
    }
    for (const leader of [...world.querySelectorAll<SVGPathElement>('.badge-leader')].filter(
      visible,
    )) {
      const start = leader.getPointAtLength(0),
        end = leader.getPointAtLength(leader.getTotalLength());
      for (const label of labels)
        if (
          (label.closest('.edge') !== leader.closest('.edge') || label.matches('.provisional')) &&
          segmentHits(start, end, box(label), label.matches('.provisional') ? 4 : 1)
        )
          failures.push('引き出し線と札・注記の交差');
      for (const node of nodes)
        if (segmentHits(start, end, box(node), 16.5)) failures.push('引き出し線と部品の交差');
      for (const heading of headings)
        if (segmentHits(start, end, box(heading), 16.5)) failures.push('引き出し線と区画名の交差');
      const corridor = {
        x: Math.min(start.x, end.x) - 0.1,
        y: Math.min(start.y, end.y) - 0.1,
        width: Math.abs(start.x - end.x) + 0.2,
        height: Math.abs(start.y - end.y) + 0.2,
      };
      for (const other of [...world.querySelectorAll<SVGPathElement>('.badge-leader')].filter(
        visible,
      )) {
        if (other === leader) continue;
        if (
          segmentHits(
            other.getPointAtLength(0),
            other.getPointAtLength(other.getTotalLength()),
            corridor,
            0,
          )
        )
          failures.push('引き出し線どうしの交差');
      }
      for (const path of paths) {
        if (
          path.edge !== leader.closest('.edge') &&
          path.points.slice(1).some((p, i) => segmentHits(path.points[i], p, corridor, 0))
        )
          failures.push('引き出し線と別の線の交差');
        const tip = path.points.at(-1)!;
        if (segmentHits(start, end, { x: tip.x - 10, y: tip.y - 10, width: 20, height: 20 }, 1))
          failures.push('引き出し線と矢印の交差');
      }
    }
    for (const line of paths) {
      if (line.points.some((p) => p.x < 0 || p.y < 0 || p.x > area.width || p.y > area.height))
        failures.push(`線 ${identify(line.element)} が図の外`);
      for (const heading of headings)
        if (
          line.points
            .slice(1)
            .some((p, j) => segmentHits(line.points[j], p, box(heading), 16 + line.margin))
        )
          failures.push(`線 ${identify(line.element)} × 区画名`);
      for (const node of nodes) {
        const endpoint = [
          line.edge.getAttribute('data-source'),
          line.edge.getAttribute('data-target'),
        ].some((id) => holds(node, id));
        if (
          line.points
            .slice(1)
            .some((point, j) =>
              segmentHits(line.points[j], point, box(node), endpoint ? 0 : line.margin),
            )
        )
          failures.push(
            `線 ${identify(line.element)} × 部品 ${node.closest('.node')!.getAttribute('data-component')}`,
          );
      }
    }
    for (const label of [...world.querySelectorAll<SVGGraphicsElement>('.node-label')].filter(
      visible,
    )) {
      const font = parseFloat(getComputedStyle(label).fontSize) * label.getScreenCTM()!.a;
      if (font < 14) failures.push(`部品名 ${label.textContent} が ${font}px`);
      const text = box(label),
        frame = box(label.closest('.node')!.querySelector('rect')!);
      if (
        text.x < frame.x ||
        text.y < frame.y ||
        text.x + text.width > frame.x + frame.width ||
        text.y + text.height > frame.y + frame.height
      )
        failures.push(`部品名 ${label.textContent} が枠の外`);
    }
    for (const badge of [...world.querySelectorAll('.step-badge')].filter(visible)) {
      const frame = box(badge),
        text = box(badge.nextElementSibling!);
      if (
        text.x < frame.x ||
        text.y < frame.y ||
        text.x + text.width > frame.x + frame.width ||
        text.y + text.height > frame.y + frame.height
      )
        failures.push(`番号 ${badge.nextElementSibling!.textContent} が札の枠の外`);
    }
    for (const subtitle of [...world.querySelectorAll('.node-subtitle')].filter(visible)) {
      const bounds = box(subtitle),
        frame = box(subtitle.closest('.node')!.querySelector('rect')!);
      if (
        bounds.x < frame.x ||
        bounds.x + bounds.width > frame.x + frame.width ||
        bounds.y < frame.y ||
        bounds.y + bounds.height > frame.y + frame.height
      )
        failures.push('箱内の補助行が枠の外');
      if (overlap(bounds, box(subtitle.closest('.node')!.querySelector('.node-label')!)))
        failures.push('名前と補助行の交差');
    }
    for (const text of [...world.querySelectorAll('.diagram-detail-label')].filter(visible)) {
      const bounds = box(text),
        frame = box(text.closest('.diagram-annotation')!.querySelector('rect')!);
      if (
        bounds.x < frame.x ||
        bounds.x + bounds.width > frame.x + frame.width ||
        bounds.y < frame.y ||
        bounds.y + bounds.height > frame.y + frame.height
      )
        failures.push(
          `図内の詳細文字が枠の外：${svg.querySelector('#map-title')?.textContent} ${JSON.stringify({ bounds, frame })}`,
        );
    }
    return failures;
  });
  expect(collisions, '番号・仮の文字・線・無関係な部品の交差').toEqual([]);
}
