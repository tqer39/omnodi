# Omnodi

独自 DSL と Terraform から、インフラ構成図・UML・業務フロー・因果ループを対話的に表示します。
構成モデルは React から独立した TypeScript ライブラリです。
React Flow が探索操作を、ELK.js が境界を含む自動配置を担当します。

旧名称は Infra Canvas です。CLI・パッケージ名は `omnodi`、リポジトリは `tqer39/omnodi` に変更しました。
Docker イメージは `ghcr.io/tqer39/omnodi` から取得できます。

[v0.4.0 を公開しました](https://github.com/tqer39/omnodi/releases/tag/v0.4.0)。主な機能・対応環境はリリースノートを参照してください。

本体は [MIT License](LICENSE) です。商用利用も可能です。
同梱アイコンなどには提供元の別条件が適用されます。
[第三者素材の条件](THIRD_PARTY_NOTICES.md) と [ライセンス方針](docs/licensing.md) を確認してください。
公開準備の変更・検証結果と継続する運用項目は [監査記録](docs/publication-audit.md) にまとめています。

## クイックスタート（Docker）

Docker が動作する環境で実行します。clone・mise・Node.js のインストールは不要です。
イメージは `linux/arm64`（Apple Silicon など）と `linux/amd64` に対応し、CPU に合うものが選択されます。
[GHCR の公開イメージ](https://github.com/tqer39/omnodi/pkgs/container/omnodi)をログインなしで取得できます。

```bash
docker run --rm --name omnodi -p 127.0.0.1:5180:5180 ghcr.io/tqer39/omnodi:0.4.0
```

ブラウザーで `http://127.0.0.1:5180/` を開くと用途を選ぶ入口を表示します。
「白紙から書く」で合意用の図、「AWS 構成図を作る」で要件からの設計や部品の配置、
「実際の構成を見る」「そのほかの図」で従来の構成探索画面を開けます。
従来画面には起動時に指定した入力（既定は AWS サンプル）を表示します。終了は `Ctrl+C` です。

個別の URL は `/flow-editor.html`（白紙から書く）、`/agreement.html`（合意用サンプル）、
`/aws-board.html`（AWS 構成図）、`/viewer.html`（従来画面）です。`/index.html` も用途の入口です。
CLI の `preview` でも同じ URL を使えます。配信対象はビルド時に列挙した画面と静的アセットに限り、
未知のパスやソースファイルは配信しません。
従来画面の「ファイルを開く」で手元の `.infra`・取り込み済みモデル JSON を読み込み、図や属性を編集できます。
編集結果は「DSL を保存」でホストへダウンロードしてください。コンテナーを削除してもダウンロードしたファイルは残ります。
コンテナーのファイルシステムへの変更は `--rm` により削除されます。

公開先は端末内だけに限定しています。コンテナー内部は `0.0.0.0` で待ち受けますが、
ホスト側の `-p 127.0.0.1:5180:5180` を維持してください。認証付きの共有サーバー用途には対応していません。
5180 が使用中なら `-p 127.0.0.1:5181:5180` とし、ブラウザーでは 5181 を開きます。
上記は `:0.4.0` にバージョンを固定しています。最新の安定版を使う場合は `:latest` に置き換えてください。
`latest` を更新する場合は、起動前に `docker pull ghcr.io/tqer39/omnodi:latest` を実行します。

Docker 版はブラウザーでの図の編集・保存・SVG/PNG出力・印刷と、CLI の schema・validate・inspect・compare・reconcile・import・dsl・html・svg に対応します。
CLI の png/pdf 用の headless Chromium は同梱しません。CLI での実行が必要な場合は開発環境を使用してください。
新しい見た目の CLI SVG（`svg --style agreement`）にも Playwright と Chromium が必要で、通常の配布、`--omit=dev` でのインストール、現在の Docker 実行イメージでは使えません。代わりに画面のメニューから SVG を書き出してください。
単一 HTML のオフライン利用も引き続き可能です。

ホストの GitHub CLI 認証・AWS プロファイル・OS の資格情報ストアは自動では引き継ぎません。
GitHub の公開リポジトリは取得でき、非公開リポジトリは画面内の読み取り用トークン欄を使用できます。
ブラウザー内 LLM は対応ブラウザーと WebGPU が必要で、初回はモデルを取得します。
外部 LLM の API キーを画面から永続保存する機能は Docker 版の対象外です。
環境変数での外部 LLM 接続は `--env-file` で設定できますが、キーをイメージへ含めないでください。
設定例は [.env.example](.env.example) を参照してください。
コンテナー内の `localhost` はホストとは別なので、ホスト上の LLM への接続は追加のネットワーク設定が必要です。

### 手元のファイルを起動時に指定する

カレントディレクトリを読み取り専用でマウントします（PowerShell では `$(pwd)` を `${PWD}` に置き換えます）。

```bash
docker run --rm -p 127.0.0.1:5180:5180 --mount "type=bind,source=$(pwd),target=/data,readonly" ghcr.io/tqer39/omnodi:0.4.0 preview /data/example.infra --host 0.0.0.0 --port 5180
```

コンテナーの既定ユーザーは UID/GID 1000 です。Linux ではマウントするファイル・ディレクトリーをこのユーザーが読める必要があります。
所有者専用ファイルを使う場合は、`docker run` に `--user "$(id -u):$(id -g)"` を追加してホストと UID/GID を合わせます。
ファイルの権限を一括で緩める必要はありません。画面の「ファイルを開く」から読み込む方法も利用できます。

### Docker イメージのビルド・検証・配布

リポジトリ内では `mise run docker:build` で `omnodi:local` をビルドできます。
`mise run install` と `mise run browser:install` の後、`mise run test:docker` で
起動・非 root 実行・API の Host/Origin 保護・図の編集・DSL 保存/読み込み・healthcheck を検証します。
別アーキテクチャも実行できる Docker 環境では、次のように両方をローカル検証できます。

```bash
docker buildx build --platform linux/arm64 --load -t omnodi:arm64 .
mise run test:docker -- omnodi:arm64 linux/arm64
docker buildx build --platform linux/amd64 --load -t omnodi:amd64 .
mise run test:docker -- omnodi:amd64 linux/amd64
```

[Docker ワークフロー](.github/workflows/docker.yml) は PR・main の push・手動実行で、
GitHub-hosted Linux ランナーで両 CPU のイメージをビルドし、ブラウザー操作まで検証します。
amd64 は `ubuntu-24.04`、arm64 は `ubuntu-24.04-arm` で、それぞれネイティブ実行します。
ビルドしたイメージには本体の MIT License、第三者素材の条件、依存の許諾文を同梱します。
配布は [Release ワークフロー](.github/workflows/release.yml) で main と版を指定して開始します。
main CI の成功と版・日本語ノートを確認してタグを作成し、バージョン固定イメージを配布します。
配布済み digest を arm64/amd64 で匿名 pull・起動検証し、成功後に安定版の `latest` 更新と GitHub Release 公開を行います。
プレリリースは `latest` を更新しません。通常の Docker CI と手動のタグ push は配布を行いません。
既存タグ・イメージ・Release は SHA と digest を照合して再利用し、不一致は上書きせず停止します。
準備・再実行・権限の詳細は [リリース運用](docs/releasing.md) を参照してください。
GHCR パッケージは Public で公開済みです。`0.4.0` と `latest` をログインなしで取得でき、同じ配布 digest を参照します。
パイプラインは可視性やリポジトリのアクセス設定を変更しません。
旧配布先 `ghcr.io/tqer39/infra-canvas` は v0.1.0・v0.1.1 の互換用に残していますが、今後の更新は `ghcr.io/tqer39/omnodi` を使用してください。
改名・配布先の調査結果は [Docker 配布の移行監査](docs/docker-release-migration-audit.md) を参照してください。

## CVE の公開情報を図で見る

画面上部の「脆弱性情報」から「直近7日間を取得」を押すと、[NVD CVE API](https://nvd.nist.gov/developers/vulnerabilities) の公開日時を基準に、取得時点から過去7日間の一覧を取得します。ID・製品名・説明で絞り込み、CVE を選んで「この情報の図を開く」と、説明原文と提供された製品情報を図に整理できます。一覧と図は NVD の情報の一部を整理したもので、バージョンの条件などの詳細は原資料で確認してください。対象製品やバージョンの未記載は影響がないことを意味しません。図の関連線は実環境での利用、通信、攻撃成立を示すものではありません。実際の構成や攻撃経路は原資料を確認して補足してください。

攻撃経路と影響を説明する事例として、一覧内の対象 CVE またはサンプルメニューの「CVE 事例」から次の図を開けます。いずれも公開アドバイザリーを2026年10月31日に確認した説明用の図です。矢印は条件付きの経路であり、実際の配置・到達性・被害を示しません。

- [CVE-2026-116170: SiYuan 履歴検索](https://github.com/siyuan-note/siyuan/security/advisories/GHSA-4hjx-84f6-gr7c)：管理者トークンを持つ利用者から履歴 DB への SQL インジェクション。対象は 3.8.6 以下、修正版は 3.8.7。
- [CVE-2026-115188: Mautic キャンペーン取込](https://github.com/mautic/mautic/security/advisories/GHSA-mxjf-pghx-h299)：取込権限を持つ利用者によるファイル配置と、Web サーバー設定によって成立し得るコード実行。対象は 7.0.0 以上 7.2.2 未満、修正版は 7.2.2。
- [CVE-2026-115418: AWS CDK Redshift](https://github.com/aws/aws-cdk/security/advisories/GHSA-25hh-xvj4-2cqv)：construct の値に影響できる場合に、デプロイ時の SQL が管理者権限で実行される問題。対象は `@aws-cdk/aws-redshift-alpha` 2.274.0-alpha.0 未満、修正版は同バージョン。

取得には NVD へのネットワーク接続が必要です。取得した一覧は使用中のブラウザーの保存領域に残り、再取得すると置き換わります。対応する一覧 JSON は「保存済み一覧を開く」で読み込めます。 別途 `vulnerability-catalog` から書き出した `vulnerability-catalog/v1` JSON も読み込め、CVE 以外の GHSA や別名を検索できます。情報源ごとの記録は結合しません。自動更新は行いません。取得期間・取得日時は一覧に表示され、別のブラウザーや配布した単一 HTML に一覧は引き継がれません。保存できない場合や取得失敗時は画面に表示します。生成した図は「DSL を保存」で持ち出せます。未反映の DSL 下書きがある場合、図を切り替える前に下書きを反映してください。

## 開発環境での起動

mise を導入し、リポジトリを clone したディレクトリで実行します。Node.js 26.15.1、Python 3.15.3、Lefthook 2.3.3 は mise が管理します。

```bash
mise run setup
mise run dev
```

セットアップは Go 1.27.5 で`.standards/lock.json` に固定した採用版 dev-standards をビルドして検証用 CLI を配置し、依存インストール、Git フック登録、AIルール生成、headless Chromium の準備、ビルドを行い、再実行できます。
Linux で Chromium の OS 依存が不足する場合は `mise run browser:install-ci` を使います。
macOS・Linux・Windows の共通入口は mise です（動作実測は macOS）。

表示先は `http://127.0.0.1:5178/` です。終了はターミナルで `Ctrl+C` を押します。
サンプルから始まり、上部の「DSL を編集」で任意の入力を解析できます。
ゼロから作る場合は上部の「新しく作る」を押し、「何を作る予定ですか？」から始まる短い質問に答えます
（[質問と生成の範囲](docs/guided-creation.md)）。
図の「処理の流れ」では、矢印に沿って粒子を流しながら処理の順番を1ステップずつ説明します。
「ファイルを開く」から `.infra` または取り込み済みのモデル JSON を選べます。
Terraform の生の JSON は CLI で取り込んでください。

要素を選択すると、右ペインで名前と属性を直接編集できます。
CPU は units、メモリは MiB、配列は1行に1項目で入力します。
右ペインの選択項目は選択時、テキスト・数値・配列は入力欄を離れた時に図と DSL へ自動反映します。
表示アイコンは検索で絞り込んで選択でき、取り消しには「元に戻す」を使います。
属性の追加・削除と、接続の種類・ポート・送信データなどの編集も可能です。
不正な数値や存在しない参照は反映せず、現在の図を保持します。
Terraform 由来の要素を編集すると設計値として扱い、元の Terraform には書き戻しません。
右ペインの「確認が必要な情報」から未解決情報のある要素へ移動できます。
対象の詳細で未解決の内容と取り込み元を確認し、必要に応じて属性を設計値として補足できます。
属性の編集では未解決情報は自動で消えません。確認した項目は個別に解決済みにでき、未解決へ戻せます。
解決済みの要素も右ペインの一覧から開けます。
解決済みは確認の記録であり、クラウドや Terraform が変更・検証されたことを意味しません。
状態は DSL に保存されますが、Terraform を新たに取り込み直した場合は引き継がれません。
変更はブラウザー内で保持します。再読み込み前に DSL エディターの内容を保存してください。

概要・サービス・ネットワーク・セキュリティを切り替えられます。
境界の `−` / `+` で折りたたみ・展開できます。選択詳細の「詳細へ移動」は境界内に絞ります。
検索は対象へ移動し、必要な祖先を展開します。未選択時は全体をカラー表示し、ホバーは関連線を強調します。
クリックは強調を固定し、無関係な要素を薄くします。「選択を解除」または余白のクリックで全体のカラーに戻ります。
選択解除はパン・ズームを維持します。パン・ズーム・全体表示・ミニマップから広い図を探索できます。
「すべて折りたたむ」「すべて展開する」で、現在の表示範囲の境界を入れ子も含め一括操作できます。
概要表示でもすべて展開でき、詳細へ移動した状態ではその範囲だけを操作します。パン・ズームは維持します。
「元に戻す」「やり直す」で、属性編集・DSL の反映・ファイル読み込み・表示切り替え・境界操作・詳細への移動・矢印形状の変更を戻せます。
履歴は画面を開いている間の最大100操作で、Undo 後の新しい操作で Redo を破棄します。選択・パン・ズーム・入力途中の文字編集は図の履歴に含めません。
入力欄以外では `Ctrl / ⌘ + Z` で Undo、`Ctrl / ⌘ + Shift + Z` または `Ctrl + Y` で Redo を実行できます。
入力欄ではブラウザ標準の文字編集の Undo/Redo を使います。DSL やファイルの変更を戻すと、入力欄も反映済みの内容に復元します。
`region` 属性を持つ境界やサービスには、対応する国・地域の国旗を表示します（[対応範囲と出典](docs/regions.md)）。

アカウントID・リージョン・AZ・AZ ID・CIDRなどの明示属性は、名前の下に表示します。
展開・折りたたみの両方で確認でき、IDの先頭ゼロを保持します（[表示例](examples/identity.infra)）。

表示フィルター・往復経路・跨る囲み・配置保存・接続口・冗長化の操作は
[詳細表現](docs/architecture-expressions.md) と [サンプル](examples/architecture.infra) を参照してください。
「DSL を保存」でビューと固定位置を含む入力をダウンロードできます。
上部の「サンプル」でP2・P3の表現一覧を表示し、「ダウンロード・印刷」からSVG・PNG・印刷用PDFを生成できます。
AZ・リージョンの列、公開範囲・信頼、注釈、根拠・変更予定、台数・集合、任意の境界と表示形式も利用できます。

## CLI

```bash
mkdir -p artifacts
node dist/cli.js validate examples/aws.infra
node dist/cli.js preview examples/aws.infra --port 5180
node dist/cli.js html examples/aws.infra --out artifacts/aws.html
node dist/cli.js svg examples/expressions.infra --out artifacts/expressions.svg
node dist/cli.js pdf examples/expressions.infra --out artifacts/expressions.pdf --paper A3
node dist/cli.js import examples/terraform --json fixture-plan.json --out artifacts/terraform-model.json --dsl artifacts/terraform.infra
node dist/cli.js preview artifacts/terraform-model.json --port 5181
node dist/cli.js dsl artifacts/terraform-model.json --out artifacts/terraform.infra
```

`mise run cli -- ...` も利用できます。
点検・比較・照合・検証などの結果は、`--format json` で [JSON として受け取れます](docs/cli-json.md)。スキルや CI から使うときの形です。
`node dist/cli.js schema` は、`.infra` に書ける宣言・属性・値・アイコンの一覧を JSON で出します。`validate --format json` の誤りには、機械が読める直し方が付きます。
`preview` が表示する `/` は用途を選ぶ入口です。指定した入力の図は「実際の構成を見る」、
または `/viewer.html` から開きます。
HTML は JavaScript・CSS・アイコンを同梱した単一ファイルで、直接開いてオフラインで操作できます。
横ホイールと Shift＋縦ホイールで左右にパンし、通常の縦ホイールでズームします。
部品と矢印のラベルはクリックまたは Tab でフォーカスでき、Enter／Space でも選択できます。
選択した接続の種類・属性・接続元／先・集約前の接続を右パネルで確認できます。
外部 CDN や開発サーバーへの接続は不要です。
モデル JSON、DSL、HTML の構成情報は閲覧者に見えます。共有前に内容を確認してください。
Terraform のアドレスやファイル名を見せられない相手には、`--exclude-code-info true` を付けて書き出します（[構成図を共有する](docs/terraform.md#構成図を共有する)）。
合意用の図は、公開と書いていないコードの情報を既定で除きます（[非公開リポジトリと共有](docs/dsl.md#非公開リポジトリと共有)）。

実リポジトリでは root を明示し、既存の認証手順で生成した `terraform show -json` を使います。
CLI は Terraform を実行せず、ローカルのファイルを読み取ります。
読み切れたと言えない入力は標準エラーに診断を出し、存在しない `--root` と失敗した plan は終了コード 1 で終わります。
詳しい操作と対応範囲は [Terraform 取り込み](docs/terraform.md) に記載しています。
取り込んだ結果は、`reconcile` で[合意用の図と照合](docs/2d-reconcile.md)できます。

## 公式 Agent Skill: omnodi

合意用の新しい 2D と共有 HTML は、再生途中の判定・経路選択とシーケンス図に対応します。共通の処理を一度だけ再生し、判定で停止して条件を表示します。結果を選ぶと同じ地図で経路を進め、最後の応答で停止し、直前の分岐に戻って選び直せます。説明・矢印・シーケンスを同期し、狭い幅ではシーケンスだけ横スクロールできます。

この機能は v0.4.0 で加わりました。`ghcr.io/tqer39/omnodi:0.4.0` のイメージでも使えます。v0.3.0 以前のイメージでは使えません。リポジトリから使う場合は、v0.4.0 以降の checkout のルートで `mise run setup` を実行し、以下を使ってください。既存のセットアップ済み環境は `mise run build` で更新できます。0.4.0 より前の checkout は版番号では見分けられないので、`git rev-parse HEAD` とサンプルの `validate` でも対応を確かめます。

```sh
node dist/cli.js validate examples/agreement-branch.infra
node dist/cli.js html examples/agreement-branch.infra --style agreement --out branch.html
```

シーケンス図は広い幅でも狭い幅でも地図のすぐ下に表示します。「やさしく」向けの文は任意の `simpleDescription`、「くわしく」は `description` に書けます。`simpleDescription` を省略した既存ファイルは、必須の `description` を両方の表示に使います。`description` の省略や空文字はエラーになります。いまの章に手順がない観点は選べません。章を手動で選ぶとき、選んでいた観点がなければ「処理の流れ」、それもなければ最初にある観点を代わりに表示し、元の観点がある章へ戻ると復元します。
前後の移動・自動再生では表示中の代替観点を続け、元の観点がある章で復元します。
「やさしく」は非エンジニア向け、「くわしく」はエンジニア向けです。公式スキルで新しい図を作るときは、それぞれの説明を必ず書きます。`simpleDescription` がなく `description` だけの既存の図も引き続き使えます。
両方の文を持つ新規作成の例は [agreement-audience.infra](examples/agreement-audience.infra) にあります。
手順に対応する API・関数・判定を `trace` に書くと、「アプリの処理」で固定したコミットの該当行まで確かめられます。例は [agreement-source.infra](examples/agreement-source.infra)、書き方と非公開リポジトリの扱いは [DSL 仕様](docs/dsl.md#手順とアプリの処理の対応) にあります。書いた行が変わっていないかは、`trace-check` で[ローカルの clone と照合](docs/dsl.md#ローカルの-clone-との照合)できます。
一覧をマウスやキーボードで確認しても、現在の手順と説明は保ちます。確認中の手順は別色の太い帯と外側の枠で前面に重ね、描き足しではその手順だけ一時的に描きます。確認中は再生の待ち時間を止め、離れたら残り時間から再開します。SVG・印刷には確認表示を残しません。

「ループ」は既定でオフです。オンにすると、最後の手順を読む間を置いて、選択済みの経路で同じ章を繰り返します。次章には進まず、未選択の判定では止まります。通常の一覧は1280pxで300pxへ広げ、「最大幅で読む」で図の下に幅いっぱいの一覧を表示できます。現在の説明と再生操作は残し、元から1列の画面では幅ボタンを表示しません。どちらも画面の操作で切り替え、DSLに属性を追加する必要はありません。

CLIで `--perspective` を明示すると、選んだ章にその観点の手順がなければエラーとし、その章で選べる観点を伝えます。`--chapter` の省略時は最初の章を検査します。観点の指定がない場合と画面での章切り替えでは、従来の代替表示を使います。

DSL の書き方と旧 CLI のエラーは [分岐の参照例](skills/omnodi/references/branch.md) と [DSL 仕様](docs/dsl.md#再生途中の判定と経路)、説明の書き分けは [読み手に合わせた説明](docs/dsl.md#読み手に合わせた説明) を参照してください。分岐のない図の直線再生も引き続き使えます。

[Agent Skills 仕様](https://agentskills.io/specification)に沿った単一の公式スキル
[`skills/omnodi`](skills/omnodi/SKILL.md) を同梱しています。`.infra` は LLM が書き、人は図を見て合意する、という使い方のためのスキルです。
依頼から人に渡すまでを、次の 1 本の手順で進めます。

1. 依頼を読み、合意用の図・実際の構成・AWS 構成図のどれにするかを決める（Terraform があれば取り込む）
2. `schema` で書き方の一覧を取り、`.infra` を書く。分からないことは仮か未定にする
3. `validate` の直し方に従い、通るまで直す（回数の上限があり、判断が要ることは人に聞く）
4. `inspect` で点検し、問題なし・問題あり・判断できない・誤りに分けて扱う
5. `reconcile`・`trace-check` で、図とコードを照合する
6. 直したときは、`compare` で前の版と比べる
7. HTML などを書き出し、点検の結果と、未定・判断できないことを添えて渡す

詳しい説明は `references/` にあり、必要な場合だけ読みます。非公開のコードとの対応は、共有する書き出しに入れません。
スキルを変えたときは、[評価課題](docs/skill-evals.md) で出力を試せます。
「公式」は Omnodi が保守するスキルという意味です。Agent Skills の仕様元や各エージェント製品による認定を示すものではありません。

### 読み込み・導入

まずこのリポジトリを取得し、CLI は前述の開発セットアップで用意します。
スキルだけをコピーしても CLI は入りません。npm 公開はしていません。
コピーせず試す場合は、エージェントに次のように指示できます。
これはファイルを指定した読み込みであり、自動発見への登録ではありません。

```text
/path/to/omnodi/skills/omnodi/SKILL.md を読み、このスキルで架空の受付サービスの図を作って。
Omnodi CLI の checkout は /path/to/omnodi。生成物は作業用ディレクトリに保存して。
```

Claude Code で自動発見と `/omnodi` を使う場合は、利用先プロジェクトのルートで以下を実行します。
既存の `omnodi` がある場合は上書きせず、内容を確認してください。
`references/` も必要なので、フォルダー全体をコピーします。

```sh
mkdir -p .claude/skills
test ! -e .claude/skills/omnodi && cp -R /path/to/omnodi/skills/omnodi .claude/skills/omnodi
```

新しい Claude Code セッションで `/omnodi` を呼び出せます。
個人用に導入したい場合は、親ディレクトリを用意し、同様に既存の配置を確認してからコピーします。

```sh
mkdir -p ~/.claude/skills
test ! -e ~/.claude/skills/omnodi && cp -R /path/to/omnodi/skills/omnodi ~/.claude/skills/omnodi
```

これは利用者が選んで実行する導入手順で、Omnodi のセットアップが個人環境へ自動導入することはありません。
ほかの Agent Skills 対応エージェントでは、その製品のスキル検索先へ同じフォルダーを配置してください。
[Claude Code のスキル導入仕様](https://code.claude.com/docs/en/skills)も参照してください。

### 利用例

```text
/omnodi 架空の受付サービスを作って。利用者が API に依頼し、API が記録する。
ネットワークは API から保存先へ、認証は利用者から API へ。
利用者から保存先への直接接続は止める。方式・ポートは未定。
4 観点とステップ再生のある合意用 HTML を書き出して開いて。
```

続けて「受付結果を利用者に返す処理を追加して、再検証して」と頼めます。
既存資料を使う例は「匿名化した Terraform から実際の構成を整理し、改善提案は別の合意用図にして」です。
`validate` は DSL の構文・参照を検証し、安全性や実環境の通信成立は判定しません。
スキルは `inspect` の結果も添えて報告し、実行していない点検は未実行、図から分からない項目は判断できないと明示します。

共有 HTML と、決めてほしいこと・点検の結果・確かめていないことの報告を受け取ってください。`.infra` は次に直すときの元になるので、保存しておきます。共有 HTML はブラウザーへドラッグしてオフラインで開けます。
Orca 内では組み込みブラウザーの右ペインで開き、4 観点の切り替えと再生を確認します。
合意用の画面内チャットによる生成ではなく、このスキルを読み込んだエージェントによるファイル編集です。
合意用 SVG の CLI には開発環境の Playwright・Chromium が必要で、npm 配布向けの開発依存なしの構成と現在の Docker では使えません。
AWS 構成図は合意用の共有 HTML・新しい SVG の対象外です。

## 公開 API

```typescript
import { parseDSL, buildDisplayGraph, layoutGraph, serializeDSL } from 'omnodi';
import { importTerraformRepository } from 'omnodi/terraform';

const result = parseDSL(source);
if (result.diagram) {
  const graph = buildDisplayGraph(result.diagram, { view: 'network', collapsed: [] });
  const layout = await layoutGraph(graph, { direction: 'RIGHT' });
  console.log(layout.nodes.length);
  const dsl = serializeDSL(result.diagram);
}
const model = await importTerraformRepository({ repository: './terraform-repo', root: 'production', json: '/tmp/plan.json' });
```

npm 公開はしていません。ビルド後、ローカルのパス依存として使用できます。
`parseDSL` は行・列付きの診断を返します。DSL の正しさとクラウド構成の実現可能性は区別します。
構成モデル、表示の集約、配置座標は別々の API です。

## サンプルと仕様

「UML・ビジネス」サンプルには [注文クラス・コンポーネント図](examples/uml.infra)、
[購入申請フロー](examples/business-flow.infra)、[因果ループ](examples/causal-loop.infra)があります。
クラスの属性・操作、継承・実現・集約・合成、分岐、因果の正負・遅延を表現できます。
記法と対応範囲は [DSL 仕様](docs/dsl.md#uml業務フロー因果ループ) を参照してください。

| 入力                                                    | 内容                                                                           |
| ------------------------------------------------------- | ------------------------------------------------------------------------------ |
| [aws.infra](examples/aws.infra)                         | AWS 2 アカウント、2 AZ、ALB・ECS・RDS、重複 SG、GitHub Actions・OIDC           |
| [gcp-azure.infra](examples/gcp-azure.infra)             | Google Cloud と Azure の小規模構成                                             |
| [gcp-web.infra](examples/gcp-web.infra)                 | Google Cloud: Cloud Run・Cloud SQL・Cloud Storage と実行サービスアカウント     |
| [gcp-analytics.infra](examples/gcp-analytics.infra)     | Google Cloud: Pub/Sub から BigQuery subscription によるイベント分析            |
| [azure-web.infra](examples/azure-web.infra)             | Azure: App Service・SQL Database・Blob Storage とマネージドID                  |
| [azure-functions.infra](examples/azure-functions.infra) | Azure: Blob アップロードを契機に Functions で画像を変換・保存                  |
| [multicloud.infra](examples/multicloud.infra)           | 複数クラウドと外部サービス                                                     |
| [saas.infra](examples/saas.infra)                       | GitHub・1Password・Linear・GitLab・Neon・Fly.io・Resend・Elasticsearch・Kibana |
| [large.infra](examples/large.infra)                     | 300 サービスと18境界                                                           |
| [terraform](examples/terraform)                         | module、count、for_each、複数 provider、未確定値を含む合成入力                 |

追加した4件は架空の設計例です。「ファイルを開く」で読み込むか、
`node dist/cli.js preview examples/gcp-web.infra --port 5180` のように表示できます。
概要・サービス・ネットワーク・セキュリティの4ビューで、通信・認可・配備の関係を確認できます。
各サービスの接続設定・権限・通信成立を検証するものではありません。
未対応アイコンのサービスも種別名付きで表示します。

構成の根拠は [Cloud Run と Cloud SQL の接続](https://docs.cloud.google.com/sql/docs/postgres/connect-run)、
[BigQuery subscription](https://docs.cloud.google.com/pubsub/docs/bigquery)、
[App Service のマネージドIDによるSQL接続](https://learn.microsoft.com/en-us/azure/app-service/tutorial-connect-msi-sql-database)、
[Functions の Blob trigger](https://learn.microsoft.com/en-us/azure/azure-functions/functions-bindings-storage-blob-trigger) と
[Blob 出力binding](https://learn.microsoft.com/en-us/azure/azure-functions/functions-bindings-storage-blob-output) です。

[公開構成図5件の対応確認](docs/architecture-coverage.md) と [再記述サンプル](examples/reference) では、3クラウドの公式構成図と、WebSocket配信・集中検査VPCの公開構成図を検証しています。

[DSL 仕様](docs/dsl.md) に LLM 向け生成指示、例、修正例を用意しています。
[アイコンと一次資料](docs/assets.md) に取得元、版、利用条件を記録しています。
[主要サービス43種の一覧](docs/service-icons.md) と [カタログ入力](examples/service-catalog.infra) も用意しています。
[検証結果](docs/verification.md) にブラウザ操作、配置計測、制約を記録しています。

## 検証

コードの検査は Oxlint、整形は Oxfmt、型検査は TypeScript 7、文書規約の検査は markdownlint を使います。
型検査だけを動かすときは `mise run typecheck` を使います。
コード解析用の TypeScript 6 も `tsc` を持つため、`npx tsc` などで直接呼ぶと 6 で検査することがあります。
`mise run format` で整形し、`mise run format:check` は書き換えず差分を検査します。
独自 DSL・Terraform のサンプル、公式 SVG・資産 manifest、生成物、lockfile は整形対象から除外します。
Markdown 内のサンプルコードも自動整形しません。

Lefthook の `pre-commit` は `mise run lint` と `mise run rules:check` を並列に実行し、
失敗するとコミットを止めます。ステージ済みファイルに限定せず、作業ツリー全体を検証します。
自動修正や再ステージは行わないため、整形エラーは `mise run format` で修正してから必要な変更をステージしてください。
既存の作業環境では `mise run hooks:install` でフックを登録・更新でき、
`mise run hooks:check` で同じチェックを手動実行できます。
単体テスト・ビルド・ブラウザテストは次のコマンドと CI で実行します。

```bash
mise run check
mise run lint
npx playwright install chromium
mise run test:browser
```

CI は同じ型検査・lint・整形チェック・回帰テスト・ビルド・ブラウザテストを実行します。
読み取り権限だけを持ち、シークレットを必要としません。
通常 CI の実行環境は [CI の運用](docs/ci.md) を参照してください。
アイコン更新の PR 作成だけは、1Password から専用の認証情報を取得します。
値をコード、モデル、ログへ出力する手順は使用しません。

## 初期版の範囲と制約

AWS・Google Cloud・Azure・GitHub・外部サービスを DSL で記述できます。
代表クラウドサービスは公式アイコン、SaaS は公式配布素材または Simple Icons の固定版を表示します。未知の種別は種別名を含む代替表示になります。
Terraform は AWS を優先します。plan/state の実体は保持しますが、アカウントを provider alias から推定しません。
SG は重複可能な関連であり、許可規則だけで通信成立を判断しません。
参照や `depends_on` は依存関係として描画します。

Google Cloud・Azure の Terraform、HCL の全面的な式評価、外部 module の取得、SG ルールの到達性検証、
カード寸法の固定、セマンティックズーム、ホスティング、npm 公開は未対応です。
同じ入力と配置版での再現性は検証します。固定したノードの座標は維持します。未固定ノードの配置の安定性は保証しません。

リポジトリ管理者は CI の必須チェックと、アイコン更新用の Actions secrets を設定してください。

## ブラウザー内の構成図チャット

上部の「チャット」から、自然言語でDSLの作成・変更を依頼できます。
「LLM接続先」でQwen・APIキーを使うChat Completions互換API・Amazon Bedrockを切り替えられます。
Qwenは静的HTMLでも利用できます。外部LLMはローカルの `preview` または開発サーバーが必要です。
[WebLLM](https://webllm.mlc.ai/) を使用し、会話・DSLの推論は端末内で行います。
WebGPU対応のChrome/Edgeなどと、HTTPSまたはlocalhostが必要です。
既定は品質を優先したQwen Coder 3Bです。軽量な1.5Bにも切り替えられます。
モデルを選び「モデルを読み込む」を押すと、初回に数百MB〜GB規模のモデルを取得します。
GPUメモリが不足すると初期化に失敗します。再利用時はブラウザーのキャッシュを使用します。

生成結果は構文・参照を検証してDSLの候補として表示します。「図に反映」で適用してください。
不正な結果は一度自動修正し、失敗時は元の図を保持します。生成の中止と候補の破棄も可能です。
生成後に現在のDSLを変更した場合は、古い候補を適用できません。
小型モデルのため、複雑な依頼や大きな図では生成に失敗する場合があります。

### 利用者自身のAPIキー・AWS認証で接続する

接続先のフォームからAPIキー・接続先URL・モデル名、Bedrockのモデル名・AWSプロファイル・リージョンを設定できます。
「接続設定を保存」は端末に永続保存し、再起動せず反映します。保存時にLLMは呼び出しません。
APIキーは保存後に入力欄から消え、再表示されません。空欄で保存すると既存のキーを維持しますが、URL変更時は再入力が必要です。
入力中のキーを除き、画面・DSL・モデル入力・ブラウザーのストレージには認証情報を保存しません。
画面の設定は同じ端末のサーバーで共有され、サーバーの再起動後も保持されます。
「起動時の設定に戻す」で画面の設定を解除できます。起動時の環境変数や既存のAWSプロファイルも引き続き利用できます。
「接続テスト」は保存済み設定で短い応答を生成し、認証・選択モデルへのアクセスと応答を確認します。
会話・DSL・リポジトリのコードは送信せず、図や設定も変更しません。出力上限は64トークン、自動再試行はありません。
少量のAPI利用料金が発生する場合があります。中止でき、モデル呼び出しの待ち時間は最大30秒です。
フォーム編集後は保存してからテストしてください。接続成功はDSL生成の成功を保証しません。
AWSプロファイル・リージョンの空欄はSDKの既定設定を使います。AWS秘密鍵を画面に入力する必要はありません。
APIキーはmacOS Keychain・Windows資格情報マネージャー・Linux Secret Serviceへ保存します。
LinuxではSecret Serviceを明示的に使用し、再起動で消えるキーリングや平文ファイルへは切り替えません。
対応する資格情報ストアがない場合やロック・権限エラー時は保存を拒否し、画面に理由を表示します。
Windows・Linuxの実機検証は未実施です。Linuxには利用可能なSecret ServiceとD-Busのユーザーセッションが必要です。

URL・モデル名・AWSプロファイル・リージョンなどは次の `llm-settings.json` に保存します。
ファイルにはAPIキーを含めず、資格情報ストア内の参照IDだけを記録します。
POSIXでは専用ディレクトリを0700、設定ファイルを0600で作成し、原子的に更新します。

| OS      | 標準の設定ディレクトリ                              |
| ------- | --------------------------------------------------- |
| macOS   | `~/Library/Application Support/Omnodi`              |
| Windows | `%LOCALAPPDATA%\\Omnodi`                            |
| Linux   | `$XDG_CONFIG_HOME/omnodi` または `~/.config/omnodi` |

`OMNODI_LLM_CONFIG_DIR` で専用ディレクトリを指定できます。旧 `INFRA_LLM_CONFIG_DIR` も引き続き利用できます。
新しい保存先がまだなく、旧 `Infra Canvas` / `infra-canvas` ディレクトリが存在する場合は、旧設定をそのまま使用します。
OS の資格情報ストアのサービスID `infra-canvas.llm` も、保存済みAPIキーを参照するため維持しています。
設定だけを別端末へコピーしてもAPIキーは移行されません。
「起動時の設定に戻す」は永続設定と保存したキーを解除し、環境変数の設定へ戻します。
既存の環境変数・`.env.llm` は自動変更しません。フォーム経由のAPIキー保存にはOSの資格情報ストアを使用します。
外部LLMで「DSLを生成」「LLMで概要を補足」を実行すると、会話・DSL・コードの抜粋と解析根拠を接続先へ送信します。
LLMサービスの料金は利用者負担です。構文エラー時の自動修正も追加のAPI呼び出しになり、最大1回に制限しています。

共通の設定例は [.env.example](.env.example) を参照してください。
`.env.llm` にコピーして編集し、次のように起動できます（Node.js 26.15.1 以上）。
`.env.llm` はGitの追跡対象外です。設定の反映にはサーバーの再起動が必要です。

```bash
node --env-file=.env.llm dist/cli.js preview examples/subnet-security.infra --port 5195
```

開発サーバーを使う場合は、ビルドせずに次のように起動できます。
これらのNode.jsコマンドはmacOS・Linux・Windowsで共通です。

```bash
node --env-file=.env.llm node_modules/vite/bin/vite.js --host 127.0.0.1
```

| 接続先                  | サーバー側の設定                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Chat Completions互換API | `INFRA_LLM_API_BASE_URL`（例：`https://api.mistral.ai/v1`）・`INFRA_LLM_API_MODEL`・`INFRA_LLM_API_KEY`             |
| Amazon Bedrock          | `INFRA_LLM_BEDROCK_MODEL`（Converse対応のモデルIDまたは推論プロファイル）・`AWS_REGION`・必要に応じて `AWS_PROFILE` |

APIは `/chat/completions` のテキスト応答に対応します。全プロバイダー・モデルとの互換性は保証しません。
JSONモードを受け付けない接続先には `INFRA_LLM_API_JSON_MODE=off` を設定してください。
接続URLはHTTPS、またはlocalhostのHTTPに限定し、認証情報付きURLやリダイレクトは受け付けません。
BedrockはAWS SDKの既定の認証チェーンを使います。環境変数・共有設定・既存のSSOセッションなどを利用でき、
SSOプロファイルは必要に応じて事前に `aws sso login --profile <profile>` を実行してください。
対象リージョン・モデルの利用権限とConverseの対応状況も確認してください。

外部LLMの出力上限は `INFRA_LLM_MAX_TOKENS`（既定4096、256〜16384）で設定できます。
同時生成はサーバー全体で1件、1回の待ち時間は最大120秒です。
現在は外部LLMの応答を一括受信します。生成中の経過時間と、取得できた場合の入出力トークン数を表示します。
出力上限や接続エラーでは現在の図を保持します。構文が正しくても依頼に合うとは限らないため、候補を確認してください。
これはループバック接続の個人用サーバー向けです。認証・課金・利用者別上限のあるWebサービスは未実装です。

### リポジトリから作成する

「リポジトリURLから作成」はGitHubのルートURLと任意のbranch/commit・対象フォルダーを受け付けます。
関連する `.infra`・Terraform・README・Wrangler・Compose・CDKなどのファイルを入口と参照先を優先し、最大48件・合計600KBまで取得します（1ファイル96KBまで）。
commitと取得ファイルを表示し、モデルの入力上限に合わせて抜粋します。ソースは実行しません。
既存の `.infra` があればモデルを起動せず候補として読み込めます。
Terraformのresource宣言とWranglerのJSON/JSONC/TOML設定から、モデルを起動せず最大20要素の概要候補を作ります。
DNS・個別権限は集約し、Wranglerのバインディングと検出した通知・デプロイ・DB接続・シークレット取得定義以外の通信は推定しません。
TOMLを含む設定の宣言を読み取りますが、変数・式・モジュール・環境差分の実行時評価には対応していません。
「LLMで概要を補足」で取得ファイルを基に候補を編集できます。
設計情報からの推定なので、生成した接続やサービスを確認してください。

ローカルの `preview` と `npm run dev` は既存のGitHub CLI認証を使用でき、非公開リポジトリにも対応します。
GitHub CLIが利用できない場合は公開APIへ切り替えます。静的HTML・静的配信版はブラウザーからGitHub APIを利用します。
非公開リポジトリには画面内の読み取り用トークン欄を使用できます。
トークンは保存せずGitHubの取得だけに使い、LLMには渡しません。チャット本文に認証情報を入力しないでください。
モデル未取得時はネット接続が必要で、リポジトリの取得にもGitHubへの接続が必要です。

解析の入口はワークフロー・package.json・tsconfig・Wrangler・Terraform・Composeなどです。
任意のファイル名でも、参照されたローカルスクリプトとJS/TSのimport・re-export・リテラルのrequire/import先を追跡します。
YAMLパーサーでjob・step・working-directory・ローカルActionを読み、npm/pnpm/yarnのスクリプトも照合します。
JS/TSはTypeScript ASTで呼び出しの所有関数・import別名・定数のコマンド引数を記録します。
コメントや単なる文字列を実際の呼び出しとして扱いません。

取得結果には依存参照・呼び出し位置・関係ごとの根拠ファイル/行・解析診断を付けます。
画面の「解析の根拠」で確認でき、LLMには抜粋より先に構造化した根拠を入力予算内で渡します。
サービスの識別にはWrangler・libSQL・Discord・1PasswordなどのAPI/設定の知識が引き続き必要です。
実行時の変数値・未確定の動的import・反射・完全な引数データフロー・実行条件・実行成功は未評価です。
Python/Go等の呼び出し追跡にはまだ対応していません。
JS/TSの構文解析はTypeScript 6系のAPI（`@typescript/typescript6`）を使います。
6系は[重大な不具合などの修正に限って保守される](https://github.com/microsoft/TypeScript/issues/62963)ため、今後TypeScriptに加わる構文は正しく解析できないことがあります。
[7.1で加わった新しいAPI](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/)は従来のAPIと形が違うため、解析したいコードが6系で読めない構文を使い始めたとき、または6系の修正が止まったときに移行を検討します。
読めなかった参照先や上限による省略は診断に残します。秘密値・秘密参照の項目名は生成DSLへ出力しません。

TOMLは専用パーサーで読み、Wranglerの環境・バインディング・mainを解析します。
tsconfigのローカルextends（配列を含む）、paths・baseUrl・ワイルドカード・候補配列を、定義元を基準に解決します。
外部npmパッケージのextendsや、プロジェクト参照・include/excludeに基づく厳密な設定選択は未対応です。
値伝播では定数、テンプレート、配列/object/spread、関数の引数・戻り値・callback、既知キーのdispatch、bind/call/applyを追跡します。
定数または引数から決まるimport/requireと、名前付きre-export・単純なCommonJS関数も追跡できます。
値や実行条件が未確定なら打ち切り、eval・外部API・対象コードは実行しません。ループ・クラス/プロトタイプ・反射の完全な評価は未対応です。
呼び出しは深さ12・512回、値の訪問は25,000回で打ち切り、動的参照の取得は最大4巡・16入口までです。
LLMへは秘密値を含まない引数受け渡し位置と解決数を、既存の根拠と一緒に渡します。

## AI 開発ルール

共通ルールは `.rulesync/rules/overview.md` にまとめています。
`mise run rules:generate` で Codex、Claude Code、Devin、Copilot 向けに rulesync 43.20.1 から生成します。
Codex・Devin は共通の `AGENTS.md`、Copilot は `.github/copilot-instructions.md` を使います。
Claude Code は `AGENTS.md` を読み込む構成とし、`includeRoot: false` で `CLAUDE.md` の出力を無効にしています。
Claude Code の `AGENTS.md` 対応には v2.1.277 以降が必要です。
非ルートのルールを追加した場合は `.claude/rules/` と `.devin/rules/` にも生成します。
`mise run rules:check` で差分を検出し、`mise run check` と CI でも検証します。
生成ファイルは直接編集せず、正本を更新してから生成してください。権限・MCP・認証設定は生成しません。

実行コマンドは `mise.toml` が正本で、npm scripts は互換入口です。
ビルド・アイコン収集など、まとまった処理の実装は既存スクリプトを保ち、mise から呼び出します。
公開用の Bash 処理は GitHub Actions の Linux 専用です。
