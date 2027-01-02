# 構成図の書き方

SKILL.md の手順 2 で、`architecture` の図の見た目を整えるときに読む。

次は架空の注文処理の例である。

```text
diagram "架空の注文処理" {
  external.user user "利用者"
  external.node order "注文の受付" display=list items=["長い項目も、箱の幅で折り返して出る", "前半\n後半"] description="詳細の欄だけに出る"
  external.node stock "在庫の確認" stereotype="処理"
  external.node ship "発送"
  user -> order kind=flow
  order -> stock kind=flow label=""
  stock -> ship kind=flow label="在庫あり"
  overlay checked "確かめた区間" members=[order, stock]
  note memo "前提" anchor=ship description="架空の注記"
  view tall label="縦に並べる" level=resource direction=DOWN
}
```

| したいこと                 | 書き方                                                                                                                                                                                                          |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 箱の中に文を出す           | `display=list items=[...]`。長い項目は折り返す。改行したい所は `\n`。部品の `description` は箱に出ず、詳細の欄だけに出る                                                                                        |
| 線の名前を出さない         | `label=""`。`label` を省くと、種類の名前（`kind=flow` なら「業務フロー」）が出る                                                                                                                                |
| 一部の範囲を目立たせる     | `overlay ID "名札" members=[ID, ...]` で部品や群を破線で囲み、名札を付ける。HTML では「表示オプション」の「追加の囲み」で出す。引き出し線の注記は `note ID "題" anchor=ID description="..."`                    |
| 箱の上の小さい文字を変える | `stereotype="..."` で `«...»` に置き換わる。消すことはできない（空の値は検証の誤りになる）                                                                                                                      |
| 並べる向きを変える         | `view ID level=resource direction=RIGHT` か `DOWN`。SVG・PNG・PDF では、書き出しに `--view ID` を付けたときだけ効く。HTML は `--view` を付けても変わらないので、画面の「表示オプション」→「保存した表示」で選ぶ |
| 位置を決める               | 部品に `x=数 y=数 fixed=true`。自動配置は宣言の順を守らないので、順番を見せたいときはこれで決める                                                                                                               |

- 範囲を目立たせるために `trustZone` や `change=modify` を使わない。`trustZone` は「信頼ゾーン」、`change=modify` は「変更予定」という意味で図に出る。
