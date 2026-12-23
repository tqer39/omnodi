import { mountAgreement } from './view.js';
import type { ShareData } from './share.js';
import { standaloneSVG } from './share.js';
import { registerAgreementIcons } from './icon-store.js';
import './style.css';

const data = JSON.parse(document.querySelector('#agreement-data')!.textContent!) as ShareData;
const root = document.querySelector<HTMLElement>('#agreement-root')!;
registerAgreementIcons(data.icons ?? {});
mountAgreement(root, data.agreement, data.title, data.initial, {
  allowFree: data.allowFree,
  // 渡されたデータに残る対応は、書き出した人が含めると決めたものだけである。
  printPrivateSource: () => true,
});
// CLI も画面と同じ描画結果を書き出し、別の描画実装とのずれを避ける。
Object.assign(window, { __agreementSVG: () => standaloneSVG(root.querySelector('svg')!) });
