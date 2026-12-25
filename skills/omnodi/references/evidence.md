# 既存構成と点検

## コード・Terraform・設計書から読む

入力の種類と参照したファイル・箇所を記録する。設計書は意図、コードは記述、plan/state JSON は取得時点の情報であり、現在の稼働状態を自動で確定しない。
秘密情報を含むファイルを丸ごと出力せず、必要な構造だけを読み取る。図の名前や `code`・ソース参照にも実在の環境情報を残さない。

Terraform の取り込みは、利用者が用意したローカル資料に対し、次を使う。CLI 自体は Terraform を実行しない。

```sh
node dist/cli.js import /path/to/sanitized-repository --root . --json /path/to/sanitized-plan.json --out /path/to/model.json --dsl /path/to/actual.infra
node dist/cli.js validate /path/to/actual.infra
node dist/cli.js html /path/to/model.json --out /path/to/actual.html
```

`--json` は利用者が事前に生成した `terraform show -json` の JSON。省略時は対応する HCL の静的解析を使う。入力を匿名化するか、出力モデル・DSL の source、属性、診断を含めて匿名化し直してから HTML を作る。
未解決項目と診断（標準エラーと、`--dsl` の先頭のコメント）を確認し、読み切れていない構成を「ない」と断定しない。取り込めない構成を黙って補完しない。詳細は利用中の checkout の `docs/terraform.md`（[公開版](https://github.com/tqer39/omnodi/blob/main/docs/terraform.md)）を参照する。

一般のソースコードや設計書はエージェントが読み、対応する DSL に整理する。任意の入力を完全に変換する CLI はない。
従来 DSL の構文と生成例は `docs/dsl.md` の「基本構文」「型付き接続」「診断と修正例」を必要なときだけ読む（[公開版](https://github.com/tqer39/omnodi/blob/main/docs/dsl.md)）。

- 名前だけで Public/Private を判断しない。provider alias だけで別アカウントにしない。
- 参照、`depends_on`、SG の許可、RAM 共有、Namespace の所属を通信成立や実効権限に置き換えない。通信の根拠がなければ、従来 DSL では `kind=dependency` にする。
- 不明な所属は従来 DSL の `unresolved` に残す。提案する部品・接続は別の合意用 `.infra` に書き、既存構成と混同させない。
- 参照・診断・未解決数も含めて図と一緒に説明する。取り込み済みの値を画面で編集した場合は設計値であり、Terraform やクラウドを変更したとは言わない。

## 手書きを残して取り込み直す

取り込んだ図に、表示名、説明、コードにない外部の相手や線を足すときは、取り込んだ `.infra` を直さない。取り込み直すと消えるので、別の手書きの `.infra` に書いて重ねる。

```sh
node dist/cli.js import /path/to/repository --json /path/to/plan.json --hand /path/to/hand.infra --out /path/to/model.json --dsl /path/to/merged.infra
```

```text
diagram "架空の予約サイト" {
  aws.ec2 worker "予約の処理" address="aws_instance.worker[0]"
  external.service partner "外部の決済"
  worker -> partner protocol=https label="決済を依頼する"
}
```

- 取り込んだ部品に重ねるときは、完全に同じ `address` と取り込んだ種別を書く。線の両端は手書きの ID で書く。足す部品には `address` を書かない。アドレスを推測で書かない。
- 直すのは手書きの `.infra` だけにする。`--dsl` と `--out` の結果は毎回作り直される。
- 手書きが勝つのは表示名だけ。`HAND_CONFLICT` は取り込んだ値を残したという知らせなので、手書きの値を図の事実として伝えない。
- `HAND_NOT_FOUND` を「コードから消えた」と言い換えない。`HAND_RENAMED` は名前が変わった可能性なので、依頼者に確かめてから手書きの `address` を直す。知らせがあっても終了コードは 0 なので、標準エラーを必ず読む。
- 重ねた JSON は `reconcile` に使えない。照合には `--hand` なしで取り込む。

書き方と今あるファイルの移し方は、利用中の checkout の `docs/terraform.md` の「手書きの図を重ねる」（[公開版](https://github.com/tqer39/omnodi/blob/main/docs/terraform.md#手書きの図を重ねる)）を参照する。

## 合意した図とコードの照合

合意用の図の部品がコードにあるかを調べるときは、部品の `code` に Terraform のアドレスを書き、取り込み結果と照合する。

```sh
node dist/cli.js import /path/to/repository --json /path/to/plan.json --out /path/to/model.json
node dist/cli.js reconcile /path/to/design.infra --code /path/to/model.json
```

- `code=["aws_instance.worker"]` は実体のすべて、`code=["module.network"]` は中身のすべてを指す。利用者や外部サービスは `code=[]` と書く。対応先が分からない部品には `code` を書かず、名前が似ているだけで結ばない。`code=[]` を、判断できない項目を減らすために使わない。
- `--code` は `import --out` の JSON だけを受け取る。`.infra` と Terraform の JSON は渡さない。
- 「違い」を「問題」や「誤り」と言い換えない。図とコードのどちらを直すかは、依頼者に確かめる。違いをなくすために、頼まれていない部品を図へ足したり、合意した内容を変えたりしない。
- 終了コード 0 でも「図とコードがすべて同じ」と伝えない。手順（通信・認証・権限）と、製品・区画などの文は照合していない。
- 「判断できない」は理由と一緒に伝え、「コードにない」と言い換えない。`.tf` だけの読み取りでは「ない」とは言えないので、必要なら plan の JSON を頼む。state との照合は、適用済みの記録との照合と伝える。
- plan の JSON は機密値を含み得る。中身を表示せず、成果物に残さない。公開リポジトリの CI ではログも公開される。

詳しくは利用中の checkout の `docs/2d-reconcile.md`（[公開版](https://github.com/tqer39/omnodi/blob/main/docs/2d-reconcile.md)）を参照する。

## セキュリティ・構成上の課題

AWS 構成図の画面 `/aws-board.html` には要件・推奨水準と図との差の点検がある。対象をその画面の対応モデルで開ける場合に使い、点検結果と例外理由を確認する。
ALB・RDS・ECS/EC2 の配置や単一 AZ、要件で勧めた境界数・AZ・復旧先・複製線、WAF・KMS・Secrets Manager・バックアップ経路等の図の事実が対象である。モードや回答によって点検範囲が異なる。
正本は利用中の checkout の `docs/2d-aws-board.md` と `docs/2d-aws-levels.md`（[AWS 構成図](https://github.com/tqer39/omnodi/blob/main/docs/2d-aws-board.md)、[点検の対応表](https://github.com/tqer39/omnodi/blob/main/docs/2d-aws-levels.md)）。

点検を実行していなければ「Omnodi の点検は未実行」とする。合意用図や従来画面のセキュリティ表示を、この AWS 点検の実行結果として報告しない。
汎用監査の CLI はないため、ほかの構成ではエージェントが資料を読んだ所見と明示し、根拠・想定される影響・修正案を分けて説明する。
実 IAM、暗号化設定、復旧手順、RTO/RPO 実績、データ所在の実設定、法令・業界基準、セキュリティ成熟度などは「図からは点検していない」とする。「安全」「準拠」「通信できる」と断定しない。
