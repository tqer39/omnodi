/**
 * Terraform のアドレスかファイル名に見える語。共有 HTML に入る検証も読むので、属性の表とは分ける。
 * アドレスの種別には必ず _ があるため、aws.lambda のような図の種別やホスト名とは区別できる。
 */
const codeLike =
  /(?<![\w.-])(?:module\.[A-Za-z_][\w-]*|(?:data\.)?[a-z][a-z0-9]*_[a-z0-9_]*\.[A-Za-z_][\w-]*)(?:\[[^\]\s]*\]|\.[A-Za-z_][\w-]*)*|(?<![\w./-])(?:[\w.-]+\/)*[\w.-]+\.(?:tf|tfvars|tfstate|hcl)(?:\.json)?(?![\w-])/g;
export const codeLikeTerms = (text: string): string[] => text.match(codeLike) ?? [];
