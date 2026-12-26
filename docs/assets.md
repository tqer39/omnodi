# アイコンと参照資料

初回取得日は2026年10月13日です。最新版の取得日・配布元はマニフェストを参照してください。`src/assets/manifest.json` に元パスと SHA-256 を記録しています。
アイコンはサービス識別用です。各社の商標・アイコンの権利は各社に帰属します。
元の形状と配色を保ち、縮尺を保って表示します。
`aws.cloud` は AWS の文字とスマイル入りの `AWS-Cloud-logo_32.svg` を使います。
同じ公式配布物の雲形のみの `AWS-Cloud_32.svg` とは区別します。
`gcp.cloud` は [Google Cloud 公式サイト](https://cloud.google.com/) のカラフルな雲アイコン
`super_cloud_gradient.png`、`azure.cloud` は Azure 公式配布物の `10018-icon-service-Azure-A.svg` です。
Google Cloud は文字入りロゴを使わず、公式 PNG の色・形・透明背景を維持します。
マニフェストの公式配布 URL を月次更新で確認し、PNG の署名・寸法・チャンク・CRC を検証します。

## 初回のクラウド配布物

| ベンダー     | 版と取得元                                                                                                  | 配布 ZIP の SHA-256                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| AWS          | [公式ページ](https://aws.amazon.com/architecture/icons/) の Icon package、2026-07-31                        | `d2d166c453526471749d520e0db022c459abef759d2946cf2dd1d1c992dc6526` |
| Google Cloud | [公式ページ](https://cloud.google.com/icons) の Core product icons、取得日時点                              | `6531a10f58bc599c24d9a455d81dd757c1a03c3c43da9cddf639b859c1c1eece` |
| Azure        | [公式ページ](https://learn.microsoft.com/en-us/azure/architecture/icons/) の Azure_Public_Service_Icons_V24 | `921594ccd1bf3d9c0a1bd7b6d924e050551a59342f2b353bb74bdcf761c35141` |

AWS は公式ページで構成図・資料への利用を許容しています。代表サービスの元 SVG を同梱します。
Microsoft は構成図・教育資料・文書の用途に限った複製、配布、表示を許容し、切り抜き・反転・変形を禁止しています。
Google Cloud は公式ライブラリで構成図・技術文書用として提供しています。
[配布ガイド](https://services.google.com/fh/files/misc/google-cloud-product-icons.pdf) は2026年5月更新です。
Google の ZIP に独立した OSS ライセンスや版番号はありません。汎用素材として再配布する権利は主張しません。
同梱はこの構成図表示の用途に限定します。別用途への転用は提供元の条件を確認してください。

`src/assets/icons.ts` の型名と資産の対応表は拡張できます。
AWS ALB は Elastic Load Balancing アイコンです。
`vpc` はAWS公式のVPCグループアイコンを表示します。AWSの所属・明示provider・取り込み元が分かる
`subnet` は `public`／`private` 指定に応じて公式Public／Private Subnetグループアイコンを表示します。
公開区分が不明なSubnetと、Google Cloud・AzureのSubnetは汎用記号のままです。
名前に「Public」「Private」が含まれるだけでは公開区分を推測しません。3資産も月次更新の対象です。未対応の種別は代替記号と種別名を表示します。

`external.user`（利用者）は、人の頭と肩を表した独自 SVG を表示します。
Omnodi の色に合わせて作成した素材で、外部ライブラリやブランド素材への依存はありません。
単一 HTML にも埋め込みます。マニフェストのハッシュで同梱資産を検証します。

## SaaS・IaaS のサービスアイコン

指定された9サービスをローカル SVG で表示します。Fly.io は独自の汎用サービス記号です。外部 CDN や認証情報は不要です。
単一 HTML にも埋め込みます。対応する型は次のとおりです。

| サービス      | DSL の型                                             | 配布元・利用条件                                                                                  |
| ------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| GitHub        | `saas.github`、`github.repository`、`github.actions` | [公式ブランドキット](https://brand.github.com/foundations/logo) の Invertocat Black               |
| 1Password     | `saas.1password`                                     | Simple Icons（版はマニフェスト参照）。[公式メディアキット](https://1password.com/press)           |
| Linear        | `saas.linear`                                        | [公式ブランドキット](https://linear.app/brand) の logo-dark.svg                                   |
| GitLab        | `saas.gitlab`、`gitlab.repository`、`gitlab.ci`      | [公式プレスキット](https://about.gitlab.com/press/press-kit/) の RGB logomark                     |
| Neon          | `saas.neon`                                          | [公式ブランドキット](https://neon.com/brand) のカラー logomark                                    |
| Fly.io        | `saas.fly`                                           | 独自の汎用サービス記号（ブランド素材を含まない）                                                  |
| Resend        | `saas.resend`                                        | [公式ブランドキット](https://resend.com/brand) の Black icon                                      |
| Elasticsearch | `saas.elasticsearch`                                 | Simple Icons（版はマニフェスト参照）。[Elastic 商標規約](https://www.elastic.co/legal/trademarks) |
| Kibana        | `saas.kibana`                                        | Simple Icons（版はマニフェスト参照）。[Elastic 商標規約](https://www.elastic.co/legal/trademarks) |

公式5サービスの SVG は取得したファイルを変更せずに保存しています。
1Password・Elasticsearch・Kibana は [Simple Icons](https://github.com/simple-icons/simple-icons) が提供する
SVG に同じ固定版のブランドカラー（`hex`）を適用したものです。形状は維持します。
各社公式から直接取得した資産ではありません。原本と着色後のハッシュ・カラーの出典を記録しています。
同コレクションの CC0 ライセンスと免責事項を `src/assets/SIMPLE-ICONS-LICENSE.txt`、
`src/assets/SIMPLE-ICONS-DISCLAIMER.txt` に同梱しています。
CC0 は各社の商標利用の許諾を意味しません。各ブランドの権利と利用条件は別途適用されます。

構成図でサービスを識別する用途に限定し、Omnodi 自体のロゴや提携・承認の表示に使いません。
3D 表示では AWS アイコンを変形せず板の正面に置き、GitHub はコードで作った Octocat の立体で表します。
新しい素材は取得していません。方式と利用許諾の前提は [3D の公式ロゴと Octocat](guided-creation.md#3d-の公式ロゴと-octocat) に記録しています。
Linear・Neon・Resend は配布ファイルの変更を禁じています。形状・色の変更を行いません。
2026年10月16日に [Fly.io の公式ブランド規約](https://docs.fly.io/about/brand/) を再確認しました。
ブランド素材の利用には書面での明示許可を要求し、構成図への同梱を無条件に認める例外は確認できませんでした。
許諾を前提としない配布のため、公式ブランド画像を独自の汎用サービス記号に置き換えています。
サービス名・DSL の型・公式サイトへのリンクは維持します。代替記号は月次の外部取得対象から除外しています。
このリンクは利用者がクリックするまで通信しません。

取得 URL、版、取得日、ファイルの SHA-256、ZIP 内のパスと ZIP の SHA-256 は
`src/assets/manifest.json` に記録しています。版番号のない公式資産は取得日とハッシュで識別します。
更新時はブランドガイドと差分を確認し、マニフェストも更新してください。
ラベルからの推測ではなく型名で対応付けます。未知のサービスは従来どおり代替表示になります。
9サービスを含む実例は [saas.infra](../examples/saas.infra) です。

## 追加カタログ

[主要サービスのアイコン一覧](service-icons.md) に追加50種と、日本のサービスを含む公開カタログをまとめています。
既存9種・Tursoと合わせ62種に対応しています。

## 仕様の確認先

AWS の `account` と AWS の所属・リージョンコードが明示された `region` は、
公式配布物の `AWS-Account_32.svg`、`Region_32.svg` を使います。
リージョンの国旗と表示名は併記します。Google Cloud・Azure の境界には流用しません。

- [React Flow の Sub Flows](https://reactflow.dev/learn/layouting/sub-flows)：親 ID、相対座標、親を先に並べる規則。
- [ELK.js](https://github.com/kieler/elkjs)：compound graph と自動配置。版は lockfile に固定しています。
- [AWS Subnets](https://docs.aws.amazon.com/vpc/latest/userguide/configure-subnets.html)：Subnet は単一 AZ、Public は Internet Gateway へのルートが根拠です。
- [Google Cloud VPC](https://cloud.google.com/vpc/docs/vpc)：VPC は global、Subnet は regional です。
- [Azure Virtual Network](https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-overview)：Virtual Network のスコープと Subnet の扱い。

DSL は図の宣言です。これらの制約を全面的に検証するクラウド設計検証器ではありません。

## 月次の自動更新

`.github/workflows/update-icons.yml` は毎月1日09:17 JSTに実行します。
GitHub のスケジュール実行は既定ブランチへのマージ後に有効となり、実行時刻に遅延が生じる場合があります。
関連コードのPRでは、認証情報を使わず取得から表示までを検証します。
Actions の「Update icons」から手動実行もできます。`dry_run` は既定で有効です。

同梱済みのサービスと国旗を更新します。未対応サービスの自動追加やリージョン対応表の変更はしません。
AWS・Google Cloud・Azure の公式ページから最新 ZIP のリンクを解決し、公式6サービスは記録した配布URLを確認します。
Simple Icons・flag-icons は npm の最新安定版を取得し、レジストリの integrity を確認します。
Simple Icons は同じ配布物の slug と hex で形状とブランドカラーを適用します。
ライセンス・免責事項・出典・版・SHA-256 も更新します。独自の利用者アイコンは保持します。
全取得・SVG/PNG検証が成功してから書き込むため、取得失敗やブランド削除・曖昧なパスでは部分的な更新を適用しません。
変更がない場合、取得日だけの差分や新しいPRを作りません。

型検査・lint・単体テスト・更新処理の回帰テスト・ビルド・通常画面とオフラインHTMLのブラウザーテストを実行します。
検証後に専用の `codex/update-icons` ブランチと更新PRを作成し、同じ内容の既存PRは更新しません。
このブランチは自動処理専用です。人の変更は別ブランチで行ってください。
PR は自動マージしません。ブランド利用条件と見た目の差分を確認してマージすると、ライブラリと単一HTMLに反映されます。
App が作成したPRでは通常のPR CIも実行されます。

ローカルでは Python 3 と curl が必要です。外部パッケージをインストール・実行せずに配布物を読み取ります。

```bash
npm run icons:check  # 取得・検証・差分一覧だけ（書き込まない）
npm run icons:update
npm run format
npm run check
npm run test:browser
```

### GitHub App と1Passwordの初期設定

専用 GitHub App は private、Webhook無効で登録します。
Repository permissions は Contents と Pull requests の Read and write、Metadata の Read-onlyだけです。
インストール対象は運用するリポジトリだけに限定します。
1Password に App の client ID・秘密鍵を保存し、参照先を次の Actions secrets に設定します。

- `ICON_UPDATER_CLIENT_ID_REFERENCE`: client ID の `op://<vault>/<item>/<field>` 参照
- `ICON_UPDATER_PRIVATE_KEY_REFERENCE`: 秘密鍵の `op://<vault>/<item>/<field>` 参照

上記の secrets には秘密値自体ではなく参照先を保存します。Vault・項目名をソースや実行ログに露出しないため、参照先も secrets にします。
ワークフローは公式 `1Password/load-secrets-action` と `actions/create-github-app-token` を固定SHAで使い、
このリポジトリと必要な権限だけに限定した短期トークンを発行します。

Vaultを読み取り可能な1Passwordサービスアカウントを作成し、そのトークンを
リポジトリのActions secret `OP_SERVICE_ACCOUNT_TOKEN` に設定します。秘密鍵自体はGitHubに保存しません。
シークレット値はログ・ソース・PR本文に出力しないでください。
初期設定後に `dry_run=false` で手動実行し、更新PRとCIを確認します。

## AWS の詳細アイコン

ECSのクラスター・サービス・タスク定義・タスク・コンテナ、Beanstalkのアプリケーション・環境・版も
公式AWS配布物で表示します。サービス・タスク・コンテナには公式Resource Iconsを使います。
タスク定義専用の素材は同梱配布物にないため、Taskアイコンを共有し、型名で区別します。
Beanstalk環境はサービスアイコン、版はDeploymentアイコンを使います。
原本の形状・色を変更せず、出典・ZIP内パス・ハッシュをマニフェストに記録しています。
これらも月次更新の対象です。

## 共有ネットワークのアイコン

TGW、アタッチメント、RAM、Customer Gateway、Site-to-Site VPNは公式AWS配布物です。
TGWルート設定はTGW/Attachment、RAMの関連設定はRAMのアイコンを共有し、型名で区別します。
Cloud VPNとCloud Routerは公式ページが配布するLegacy console iconsの原本です。
Core product iconsにこの2製品の固有アイコンがないため、legacy配布物を明示して同梱しています。
HA/外部VPN/トンネルはCloud VPN、Router interface/BGP peerはCloud Routerアイコンを共有します。
`cloudPack=gcp-legacy` をマニフェストに記録し、月次更新ではcoreとlegacyのZIPを別々に取得します。

## Organizationsのアイコン

組織・OU・Organizationsアカウントは公式AWSのService/Resource Iconsを使います。
Root・ポリシー・適用設定はOrganizationsのサービスアイコンを共有し、型名で区別します。
原本・出典・ハッシュをマニフェストに記録し、月次更新とオフラインHTMLの対象に含めます。

## 合意用の図の「詳細」で使う AWS アイコン

合意用の図の「詳細」で部品に出すため、2026年12月22日に次の 10 種を公式配布物から追加しました。
API Gateway・CloudFront・Cognito・SQS・SNS・ElastiCache・Secrets Manager・WAF・KMS・CloudWatch です。
既存の AWS アイコンと同じ配布 ZIP（`Icon-package_07312026`、SHA-256 は上の表と同じ）の
`Architecture-Service-Icons_07312026` にある 48px の SVG を、変更せずに保存しています。
ZIP 内のパスとハッシュはマニフェストに記録し、月次更新の対象に含めます。既存画面の対応表にも同じ型名で入ります。

合意用の図で使えるアイコンは `src/core/agreement-icons.ts` の 26 種です。
共有 HTML には、その図で使うアイコンだけを埋め込みます。既存画面の全アイコンは入れません。
アイコンを使わない図の HTML に画像は入りません。ただし「詳細」を表示する実行コードが共有用の画面に加わったため、
既存の例（`examples/agreement-order.infra`）の共有 HTML 全体は、追加の時点で 6,423 バイト（約 4.7%）増えました。
CLI の書き出しは `mise run build` で作る `dist/agreement-icons.json` から必要な分だけを読みます。
画面から書き出すときも、開発サーバー（Vite）が URL で渡すアイコンを読み込んで埋め込み、
共有 HTML と SVG に外部の参照を残しません。
取得の失敗、画像でない応答、壊れた画像、通信の切断のときは書き出しを断り、画面に理由を示します。
失敗は覚えないので、通信が戻れば同じ画面で書き出し直せます。既存画面の SVG・PNG・PDF の書き出しも同じです。

### 書き出しに埋め込めるアイコンの条件

開発サーバーから読み込むアイコンは、次の条件をすべて満たすものだけを埋め込みます。
満たさないアイコンは、一部を取り除いて使うことはせず、書き出しごと断ります。同梱のアイコンはすべて満たします。
同梱のアイコンを追加・更新するときも、この条件に合わせてください。

- 形式は SVG か PNG で、応答の `Content-Type` も `image/svg+xml` か `image/png` であること。
- 大きさは 256 KiB まで。取得から画像としての読み込みまでを 10 秒以内に終えること。
- SVG は UTF-8 で、`xmlns` を書いた正しい XML であること。PNG は途中で切れていないこと。

SVG で受け付けるものと断るものは次のとおりです。

| 対象                      | 受け付ける                                                                          | 断る                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 図形                      | `path`、`rect`、`circle`、`ellipse`、`line`、`polyline`、`polygon`                  | 文字の `text`、画像の `image`（`data:` で埋め込んだ画像も含む）             |
| まとまりと再利用          | `svg`、`g`、`defs`、`symbol`、`use`                                                 | `a`、`foreignObject`、SVG 以外の要素                                        |
| 塗りと切り抜き            | `linearGradient`、`radialGradient`、`stop`、`pattern`、`marker`、`clipPath`、`mask` | `filter`                                                                    |
| 説明と見た目              | `title`、`desc`、`style`                                                            | `script`、`animate` や `set` などの動き                                     |
| 参照                      | 同じ SVG の中を指す `href="#id"`、`xlink:href="#id"`、`url(#id)`                    | 外部や `data:`・`javascript:` を指す参照、`xml:base`                        |
| 属性の値と `style` の中身 | 右を含まないもの                                                                    | `@`（`@import` など）、`\`（エスケープ）、`image-set()`、`image()`、`src()` |
| そのほか                  | コメント、XML 宣言                                                                  | `on` で始まる属性、`DOCTYPE`、`xml-stylesheet` などの処理命令               |

「受け付ける」にない要素は、表に書いていないものも断ります。
文字は `path` に変換し、影やぼかしは使わない形に直すと受け付けられます。
この条件は `src/assets/icon-data-url.ts` で確かめています。
Chromium・Firefox・WebKit で同じ結果になることを手元で確かめました。CI で流すのは Chromium だけです。
そのため、Firefox と WebKit だけに出る違いは CI では見つかりません。
この条件やアイコンを読み込む処理を変えるときと、Playwright やブラウザーを更新するときは、
`mise exec -- npx playwright install firefox webkit` のあと、
`mise exec -- npx playwright test tests/browser/icon-data-url.spec.ts tests/browser/icon-export.spec.ts --browser=all` で確かめてください。

### 公式配布物との一致

追加した 10 種を含む 26 種は、公式の配布 ZIP の SVG とバイト単位で一致します（SHA-256 をマニフェストと照合済み）。

### 利用条件の確認状況

同じ日に利用条件を再確認しました。ソフトウェアに同梱して配布することを明示して許可する記載は見つかっていません。

- [公式ページ](https://aws.amazon.com/architecture/icons/) は、顧客とパートナーが構成図を作るためにアイコンを使うことを認めています。白書・プレゼンテーション・データシート・ポスターなどの資料への利用も認めています。
- 公式ページと配布 ZIP には、リポジトリへの同梱や再配布、縮小・改変についての記載がありません。ZIP にライセンスのファイルもありません。
- [AWS の商標ガイドライン](https://aws.amazon.com/trademark-guidelines/)（2026年11月5日更新）は、ロゴの比率・色・要素の変更と、承認や提携を示す使い方を禁じています。
- 本プロジェクトは構成図でサービスを見分ける用途に限り、形と色を変えず、縦横比を保って縮尺だけを変えて表示します。
  Omnodi 自体のロゴや、AWS の承認・提携の表示には使いません。
