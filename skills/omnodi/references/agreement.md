# 合意用 DSL の作り方

次は「架空の受付サービス。利用者が受付 API に依頼し、API が記録する。ネットワークは API から保存先へ、認証は利用者から API へ、利用者から保存先への直接接続は止める」という要望の最小例である。
製品・CIDR・ポート・細かな権限の値は要望にないため作らない。確認できない方式は `undecided`、提案した区画は `tentative` にする。

```text
diagram "架空の受付サービス" {
  agreement {
    component user "利用者" role="利用者"
    component api "受付 API" role="API" {
      fact zone state=tentative value="アプリ区画"
      fact cidr state=undecided
    }
    component store "受付記録" role="保存先"
    flow request "依頼を受け付ける" {
      chapter receive "受付" components=[user, api, store] {
        step submit user -> api perspective=process action="依頼する" description="利用者が受付 API に依頼します。" intent=allow
        step save api -> store perspective=process action="記録する" description="API が受付内容を保存します。" intent=allow
        step connect api -> store perspective=network action="保存先へ接続する" description="API から保存先へ接続する設計です。" intent=allow {
          fact protocol state=undecided
          fact port state=undecided
          fact permission state=tentative value="許可が必要（仮）"
        }
        step identify user -> api perspective=authentication action="本人を確認する" description="API が利用者の本人確認を行う設計です。" intent=allow {
          fact authMethod state=undecided
        }
        step deny user -> store perspective=security action="直接接続を止める" description="利用者から保存先への直接接続を止める設計です。" intent=block
      }
    }
  }
}
```

修正例: 「受付結果を利用者に返す」なら、`receive` の処理ステップ `save` の次に以下を追加する。

```text
        step reply api -> user perspective=process action="結果を返す" description="API が利用者に受付結果を返します。" intent=allow
```

## 構文上の注意

「やさしく」の説明は、製品名や内部名を並べず、誰が何をして何が起きるかを書く。部品名と `action` も読み手が分かる役割・動作にする。架空の資料受付の例:

| 修正前                                           | 修正後                                                   |
| ------------------------------------------------ | -------------------------------------------------------- |
| 受付 API がオブジェクトストレージへ PUT します。 | 受付が資料を保管先へ送り、あとで取り出せるようにします。 |
| 認証基盤がトークンを検証します。                 | 受付が、利用者の本人確認が済んでいることを確かめます。   |

詳しい文も必要なら、既存の `description` を残して任意の `simpleDescription` を足す。

```text
step save api -> store perspective=process action="記録する" description="受付が保存先へ書き込みを要求します。" simpleDescription="受付が依頼の内容を保管し、あとで確認できるようにします。" intent=allow
```

「やさしく」は `simpleDescription`、「くわしく」は `description` を表示する。`simpleDescription` を書かない既存ファイルは両方で従来の文を使う。空の文は指定できない。自動の言い換えは行わない。この属性も分岐と同様にリリース前の機能なので、対応する checkout でビルドした CLI を使う。旧 CLI は未知の属性として拒否する。

- `diagram` に `agreement` は 1 つ。ID は合意用データ全体で一意にし、章・流れ・部品・ステップにも別の ID を使う。
- `component` は表示名と `role` が必須。決定した製品だけを `product="製品名"` にする。候補は `fact product state=tentative value="候補名"`。任意の `code=["架空の参照先"]` は文字列の参照で、コードへの照合やアクセスは行わない。
- `flow` に章を入れ、章の `components` に重複のない部品 ID を列挙する。各ステップの両端もその章に含める。
- `step` に `perspective`、`action`、`description`、`intent=allow` または `intent=block` を指定する。通す・止める設計意図であり、実環境の許可や拒否を保証しない。
- ステップは観点で絞った記述順に再生する。前の受け手と次の送り手が異なってもよく、同じ送り手から複数の受け手への処理や戻りも書ける。結果を選ぶ再生は [分岐の例](branch.md) の属性を明示する。並列実行や条件式の評価は行わない。
- 1 枚（章 × 観点）は 12 部品まで。その観点のステップ両端と、章のどのステップにも出ない共通部品を重複なしで数える。ステップがない観点は数えない。超えたら章に分け、共通部品は同じ ID を参照する。
- `fact` は情報ごとに `confirmed`（確定した設計情報）・`tentative`（仮）・`undecided`（未定）を付ける。前二者は `value` が必須、`undecided` は `value` を付けない。宣言は改行または `;` で区切る。
- 仮の情報を確定に変えず、仮の許可・権限は「許可が必要（仮）」とする。`confirmed` も実環境の検証済みという意味ではない。

## エラーを読んで修正する

`validate` のエラーに含まれる行・列とコードを手掛かりに、対象宣言と参照を確認する。
例えばステップの受け手を未宣言の `missing` にすると `agreement.step.reference` になる。意図した `store` に直すか、要件上必要な部品を宣言して章にも追加する。
診断を隠すためにステップを削除したり、不明な値を捏造したりせず、修正後に再度 `validate` する。
