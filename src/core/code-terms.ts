/**
 * Terraform のアドレスかファイル名に見える語。共有 HTML に入る検証も読むので、属性の表とは分ける。
 * アドレスの種別には必ず _ があるため、aws.lambda のような図の種別とは区別できる。
 * 前に付いた「root.」などは、残りの部分だけで見つけられるので読み飛ばす。
 */
const address =
  /(?<!\w)(?:module\.[A-Za-z_][\w-]*|(?:data\.)?[a-z][a-z0-9]*_[a-z0-9_]*\.[A-Za-z_][\w-]*)(?:\[[^\]\s]{0,256}\]|\.[A-Za-z_][\w-]*)*/g;
const extension = /\.(?:tf|tfvars|tfstate|hcl)(?:\.json)?(?![\w-])/gi;
const pathCharacter = /[\w./\\~:@%+-]/;
const letter = /[\p{L}\p{N}_-]/u;

/** 拡張子から前へたどる。前から探すと、長い文で同じ所を何度も読むことになる。 */
function fileNames(text: string): string[] {
  const found: string[] = [];
  let end = 0;
  for (const match of text.matchAll(extension)) {
    const back = (character: RegExp): number => {
      let start = match.index;
      while (start > end && character.test(text[start - 1]!)) start--;
      return start;
    };
    // 日本語のファイル名は文とつながって見えるため、パスの文字が前にないときだけ読む。
    const near = back(pathCharacter);
    const start = near === match.index ? back(letter) : near;
    end = match.index + match[0].length;
    // 「…@」の形で隠した利用者名の後ろだけを読む。
    const name = text.slice(start, end);
    if (start < match.index) found.push(name.slice(name.lastIndexOf('@') + 1));
  }
  return found;
}

/** module と、よく使うプロバイダー。これで始まる語は、形がほかの名前に似ていてもアドレスとみなす。 */
const provider =
  /^module\.|(?:^|\.)(?:aws|awscc|google|azurerm|azuread|azapi|azuredevops|kubernetes|kubectl|helm|random|null|local|tls|time|archive|http|external|template|terraform|cloudinit|cloudflare|datadog|github|gitlab|vault|consul|nomad|docker|alicloud|oci|ibm|digitalocean|linode|vultr|hcloud|openstack|vsphere|snowflake|databricks|mongodbatlas|postgresql|mysql|okta|auth0|pagerduty|newrelic|grafana|sentry|fastly|akamai|vercel|netlify|heroku|confluent|rancher2|argocd|tfe|hcp|boundary|tailscale|keycloak|proxmox|sakuracloud|nifcloud|tencentcloud|yandex)_/;
/**
 * アドレスではないと言い切れる形。ホスト名、ほかの種類のファイル名、「user_id.value」のような値の名前。
 * 迷う形は含めない。知らせなければ、図の文に黙って残る。
 */
const otherName =
  /^(?:[a-z0-9_]+(?:\.[\w-]+)+\.(?:com|net|org|jp|io|dev|example|test|invalid|localhost|internal)|[a-z0-9_]+\.(?:ya?ml|json|toml|ini|txt|md|csv|xml|html|css|[cm]?js|tsx?|jsx|py|rb|go|rs|java|php|sh|pdf|png|svg)|[a-z0-9_]+_ids?\.value)$/;

/** 「v3.HttpConnectionManager」のような版と型の名前。Terraform の属性は小文字なので、アドレスではない。 */
const versionedType = /^[a-z0-9_]+\.v\d[a-z0-9]*\.[A-Z][A-Za-z0-9]*$/;

/** 除く側の判定。ほかの名前と紛らわしい語も含める。 */
export const codeLikeCandidates = (text: string): string[] => [
  ...(text.match(address) ?? []),
  ...fileNames(text),
];
const wholeAddress = new RegExp(`^(?:${address.source})$`);
/** 語の全体が、プロバイダー名で始まるアドレスか。 */
export const isKnownAddress = (text: string): boolean =>
  wholeAddress.test(text) && provider.test(text);
/** 知らせる側の判定。資格情報を含み得る文は、maskCredentials で隠してから渡す。 */
export const codeLikeTerms = (text: string): string[] =>
  codeLikeCandidates(text).filter(
    (term) => !versionedType.test(term) && (provider.test(term) || !otherName.test(term)),
  );
