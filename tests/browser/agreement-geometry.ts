import { expect, type Page } from '@playwright/test';

/** SVG の実際の文字枠と線幅を使い、隠れた要素を除いて交差を検査する。 */
export async function expectAgreementGeometry(page: Page): Promise<void> {
  await expect(page.locator('#map-title')).toHaveText(
    await page.locator('#perspectives [aria-pressed="true"]').innerText(),
  );
  await expect(page.locator('.canvas svg')).toHaveAttribute(
    'viewBox',
    new RegExp(`^0 0 ${page.viewportSize()!.width <= 700 ? 392 : 1160} `),
  );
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
      line.points.slice(1).map((b, i) => ({ a: line.points[i], b, owner })),
    );
    const overlapping: string[] = [];
    for (const [i, a] of segments.entries())
      for (const b of segments.slice(i + 1)) {
        const dx = a.b.x - a.a.x,
          dy = a.b.y - a.a.y,
          length = Math.hypot(dx, dy);
        if (!length) continue;
        const cross = (p: Point) => Math.abs(dx * (p.y - a.a.y) - dy * (p.x - a.a.x)) / length;
        if (cross(b.a) > 1e-6 || cross(b.b) > 1e-6) continue;
        const project = (p: Point) => ((p.x - a.a.x) * dx + (p.y - a.a.y) * dy) / length;
        const shared =
          Math.min(length, Math.max(project(b.a), project(b.b))) -
          Math.max(0, Math.min(project(b.a), project(b.b)));
        if (shared > 1e-6) overlapping.push(`主線 ${a.owner}/${b.owner} が ${shared}px 重複`);
      }
    const failures: string[] = [...overlapping];
    const identify = (element: Element) =>
      `${element.closest('[data-step]')?.getAttribute('data-step') ?? element.closest('[data-component]')?.getAttribute('data-component')}:${element.getAttribute('class')}`;
    for (const [i, label] of labels.entries()) {
      const bounds = box(label);
      for (const other of labels.slice(i + 1))
        if (overlap(bounds, box(other))) failures.push(`${identify(label)} × ${identify(other)}`);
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
        const end = line.points.at(-1)!;
        if (overlap(bounds, { x: end.x - 10, y: end.y - 10, width: 20, height: 20 }))
          failures.push(`${identify(label)} × 矢印 ${identify(line.element)}`);
      }
      for (const mark of [...world.querySelectorAll('.stop-mark')].filter(visible))
        if (overlap(bounds, box(mark))) failures.push(`${identify(label)} × 停止印`);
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
        if (segmentHits(start, end, box(node), 1)) failures.push('引き出し線と部品の交差');
      for (const heading of headings)
        if (segmentHits(start, end, box(heading), 1)) failures.push('引き出し線と区画名の交差');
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
            .some((p, j) => segmentHits(line.points[j], p, box(heading), line.margin))
        )
          failures.push(`線 ${identify(line.element)} × 区画名`);
      for (const node of nodes) {
        const id = node.closest('.node')!.getAttribute('data-component');
        const endpoint = [
          line.edge.getAttribute('data-source'),
          line.edge.getAttribute('data-target'),
        ].includes(id);
        if (
          line.points
            .slice(1)
            .some((point, j) =>
              segmentHits(line.points[j], point, box(node), endpoint ? 0 : line.margin),
            )
        )
          failures.push(`線 ${identify(line.element)} × 部品 ${id}`);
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
