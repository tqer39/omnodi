# 合意用 DSL の作り方

次は「架空の受付サービス。利用者が受付 API に依頼し、API が記録する。ネットワークは API から保存先へ、認証は利用者から API へ、利用者から保存先への直接接続は止める」という要望の最小例である。
製品・CIDR・ポート・細かな権限の値は要望にないため作らない。確認できない方式は `undecided`、提案した区画は `tentative` にする。

```text
diagram "架空の受付サービス" {
  agreement {
    component user "利用者" role="利用者"
    component api "受付" role="依頼を受ける窓口" {
      fact zone state=tentative value="アプリ区画"
      fact cidr state=undecided
    }
    component store "受付記録" role="保存先"
    flow request "依頼を受け付ける" {
      chapter receive "受付" components=[user, api, store] {
        step submit user -> api perspective=process action="依頼する" description="利用者から受付へ依頼を送る設計で、通信方式・受信を確認する方法・失敗時の応答は未定です。" simpleDescription="利用者が受付に依頼します。" intent=allow
        step save api -> store perspective=process action="記録する" description="受付から受付記録へ依頼内容を書き込む設計で、保存方式・確認方法・失敗時の応答は未定です。" simpleDescription="受付が受付内容を保存します。" intent=allow
        step connect api -> store perspective=network action="保存先へ接続する" description="受付から受付記録へ接続する設計で、通信方式・ポート・接続を確かめる方法・接続できない場合の応答は未定です。" simpleDescription="受付から受付記録へ接続する設計です。" intent=allow {
          fact protocol state=undecided
          fact port state=undecided
          fact permission state=tentative value="許可が必要（仮）"
        }
        step identify user -> api perspective=authentication action="本人を確認する" description="利用者と受付の間で本人確認を行う設計で、確認方式と失敗時の応答は未定です。" simpleDescription="受付が利用者の本人確認を行う設計です。" intent=allow {
          fact authMethod state=undecided
        }
        step deny user -> store perspective=security action="直接接続を止める" description="利用者から受付記録への直接接続を止める設計で、遮断方式と遮断の確認方法、利用者へ返す応答は未定です。" simpleDescription="利用者から保存先への直接接続を止める設計です。" intent=block
      }
    }
  }
}
```

修正例: 「受付結果を利用者に返す」なら、`receive` の処理ステップ `save` の次に以下を追加する。

```text
        step reply api -> user perspective=process action="結果を返す" description="受付から利用者へ受付結果を返す設計で、通信方式と応答の確認方法、返せない場合の対応は未定です。" simpleDescription="受付が利用者に受付結果を返します。" intent=allow
```

## 構文上の注意

新しい図では、全手順に 2 つの文を必ず書く。「やさしく」の `simpleDescription` は非エンジニア向け、「くわしく」の `description` はエンジニア向けとする。後者には通信相手、方式、確かめる内容、失敗時の応答を書く。資料にない項目は未定と書き、方式や値を作らない。

同じ手順の架空例:

| 読み手           | 文                                                                                                       |
| ---------------- | -------------------------------------------------------------------------------------------------------- |
| 非エンジニア向け | 利用者が受付へ資料を送り、不足があれば受付から知らせてもらいます。                                       |
| エンジニア向け   | 利用者から受付へ資料を送信し、受付が必須項目を確認して不足時は不足内容を返す設計で、通信方式は未定です。 |

「やさしく」の説明は、製品名や内部名を並べず、誰が何をして何が起きるかを書く。部品名と `action` も読み手が分かる役割・動作にする。架空の資料受付の例:

| 修正前                                           | 修正後                                                   |
| ------------------------------------------------ | -------------------------------------------------------- |
| 受付 API がオブジェクトストレージへ PUT します。 | 受付が資料を保管先へ送り、あとで取り出せるようにします。 |
| 認証基盤がトークンを検証します。                 | 受付が、利用者の本人確認が済んでいることを確かめます。   |

既存の図を修正するときは、`description` を残して `simpleDescription` を足せる。新しい図では初めから両方を書く。

```text
step save api -> store perspective=process action="記録する" description="受付から受付記録へ依頼内容を書き込む設計で、保存方式・確認方法・失敗時の応答は未定です。" simpleDescription="受付が依頼の内容を保管し、あとで確認できるようにします。" intent=allow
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

## 再生と説明の幅

ループと説明幅は画面の操作で切り替え、DSLには書きません。ループは既定でオフです。オンでは最後の手順を読む間を置き、選んだ経路を同じ章で繰り返します。成功・失敗の経路とも選択を保ち、未選択の判定では停止して結果を待ちます。結果を選んでから再生を再開できます。ループがオフの状態で手動で最初から再生し直すときは選択を消します。

広い画面では通常の一覧の幅を広げ、「最大幅で読む」で図とシーケンスの下に一覧を表示できます。現在の説明・番号・再生操作は残ります。400pxのように元から1列なら幅ボタンはありません。切り替え後も位置と選択経路を保ち、マウス・キーボードの確認表示を同じように操作できます。
