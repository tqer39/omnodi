# Omnodi DSL 仕様 v1

DSL は宣言的な構成図です。構文と参照の検証は、実際のクラウド構成の妥当性を保証しません。
設計案を記述でき、HTML、JavaScript、ループ、条件分岐は実行しません。

## 基本構文

```text
diagram "Web アプリケーション" version=1 {
  account prod "本番" {
    vpc main region="ap-northeast-1" {
      subnet public_a public az="ap-northeast-1a"
      subnet private_a private az="ap-northeast-1a"
      aws.alb web "ロードバランサー" subnets=[public_a]
      aws.ecs api "API" subnets=[private_a]
      sg application members=[web, api]
      sg monitoring members=[api]
    }
  }
  github.actions pipeline "CI/CD"
  web -> api kind=traffic protocol=http port=8080
  pipeline -> api kind=deploy
  view overview level=overview
  view service level=service
  view network level=subnet
  view security level=resource overlay=sg direction=RIGHT
}
```

図は `diagram "タイトル" version=1 { ... }` で囲みます。`version` を省略すると `1` です。
各宣言は改行または `;` で区切ります。`#` と `//` から行末まではコメントです。
配列内では改行も使用できます。

リソース宣言は `種別 ID "表示名" 属性名=値 ...` です。表示名を省略すると ID を表示します。
ID は図全体で一意です。入れ子でも同じ名前を再利用できません。前方参照は使用できます。
ID と種別は英字または `_` で始まり、後続に英数字、`_`、`.`、`:`、`-` を使用できます。
ID は表示名や座標から独立しています。`view` ID も同じ名前空間に含まれます。

属性値は二重引用符で囲んだ文字列、有限数、`true` / `false`、文字列の配列です。
単純な ID 形式の文字列は引用符を省略できます。
引用符、改行、バックスラッシュなどのエスケープは JSON の文字列規則に従います。
配列は `[id_a, id_b]` または `["タグ 1", "タグ 2"]` と書きます。
未知の属性や重複属性はエラーです。

## 合意用の図

[承認済み 2D 仕様](2d-spec.md) のデータは、`diagram` 直下の任意の `agreement { ... }` に保存します。
1 つの図に 1 ブロックまでです。従来のリソース・接続・ビューとは独立した名前空間とし、併記もできます。
既存ファイルと既存の `route` / `step` の連続制約は変わりません。
従来の未知の種別 `agreement ID` も引き続きリソースとして解釈します。

```text
diagram "注文の設計" {
  agreement {
    component user "利用者" role="利用者"
    component api "注文 API" role="API" code=["module.orders.example_service.api"] {
      fact zone state=tentative value="アプリ区画"
      fact cidr state=undecided
    }
    component db "注文データ" role="データベース"
    component files "注文書" role="ファイル保存"
    flow order "注文する" {
      chapter submit "受付" components=[user, api, db, files] {
        step request user -> api perspective=process action="注文する" description="利用者が注文を送ります。" intent=allow
        step record api -> db perspective=process action="記録する" description="API が注文を記録します。" intent=allow
        step save api -> files perspective=process action="保存する" description="API が注文書を保存します。" intent=allow
        step reply api -> user perspective=process action="結果を返す" description="API が受付を知らせます。" intent=allow
        step deny user -> db perspective=security action="直接接続を止める" description="利用者からデータへの直接接続を止める設計です。" intent=block
      }
    }
  }
}
```

### 部品・流れ・章・ステップ

| 宣言                                               | 必須の内容                                                           | 任意の内容                                                                                                 |
| -------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `component ID "表示名"`                            | `role="役割"`                                                        | `product="製品名"`、`icon=アイコン名`、`code=["コードの参照先"]`、`source=code のリポジトリ`、情報ブロック |
| `flow ID "表示名" { ... }`                         | 1 つ以上の `chapter`                                                 | なし                                                                                                       |
| `chapter ID "表示名" components=[ID, ...] { ... }` | 1 つ以上の部品、1 つ以上の `step`                                    | なし                                                                                                       |
| `step ID 送り手 -> 受け手`                         | `perspective`、`action="動作"`、`description="1 文の説明"`、`intent` | 情報ブロック                                                                                               |

ID は従来と同じ形式で、合意用データ全体で一意です。情報名は部品またはステップ内で一意です。
表示名・役割・製品・動作・説明には空でない文字列を指定します。説明は人が 1 文で書き、句読点による文数の機械判定はしません。
製品を未指定にすれば役割だけで設計できます。`code` は Terraform のアドレスなどの文字列配列です。画面と `validate` は保持するだけで、コード生成やファイルの読み取りは行いません。[`reconcile`](2d-reconcile.md) を実行したときだけ、取り込み結果との照合に使います。空の `code=[]` は、コードの外の相手（利用者・外部サービス）を表します。`code` は[書き出しで既定では取り除きます](#非公開リポジトリと共有)。
`product` は決定した製品です。候補の製品は `fact product state=tentative value="候補名"` に保存し、`product` は省略します。

ループと説明幅は画面の操作です。DSLに `loop` や幅の属性は書きません。ループは既定でオフで、オンでは選択済みの経路を同じ章で繰り返し、未選択の判定で止まります。説明を最大幅にしても再生位置や経路を変えません。

`flow.chapters` と `chapter.steps` の配列順が記述順です。観点を選んだ再生順は、ステップをその観点で絞った記述順になります。
前の受け手と次の送り手を一致させる制約はありません。同じ送り手から別の受け手へ続けて送る処理、戻り、同じ端点間の繰り返しも書けます。
通常は記述順の再生です。次の属性を明示した場合だけ、利用者が結果を選ぶ条件分岐になります。条件式の実行や並列実行は行いません。

### 読み手に合わせた説明

「やさしく」は非エンジニア向けの `simpleDescription`、「くわしく」はエンジニア向けの `description` です。新しい図を公式スキルで作る場合は両方を書きます。非エンジニア向けには誰が何をして何が起きるか、エンジニア向けには通信相手・方式・確かめる内容・失敗時の応答を書き、不明な項目は未定とします。既存の `description` だけの図は今までどおり両方で同じ文を表示します。

合意用の `step` に任意の `simpleDescription="平易な説明"` を指定できます。「やさしく」ではこの文を、「くわしく」では必須の `description` を表示します。`simpleDescription` の省略時は両方で従来どおり `description` を使います。`description` は常に必須で、省略・空文字は検証エラーです。`simpleDescription` も指定する場合は空にできません。説明欄・処理の一覧・地図の読み上げに同じ選択を適用します。

```text
step save desk -> archive perspective=process action="資料を保管する" description="受付が保存先への書き込みを要求します。" simpleDescription="受付が資料を保管先へ送り、あとで取り出せるようにします。" intent=allow
```

自動の言い換えは行いません。製品名・内部名を説明の代わりにせず、誰が何をして何が起きるかを書きます。`action` と部品の表示名も役割で書いてください。この属性は 0.4.0 で加わりました。0.3.0 以前の CLI は未知の属性として拒否します。

### 再生途中の判定と経路

`step` に以下の任意属性を指定できます。完全な架空例は [agreement-branch.infra](../examples/agreement-branch.infra)、生成手順は [公式スキルの参照例](../skills/omnodi/references/branch.md) にあります。

| 属性                                        | 意味                                                                                                          |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `decision="条件" outcomes=["成功", "失敗"]` | このステップで再生を止め、条件と結果の選択肢を表示する。空でない条件と、重複のない 2 個以上の結果が必要。     |
| `branch=判定ID outcome="成功"`              | 同じ章・観点で先に書いた判定の、この結果が選ばれたときだけ再生する。すべての結果に 1 個以上のステップが必要。 |
| `terminal=true`                             | この応答で経路を終了する。次のステップや章へ自動で進まない。判定との同時指定は不可。                          |

共通手順は `branch` を付けず一度だけ書きます。判定の後も記述順を保ち、選ばれなかった経路を飛ばします。経路内に別の判定を置くと入れ子になり、その先は内側の判定 ID を参照します。失敗の最後の応答には `terminal=true` を明示します。終了属性がなければ、後続の共通手順・次の章へ進めます。同じ章・観点で、共通の終了やすべての結果の終了より後にある手順は到達不能として拒否します。選ばれなかった経路の終了は、選んだ兄弟経路や別の観点を止めません。

合意用画面と共有 HTML では判定で自動再生が止まり、結果を選ぶとその経路の最初の処理に進みます。続けて「再生」を押すと選んだ経路を自動再生します。「直前の分岐に戻る」はその地点以降の選択を消します。選択は章・観点ごとに保持し、章をまたいで戻ったときも復元します。地図の配置と元のステップ番号は保ち、進捗は選択した経路内の件数です。説明・現在の矢印・シーケンス図を同期し、シーケンスは横に主体、縦に再生済みの処理を並べます。狭い画面ではシーケンス部分だけ横スクロールできます。

構文・JSON ともに検証し、不正な判定は `agreement.decision`、参照や結果の誤りは `agreement.branch`、経路がない結果は `agreement.decision.empty`、終了属性の型は `agreement.terminal`、共通の終了後にある到達不能な分岐は `agreement.branch.unreachable`、すべての経路の終了後などにある手順は `agreement.step.unreachable` で診断します。保存 JSON と DSL の再出力は属性を保持します。`validate` は正常 0・異常 1 のままです。`html --style agreement` は操作可能な分岐を同梱し、`svg --style agreement` は全経路の静的な地図を出力します。SVG には判定条件・結果ごとの手順番号・終了応答を示す可視の凡例を付けます。再生・選択・シーケンスの操作はできません。指定なしの既存出力は従来の構成探索用です。

この機能は 0.4.0 で加わりました。0.3.0 以前の CLI は `decision` などを `attribute.unknown` として拒否し、終了 1 になります。0.4.0 より前の checkout は版番号だけでは対応を区別できないため、[スキルの CLI 確認手順](../skills/omnodi/references/cli.md#版が古いとき) に従って checkout とサンプルの検証結果を確認してください。

章の `components` は重複のない宣言済み部品 ID の配列で、ステップの両端はその章の部品に含めます。
1 枚の図は「章 × 観点」です。その観点のステップの両端に出る部品を重複なしで数え、12 部品までとします。
章の `components` に含まれ、どのステップにも出ない部品は、すべての観点に出る共通部品として各図の数に加えます。
ステップがない観点は図を作らず、上限を検証しません。上限を超えた診断には章 ID と観点を示します。
複数の章で同じ部品を参照でき、実体は複製しません。章の `components` 全体や流れ全体の部品数には上限を設けません。
空の設計は `agreement {}` として保持できます。

| `perspective`    | 観点         |
| ---------------- | ------------ |
| `process`        | 処理の流れ   |
| `network`        | ネットワーク |
| `authentication` | 認証         |
| `security`       | セキュリティ |

`intent=allow` は通す設計、`intent=block` は止める設計です。どちらも設計上の意図を表し、許可済み・通信成立・実効権限を断定しません。
本人確認とシステム自身の権限は別のステップで記述します。
4 観点を持つサンプルは [架空の注文アプリ](../examples/agreement-order.infra) を参照してください。

### 情報ごとの仮・確定・未定

部品またはステップの後に `{ fact 情報名 state=状態 value=値 ... }` を付けられます。
`fact` 自体も改行または `;` で区切ります。状態を省略したり、部品全体の状態で置き換えたりしません。

| `state`     | 意味                   | `value`  |
| ----------- | ---------------------- | -------- |
| `tentative` | 仮。確定として扱わない | 必須     |
| `confirmed` | 確定した設計情報       | 必須     |
| `undecided` | 未定                   | 指定不可 |

値は通常の属性と同じ文字列・有限数・boolean・文字列配列です。情報名は ID 形式で自由に指定できます。
共通の情報名として、部品の `zone`（区画）、`zoneReason`（区画を分ける理由）、`redundancy`（冗長化）、`cidr` を使用します。
ステップには `protocol`、`port`、`authMethod`、`tokenType`、`permission`、`permissionScope`、`encryption` を使用します。
これらの値から許可を自動判定しません。合意用画面の配置は、次の明示された情報だけを使います。

#### 1 台あれば動く部品の組

同じ役割の部品を並べて「どれか 1 台あれば動く」と示すときは、新しい構文を使わず、部品の `redundancy` に書きます。

```text
component apiA "予約 API A" role="API" {
  fact redundancy state=confirmed value="2 台のうち 1 台あれば動く"
}
component apiB "予約 API B" role="API" {
  fact redundancy state=confirmed value="2 台のうち 1 台あれば動く"
}
```

次をすべて満たす部品を 1 つの組とみなし、「やさしく」では 1 つの箱にまとめます。「くわしく」「詳細」「アプリの処理」では 1 台ずつ示します。

- `redundancy` の値が「1 台あれば動く」「1 台あれば続く」のどちらかで終わる。前に「2 台のうち」「2 台中」「どちらか」「どれか」「いずれか」を付けられます。台数を書いたら、図の台数と同じにします。台数を書かなければ、同じ名前で「1 台あれば動く」と書いた部品の全員が、次の条件を満たして章にそろうときだけまとめます。
- 表示名は末尾の番号（英字 1 文字か 2 桁までの数字）だけが違う。例：「予約 API A」と「予約 API B」、「予約 API（1）」と「予約 API（2）」。「API 1.1」「API 1-1」のような版や枝番の末尾は、番号とみなしません。
- 役割・製品・アイコンと、`fact` の名前・状態・値がすべて同じ。
- 章のどの観点でも、つながる相手・向き・動作・許可と停止・`fact`・分岐が同じ。組の中どうしの手順、自分への手順、組の部品から始まる判定はない。

「二系統」「複数にする」のように、同時に動くのか切り替えるのかが読み取れない値ではまとめません。「切り替える」「待機」「予備」「フェイルオーバー」などを含む値も、どちらが主かで意味が変わるのでまとめません。
仮の値でまとめた箱には「（仮）」を残します。

組を縦に並べると、図が横に広がる、処理の流れ・認証の斜めの線が直角になる、区画の中の線が枠の外へ出る、のどれかになる場合は、組がないときと同じ配置を使います。その配置で組の部品が離れていれば、「やさしく」でも 1 台ずつ示し、図の下に理由を書きます。

限界：手順の並び順は比べません。片方の部品だけ、受け取る前に送る順で手順を書いても、つながりが同じなら組とみなします。

### 手順とアプリの処理の対応

手順が、アプリのどの API・関数・判定に当たるかを任意で書けます。`agreement` 直下の `source` に読んだリポジトリとコミットを、`step` のブロックの `trace` に対応を書きます。完全な架空例は [agreement-source.infra](../examples/agreement-source.infra) です。

```text
source site repository="https://git.example.com/sample/member-site" commit="0123456789abcdef0123456789abcdef01234567" visibility=public

step verify visitor -> web perspective=process action="戻り先で確かめる" description="会員サイトが確認用の値と期限を確かめます。" intent=allow decision="確認用の値と期限が正しいか" outcomes=["正しい", "正しくない"] {
  trace source=site state=confirmed endpoint="GET /callback" {
    call callback file="src/auth/callback.ts" lines=[8, 40] description="Cookie の値と期限を順に確かめる"
    check state file="src/auth/callback.ts" lines=[14, 17] description="確認用の値が一致しない" outcome="正しくない" response="400 invalid state"
    result description="両方を通ると会員の取得へ進む" outcome="正しい"
  }
}
```

これは各宣言の抜粋です。`source` は `component` と同じ場所に書きます。

| 宣言         | 必須                               | 任意                                                                                 |
| ------------ | ---------------------------------- | ------------------------------------------------------------------------------------ |
| `source ID`  | `repository`、`commit`             | `visibility=public` または `private`                                                 |
| `trace`      | `state`。コードなし以外は `source` | `endpoint`。推測・コードなしでは `reason` が必須                                     |
| `call 名前`  | `file`、`lines`、`description`     | `digest`、`function`、`state`、`reason`                                              |
| `check 名前` | `file`、`lines`、`description`     | `outcome`（判定の結果）、`response`（応答）、`digest`、`function`、`state`、`reason` |
| `result`     | `description`                      | `outcome`、`state`、`reason`                                                         |

- `repository` は `https` の URL だけです。利用者名・パスワード・`?` 以降・`#` 以降を含む URL は拒否します。`commit` は省略しない 40 桁または 64 桁で、二重引用符で囲みます。
- `file` はリポジトリのルートからの相対パス、`lines` は `[開始行, 終了行]` です。絶対パス・`..`・`\` は拒否します。
- `source` の ID は合意用データ全体で、`call` と `check` の名前は同じ `trace` の中で一意です。同じ関数を 2 度呼ぶ場合や、名前に使えない記号を含む関数は、別の名前を付けて `function="Cart.total?"` のように本来の名前を書きます。
- `call` は書いた順が処理の順番です。`outcome` は同じ `step` の `outcomes` のいずれかと一致させます。条件式の評価やコードの実行はしません。
- 1 つの `step` に書ける `trace` は 1 つです。
- `digest` は読んだ範囲の内容から計算した値です。省略しても図と書き出しは変わりません。[ローカルの clone との照合](#ローカルの-clone-との照合)で使います。

| `state`       | 画面の表示   | 使うとき                                                                          |
| ------------- | ------------ | --------------------------------------------------------------------------------- |
| `confirmed`   | コードで確認 | 固定したコミットで該当箇所を読んだ。`call` または `check` が 1 つ以上必要         |
| `tentative`   | 推測         | 設定や動的な呼び出しなどで言い切れない。`reason` が必要                           |
| `unavailable` | コードなし   | 外部サービスの内部など、読めるコードがない。`reason` が必要で、関数や行は書けない |

「コードで確認」は、そのコミットを読んだ対応という意味です。実行結果・到達・全分岐の網羅は示しません。1 つの手順に確認と推測が混じる場合は、`call`・`check`・`result` のすべてに `state` を書きます。手順全体は弱い側の「推測」で表示します。`trace` を書かない手順は「対応の記載なし」で、コードなしとは区別します。

画面では `trace` がある章だけ「アプリの処理」を選べます。初期表示は「やさしく」のままです。地図・説明・シーケンス図・分岐・ループと同じ手順を表示し、説明には「くわしく」の文を使います。対応がない章では「くわしく」に切り替え、対応がある章へ戻ると復元します。ファイル名のリンクは固定したコミットの該当行を GitHub の URL 形式で開きます。押すまで外部には接続しません。

診断は `agreement.source.*` と `agreement.trace.*` です。対象の手順の ID と、宣言の行・列を示します。構文と参照の検証であり、ファイルの実在や説明の正しさは確かめません。

#### ローカルの clone との照合

`trace` に書いた行が、読んだときから変わっていないかを手元の clone で調べます。`--clone` に指定した clone だけを読み、複数の `source` には `--clone` を繰り返します。

```sh
node dist/cli.js trace-check design.infra --clone site=../member-site
```

| 結果     | 意味                                                                                                                                                       | 終了コード |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| 一致     | 記録したコミットが clone の HEAD と同じで、ファイルと行があり、内容が `digest` と同じ                                                                      | 0          |
| 未再確認 | 上のどれかを満たさない、`digest` がない、読まないファイル、ほかの `source` の `--clone` はあるがその `source` にはない。理由を項目ごとに示す               | 2          |
| 照合不可 | 図か指定に誤りがある、`--clone` を 1 つも指定していない、clone を読めない（権限、データの破損、git の時間切れなどを含む）、照合する `call`・`check` がない | 1          |

- HEAD が進んだだけで範囲の内容が同じ場合も「未再確認」です。呼び出し元や設定など、範囲の外の変更は分からないためです。
- 一致は内容が同じという意味で、説明の正しさや実際の動作は示しません。図のファイルと `state` は変更せず、画面や HTML にも結果は出しません。
- `digest` がない項目には、記録したコミットの内容から計算した値を表示します。該当行を読み、説明と合うことを確かめてから `lines` の後に追記します。
- `digest` は、ファイルを LF の行に分け（改行の CRLF は LF にそろえ、単独の CR は内容として残す）、`lines` の範囲を LF でつないだバイト列（最後の改行は含めない）の SHA-256 です。`sha256:` と小文字の 16 進数 64 桁で書きます。

コミット済みの内容だけを git の保存データから読み、未コミットの変更は見ません。コードの実行、ネットワークへの接続、clone への書き込みはせず、clone の git 設定とフックも使いません。コードの本文は表示しません。

次のものは読みません。

- シンボリックリンク、submodule、5 MB を超えるファイル、テキストではないファイル。
- `.env`、鍵、`tfstate`、認証情報の設定など、名前から秘密情報を含み得ると分かるファイル。`sort.key.ts` のようにコードのファイルとして終わる名前は、途中の部分だけでは秘密情報として扱いません。名前での判定なので、すべての秘密情報を見分けるものではありません。
- `.git` がファイルの worktree・submodule、`git clone --shared` など別の場所のデータを参照する clone。元の clone のルートを指定します。reftable 形式にも対応していません。

コードが変わったときは、次の順で読み直します。

1. 記録したコミットと新しいコミットを clone に用意し、`trace-check` で「未再確認」の項目と理由を確かめます。
2. 内容が変わった項目だけでなく、その `source` のすべての対応を新しいコミットで読み直し、`lines` と説明を直します。`commit` は `source` 全体に効きます。
3. `commit` を更新し、読み直した項目の `digest` を消します。もう一度実行して表示された値を、該当行と見比べてから追記します。
4. clone の HEAD を新しい `commit` に合わせて実行し、すべて一致することを確かめます。言い切れなくなった対応は、理由を付けて `state=tentative` にします。

#### 非公開リポジトリと共有

`visibility=public` と書かない `source` は、省略した場合も非公開として扱います。`html` と `svg`、画面のダウンロードと印刷では、その対応・リポジトリ・コミットを書き出すデータから取り除きます。`source` を省いたコードなしの `trace` は、宣言した `source` がすべて公開のときだけ残します。

部品の `code` は、既定で取り除きます。残るのは、`code` が指すリポジトリを部品の `source` に書き、その `source` が `visibility=public` のときだけです。アプリは公開で Terraform は非公開、ということがあるため、公開の `source` があるだけでは残しません。空の `code=[]` は、コードの外の相手という意味だけなので残します。

```text
source infra repository="https://git.example.com/sample/shop-infra" commit="0123456789abcdef0123456789abcdef01234567" visibility=public
component api "注文 API" role="API" code=["aws_ecs_service.web"] source=infra
```

| CLI の指定                      | 書き出しに残すもの                                  |
| ------------------------------- | --------------------------------------------------- |
| なし                            | 公開と書いた対応と、公開の `source` を付けた `code` |
| `--include-code true`           | 上に加えて、すべての `code`                         |
| `--include-private-source true` | 非公開の対応も `code` も、すべて                    |
| `--exclude-code-info true`      | なし。公開と書いた対応と `code` も除く              |

画面のメニューの「非公開のコードとの対応も含める」は、`--include-private-source true` と同じです。設計を変えると画面の指定は解除されます。除いたものと、含まれるリポジトリ・ファイル・`code`、API・関数・文のある手順は、書き出す前に知らせます。知らせには部品名や手順の文を写さず、ID・属性名・行と列で示します。CLI の知らせは標準エラー出力で、`--format json` では `items` の `message` に入ります。
`source`・`trace`・`code` を持つ図の共有用の出力には、どの指定でも、合意用データの診断用の行・列とファイルの位置を入れません。`--style` を付けない `html` は図全体を書き出すため、診断と位置からファイルのパスを除きます。行・列は画面で使うため残ります。構成の `provenance` は、[`--exclude-code-info true`](terraform.md#構成図を共有する) を付けなければ残ります。

題名や手順の文に手で書いた名前は自動で消せません。取り除いた値と同じ語が残る場合は注意を表示しますが、言い換えた内容までは検出しません。Terraform のアドレスかファイル名（`.tf`・`.tfvars`・`.tfstate`・`.hcl`。絶対パスと URL の中も含む）に見える語は、`code` に書いていなくても、題名・部品・`fact`・手順・`trace` の文にあれば知らせます。語の形だけで判定し、迷う形は知らせます。`feature_flag.enabled` のように、`_` を含む語と名前を `.` でつないだだけの、アドレスではない語も知らせることがあります。`user_id.value`、`api_gateway.example.com` のようなホスト名、`config_file.yaml` のようなほかのファイル名は知らせません。ただし、`aws_` や `google_` など Terraform のプロバイダー名で始まる語は、ホスト名やファイル名の形でも知らせます。パスワードやトークン、URL の利用者名とパスワードなど、資格情報らしいものがあるときは、値を出さずに場所だけを知らせます。判定するのは、`password=`・`Pwd={…}`・`db_pass=` のような代入、`Authorization` の `Bearer`・`Basic`・`token`、`--password`・`-p`・`curl -u` の値、よく使われるサービスのトークンの接頭辞、秘密鍵の本体などです。大文字と小文字は区別しません。`var.db_password`・`process.env.API_TOKEN`・`${TOKEN}` のような参照と、`bcrypt`・`OIDC` のような方式の名前は除きます。参照の後ろに `|| "値"` や `${PW:-値}` のように直書きした値は知らせます。`var.env == "prod"` のような比較の相手や、方式の名前・`password is` の後ろの語は、説明の文とも読めるため、長さや文字の種類が秘密らしいとき（大文字・小文字・数字が混ざる 8 文字以上の語、16 文字以上の英数字の語など）だけ知らせます。

次の値は、普通の語と区別できないため知らせません（既知の限界）。

- 比較の相手や、方式の名前・`password is` の後ろに書いた、`changeme`・`hunter2`・`abc12345` のような、英単語か、短い文字と数字だけの値
- 比較の相手に書いた、大文字だけの語
- `env("DB_PASSWORD")`・`getSecret("prod/db")`・`config("db.password")` のように、値の置き場所の名前を受け取る関数の 1 つ目の引数に書いた、秘密らしい形ではない値
- `env("A") 値` のように、演算子なしで並べた、秘密らしい形ではない値
- `config("DB_PASSWORD", "SOME_TOKEN")` のように、関数の 2 つ目以降の引数に書いた、`PASSWORD`・`TOKEN` などで終わる、環境変数の形の値

知らせない場合も、値かもしれない語と同じ ID・属性名・ファイル名は、ほかの知らせの中で伏せます。`base64`・`sha256` のような方式の名前も、値として書いたものと見分けずに伏せます。そのため、`password = Buffer.from(var.b, "base64")` と書いた図では、警告は出ませんが、`base64.tf` のような関係のない名前も伏せます（既知の限界）。

`a-` を何千回も繰り返したような、長い共通の頭を持つ ID では、同じ語を探す時間が ID の長さの 2 乗に近い割合で増えます。

形で分かるものだけなので、知らせがなくても入っていないとは限りません。非公開のホスト名や関数名は判定しないので、書き出す前に自分で確かめてください。`.infra`・JSON・設計ファイルの保存と `preview` は再編集用で、すべての対応を含みます。共有には使わないでください。

### 詳細：設定値と AWS のアイコン

`icon` を書いた部品は、どの詳しさでも名前の上に AWS サービスのアイコンを出します。詳しさの 3 段階目「詳細」では、さらに部品の設定値（`fact`）をすべて部品の中に出します。線のそばにも、その手順の設定値をすべて出します。設定値は新しい宣言を作らず、既存の `fact` に書きます。完全な架空例は [agreement-parameters.infra](../examples/agreement-parameters.infra) です。

```text
component handler "予約の処理" role="アプリ" product="AWS Lambda" icon=aws.lambda {
  fact runtime state=confirmed value="Node.js 24"
  fact memory state=tentative value="1024 MB"
  fact timeout state=confirmed value="10 秒"
  fact iamPermission state=tentative value="dynamodb:PutItem"
}
step data handler -> store perspective=network action="データへ届ける" description="Lambda から DynamoDB へ届けます。" intent=allow {
  fact port state=confirmed value=443
  fact cidr state=undecided
}
```

- `icon` は製品を決めた部品（`product` を書いた部品）にだけ付けられます。候補の製品（`fact product state=tentative`）や製品未定の部品に付けると `agreement.icon` で拒否します。名前や製品名からアイコンを推測しません。
- 使えるアイコン名は、同梱した AWS 公式アイコンのうち次の 26 種です。AWS 以外の部品はアイコンなしで、今までどおり名前と役割・製品を出します。

  `aws.alb`、`aws.api-gateway`、`aws.beanstalk-environment`、`aws.cloudfront`、`aws.cloudwatch`、`aws.cognito`、`aws.direct-connect`、`aws.dynamodb`、`aws.ec2`、`aws.ecs`、`aws.eks`、`aws.elasticache`、`aws.iam`、`aws.identity-center`、`aws.kms`、`aws.lambda`、`aws.privatelink`、`aws.rds`、`aws.route53`、`aws.s3`、`aws.secrets-manager`、`aws.sns`、`aws.sqs`、`aws.transit-gateway`、`aws.vpn-connection`、`aws.waf`

- 設定値の名前は自由です。次の名前は画面で日本語の項目名になります。そのほかの名前はそのまま表示します。

  | 情報名                                      | 表示名             | 指定する場所   |
  | ------------------------------------------- | ------------------ | -------------- |
  | `instanceType`                              | インスタンスの種類 | 部品           |
  | `memory`                                    | メモリ             | 部品           |
  | `timeout`                                   | タイムアウト       | 部品・ステップ |
  | `runtime`                                   | ランタイム         | 部品           |
  | `iamPermission`                             | IAM の権限         | 部品・ステップ |
  | `port`、`cidr`、`protocol` ほか既存の情報名 | 既存の表示名       | 既存の場所     |

- 仮・確定・未定の扱いは既存の情報と同じです。`iamPermission` も仮なら「許可が必要（仮）」と表示し、許可済みに見せません。DSL に書いていない値は作りません。
- 部品の中には設定値を 6 件まで、1 件 4 行まで出します。折り返しは空白・「：」・「／」の後と「（」の前だけで、`dynamodb:PutItem` などの識別子は途中で切りません。ただし部品は幅 312px までしか広げず、それより長い識別子は「:」などの記号の後か、大文字で始まる単語の前で折り返します。日本語の長い値のように切れ目のない語は文字単位で折り返します。入らない分は「ほか N 件」や「…」にし、全文を図の下の「注記の全文」と部品の一覧に残します。文字は 14px より小さくしません。
- 「詳細」だけは、中身が入るように部品を高く広くし、図を縦横に広げます。部品と区画の組み合わせと配置の方式は「くわしく」と同じで、部品・線・番号札の間隔は「くわしく」より狭くしません。広げた図は縮小せず、画面では縦横にスクロールして読みます。やさしく・くわしくでは、`icon` を書いた部品だけがアイコンの分（34px）高くなります。`icon` や設定値を書いていない図の配置は変わりません。
  - 例外: 既存の図でも `memory`・`timeout`・`runtime`・`instanceType`・`iamPermission` のどれかを書いていれば、詳細用の設定値を書いた図として扱います。その図では、これらの項目名が上の表の日本語（「メモリ」など）で表示され、「詳細」のボタンと説明の文が加わり、線の注記が区画の枠線をまたがないように置かれます。
- 「詳細」は、部品に `icon` か、詳細用の設定値（`instanceType`、`memory`、`timeout`、`runtime`、`iamPermission`）を書いた図でだけ選べます。書いていない図には、ボタンも説明の文も足しません。CLI の `--detail parameters` も断ります。
- 「詳細」と「アプリの処理」は、詳しさの切り替えに横に並びます。同時には選べません。
- CLI では `--detail parameters` で初期表示を「詳細」にできます。`svg --style agreement` は、どの詳しさでもアイコンを SVG の中に埋め込み、外部を参照しません。

この属性は 0.4.0 で加わりました。0.3.0 以前の CLI は `icon` を未知の属性として拒否します。

### 合意用画面の配置と詳しさ

開発用の別入口は `agreement.html` です。`mise run agreement:preview` で、サンプルを含む
`artifacts/agreement/order.html` を生成できます。外部への通信なしで開けます。
既存画面・CLI の書き出し指定には接続しません。
「くわしく」では記述された製品・情報を図にも表示します。長い値の全文と未定の一覧は図の外に残します。
AWS のアイコンはどの詳しさでも出し、「詳細」では、さらにすべての設定値を出します（[詳細：設定値と AWS のアイコン](#詳細設定値と-aws-のアイコン)）。
詳しさ・一覧による処理の選択・動きの決まりは [2D 仕様](2d-spec.md#2-観点別の図) を参照してください。

| 情報名               | 指定する場所   | 値と配置上の意味                                                                           |
| -------------------- | -------------- | ------------------------------------------------------------------------------------------ |
| `zone`               | 部品           | 空でない文字列。同じ表示値と状態の部品を同じ区画に置く                                     |
| `trustLevel`         | 部品           | `external`（外部）、`public`（公開）、`internal`（内部）、`confidential`（機密）の順に置く |
| `authenticationKind` | 認証のステップ | `identity`（利用者の本人確認）、`system`（システム自身の権限）                             |

`trustLevel`・`icon`・`runtime` と `intent=block` は、`inspect --attack true` を付けたときと、画面で「乗っ取りの届き方」をオンにしたときだけ、[乗っ取りの届き方](2d-inspection.md#乗っ取りの届き方何台乗っ取れば機密データに届くか) の点検でも読みます。例は [agreement-attack.infra](../examples/agreement-attack.infra) と、1 台で届く所が残る [agreement-attack-open.infra](../examples/agreement-attack-open.infra) です。

区画・信頼の段階が未指定、未定、または信頼の段階が上記以外の値なら「未定」の区画に置きます。
仮の区画・信頼段階は、破線と「仮」を残します。名前や役割から区画や信頼を推測しません。
認証では、確定した `authenticationKind` だけを配置に使用します。両方の区分に出る部品や区分が不明な部品は
「共通・区分未定」に一度だけ置きます。仮の区分を確定として使いません。
処理の流れは、ステップで最初に登場した順に左から右の列へ置き、分岐先は次の列に縦に並べます。
長い日本語名を含む一直線の流れが 9 列以上になる場合は、続く 2 部品ずつを同じ列に縦に置いてから次の列へ進みます。
区画や信頼段階の中は、つながりと必要な通路に合わせて複数の列に並べます。幅が足りなければ縦へ折り返します。
区画と信頼段階の見出しは省略せず、語の区切りで折り返します。「（仮）」「未定」も残します。
見出しが長い場合は配置時に高さを広げ、文字の大きさと線の間隔を保ちます。再生順はどの配置でもステップの記述順です。
部品は再生・詳しさの切り替えでは動きません。線の番号はステップに対応します。
同じ送り手・受け手・通信の意図の繰り返しは 1 本の線にまとめ、番号の範囲または一覧を表示します。
一覧が長いときは先頭番号と件数を表示し、線の読み上げと図の下の説明に全ステップを残します。
再生中は現在の番号を表示し、共有線の仮・確定も現在のステップに合わせます。全体像では仮のステップが含まれることを示します。
自己参照は部品に戻る線として表示します。
停止線は、短い場合も図の中に番号と停止印を残し、ステップの番号と説明を図の下にも表示します。
区画や信頼の境界が明示されていない通信を止める場合は、境界を推測せず「停止する境界は未定」と表示します。

「くわしく」では、処理に通信方式と製品名、ネットワークに区画の理由と冗長化、認証に認証方式・トークンの種類・権限の範囲、
セキュリティに通信の許可と暗号化を追加表示します。未指定・未定の値は「未定」と表示します。
仮の許可・権限は値にかかわらず「許可が必要（仮）」と表示します。
小さい画面では部品を 2 列以内に並べ、ページを縦にスクロールして読めます。
「自由に動かす」ではドラッグで移動、ホイール・ピンチで拡大できます。
図にフォーカスして `W`・`A`・`S`・`D` キーで移動、`+`・`-` で拡大・縮小、`0` で元に戻せます。
仮の件数は、その図の部品とステップが持つ全情報を数え、詳しさによらず図の下に内訳を表示します。

```text
step connect api -> db perspective=network action="接続する" description="API からデータへ届けます。" intent=allow {
  fact permission state=tentative value="許可が必要（仮）"
  fact port state=undecided
}
```

読み込み・検証・書き出しは値や状態を補完しません。CIDR、ポート、細かな権限を自動生成しません。
未指定の情報は宣言なしで保持し、未定を明示するときは `state=undecided` を使います。
後続の画面・書き出しでは、仮を破線と「仮」で表示し、許可・権限は「許可が必要（仮）」と示す必要があります。

モデルの `Diagram.agreement` は任意です。各宣言の `location` に診断用の行・列を保持します。
`parseDSL` は既存と同じ `Diagnostic` 形式で日本語の行・列付き診断を返し、`validateDiagram` と `serializeDSL` も不正な合意用データを拒否します。
`serializeDSL` との往復で順序・値・状態・コード参照を保持し、ソース位置は書き出した行・列になります。

第 1 段階はデータの保存と検証までです。現在の画面・指定なしの `svg` は従来のリソースと接続を描画します。
合意用の図は既存チャットの編集対象外です。未反映・不正な下書きでも合意用宣言を検出すると、LLM 送信とリポジトリ取得を始めず、DSL の編集を案内します。
コメント・表示名・文字列・既存の ID に `agreement` があるだけのファイルは対象外にしません。LLM から返った合意用宣言も拒否します。
HTML・プレビューには表示対象外の合意用データも保存されるため、共有前にはコード参照・説明・仮情報を含むデータ全体を確認してください。非公開のコードとの対応は、HTML では[既定で取り除きます](#非公開リポジトリと共有)。
合意用データだけのファイルは、現在の CLI の要素数・接続数では 0 と表示されます。
合意用の表示・再生は開発用の別入口で確認できます。用途別の入口・新しい書き出し指定は後続段階で実装します。
新しい構文を使うファイルは v0.2.0 では開けないため、外部利用側は利用版を固定してください。

## 種別と所属

入れ子にできる境界は `account`、`project`、`subscription`、`region`、`vpc`、`network`、
`subnet`、`group`、`module` です。子は一つの直接の親に所属します。

サービス種別は `aws.ecs`、`gcp.compute`、`azure.vm`、`github.actions` などです。
SaaS の対応型は `saas.github`、`saas.1password`、`saas.linear`、`saas.gitlab`、`saas.neon`、
`saas.fly`、`saas.resend`、`saas.elasticsearch`、`saas.kibana` です。
[アイコン対応表と利用条件](assets.md) と [サービス連携の例](../examples/saas.infra) を参照してください。
未対応の種別も解析して代替表示で残します。アイコン対応表は拡張できます。

`subnet ID public` / `private` / `unknown` の短縮形は `subnetType` 属性になります。
設計 DSL の宣言上の意図です。Terraform 取り込みは別途ルート設定の根拠を使用します。

`subnets=[a, b]` は複数 Subnet への配置設定を表します。単一の実体が両方に存在するとは解釈しません。
参照先が存在し、`subnet` 種別であることを検証します。
`sg ID members=[api, db]` は関連を示します。SG は排他的な境界ではありません。
一つのリソースを複数の SG に関連付けられます。
リソース側の `securityGroups=[sg_a, sg_b]` も使用できます。
SG の関連や許可規則だけで通信成立を断定しません。

## 属性

`icon="saas.github"` のように同梱アイコンの種別名を指定すると、リソースの表示アイコンを変更できます。
リソース自体の種別・所属は変わりません。未指定または空文字列の場合は種別・所属による自動選択に戻ります。
右ペインの「表示アイコンを検索」で大文字・小文字を区別せず部分一致で絞り込み、
「表示アイコン」を選ぶと自動反映します。検索だけでは選択値や DSL は変わりません。
右ペインの選択項目と属性削除は即時、テキスト・数値・配列は入力欄を離れると自動反映します。
不正な入力や未反映の DSL 下書きがある場合はエラーを表示し、現在の図を保持します。
反映した変更は「元に戻す」で取り消せます。
未知のアイコン名は保持されますが、同梱アイコンがないため代替表示になります。

| 型         | 属性名                                                                                   | 用途                       |
| ---------- | ---------------------------------------------------------------------------------------- | -------------------------- |
| 文字列     | `description`, `region`, `az`, `cidr`, `protocol`                                        | 説明、配置設定             |
| 文字列     | `account`, `project`, `subscription`, `scope`, `environment`                             | 管理スコープ               |
| 文字列     | `status`, `network`, `routeEvidence`, `provider`, `role`, `url`, `version`, `subnetType` | 表示メタデータ             |
| 文字列配列 | `subnets`, `members`, `securityGroups`, `dependsOn`                                      | リソース ID 参照           |
| 文字列配列 | `tags`, `unresolved`, `resolved`                                                         | タグ、未解決・解決済み情報 |
| 数値       | `port`, `width`, `height`, `x`, `y`, `line`                                              | 属性情報・座標固定         |
| boolean    | `public`, `unknown`, `fixed`                                                             | 属性情報・座標固定         |
| 文字列     | `meta.*`                                                                                 | 拡張用のテキスト属性       |

`x`、`y` と `fixed=true` で座標を固定できます。親内では相対座標です。
`width` と `height` は属性として保持しますが、カード寸法の固定指定は未対応です。

Terraform アダプターの属性として `terraformType`、`availability_zone`、`cidr_block`、
`instance_type`、`engine`、`engine_version`、`placement`、`subnetVisibility` も文字列で受け付けます。

取り込み元は `sourceKind="plan"` / `"state"` / `"static"` / `"design"` と、
`repository`、`commit`、`root`、`address`、`file`、`line` に保存します。
`serializeDSL` は構成モデルの `provenance` と `unresolved`・`resolved` をこれらの属性へ書き出します。
`parseDSL` は同じ情報を復元します。ソース位置が未確定なら省略します。
`resolved` は利用者が確認済みにした記録であり、元の Terraform の変更や検証結果を意味しません。

## 型付き接続

```text
web -> api kind=traffic protocol=https port=443
api -> database kind=dependency label="構成上の依存"
pipeline -> role kind=auth protocol=oidc
role -> api kind=deploy
sg -> api kind=association
database -> replica kind=replication
primary -> standby kind=failover
```

`kind` を省略すると `traffic` です。インフラ向けの7種類を以下に示します。
UML・業務フロー・因果関係向けの6種類は末尾の「UML・業務フロー・因果ループ」を参照してください。

| kind          | 種類     | 色     | 線種     |
| ------------- | -------- | ------ | -------- |
| `traffic`     | 通信     | 青     | 実線     |
| `dependency`  | 依存     | 灰     | 破線     |
| `auth`        | 認証     | 橙     | 一点鎖線 |
| `deploy`      | デプロイ | 紫     | 長い破線 |
| `association` | 関連     | 青緑   | 点線     |
| `replication` | 複製     | ピンク | 二点鎖線 |
| `failover`    | 切替     | 赤     | 短い破線 |

線・矢印・ラベル・凡例の色を揃え、色と線種の両方で接続を区別します。
`replication` はデータの複製、`failover` は主系から待機系への切替を表す設計上の接続です。
これらの指定は実際の複製や切替の成立を保証しません。

接続には `protocol`、`port`、`label`、`description` も指定できます。
`port` は 0 から 65535 の整数です。端点は宣言されたリソースの ID を指定します。
Terraform の参照と `depends_on` は `dependency` であり、通信の証拠として扱いません。

## 表示設定

メトリクス・ログ・トレースの送信は、通信の接続に `signals` 属性で明記します。
`metrics`、`logs`、`traces` の空でない配列を使います。
矢印のラベルと接続の詳細に、日本語で送信データの種類を表示します。
同じ送信元・送信先でも `signals` が異なる接続は、折りたたみ後も別接続として保持します。

```text
api -> datadog kind=traffic signals=[metrics] protocol=https port=443
api -> datadog kind=traffic signals=[logs] protocol=https port=443
collector -> newrelic kind=traffic signals=[metrics,logs,traces] protocol="OTLP/HTTP" port=443
```

送信先には `saas.datadog`、`saas.newrelic` を使えます。
[observability.infra](../examples/observability.infra) は Fargate のサービスから Collector 経由で
両サービスへ送る設計例です。送信方式・認証・Collector の対応設定は実環境で確認し、
API キーやログの内容は DSL に記載しないでください。実際のデータ送信は行いません。

`view ID level=値 overlay=sg direction=RIGHT` を図の中で宣言します。
`level` は `overview`、`service`、`subnet`、`resource` です。
`direction` は `RIGHT` または `DOWN` です。`overlay` は現在 `sg` のみ対応します。

- `overview`: アカウント、プロジェクト、サブスクリプションを折りたたみます。
- `service`: Subnet の中に直接配置した実体を Subnet に集約します。
- `subnet`: Subnet 配置設定の関連線を表示します。
- `resource`: 個々のリソースを表示します。`overlay=sg` で SG と関連線を追加します。

表示 API の `collapsed` は明示的に折りたたむ境界 ID の配列です。
`expanded` は view による自動折りたたみから除外する境界 ID の配列です。
明示した `collapsed` が優先されます。

非表示の子の端点は、表示中の祖先境界に集約します。同じ端点、方向、kind、属性の線は集約し、
`originalIds` に元の接続 ID を残します。異なる kind、方向、protocol は混合しません。
折りたたんだ内部だけの接続は省略し、展開すると原図から復元します。
表示操作では共通モデルを変更しません。

ビューアー上部の「矢印：直線／曲線」をクリックすると形状を切り替えます。
曲線はベジェ曲線で描画し、カードを横切る場合は曲がり方や迂回経路を変えます。
ラベルは共通の衝突回避位置を使います。
切り替えてもノード配置・パン・ズーム・接続の選択を保持します。
開発画面と単一 HTML で利用できます。この選択は表示中のセッションにのみ適用され、
DSL には保存しません。静的出力は直角経路です。

## 診断と修正例

```text
diagram "修正前" {
  aws.ecs api subnets=[missing]
}
```

診断は `reference.missing`、2 行 24 列です。`missing` を宣言してください。
診断の行・列は 1 から始まり、列は JavaScript 文字列の UTF-16 コード単位です。
構文エラー時は最初の回復不能な箇所で停止します。属性・参照エラーは複数をまとめて返します。
エラーがあると `ParseResult.diagram` は返しません。

```text
diagram "修正後" {
  subnet private_a private
  aws.ecs api subnets=[private_a]
}
```

`id.duplicate` は ID を変更して参照も更新します。
`attribute.type` は属性値の型または許可値を修正します。
`attribute.unknown` は属性名の誤記を直すか、独自のテキスト情報を `meta.note="値"` として保存します。
`reference.type` は Subnet や SG の参照先の種別を確認します。

`validate --format json` では、誤りごとに [機械が読める直し方](cli-json.md#直し方)（`fixes`）が付きます。
書ける宣言・属性・決まった値・種別・アイコンの一覧は [`schema`](cli-json.md#書き方の一覧schema) で取れます。

## 公開 API

```typescript
import { parseDSL, validateDiagram, buildDisplayGraph, layoutGraph, serializeDSL } from 'omnodi';

const result = parseDSL(source);
if (!result.diagram) throw new Error(JSON.stringify(result.diagnostics));
const diagram = validateDiagram(result.diagram);
const graph = buildDisplayGraph(diagram, { view: 'security', collapsed: [] });
const placement = await layoutGraph(graph, { direction: 'RIGHT' });
const dsl = serializeDSL(result.diagram);
```

`validateDiagram(value)` は外部 JSON の型、有限属性値、親境界、循環、参照、表示設定、ソース情報を検証します。
不正な入力は修正や推測で埋めず例外を返します。CLI とブラウザの JSON 読み込みは共通の検証を使用します。

共通モデル、表示モデル、配置を分離しています。ノードの配置座標は直接の親に対する相対座標です。
`LayoutResult.edges` の接続経路とラベル中心は図全体の絶対座標です。ELK が計算した直交経路を保持し、
ラベルのテキスト寸法も配置へ渡します。入れ子の辺は `container` の親座標を累積して変換します。
ELK のアルゴリズム、seed、入力 ID 順序を固定します。同じ入力と同じライブラリ版で配置を検証します。
固定座標は維持します。未固定ノードの既存位置の維持は保証しません。`durationMs` は各実行の測定値で、再現性比較の対象外です。

## LLM への生成指示

エージェントが依頼を読んでから人に図を渡すまでの手順は、公式スキル [omnodi](../skills/omnodi/SKILL.md) に 1 本にまとめています。
合意用の提案と既存構成の読み取りを使い分け、詳しい構文はこの仕様を参照します。

実例は `examples/aws.infra`、`examples/gcp-azure.infra`、`examples/multicloud.infra`、
`examples/large.infra` にあります。大規模例はサービス 300 個、境界 18 個、接続 299 本です。

## ECS と Elastic Beanstalk の詳細構成

`aws.ecs` は従来の概要表現として維持します。詳細には次の型を使います。

| 型                          | 意味                               | 入れ子                   |
| --------------------------- | ---------------------------------- | ------------------------ |
| `aws.ecs-cluster`           | ECS クラスター                     | サービス、単発タスクなど |
| `aws.ecs-service`           | タスク数を維持するサービス         | 設計・観測した実行タスク |
| `aws.ecs-task-definition`   | タスクの設計図・リビジョン         | コンテナ定義             |
| `aws.ecs-task`              | 起動するタスク                     | 実行コンテナ             |
| `aws.ecs-container`         | コンテナ定義または実行コンテナ     | なし                     |
| `aws.beanstalk-application` | アプリケーションの論理的なまとまり | 環境、アプリケーション版 |
| `aws.beanstalk-environment` | 版を実行する環境                   | 明示した管理下リソース   |
| `aws.beanstalk-version`     | 配備するアプリケーション版         | なし                     |

タスク定義はクラスターやサービスと別ノードで宣言し、複数サービス・単発タスクから
接続できます。サービスから定義への `dependency`、実行タスクから定義への `association`、
環境から版への `deploy` など、意図を明記します。入れ子境界は折りたたみ・展開・詳細移動できます。
`cpu` は CPU units、`memory` は MiB、`desiredCount` は希望タスク数の整数で指定します。
`memory` は正の整数、`cpu` と `desiredCount` は非負整数です。
`launchType=FARGATE` でサービスの実行方式を、
`requiresCompatibilities=[FARGATE]` でタスク定義の互換性を表現できます。
クラスターには `capacityProviders=[FARGATE,FARGATE_SPOT]` を記述できます。
CPU・メモリはタスク定義とコンテナに指定し、クラスター全体の容量とは区別します。
カードには CPU units と vCPU、MiB と GiB、希望タスク数を併記します。
既存の `meta.cpu`、`meta.memory`、`meta.desiredCount` の数値文字列も表示できますが、
標準属性を優先します。`meta.tier` などは拡張テキスト属性で記述できます。
この DSL は構成図用で、Fargate の CPU・メモリの組み合わせ、OS・プラットフォームの
適合性や実際の割り当ては検証しません。利用可能な組み合わせは
[AWS の公式資料](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-cpu-memory-error.html)
で確認してください。

```text
aws.ecs-task-definition api_definition "API タスク定義" cpu=512 memory=1024 requiresCompatibilities=[FARGATE]
aws.ecs-cluster api_cluster "ECS クラスター" capacityProviders=[FARGATE,FARGATE_SPOT] {
  aws.ecs-service api_service "API サービス" launchType=FARGATE desiredCount=2
}
api_service -> api_definition kind=dependency label="使用するタスク定義"
```

コンテナの環境変数や認証情報は記載しないでください。

[ecs-beanstalk.infra](../examples/ecs-beanstalk.infra) はECSのサービス、単発タスク、
タスク定義と、Beanstalk StandardのWeb/Worker環境の設計例です。
実行タスクや管理下EC2は実環境から取得した情報ではありません。
BeanstalkにはEKSを使うClusterモードもあります。すべての環境をALB・EC2構成とみなさず、
図に必要な実体と関係を明示してください。

概念は [ECS公式説明](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/Welcome.html) と
[Beanstalk公式説明](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/concepts.html) に基づきます。

## Transit Gateway・RAM・Google Cloud VPN

[transit-vpn.infra](../examples/transit-vpn.infra) は、AWSの所有アカウント・本番/開発の参加アカウントと
Google Cloudプロジェクトを分けた設計例です。
TGWを各VPCへ複製せず、所有アカウントに一つ置き、参加側のアタッチメントから関連線を結びます。

| 型                                                               | 意味                                    |
| ---------------------------------------------------------------- | --------------------------------------- |
| `aws.transit-gateway`                                            | ネットワークの接続ハブ                  |
| `aws.tgw-attachment`                                             | VPCアタッチメント                       |
| `aws.tgw-route-table`                                            | TGWルートテーブル                       |
| `aws.tgw-route-association` / `aws.tgw-route-propagation`        | 関連付け・経路伝播の設定                |
| `aws.ram-share`                                                  | RAMリソース共有                         |
| `aws.ram-resource-association` / `aws.ram-principal-association` | 共有リソース・共有先の設定              |
| `aws.customer-gateway` / `aws.vpn-connection`                    | AWS側の対向定義・Site-to-Site VPN接続   |
| `gcp.ha-vpn` / `gcp.external-vpn` / `gcp.vpn-tunnel`             | HA VPN・外部対向定義・個別トンネル      |
| `gcp.router` / `gcp.router-interface` / `gcp.bgp-peer`           | Cloud Router・インターフェース・BGPピア |

共有先は `auth`、アタッチメント・トンネル・関連付け・伝播設定は `association` の線で区別できます。
RAMの共有やルート設定だけを、通信成立やVPN/BGPの稼働状態とみなしません。
アカウントを折りたたむと跨る接続を集約し、展開すると元の端点とkindを復元します。
Google VPCはglobal、HA VPNとCloud Routerは明示したリージョンに置きます。

公式の [AWS共有TGW](https://docs.aws.amazon.com/vpc/latest/tgw/working-with-transit-gateways.html) と
[Google CloudからAWSへのHA VPN](https://docs.cloud.google.com/network-connectivity/docs/vpn/how-to/connect-ha-vpn-aws-peer-gateway)
を根拠に、構成例は所有アカウント内のAWS VPN接続2本・Customer Gateway2つ、Google側4トンネルを描きます。
PSKや実IPは含みません。構成図の設計例であり、接続状態やSLA、ルートの到達性を検証する機能ではありません。

## AWS Organizations

[organizations.infra](../examples/organizations.infra) では、組織 → Root → 入れ子OU → アカウントを境界で定義します。
型は `aws.organization`、`aws.organization-root`、`aws.organizational-unit`、`aws.organization-account` です。
アカウント内にはリージョン・VPC・各サービスを置けます。既存の `account` も引き続き使えます。
管理アカウントとメンバーアカウントは名前や `meta.role` で明示します。
概要ではOrganizationsアカウントも折りたたみ、OUは独立して展開・折りたたみできます。

`aws.organization-policy` と `aws.organization-policy-attachment` でポリシーと適用設定を分けられます。
`meta.policyType` にSCP・タグポリシー等の種別を記述し、Root・OU・アカウントへの適用を `association` で結びます。
組織の所属だけからRAM共有・IAMの信頼や通信関係を推測しません。
SCPの継承・実効権限の計算や実際のアカウント作成は行いません。
SCPは権限を付与せず、管理アカウントにも適用されません。
[Organizationsの概念](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_getting-started_concepts.html) と
[SCPの公式説明](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_scps.html) を参照してください。

## 図上の表・リスト

サービスカードに `display=table` または `display=list` を指定すると、選択しなくても設定を読めます。
境界への指定はできません。列・行・項目は文字列配列で、HTMLを解釈しません。

```text
aws.tgw-route-table routes "TGW routes" display=table columns=["Destination", "Target"] rows=["0.0.0.0/0", "Inspection VPC", "10.100.5.0/24", "System A VPC"]
aws.vpc-endpoint endpoints "Endpoints" display=list items=["ECR API", "ECR Docker", "CloudWatch Logs"]
```

`columns` は空でない列名配列、`rows` は行順に並べたセルの配列です。
`rows` の要素数は列数の倍数にしてください。空の `rows` はヘッダーのみの表になります。
`list` には `items` を指定します。表に `items`、リストに `columns` / `rows` は指定できません。
内容の幅と折り返し高さを自動配置に渡します。境界を折りたたむとカードを隠し、展開すると復元します。
表の文字列は経路設定の説明であり、ID参照・ルート評価・通信成立の証明ではありません。

資料から再記述した構成図と確認範囲は [構成図資料の対応確認](architecture-coverage.md) を参照してください。

## アカウント・リージョン・AZの表示

表示名の下に、明示した `account`（アカウントID）、`project`、`subscription`、`region`、`az`、`azId`、`cidr` をラベル付きで表示します。
展開・折りたたみの両方で読める領域を確保します。国旗と「東京」等の名前はそのまま残します。
Terraformの `availability_zone`、`availability_zone_id`、`cidr_block` も同じ表示に使います。
対応するDSL属性が併存する場合は `az`、`azId`、`cidr` を優先します。

```text
account prod "本番アカウント" account="012345678901" {
  region tokyo "東京" region="ap-northeast-1" {
    subnet app "アプリ Subnet" private az="ap-northeast-1a" cidr="10.0.10.0/24"
  }
}
```

IDは文字列で指定し、先頭ゼロを保持します。親・名前・provider aliasから未指定の所属を推測して表示しません。
複数SubnetのサービスにはAZを一つに決めず、Subnetの関連を使います。
AZ名だけでアカウント間の同じ物理ゾーンを示すとは扱いません。確認できたAZ IDは `azId` に明記できます。
[AWSのアカウント識別子](https://docs.aws.amazon.com/general/latest/gr/acct-identifiers.html) と
[AZ IDの説明](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/dh-sharing.html) を参照してください。
[identity.infra](../examples/identity.infra) は架空IDを使った表示例です。

## フィルター・経路・囲み・固定配置・接続口

`view` の `kinds` / `routes` / `purposes`、接続の `route` / `step` / `routeDirection` / `purpose`、
`overlay members=[...]`、リソースの `ports` / `redundancyRole`、接続の `sourcePort` / `targetPort` を利用できます。
構文例・検証規則・保存操作・制約は [インフラ構成図の詳細表現](architecture-expressions.md) を参照してください。

## インフラ表現の追加属性

リソースの `columnsBy` / `logicalService`、`exposure` / `trustZone`、`evidence` / `change`、
`count` / `countMin` / `countMax`、`boundary` / `appearance` / `icon`、注釈の `anchor` / `anchorEdge`、
接続の `id` / `encrypted` / `authMethod` / `evidence` / `change` を利用できます。
`note` は独立した注釈、`collection` / `site` / `rack` / `namespace` / `cluster` / `zone` は境界です。
詳細な検証規則と静的出力は [詳細表現](architecture-expressions.md) を参照してください。

## Subnet内のリソースとSGルール

Subnetの `{ ... }` 内にリソースを宣言すると、物理的な所属として表示します。
`view service level=resource` でサービス表示でも内部を展開できます。
`subnets=[a,c]` は配置設定の参照で、入れ子とは別の表現です。
[Subnet・SGのサンプル](../examples/subnet-security.infra) を画面のサンプル一覧から開けます。

```text
subnet app "Private Subnet" private {
  aws.ec2 api "API" securityGroups=[api_sg, monitoring_sg]
}
sg api_sg "API SG" ingress=["tcp 8080 sg:web_sg"] egress=["tcp 5432 sg:db_sg"]
sg web_sg "Web SG" ingress=["tcp 443 0.0.0.0/0"] egress=[]
sg db_sg "DB SG" ingress=["tcp 5432 sg:api_sg"] egress=[]
sg monitoring_sg "Monitoring SG" ingress=["tcp 9100 10.0.0.0/16"] egress=[]
```

`ingress`・`egress` はSG専用の文字列配列です。各項目は `protocol port peer` の形式です。
プロトコルは `tcp`・`udp`・`icmp`・`all`、TCP/UDPポートは0〜65535または `開始-終了`、
ICMP/allのポート欄は `*` を指定します。相手はIPv4/IPv6 CIDRまたは存在するSGの `sg:ID` です。
現在はICMPのtype/codeやprefix listは扱いません。ルールはカード上の表で表示します。
`egress=[]` は明示的な空のルールです。省略した方向についてAWSの既定値を補完しません。
SGの所属は複数指定でき、リソースの詳細から所属SGへ移動できます。
許可ルールと実際の通信線は独立しており、通信成立やAWS設定の適法性を検証するものではありません。

## EKS と Kubernetes の境界

`aws.eks` / `aws.eks-cluster`、`aws.eks-node-group`、`aws.eks-fargate-profile`、
`k8s.namespace`、`k8s.deployment` は入れ子を持ち、個別・一括で展開できます。
Pod、Service、Ingress、ServiceAccount、Node、Role、RoleBinding、NetworkPolicy は
`k8s.pod`、`k8s.service`、`k8s.ingress`、`k8s.service-account`、`k8s.node`、
`k8s.role`、`k8s.role-binding`、`k8s.network-policy` として表現できます。
Namespace と Node の所属は同じ意味ではありません。Namespace 内の Pod と Node は関連線で結びます。
EKS の VPC 内の囲みはネットワークとの論理的な関係であり、AWS 管理コントロールプレーンの物理配置を断定しません。

`replicas` は非負整数、`cpuRequest` / `cpuLimit` / `memoryRequest` / `memoryLimit` は Kubernetes quantity の文字列です。
quantity は表示用に保持し、Kubernetes の全構文・単位の妥当性は評価しません。
ECS の `cpu`（units）・`memory`（MiB）とは別の属性を使います。
Pod Identity や Access Entry は専用カードと `auth` / `association` の接続で表現します。
認証設定や Namespace の囲みだけでは、通信成立・分離・実効権限を保証しません。

## サービスの設定文字列

`config` に設定の全文を JSON 形式で引用し、改行を `\n` として記述できます。
`configFormat` は `nginx`、`yaml`、`json`、`text` のいずれかで、`config` と合わせて使います。
省略時は通常のテキストです。右ペインから複数行で編集できます。

```text
software.nginx proxy "NGINX" configFormat=nginx config="events {}\nhttp { server { listen 8080; } }\n"
software.envoy mesh "Envoy" configFormat=yaml config="static_resources: {}\n"
```

設定内容は不活性な文字列として保持します。Nginx・Envoy の構文検査・デプロイ・設定からの通信線生成は行いません。
ファイル参照、シェル、テンプレート、HTML は実行せず、往復と単一HTMLで同じテキストを保ちます。
共有用HTMLに含まれるため、秘密鍵・トークン・パスワードを埋め込まないでください。

## UML・業務フロー・因果ループ

上部「サンプル」の「UML・ビジネス」から、[UML](../examples/uml.infra)、
[購入申請フロー](../examples/business-flow.infra)、[因果ループ](../examples/causal-loop.infra)を開けます。
既存のインフラ種別と同じ図に混在でき、属性編集・DSL 保存・オフライン HTML・SVG 出力を使えます。

`uml.package`、`uml.component`、`business.lane` は入れ子境界です。
`uml.class` と `uml.interface` は `fields` と `operations` の文字列配列を区画として表示します。
空の区画は `—` を表示します。`display`・`columns`・`rows`・`items` と併用できません。
可視性・型・シグネチャは文字列として保持し、プログラミング言語の型検査はしません。
`stereotype` は `«interface»` などのヘッダー表記になります。

```text
uml.class order "Order" fields=["- total: Money"] operations=["+ confirm(): void"]
uml.class line "OrderLine" fields=["+ quantity: int"]
order -> line kind=composition sourceMultiplicity="1" targetMultiplicity="1..*"
```

| kind          | 意味・向き           | 表記                       |
| ------------- | -------------------- | -------------------------- |
| `flow`        | 業務の処理順序       | 実線矢印                   |
| `cause`       | 原因から結果への仮説 | 実線矢印、正負・遅延ラベル |
| `inheritance` | 子から親への一般化   | 親側の白抜き三角           |
| `realization` | 実装から契約への実現 | 破線、契約側の白抜き三角   |
| `aggregation` | 全体から部分への集約 | 全体側の白抜き菱形         |
| `composition` | 全体から部分への合成 | 全体側の塗りつぶし菱形     |

`sourceMultiplicity` / `targetMultiplicity` は `"1"`、`"0..1"`、`"0..*"`、`"*"` などの文字列です。
端点の対応が分かるよう、中央ラベルに「多重度 source → target」と表示します。
既存の `dependency` / `association` は従来の依存・関連の線種を使います。

`flow.start` / `flow.end` は楕円、`flow.activity` は角丸、`flow.decision` は菱形です。
分岐条件は接続の `label` に書きます。通常のノードには `shape=rectangle/rounded/ellipse/diamond` を指定できます。
`business.lane` は担当範囲の囲みであり、BPMN の実行モデルや固定幅のスイムレーンではありません。

```text
causal.variable load "問い合わせ件数"
causal.variable satisfaction "顧客満足度"
load -> satisfaction kind=cause polarity=negative delay=true label="対応待ち"
```

`polarity=positive` は原因と結果が同方向に、`negative` は逆方向に変化するという仮説です。
表示は `+` / `−` で、良い・悪いを示しません。`delay=true` は「遅延」を表示します。
両属性は `kind=cause` 専用で、省略時に正負や遅延を推測しません。循環する因果関係も保持します。
ループ名（R1 / B1 など）はラベルで記述します。相関からの因果推定、ループの自動判定・数値シミュレーションは行いません。

この記法は UML のクラス・コンポーネント構造、業務順序、因果仮説を記述するためのものです。
UML 全仕様への適合検証、シーケンス図の時間軸・ライフライン、状態遷移の実行は未対応です。
