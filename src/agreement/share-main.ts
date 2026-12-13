import { mountAgreement } from './view.js';
import type { ShareData } from './share.js';
import { standaloneSVG } from './share.js';
import './style.css';

const data = JSON.parse(document.querySelector('#agreement-data')!.textContent!) as ShareData;
const root = document.querySelector<HTMLElement>('#agreement-root')!;
mountAgreement(root, data.agreement, data.title, data.initial, { allowFree: data.allowFree });
// CLI も画面と同じ描画結果を書き出し、別の描画実装とのずれを避ける。
Object.assign(window, { __agreementSVG: () => standaloneSVG(root.querySelector('svg')!) });
