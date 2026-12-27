import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  addAgreementStep,
  emptyAgreement,
  readAgreementSession,
  writeAgreementDraft,
} from '../../src/core/agreement-editor.js';

const offline = new URL('../../artifacts/agreement/editor.html', import.meta.url).href;

test('質問の最後の認証ステップだけが分割されても、その章と観点を開く', async ({ page }) => {
  let agreement = emptyAgreement();
  for (let i = 1; i < 12; i++)
    agreement = addAgreementStep(agreement, {
      source: `認証役割${i}`,
      target: `認証役割${i + 1}`,
      action: '確認する',
      perspective: 'authentication',
      intent: 'allow',
      tentative: true,
    });
  await page.goto(offline);
  await page.locator('#open').setInputFiles({
    name: 'fictional-authentication.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAgreementDraft(agreement)),
  });
  await page.locator('#design-method').selectOption('questions');
  await page.locator('#question-form [name=authentication]').selectOption('yes');
  await page.locator('#question-form button').click();
  await expect(page.getByRole('combobox', { name: '章', exact: true })).toHaveValue('1');
  await expect(page.locator('#perspectives [data-value=authentication]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('.node')).toHaveCount(2);
});

test('外部ファイルの特別な情報名を安全に表示し、状態変更で情報の型を保持する', async ({ page }) => {
  const agreement = addAgreementStep(emptyAgreement(), {
    source: '利用者',
    target: '受付',
    action: '依頼する',
    perspective: 'process',
    intent: 'allow',
    tentative: true,
  });
  agreement.components[0].facts.push({ key: 'constructor', state: 'tentative', value: '検討事項' });
  const step = agreement.flows[0].chapters[0].steps[0];
  step.facts.find((f) => f.key === 'port')!.state = 'confirmed';
  step.facts.find((f) => f.key === 'port')!.value = 443;
  step.facts.find((f) => f.key === 'permissionScope')!.state = 'confirmed';
  step.facts.find((f) => f.key === 'permissionScope')!.value = [' 記録\n', '参照 '];
  step.facts.find((f) => f.key === 'protocol')!.state = 'confirmed';
  step.facts.find((f) => f.key === 'protocol')!.value = ' HTTPS \n';
  await page.goto(offline);
  await page.locator('#open').setInputFiles({
    name: 'fictional-types.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAgreementDraft(agreement)),
  });
  await expect(page.locator('#placed-facts')).toContainText('constructor');
  await page.getByText('認証・セキュリティなどの未定を置く', { exact: true }).click();
  await page.locator('#fact-form [name=owner]').selectOption('step1');
  for (const key of ['port', 'permissionScope', 'protocol']) {
    await page.locator('#fact-form [name=key]').selectOption(key);
    await page.locator('#fact-form [name=state]').selectOption('tentative');
    await page.locator('#fact-form button').click();
  }
  const downloadEvent = page.waitForEvent('download');
  await page.locator('.file-menu').evaluate((menu) => {
    (menu as HTMLDetailsElement).open = true;
  });
  await page.locator('#save').click();
  const saved = readAgreementSession(await readFile((await (await downloadEvent).path())!, 'utf8'));
  const facts = saved.agreement.flows[0].chapters[0].steps[0].facts;
  expect(facts.find((f) => f.key === 'port')?.value).toBe(443);
  expect(facts.find((f) => f.key === 'permissionScope')?.value).toEqual([' 記録\n', '参照 ']);
  expect(facts.find((f) => f.key === 'protocol')?.value).toBe(' HTTPS \n');
  await page.locator('#fact-form [name=key]').selectOption('port');
  await page.locator('#fact-form [name=value]').fill(' 8443 ');
  await page.locator('#fact-form button').click();
  await expect(page.locator('#fact-form [name=value]')).toHaveValue('8443');
});

test('ステップ数が減る次章へキーボードで移動してもフォーカスと連続操作を保つ', async ({ page }) => {
  let agreement = emptyAgreement();
  for (let i = 1; i < 13; i++)
    agreement = addAgreementStep(agreement, {
      source: `役割${i}`,
      target: `役割${i + 1}`,
      action: '渡す',
      perspective: 'process',
      intent: 'allow',
      tentative: true,
    });
  await page.goto(offline);
  await page.locator('#open').setInputFiles({
    name: 'fictional-focus.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAgreementDraft(agreement)),
  });
  const row = page.locator('.step-list li').last();
  await row.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('combobox', { name: '章', exact: true })).toHaveValue('1');
  await expect(page.locator('.step-list li').first()).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#progress')).toHaveText('0 / 1');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('combobox', { name: '章', exact: true })).toHaveValue('0');
});

test('旧ファイルの省略情報と決定済み製品を編集でき、接続中の選択を別の設計へ持ち込まない', async ({
  page,
}) => {
  const agreement = addAgreementStep(emptyAgreement(), {
    source: '利用者',
    target: '受付',
    action: '依頼する',
    perspective: 'process',
    intent: 'allow',
    tentative: true,
  });
  agreement.components[1].facts = [];
  agreement.components[1].product = '製品候補A';
  const file = {
    name: 'fictional-legacy.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAgreementDraft(agreement)),
  };
  await page.goto(offline);
  await page.locator('#open').setInputFiles(file);
  await page.getByText('認証・セキュリティなどの未定を置く', { exact: true }).click();
  await page.locator('#fact-form [name=owner]').selectOption('component2');
  await page.locator('#fact-form [name=key]').selectOption('product');
  await expect(page.locator('#fact-form [name=value]')).toHaveValue('製品候補A');
  await page.locator('#fact-form [name=value]').fill('製品候補B');
  await page.locator('#fact-form [name=state]').selectOption('tentative');
  await page.locator('#fact-form button').click();
  await expect(page.locator('#fact-form [name=owner]')).toHaveValue('component2');
  await page.locator('#fact-form [name=key]').selectOption('redundancy');
  await page.locator('#fact-form [name=value]').fill('複数にする');
  await page.locator('#fact-form [name=state]').selectOption('tentative');
  await page.locator('#fact-form button').click();
  await expect(page.locator('#placed-facts')).toContainText('冗長化 — 複数にする（仮）');
  await page.locator('#design-method').selectOption('components');
  await page.locator('#placed-components button').nth(0).click();
  await page.locator('#open').setInputFiles(file);
  await page.locator('#design-method').selectOption('components');
  await page.locator('#placed-components button').nth(1).click();
  await expect(page.locator('#connection-selection')).toContainText('送り手：受付');
});

test('同じ観点のない章を飛ばして再生し、終わりから再開しても別の流れへ進まない', async ({
  page,
}) => {
  let agreement = emptyAgreement();
  for (const [perspective, source] of [
    ['process', '利用者'],
    ['authentication', '本人確認'],
    ['process', '受付'],
  ] as const) {
    const fresh = addAgreementStep(emptyAgreement(), {
      source,
      target: '記録',
      action: '渡す',
      perspective,
      intent: 'allow',
      tentative: true,
    });
    if (!agreement.flows.length) agreement = fresh;
    else {
      const chapter = structuredClone(fresh.flows[0].chapters[0]);
      const suffix = String(agreement.flows[0].chapters.length);
      for (const component of fresh.components) {
        const original = component.id;
        component.id += suffix;
        chapter.components = chapter.components.map((id) => (id === original ? component.id : id));
        for (const step of chapter.steps) {
          if (step.source === original) step.source = component.id;
          if (step.target === original) step.target = component.id;
        }
        component.label += suffix;
      }
      chapter.id += suffix;
      chapter.steps[0].id += suffix;
      agreement.components.push(...fresh.components);
      agreement.flows[0].chapters.push(chapter);
    }
  }
  const other = structuredClone(agreement.flows[0]);
  other.id = 'otherFlow';
  other.chapters = [structuredClone(other.chapters[0])];
  other.chapters[0].id = 'otherChapter';
  other.chapters[0].steps[0].id = 'otherStep';
  agreement.flows.push(other);
  for (const index of [0, 2]) {
    const chapter = agreement.flows[0].chapters[index];
    chapter.steps.push({ ...structuredClone(chapter.steps[0]), id: `extraStep${index}` });
  }
  await page.clock.install();
  await page.goto(offline);
  await page.locator('#open').setInputFiles({
    name: 'fictional-flows.json',
    mimeType: 'application/json',
    buffer: Buffer.from(writeAgreementDraft(agreement)),
  });
  const chapter = page.getByRole('combobox', { name: '章', exact: true });
  await chapter.selectOption('2');
  await page.locator('#previous').click();
  await expect(chapter).toHaveValue('0');
  await expect(page.locator('#progress')).toHaveText('2 / 2');
  await page.locator('#next').click();
  await expect(chapter).toHaveValue('2');
  await expect(page.locator('#progress')).toHaveText('1 / 2');
  await page.locator('#next').click();
  await expect(page.locator('#progress')).toHaveText('2 / 2');
  await expect(page.locator('#next')).toBeDisabled();
  await chapter.selectOption('0');
  await page.locator('.step-list li').last().click();
  await page.mouse.move(0, 0);
  await page.locator('#play').click();
  await expect(chapter).toHaveValue('2');
  await expect(page.locator('#progress')).toHaveText('1 / 2');
  await page.clock.fastForward(3200);
  await expect(page.locator('#progress')).toHaveText('2 / 2');
  await expect(page.locator('#next')).toBeDisabled();
  await page.locator('#play').click();
  await expect(chapter).toHaveValue('0');
  await expect(page.locator('#progress')).toHaveText('1 / 2');
});

for (const [width, height] of [
  [1280, 720],
  [760, 900],
  [375, 812],
]) {
  test(`方法切替・役割配置と接続・質問・未定・保存・取り消し (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(offline);
    const method = page.locator('#design-method');
    await method.selectOption('components');
    await page.locator('#placement-method').selectOption('manual');
    for (const [label, role] of [
      ['依頼者', '利用者'],
      ['受付', 'API'],
    ]) {
      await page.locator('#component-form [name=label]').fill(label);
      await page.locator('#component-form [name=role]').selectOption(role);
      await page.locator('#component-form button').click();
    }
    await page.locator('#placed-components button').nth(0).click();
    await page.locator('#placed-components button').nth(1).click();
    await page.locator('#flow-form [name=action]').fill('依頼する');
    await page.locator('#flow-form button').click();
    await expect(page.locator('.node')).toHaveCount(2);
    await expect(page.locator('#remaining')).toContainText('未定 19 件');
    await page.getByText('認証・セキュリティなどの未定を置く', { exact: true }).click();
    await page.locator('#fact-form [name=owner]').selectOption('step1');
    await page.locator('#fact-form [name=key]').selectOption('permission');
    await page.locator('#fact-form [name=value]').fill('アクセスを検討する');
    await page.locator('#fact-form [name=state]').selectOption('tentative');
    await page.locator('#fact-form button').click();
    await expect(page.locator('#placed-facts')).toContainText('許可が必要（仮）');
    await expect(page.locator('#fact-form [name=owner]')).toHaveValue('step1');
    await expect(page.locator('#fact-form [name=key]')).toHaveValue('permission');
    await expect(page.locator('#fact-form [name=value]')).toHaveValue('アクセスを検討する');
    await page.locator('#undo').click();
    await expect(page.locator('#remaining')).toContainText('未定 19 件');
    await page.locator('#fact-form [name=owner]').selectOption('component1');
    await page.locator('#fact-form [name=key]').selectOption('trustLevel');
    await page.locator('#fact-form [name=choice]').selectOption('external');
    await page.locator('#fact-form [name=state]').selectOption('tentative');
    await page.locator('#fact-form button').click();
    await expect(page.locator('#remaining')).toContainText('未定 18 件');
    await page.locator('#undo').click();
    await method.selectOption('questions');
    await page.locator('#question-form [name=source]').fill('依頼者');
    await page.locator('#question-form [name=service]').fill('受付');
    await page.locator('#question-form [name=authentication]').selectOption('yes');
    await page.locator('#question-form button').click();
    await expect(page.locator('#perspectives [data-value=authentication]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.locator('#perspectives [data-value=process]').click();
    await expect(page.locator('.node')).toHaveCount(3);
    await method.selectOption('flow');
    await page.locator('#undo').click();
    await expect(method).toHaveValue('questions');
    const downloadEvent = page.waitForEvent('download');
    await page.locator('.file-menu').evaluate((menu) => {
      (menu as HTMLDetailsElement).open = true;
    });
    await page.locator('#save').click();
    const saved = await readFile((await (await downloadEvent).path())!, 'utf8');
    const session = readAgreementSession(saved);
    expect(session.options).toEqual({ method: 'questions', placement: 'manual' });
    expect(session.agreement.components).toHaveLength(3);
    expect(
      session.agreement.components.every(
        (c) => c.facts.find((f) => f.key === 'zone')?.state === 'undecided',
      ),
    ).toBe(true);
    await page.reload();
    await page.locator('#open').setInputFiles({
      name: 'fictional-design.json',
      mimeType: 'application/json',
      buffer: Buffer.from(saved),
    });
    await expect(method).toHaveValue('questions');
    await expect(page.locator('#placement-method')).toHaveValue('manual');
    for (const value of ['components', 'questions', 'flow']) {
      await method.selectOption(value);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
    await page.screenshot({
      path: `artifacts/agreement/screenshots/options-${width}.png`,
      fullPage: true,
    });
  });

  test(`13部品の自動分割・章をまたぐ再生・保存・文字サイズ (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.clock.install();
    await page.goto(offline);
    // 最後の一歩は画面で追加し、12部品の境界から分割する操作を確かめる。
    let agreement = emptyAgreement();
    for (let i = 1; i < 12; i++)
      agreement = addAgreementStep(agreement, {
        source: `役割${i}`,
        target: `役割${i + 1}`,
        action: '渡す',
        perspective: 'process',
        intent: 'allow',
        tentative: true,
      });
    await page.locator('#open').setInputFiles({
      name: 'fictional-twelve.json',
      mimeType: 'application/json',
      buffer: Buffer.from(writeAgreementDraft(agreement)),
    });
    await expect(page.locator('.node')).toHaveCount(12);
    if (width === 1280) {
      const sizes = await page.locator('.node .node-label').evaluateAll((nodes) =>
        nodes.map((node) => {
          const text = node as SVGTextElement;
          return parseFloat(getComputedStyle(text).fontSize) * Math.abs(text.getScreenCTM()!.a);
        }),
      );
      expect(sizes).toHaveLength(12);
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(14);
    }
    await page.locator('#flow-form [name=source]').fill('役割12');
    await page.locator('#flow-form [name=target]').fill('役割13');
    await page.locator('#flow-form [name=action]').fill('次章へ渡す');
    await page.locator('#flow-form button').click();
    const chapter = page.getByRole('combobox', { name: '章', exact: true });
    await expect(chapter.locator('option')).toHaveCount(2);
    await expect(chapter).toHaveValue('1');
    await page.locator('#undo').click();
    await expect(chapter.locator('option')).toHaveCount(1);
    await page.locator('#flow-form [name=action]').fill('次章へ渡す');
    await page.locator('#flow-form button').click();
    await chapter.selectOption('0');
    await page.locator('.step-list li').last().click();
    await page.mouse.move(0, 0);
    await page.locator('#next').click();
    await expect(chapter).toHaveValue('1');
    await expect(page.locator('#progress')).toHaveText('1 / 1');
    await page.locator('#previous').click();
    await page.locator('#previous').click();
    await expect(chapter).toHaveValue('0');
    await page.locator('.step-list li').nth(9).click();
    await page.mouse.move(0, 0);
    await page.locator('#play').click();
    await expect(chapter).toHaveValue('0');
    await page.clock.fastForward(3200);
    await expect(chapter).toHaveValue('1');
    await expect(page.locator('.node.tentative')).toHaveCount(2);
    const downloadEvent = page.waitForEvent('download');
    await page.locator('.file-menu').evaluate((menu) => {
      (menu as HTMLDetailsElement).open = true;
    });
    await page.locator('#save').click();
    const saved = await readFile((await (await downloadEvent).path())!, 'utf8');
    expect(readAgreementSession(saved).agreement.flows[0].chapters).toHaveLength(2);
    await page.reload();
    await page.locator('#open').setInputFiles({
      name: 'fictional-chapters.json',
      mimeType: 'application/json',
      buffer: Buffer.from(saved),
    });
    await expect(chapter).toHaveValue('0');
    await expect(page.locator('.node')).toHaveCount(12);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `artifacts/agreement/screenshots/chapters-${width}.png`,
      fullPage: true,
    });
  });
}
