import { configFormats } from './attribute-schema.js';
import { RuleError } from './diagnostic-fix.js';
import type { Resource } from './model.js';

/** 設定は不活性な文字列。ファイル参照・テンプレート・シェルは解釈しない。 */
export function validateConfiguration(resource: Resource): void {
  const { config, configFormat } = resource.attributes;
  if (config !== undefined && typeof config !== 'string')
    throw new RuleError('config は文字列で指定してください。', { attribute: 'config' });
  if (
    configFormat !== undefined &&
    (!(configFormats as readonly string[]).includes(String(configFormat)) ||
      typeof config !== 'string')
  )
    throw new RuleError(
      'configFormat は nginx・yaml・json・text のいずれかで、config と合わせて指定してください。',
      { attribute: typeof config === 'string' ? 'configFormat' : 'config' },
    );
}
