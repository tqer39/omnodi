# 用途の入口と共有用の書き出し

最初の画面で用途を選びます。「合意を取る」は白紙から書くか、保存した JSON・合意用の `.infra` を開きます。
AWS 構成図は専用の入口へ、「実際の構成を見る」と「そのほかの図」は従来の構成探索画面へ進みます。
従来の画面へ直接入る URL は `viewer.html` です。従来の CLI の HTML はその画面を引き続き出力します。

## 合意用のメニュー

保存した設計を開く、ファイルに保存、DSL を編集、ダウンロード・印刷をメニューから選びます。
保存形式と読み込み上限は従来どおりです。不正な DSL・設計ファイルでは現在の設計を置き換えません。
未反映の DSL は閉じても残り、反映するまでほかの編集・保存・書き出しを止めます。
使わない下書きは「下書きを現在の設計に戻す」で取り消せます。
構成探索用の DSL は従来の画面で開いてください。

共有 HTML は設計全体を含み、4 観点・詳しさ・章・ステップ再生を操作できます。CLIで `--perspective` を明示した場合は、指定した章（`--chapter` 省略時は最初の章）にその観点の手順がなければエラーとし、その章で選べる観点を伝えます。明示指定がない場合と、画面で章を切り替える場合の代替表示は維持します。
手順のない観点は無効表示です。章を手動で選ぶときは「処理の流れ」、なければ定義順の最初の観点を代わりに表示し、元の観点がある章へ戻ると復元します。シーケンス図は幅によらず地図の直下です。
前後の移動・自動再生では表示中の代替観点を続け、元の観点がある章で復元します。編集や SVG の書き出しでも表示中の観点を保持します。
「やさしく」は `simpleDescription` があればその文、なければ従来の `description` を使います。「くわしく」は `description` を使います。
図は「説明（固定）」「やさしく」で開きます。ループはオフ、説明は通常幅で始まります。ループをオンにすると選んだ経路で同じ章だけを繰り返し、未選択の判定では停止します。広い画面は「最大幅で読む」で一覧を図の下へ広げられ、400pxのように元から1列の幅ではボタンを出しません。これらは閲覧中の操作で、DSLには保存しません。「自由に動かす」を出さない設定は初期状態で有効です。
HTML は JavaScript・CSS を同梱し、外部通信を Content Security Policy でも禁止します。
共有 HTML は編集用の保存ファイルではないため、再編集用には JSON も保存してください。

SVG は表示中の観点・章の全体像を出力します。再生途中や描き足し中も、その章の全部品と線を含めます。
文字・破線・仮の印・色をファイル内に保持します。詳しさは表示中の設定を使います。
画面からの SVG は端末幅に合った並べ方と表示中の配色を保持します。CLI の SVG は 1280×720・明色で描画します。
印刷はブラウザーの印刷画面から行い、入力欄・メニューなどを除いた図を印刷します。

## CLI

構成図などの、指定なしの `svg`・`html` と `validate` の挙動は維持しています。
合意用の図は `--style agreement` を明示します。合意用の図だけのファイルを、付けずに `html`・`svg`・`png`・`pdf` へ書き出すと、入力の誤り（終了コード 1）になります。`png` と `pdf` は合意用の図に対応していません。
構成の部品と合意用の図の両方を持つファイルは、付けなければ構成だけを描き、合意用の図が表示されないことを知らせます。

```sh
mise run build
mise run cli -- html examples/agreement-order.infra --style agreement --out artifacts/agreement/shared.html
mise run cli -- svg examples/agreement-order.infra --style agreement --perspective network --detail full --out artifacts/agreement/network.svg
```

| 指定                       | 値                                                                         | 省略時    |
| -------------------------- | -------------------------------------------------------------------------- | --------- |
| `--perspective`            | `process` / `network` / `authentication` / `security`                      | `process` |
| `--chapter`                | DSL の章の ID（流れをまたいで一意）                                        | 最初の章  |
| `--detail`                 | `simple` / `full` / `source`（アプリの処理）                               | `simple`  |
| `--allow-free`             | `true` / `false`（HTML の自由操作を表示するか）                            | `false`   |
| `--include-private-source` | `true` / `false`（非公開のコードとの対応と `code` をすべて含めるか）       | `false`   |
| `--include-code`           | `true` / `false`（公開と書いていない部品の `code` を含めるか）             | `false`   |
| `--exclude-code-info`      | `true` / `false`（公開と書いたものも含め、コードの情報をすべて除くか）     | `false`   |
| `--single-points`          | `true` / `false`（ネットワークの観点で止まる部品の印と点検の範囲を出すか） | `false`   |
| `--attack`                 | `true` / `false`（セキュリティの観点で乗っ取りの届き方の印と表を出すか）   | `false`   |

点検だけを行う `inspect` と、印の詳しい意味は [止まる部品・障害の筋書き・点検の範囲](2d-inspection.md) を参照してください。

`--include-private-source` と `--include-code` は `--style` を指定しない `html` でも、`--exclude-code-info` は `html`・`svg`・`png`・`pdf` のすべてで使えます。残す指定と `--exclude-code-info true` は一緒に使えません。対応か `code` を書いた図では、書き出す前に、除いたものと含まれる情報を標準エラー出力に示します。`--detail source` の SVG には、その章・観点の対応を文字の一覧で付けます。詳細は [DSL 仕様](dsl.md#手順とアプリの処理の対応) にあります。

新しい見た目の CLI SVG（`svg --style agreement`）には Playwright と Chromium が必要です。通常の配布、`--omit=dev` でのインストール、現在の Docker 実行イメージでは使えません。
代わりに画面のメニューから SVG を書き出してください。開発環境では開発依存を導入し、`mise run browser:install` で Chromium を用意できます。共有 HTML 自体の閲覧には不要です。
ソースから CLI を使う場合も、描画を変更した後は `mise run build` で共有用のテンプレートを更新してください。
開発サーバーの共有用テンプレートは起動時に作るため、描画・配色を変更した後はサーバーを再起動してください。
合意用の保存モデルには図全体の題名がないため、画面の共有物は「合意用の設計」を見出しにします。CLI は入力 DSL の題名を使います。

## 単体で試す

```sh
mise run build
mise run agreement:preview
```

`artifacts/agreement/entry.html` は用途の入口から操作できる単一 HTML です。
`artifacts/agreement/editor.html` は設計画面、`artifacts/agreement/order.html` は架空サンプルの共有画面です。
既存画面と AWS も入口の HTML に同梱し、インターネット接続なしで開けます。

AWS 構成図はサブネット・AZ・部品を持つ別モデルで、合意用の 4 観点・章を持ちません。
この段階では異なるモデルを仮変換して意味を失わせないよう、共有 HTML と新しい SVG は合意用に限定します。
AWS の既存の保存・読み込みは維持しています。
