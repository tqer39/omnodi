# 詳細：設定値と AWS のアイコン

詳しさの「詳細」は、エンジニアが設定値まで合意するための表示である。部品の中に部品の設定値、線のそばに手順の設定値をすべて出す。
AWS サービスのアイコンは「詳細」だけでなく、どの詳しさでも出る。使うサービスが決まっている部品には、設定値がなくても `icon` を書く。
設定値は既存の `fact` に書き、アイコンは部品の `icon` に書く。新しい宣言は使わない。

次は「架空の予約受付。Lambda は Node.js 24 で、タイムアウトは 10 秒。メモリは 1024 MB を提案中。DynamoDB への書き込み権限は仮」という要望の抜粋である。

```text
diagram "架空の予約受付" {
  agreement {
    component visitor "利用者" role="利用者"
    component handler "予約の処理" role="アプリ" product="AWS Lambda" icon=aws.lambda {
      fact runtime state=confirmed value="Node.js 24"
      fact timeout state=confirmed value="10 秒"
      fact memory state=tentative value="1024 MB"
      fact iamPermission state=tentative value="dynamodb:PutItem"
    }
    component store "予約データ" role="データベース" product="Amazon DynamoDB" icon=aws.dynamodb
    component mail "通知" role="外部のメール送信"
    flow reserve "予約する" {
      chapter submit "予約を受け付ける" components=[visitor, handler, store, mail] {
        step send visitor -> handler perspective=process action="予約を送る" description="利用者が予約の内容を HTTPS で送ります。失敗時の応答は未定です。" simpleDescription="利用者が予約を申し込みます。" intent=allow {
          fact protocol state=confirmed value="HTTPS"
          fact port state=confirmed value=443
        }
        step save handler -> store perspective=process action="記録する" description="Lambda が実行ロールで DynamoDB に予約を書き込みます。書き込めない場合の応答は未定です。" simpleDescription="予約の内容を保存します。" intent=allow {
          fact iamPermission state=tentative value="dynamodb:PutItem"
        }
        step notify handler -> mail perspective=process action="確認を送る" description="Lambda が外部のメール送信へ確認の依頼を送ります。送れない場合の扱いは未定です。" simpleDescription="利用者へ確認のメールを送ります。" intent=allow
      }
    }
  }
}
```

## 書き方の決まり

- `icon` は、製品を決めて `product="..."` を書いた部品にだけ付ける。候補の製品や未定の製品には付けない（`agreement.icon` で拒否される）。名前や製品名から推測せず、要望や資料に製品があるときだけ書く。
- アイコン名は `docs/dsl.md` の一覧にある AWS の 26 種だけ。AWS 以外の部品（外部のメール送信、SaaS など）には書かない。
- 設定値の名前は自由だが、`instanceType`、`memory`、`timeout`、`runtime`、`iamPermission` と既存の `port`、`cidr`、`protocol` などを優先して使う。画面で日本語の項目名になる。
- 要望や資料にない値は作らない。決まっていない値は `state=undecided`、提案中の値は `state=tentative` にする。仮の権限は「許可が必要（仮）」と表示され、許可済みには見えない。
- 実在のアカウント ID、ARN、ドメイン、IP アドレス、秘密情報を値に書かない。共有する図では架空の値か、範囲の説明に置き換える。

## 書き出しと確認

```sh
node dist/cli.js html /path/to/design.infra --style agreement --detail parameters --out /path/to/shared.html
```

開いた画面で「詳細」を選び、アイコンが AWS の部品だけに出ること、設定値が部品と線のそばにあること、仮の値に「（仮）」が付くことを確かめる。
入りきらない値は「…」や「ほか N 件」になり、全文は図の下に残る。「くわしく」に戻すと設定値は消え、部品は元の位置に戻る。アイコンは「やさしく」「くわしく」でも残る。
