import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDSL } from '../src/core/parser.js';
import {
  layoutAgreement,
  agreementSegmentIntersects,
  routeAgreement,
} from '../src/core/agreement-view.js';
import {
  agreementAnnotations,
  shortAgreementText,
  agreementFactDetail,
} from '../src/core/agreement-details.js';

test('短縮しても仮と結合文字を残す', () => {
  for (const columns of [2, 4, 12]) {
    const lines = shortAgreementText('長い候補の情報'.repeat(5) + '（仮）', columns, 1, true);
    assert.equal(lines.length, 1);
    assert.ok(lines[0].includes('仮'));
  }
  const combined = shortAgreementText('か\u3099'.repeat(20), 4)[0];
  assert.equal(combined.replaceAll('か\u3099', '').replace('…', ''), '');
});
test('図の注記は既存の線と部品と番号を避け、同じ入力で同じ位置になる', () => {
  const agreement = parseDSL(readFileSync('examples/agreement-order.infra', 'utf8')).diagram!
    .agreement!;
  const map = layoutAgreement(agreement, agreement.flows[0].chapters[0], 'process');
  const requests = map.steps.map((s, i) => ({
    id: s.id,
    text: '通信：HTTPS',
    provisional: false,
    anchor: routeAgreement(map, s, i),
  }));
  const labels = agreementAnnotations(map, requests);
  assert.equal(labels.length, requests.length);
  assert.deepEqual(labels, agreementAnnotations(map, requests));
  for (const box of labels) {
    for (const [i, step] of map.steps.entries()) {
      const line = routeAgreement(map, step, i);
      assert.ok(
        line.points
          .slice(1)
          .every((p, j) => !agreementSegmentIntersects(line.points[j], p, box, 3)),
      );
    }
    for (const node of map.nodes)
      assert.ok(
        box.x + box.width < node.x ||
          node.x + node.width < box.x ||
          box.y + box.height < node.y ||
          node.y + node.height < box.y,
      );
  }
});

test('仮の許可には必要の印と候補の範囲を併記し、許可済みにはしない', () => {
  for (const key of ['permission', 'permissionScope']) {
    const detail = agreementFactDetail({ key, state: 'tentative', value: '注文書の保存のみ' });
    assert.ok(detail.includes('許可が必要（仮）'));
    assert.ok(detail.includes('注文書の保存のみ'));
    assert.equal(
      agreementFactDetail({ key, state: 'tentative', value: '許可が必要（仮）' }),
      '許可が必要（仮）',
    );
  }
  assert.equal(agreementFactDetail({ key: 'permissionScope', state: 'undecided' }), '未定');
});

test('区画内の注記は仮を残して指定行数に短縮し、置けない場所は返さない', () => {
  const agreement = parseDSL(readFileSync('examples/agreement-order.infra', 'utf8')).diagram!
    .agreement!;
  const map = layoutAgreement(agreement, agreement.flows[0].chapters[0], 'process');
  const bounds = { x: 8, y: 8, width: 180, height: 64 };
  const request = {
    id: 'bounded',
    text: '候補の区画の理由'.repeat(12),
    provisional: true,
    anchor: { x: 80, y: 20 },
    bounds,
    maxLines: 1,
  };
  const labels = agreementAnnotations(map, [request]);
  assert.equal(labels.length, 1);
  const label = labels[0]!;
  assert.equal(label.shortened, true);
  assert.equal(label.text, request.text);
  assert.equal(label.lines.length, 1);
  assert.ok(label.lines[0]!.includes('仮'));
  assert.ok(
    label.x >= bounds.x &&
      label.y >= bounds.y &&
      label.x + label.width <= bounds.x + bounds.width &&
      label.y + label.height <= bounds.y + bounds.height,
  );
  assert.deepEqual(agreementAnnotations(map, [{ ...request, bounds: map.nodes[0]! }]), []);
});

test('省略していない注記は、折り返し後の空白の違いで省略扱いにしない', () => {
  const agreement = parseDSL(readFileSync('examples/agreement-order.infra', 'utf8')).diagram!
    .agreement!;
  const map = layoutAgreement(agreement, agreement.flows[0].chapters[0], 'process');
  const notes = agreementAnnotations(map, [
    {
      id: 'space',
      text: '説明の途中に 空白があります',
      provisional: false,
      anchor: { x: 80, y: 20 },
    },
  ]);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].shortened, false);
});

test('長い情報も仮を保ち、短い情報と同じ接頭辞に短縮する', () => {
  const expected = shortAgreementText('長'.repeat(80), 12, 2, true);
  assert.deepEqual(shortAgreementText('長'.repeat(8000), 12, 2, true), expected);
});
