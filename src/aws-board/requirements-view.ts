import {
  drNames,
  recommendAWS,
  requirementQuestions,
  requirementSources,
  securityNames,
  uninspectedRequirements,
  type RequirementAnswers,
  type AWSRecommendation,
} from '../core/aws-requirements.js';

const esc = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[s]!,
  );
const link = (key: keyof typeof requirementSources, label: string) =>
  `<a href="${requirementSources[key]}" target="_blank" rel="noopener noreferrer">${label}</a>`;

const controlList = (r: AWSRecommendation) =>
  `<div class="security-controls">${r.controls.map((c) => `<article data-control="${esc(c.id)}"><h4>${esc(c.label)}</h4><p>${esc(c.action)}</p><p class="muted">${esc(c.reason)} ${[c.source, ...c.additionalSources].map((source, i) => `<a href="${esc(source)}" target="_blank" rel="noopener noreferrer">AWS の根拠 ${i + 1}</a>`).join(' / ')}</p></article>`).join('')}</div>`;

export function recommendationHTML(a: RequirementAnswers, saved?: AWSRecommendation): string {
  const r = recommendAWS(a);
  return `<h2>勧める水準</h2><dl class="recommendation-values">
    <dt>リージョン数</dt><dd>${r.regions} リージョン</dd>
    <dt>AZ 数</dt><dd>${r.regions === 2 ? '各 ' : ''}${r.azs} AZ</dd>
    <dt>DR の型</dt><dd>${drNames[r.dr]}${r.regions === 1 ? '（同じリージョン内）' : ''}${r.drPending ? '・要確認' : ''}</dd>
    <dt>セキュリティの段階</dt><dd>${securityNames[r.security]}</dd></dl>
    <h3>答えと根拠</h3>
    <p>リージョン数：「${requirementQuestions.failure.options[a.failure]}」から。${link('strategies', 'REL13-BP02')}の単一リージョンと複数リージョンによる DR の区別に基づきます。</p>
    <p>AZ 数：業種「${requirementQuestions.industry.options[a.industry]}」、障害「${requirementQuestions.failure.options[a.failure]}」、止まってよい時間「${requirementQuestions.rto.options[a.rto]}」の厳しい方を採ります。${link('locations', 'REL10-BP01')}を参考にした Omnodi の判断です。3 AZ 必須という AWS の規則ではありません。</p>
    <p>DR の型：障害「${requirementQuestions.failure.options[a.failure]}」、RTO「${requirementQuestions.rto.options[a.rto]}」、RPO「${requirementQuestions.rpo.options[a.rpo]}」から。${link('whitepaper', 'AWS の DR の型')}、${link('objectives', 'REL13-BP01')}。対応表の選択境界は Omnodi の判断です。</p>
    <p>セキュリティ：全回答で侵害を前提に守ります。業種とデータ分類の厳しい方で強化します。Omnodi の判断: オーナーの方針でセキュリティを最優先。AWS の成熟度への到達判定ではありません。</p>
    <h3>勧めるセキュリティ対策</h3>${controlList(r)}${saved && JSON.stringify(saved.controls) !== JSON.stringify(r.controls) ? `<details><summary>保存時の対策（ファイル記載）</summary><p>以下は保存ファイルに記載された過去の内容です。現在の対応表による推奨は上の一覧です。AWS が内容を検証したという意味ではありません。</p>${controlList(saved)}</details>` : ''}
    <p>国内保存：「${requirementQuestions.domestic.options[a.domestic]}」${a.domestic === 0 ? `・対象国「${esc(a.country || '未確認')}」。国内の候補：${r.candidates.length ? r.candidates.map(esc).join('、') : '未確定または不足'}` : ''}。${link('regions', 'AWS Regions の Geography 表')}（2026-12-12 確認）。国内への限定と衝突時の保留は Omnodi の判断です。利用時は公式表を再確認してください。図の名前はリージョン 1 / リージョン 2 とします。</p>
    ${r.notes.map((note) => `<p>${esc(note)}</p>`).join('')}
    ${r.hold ? `<p class="requirements-hold" role="status">${esc(r.hold)}</p>` : ''}
    <p class="muted">${uninspectedRequirements} 複製は消去・破損対策のバックアップの代替ではありません。</p>`;
}

export function questionsHTML(a: RequirementAnswers): string {
  return `<h2>要件から始める</h2><p>6 つの答えから、設計の相談を始める水準を勧めます。</p><button type="button" data-action="back-to-board">図に戻る</button><div class="requirements-grid"><div>${Object.entries(
    requirementQuestions,
  )
    .map(
      ([key, q], index) =>
        `<fieldset><legend>${index + 1}. ${q.label}</legend><div class="requirement-options">${q.options.map((option, i) => `<label><input type="radio" name="req-${key}" value="${i}" ${a[key as keyof typeof requirementQuestions] === i ? 'checked' : ''}>${option}</label>`).join('')}</div>${key === 'data' ? '<p class="muted">複数あるなら最も機微な分類を選んでください。</p>' : ''}${
          key === 'domestic' && a.domestic === 0
            ? `<label>対象国<input id="requirement-country" maxlength="80" value="${esc(a.country)}" placeholder="国を指定してください"></label><p class="muted">国は推測しません（例：日本、ニュージーランド）。未確認の国は公式表での確認まで生成を保留します。</p>`
            : ''
        }</fieldset>`,
    )
    .join(
      '',
    )}</div><section><div id="requirement-recommendation">${recommendationHTML(a)}</div><button type="button" data-action="generate-requirements" ${recommendAWS(a).hold ? 'disabled' : ''}>この水準で構成図を作る</button><p class="muted">構成図を開いた後は部品を自由に直せます。水準との差は図の事実から点検します。</p></section></div>`;
}
