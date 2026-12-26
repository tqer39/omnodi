# CLI の結果を JSON で受け取る

`--format json` を付けると、結果を JSON 1 つで標準出力に出します。スキルから呼んだ LLM や CI が、日本語の文を読み解かずに結果を使うための形です。

```sh
node dist/cli.js inspect examples/agreement-attack-open.infra --attack true --format json
```

- 書き方はどのコマンドでも同じです。`--format json` は、コマンド名や入力の前後のどこにも書けます。`--format text` は、指定しないときと同じ出力です。
- `--format=json` とも書けます。`=` でつなげるのは `--format` だけです。ほかの指定は `--chapter submit` のように空白で区切ってください。
- 終了コードは、指定しないときと同じです。
- 標準エラーには何も出しません。入力の誤り（終了コード 1）と、`import` の診断や `html` の知らせも、同じ JSON の中に入れます。
- 形は [JSON Schema](../schemas/cli-output.schema.json) に書いてあります。

対応するコマンドは `schema`（指定がなくても JSON）、`validate`、`inspect` と `compare`（どちらも `--attack true` を含む）、`reconcile`、`trace-check`、`import`、`dsl`、`html`、`svg`、`png`、`pdf` です。
終わらずに待ち受ける `preview` と、使い方を表示する `help` は対応しません。`--format json` を付けると、終了コード 1 の JSON を返します。

`import --json plan.json` の `--json` は入力の Terraform の JSON を指す別の指定です。両方を書けます。

## 共通の骨組み

どのコマンドも、同じ欄を必ず出します。

```json
{
  "schemaVersion": 1,
  "command": "inspect",
  "result": "found",
  "resultLabel": "満たさない項目あり",
  "exitCode": 2,
  "scope": {
    "inputs": ["design.infra"],
    "lines": ["点検の範囲：…"],
    "unread": ["IAM の中身", "実際の設定", "通信の成立"]
  },
  "summary": {
    "lines": ["問題あり 1 項目・判断できない 0 項目・問題なし 0 項目"],
    "counts": { "fail": 1, "unknown": 0, "pass": 0 },
    "totals": { "flows": 1 }
  },
  "items": [
    {
      "id": "single-point:submit",
      "kind": "check",
      "status": "fail",
      "statusLabel": "問題あり",
      "label": "1 か所で止まる部品（章「依頼」）",
      "message": "問題あり：1 か所で止まる部品（章「依頼」）（▲止まると全体停止：受付）",
      "reasons": ["▲止まると全体停止：受付"],
      "components": ["api"],
      "counted": true,
      "details": {
        "chapter": "submit",
        "impacts": [{ "component": "api", "impact": "stop" }]
      }
    }
  ],
  "outputs": [],
  "details": {}
}
```

| 欄              | 中身                                                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion` | 形の版。今は 1                                                                                                                    |
| `command`       | コマンド名。分からないコマンドの誤りでは `null`                                                                                   |
| `result`        | 終了コードと同じ意味の結果                                                                                                        |
| `scope`         | `inputs` は読んだもの、`unread` は読まなかったものと確かめていないもの。誤りのときは空                                            |
| `summary`       | `counts` は状態ごとの項目の数、`totals` は項目の数ではない、コマンドごとの数                                                      |
| `items`         | 項目の一覧。なければ空                                                                                                            |
| `outputs`       | 書き出したファイル                                                                                                                |
| `details`       | コマンドごとの補足。`reconcile` の `codeInputs`（`--code` の種類や読み切れたか）、`trace-check` の `sources`（clone の HEAD）など |

`resultLabel`・`statusLabel`・`label`・`message`・`lines` は、人に見せるための日本語です。文は変わることがあるので、判定には使わないでください。
欄は後から増えることがあります。知らない欄は無視してください。欄を足すだけなら `schemaVersion` は変えません。`summary.counts` と `summary.totals` に数が足されるときも同じです。欄や状態をなくすときと、意味を変えるときに増やします。

### 結果

| `result`       | `exitCode` | 意味                                                                                                   |
| -------------- | ---------- | ------------------------------------------------------------------------------------------------------ |
| `ok`           | 0          | `found` と `undetermined` に当たるものがない。安全や、図とコードがすべて同じことは示さない             |
| `found`        | 2          | 満たさない項目（`inspect`）、悪くなった項目（`compare`）、差（`reconcile`）、未再確認（`trace-check`） |
| `undetermined` | 3          | `found` に当たるものは確かめられていないが、判断できない項目があるか、点検・照合したものがない         |
| `error`        | 1          | 入力や指定の誤りか、処理の失敗。`items` には誤りだけが入る                                             |

`import` は、診断があっても取り込めていれば `ok` です。読み切れたかは `items` の `code` で確かめてください。
`reconcile` の `undetermined` には、照合した部品が 1 つもない場合も入ります。`summary.totals.reconciled` が 0 なら、`unlisted` や `missing` が並んでいても、差があるとは伝えないでください。

### 項目

| 欄           | 中身                                                                                  |
| ------------ | ------------------------------------------------------------------------------------- |
| `id`         | この結果の中で一意な ID。実行をまたいで使えるかは下の「ID」                           |
| `kind`       | 項目の種類                                                                            |
| `status`     | 状態。英語の固定の値                                                                  |
| `reasons`    | 理由や、違いの中身の文                                                                |
| `components` | 関係する部品か区画の ID。分からなければ空                                             |
| `counted`    | `summary.counts` に数えるか。`compare` の図の違いと、止まったら影響する流れは数えない |
| `code`       | 診断か知らせのコード。`import` と `validate` の診断、書き出しの知らせ、誤りに付く     |
| `fixes`      | 直し方。DSL の誤りと `validate` の注意に付く。下の「直し方」                          |
| `location`   | ファイルと行。分かるときだけ付く                                                      |
| `details`    | 文にする前の値。台数、経路、Terraform のアドレスなど                                  |

`code` は診断と知らせのコードだけに使います。Terraform のアドレスは `details.address`（1 つ）と `details.addresses`（図の部品の `code` に書かれた一覧）に入ります。

`location.base` が `input` なら `file` は渡されたファイル、`repository` なら読み取ったリポジトリの中の相対パスです。

ファイルの相対パスは、渡されたまま返します。絶対パスは手元のフォルダーの名前を残さないよう、作業フォルダーの中なら相対パス、外ならファイル名だけにします。

### ID

直す前と後の結果を `id` で対応付けられるのは、対象の ID やアドレスから作る項目だけです。

| 項目                         | `id` の形                                                                                   | 実行をまたいだ対応付け                             |
| ---------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `check`・`violation`・`stop` | `single-point:submit` など、点検の種類と、章か部品の ID                                     | 図の ID を変えなければ使える                       |
| `change`                     | `change:part:api->api` など、対象の種類と前後の ID。追加と削除では片方が空                  | 図の ID を変えなければ使える                       |
| `change` の線                | `change:line:ecs1->rds1` など、送り手と受け手の部品の ID                                    | 部品の ID を変えなければ使える。行の順は関係ない   |
| `component`・`trace`         | `component:store`、`<手順の ID>/<call か check の名前>`                                     | 図の ID を変えなければ使える                       |
| `resource`                   | `resource:1:aws_security_group.app` など、何番目の `--code` かと、アドレス                  | `--code` の順番とアドレスを変えなければ使える      |
| `diagnostic`                 | `diagnostic:TF_SOURCE:module.network` など、コードと、分かればアドレス・ファイル・部品の ID | 下の `#2` が付かなければ使える                     |
| `notice`・`error`            | `notice:1` など、並び順の番号                                                               | 使えない。`code`・`location`・`message` で見比べる |

同じ `id` になる項目が 2 つ以上あるときは、2 つ目から `#2`、`#3` を付けます。並び順の番号なので、番号のない 1 つ目も含めて、実行をまたいで使わないでください。
AWS 構成図の線は、同じ向きに 1 本だけ書けます。2 本以上あると入力の誤りになるので、線の `id` は重なりません。
線の `details.beforeId`・`details.afterId` は図の中の線の ID です。`id=` を書いていない線では `edge-1` などの並び順の番号になるので、対応付けには `id` を使ってください。
AWS 構成図で後から足した区画の ID は連番です。区画を足したり消したりすると、同じ区画でも変わることがあります。

## コマンドごとの種類と状態

| コマンド                    | `kind`               | `status`                                                                                                                                                                                |
| --------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema`                    | なし                 | `items` は空。一覧は `details.diagrams`                                                                                                                                                 |
| `validate`                  | `diagnostic`         | `warning`。図は有効だが、綴りの誤りかもしれないもの。なければ `items` は空。誤りは下の「誤り」                                                                                          |
| `inspect`                   | `check`・`violation` | `fail` 問題あり、`unknown` 判断できない、`pass` 問題なし                                                                                                                                |
| `compare`                   | `check`・`stop`      | `worse` 悪くなった、`unknown` 判断できない、`better` 良くなった、`excepted` 例外にした、`same` 変わらない、`only` 片方の図だけ                                                          |
| `compare`                   | `change`             | `added` 追加、`removed` 削除、`modified` 変更。`details.type` は `part`・`line`・`step`・`frame`・`group`                                                                               |
| `reconcile`                 | `resource`           | `unlisted` コードにあって図にない                                                                                                                                                       |
| `reconcile`                 | `component`          | `missing` 図にあってコードにない、`differ` 中身が違う、`unknown` 判断できない、`same` 比べた値も同じ、`present` 両方にあるが中身は比べていない、`outside` コードの外                    |
| `trace-check`               | `trace`              | `matched` 一致、`unverified` 未再確認                                                                                                                                                   |
| `import`                    | `diagnostic`         | `warning`。`code` は [`TF_PLAN_INCOMPLETE` など](terraform.md#読み切れたかどうかの診断)                                                                                                 |
| `html`・`svg`・`png`・`pdf` | `notice`             | `notice`。書き出しに残るコードの情報と、取り除いたものの知らせ。種類は `code` で見分ける。下の「書き出しの知らせ」。`message` だけでも、何がどこに残るかが分かる。なければ `items` は空 |
| `dsl`                       | なし                 | `items` は空。書き出したファイルは `outputs`                                                                                                                                            |

`compare` の `stop`（部品が止まったら影響する流れ）は、`worse` でも終了コードに数えません。

`inspect --attack true` の項目は `id` が `attack` で始まります。`details.count` は示した経路で乗っ取る台数、`details.route` は経路、`details.missingBlocks` は止めると言い切れない組（`from` から `to`）です。
`count` は、2 台以上のときと、経路を示せないときには出しません。
AWS 構成図で、機密データの部品に付いた SG に `ingress` があれば、`details.securityGroups` に読んだ受信の規則、`details.ruleBlocks` にその規則から止まるとみなした組を出します。

`compare --attack true` の項目も、`id` が `attack` で始まります。機密データごとの項目は `attack:<部品の ID>` です。`details.beforeReach` と `details.afterReach` は、修正前と修正後の判定です。

```json
{
  "id": "attack:rds1",
  "kind": "check",
  "status": "worse",
  "details": {
    "before": "図の設計では 2 台以上",
    "after": "1 台で届く",
    "beforeReach": { "status": "pass", "atLeast": 2 },
    "afterReach": { "status": "fail", "count": 1 }
  }
}
```

両方の図が `fail` で、修正後の図に届き方が増えたときは、`details.addedFootholds`（1 台で届くとみなす足がかりの部品の ID）と `details.addedOpenings`（線のない届き方の文）を足します。台数が同じなら `status` は `same` のままなので、この欄も読んでください。

`atLeast` は `pass` のときの最小の台数で、図に届く経路がなければ出ません。`unknown` の `count` は届くとみなした台数なので、増減の判定に使わないでください。

`reconcile` は、図とコードのどちらが正しいかを判断しません。`scope.unread` にもそう出します。差があっても、コードに合わせて図を直すとは決めず、正しい方を人に確かめてください。

`trace-check` の `details.digest` は、図に `digest` の記録がないときだけ出る値です。`location` の行を読み、`call`・`check` の `description` と合うことを確かめたときだけ、図に追記してください。読まずに追記すると、確かめていない行が「一致」になります。

## 書き出しの知らせ

`html`・`svg`・`png`・`pdf` の `items` は、`code` で種類を見分けられます。終了コードは 0 のままです。`code` を足す前の CLI の結果には付かないので、Schema では必須にしていません。

| `code`                   | 意味                                                                                                                               | することの目安                                                                           |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `share.removed`          | 書き出しから除いた                                                                                                                 | 見せたいものまで除いていないかを見る                                                     |
| `share.nothing-removed`  | `--exclude-code-info true` を付けたが、除くものがなかった                                                                          | なし                                                                                     |
| `share.kept`             | コードの情報か、取り込み元の情報が書き出しに残る                                                                                   | 渡す相手に見せてよいかを確かめる。見せられなければ `--exclude-code-info true` を付ける   |
| `share.none`             | コードの情報の欄は残らない。図の文に残る語は別の知らせになる                                                                       | なし                                                                                     |
| `share.text-removed`     | 除いた情報と同じ語が、図の文に残る                                                                                                 | `details.places` の場所と `details.terms` の語を見せてよいか確かめ、だめなら図の文を直す |
| `share.text-code`        | Terraform のアドレスかファイル名に見える語が、図の文に残る                                                                         | `details.places` の場所と `details.terms` の語を見せてよいか確かめ、だめなら図の文を直す |
| `share.text-credential`  | パスワード・トークン・URL の利用者名とパスワードなど、資格情報らしいものが図の文に残る。値は出さず、場所を `details.places` に出す | 渡さない。図から消して書き出し直し、実際の値なら無効にして作り直す                       |
| `share.agreement-hidden` | ファイルにある合意用の図が、この書き出しでは表示されない                                                                           | 合意用の図を見せるなら `--style agreement` を付ける                                      |

知らせの文・`reasons`・`details` には、図に書いた文や部品名を写しません。どこにあるかを、`部品 api の label（3 行 3 列）` のように ID・属性名・行と列で示します。

- 行と列は、`.infra` を読んだときの宣言の位置です。位置を持たない JSON からの書き出しと、画面の表示には付きません。
- 値を出すのは、アドレスとファイル名、リポジトリの URL、コミット、ID だけです。API・関数名・説明は、手順の ID で示します。
- `details.terms` には、アドレスとファイル名に見える語などが入ります。同じ文に資格情報らしい形か、`?` か `#` の付いた URL があるときは入れません。空の配列のときは、`details.places` の場所を見てください。
- ID か属性名の全体か一部が資格情報と同じ語のときと、資格情報の形のときは、それも伏せます。知らせない値でも、資格情報かもしれない語と同じなら伏せるため、`share.text-credential` がなくても、ID が伏せられることや `details.terms` が空になることがあります。

同じ種類の語の知らせは、1 度の書き出しで 1 件にまとめます。

種類は後から増えることがあります。Schema でも `code` の値を限っていません。知らない `code` の知らせは、`message` を読んでください。

知らせがないことは、見せてよいことの保証ではありません。語の形で判定できるものだけを知らせます。判定する語は [DSL の説明](dsl.md) にあります。

## 誤り

終了コード 1 のときは、`items` の `kind` と `status` がどちらも `error` です。

| `code`                          | 意味                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------- |
| `agreement.step.reference` など | DSL の誤り。`location` に行と列が付く。[診断と修正例](dsl.md#診断と修正例) を参照       |
| `cli.input`                     | 入力や指定の誤り                                                                        |
| `cli.file`                      | ファイルかフォルダーを読み書きできない                                                  |
| `cli.json`                      | JSON として読めない                                                                     |
| `cli.unavailable`               | この環境では使えない（合意用の SVG に使う Playwright など）                             |
| `cli.failed`                    | そのほかの失敗。入力の中身や手元のパスを含み得るため、元の文は出さない。`text` で調べる |

指定なしの出力では理由を出さない `validate`・`import`・`dsl` の誤りも、JSON では理由を出します。どこを直すか分かるよう、理由の文には入力に書かれた ID や参照が入ることがあります。
`import` が途中で失敗したときは、書き終えたファイルを `outputs` に出します。

## 直し方

DSL の誤りと `validate` の注意には、直し方の `fixes` が 1 つ以上付きます。文を読み解かずに `.infra` を直すための欄です。指定なしの出力には出ません。

```json
{
  "code": "agreement.step",
  "location": { "base": "input", "file": "design.infra", "line": 8, "column": 9 },
  "fixes": [
    {
      "action": "replace",
      "target": "value",
      "owner": "send",
      "attribute": "perspective",
      "from": "proces",
      "to": "process",
      "candidates": ["process"],
      "values": ["process", "network", "authentication", "security"],
      "valueType": "string",
      "location": { "base": "input", "file": "design.infra", "line": 8, "column": 46 },
      "text": "perspective の proces を process に変える。"
    }
  ]
}
```

項目の `location` は指定なしの出力と同じ場所で、宣言の先頭や図の題名を指すことがあります。直す場所は `fixes[].location` です。`column` は 1 から数え、UTF-16 の単位です。絵文字など 2 単位の文字の後ろでは、見た目の文字数より大きくなります（JavaScript の文字列の添字と同じ数え方です）。入力がモデルの JSON のときは位置が分からないので、注意と直し方に `location` を付けません。`owner` と `attribute` で探してください。

| `action`  | 意味                                                                                                                                                                                                                    |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `replace` | `from` を書き換える。`to` があれば `to` に、なければ `candidates` か `values` から選ぶ                                                                                                                                  |
| `add`     | 足す。`to` があればその文字を足す。`target` が `reference` なら、`location` の配列に `to` を足す                                                                                                                        |
| `remove`  | 消す。書いた意味が変わらないときと、`password`・`webhook_url` など秘密を表すか含み得る名前の属性のときだけ出る。`target` が `attribute` なら `location` から始まる属性を値ごと、ほかは `from`（なければその記号）を消す |
| `edit`    | 変える文字を機械では決められない。消すと情報や判断を失うときもこれになる。`text` を読む                                                                                                                                 |

| 欄           | 中身                                                                                          |
| ------------ | --------------------------------------------------------------------------------------------- |
| `target`     | 直す対象。`attribute`・`value`・`reference`・`type`・`keyword`・`id`・`declaration`・`syntax` |
| `owner`      | 直す宣言の ID                                                                                 |
| `attribute`  | 直す属性                                                                                      |
| `from`・`to` | 書いてあるとおりの文字。引用符も含む。`to` は 1 つに決まるときだけ付く                        |
| `candidates` | 綴りの近い順に 3 つまで。その場所で使える値だけが入る。引用符は含まない                       |
| `values`     | 使える値か名前のすべて。50 個を超えるときは付けない                                           |
| `valueType`  | 値の型。`string`・`number`・`boolean`・`string[]`・`number[]`・`any`                          |
| `example`    | DSL に書くとおりの例                                                                          |
| `text`       | 人に見せるための文                                                                            |

- `to` は、当てても書いた意味が変わらないと言えるときだけ付けます。綴りでは、大文字と小文字・`_`・`-` だけの違いか、打ち間違いと言える 1 文字の違い（隣の文字の入れ替え・抜け・重ね打ち）に限ります。
- ID の参照と、確認・証拠・状態を表す属性と値（`resolved`・`evidence`・`state` など）では、大文字と小文字・`_`・`-` だけの違いのときだけ `to` を付けます。綴りが近い別の部品を指したり、確かめていないことを確認済みにしたりしないためです。
- `mode` と `code`、`unconfirmed` と `confirmed`、`db_a` と `db_c`、`web1` と `web2` のように、近くても意味が違い得るものは `candidates` だけにします。`candidates` は 1 つだけでも正解とは限りません。`values` も見て、合うものがなければ選ばないでください。
- ID の参照では、`to` があっても、宣言が抜けているだけかもしれません。
- 1 つの間違いが 2 つの誤りになり、同じ `location` に同じ直し方が 2 度出ることがあります。1 度だけ使ってください。
- 属性や値を直すと、その先の検証で別の誤りが出ることがあります。`ok` になるまで `validate` を繰り返してください。
- 配列の属性に 1 つの値だけを書いたときは、`to` が `[logs]` のような配列になります。`candidates` は中の値だけです。
- `password`・`secret`・`token`・`apiKey`・`signature`・`pin` など秘密を表す名前と、`webhook_url`・`dsn`・`databaseUri` など資格情報を含み得る接続先の名前の、使えない属性には、綴りが違っていても、`fact` などに残す案内も候補も出しません。値をどこにも移さず、属性ごと消してください。
- リポジトリの URL など秘密が入り得る値と、近い値のない決まった値は、`from` に写しません。

`validate` の注意は、図が有効でも出ます。終了コードは 0 のままです。

| `code`          | 意味                                                                               |
| --------------- | ---------------------------------------------------------------------------------- |
| `type.similar`  | 一覧にない種別で、綴りの近い種別がある。独自の種別として書いたなら、そのままでよい |
| `icon.unlisted` | 同梱していないアイコン。代わりの表示になる                                         |

## 書き方の一覧（schema）

`.infra` に書けるものを、図の種類ごとに出します。入力は要りません。LLM が書く前に読むための一覧なので、`--format` がなければ JSON です。

```sh
node dist/cli.js schema agreement
node dist/cli.js schema
node dist/cli.js schema --format text
```

| 図の種類       | 使いどころ                                                   | `checkedBy` |
| -------------- | ------------------------------------------------------------ | ----------- |
| `agreement`    | 合意用の図                                                   | `validate`  |
| `architecture` | 従来の構成図。UML・業務フロー・因果関係も含む                | `validate`  |
| `aws-board`    | AWS 構成図。構成図の書き方のうち、決まった枠と部品だけを使う | `inspect`   |

種類を省くと、すべてを出します。`details.diagrams` の各要素の欄は次のとおりです。

| 欄           | 中身                                                                                                                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkedBy`  | この一覧に合うかを確かめるコマンド                                                                                                                                                          |
| `example`    | そのまま検査を通る `.infra`                                                                                                                                                                 |
| `statements` | 宣言。`syntax`（書き方）、`parent`（書ける場所）、`attributes`、`rules`                                                                                                                     |
| `attributes` | `name`、`type`、`description`、`required`、`values`（決まった値）、`reference`（ID の指す先）、`requires`（一緒に書く属性）、`onlyTypes`（書ける種別）、`rule`（そのほかの条件）、`example` |
| `types`      | 部品の種別。`boundary` は中に部品を入れられる、`icon` は同じ名前のアイコンがある、`zone` は AWS 構成図で置く場所                                                                            |
| `icons`      | `icon` に書ける名前                                                                                                                                                                         |
| `facts`      | 合意用の図の `fact` でよく使う情報名と、画面での名前                                                                                                                                        |
| `rules`      | 図の全体の決まり                                                                                                                                                                            |

`types`・`icons`・`facts` の `open` が `true` なら、一覧にない名前も書けます。そのうち種別とアイコンは、図では代わりの表示になります。`facts.names[]` の `open` が `true` の情報は、`values` にない値も注意なしで通ります。`false` なら、一覧にない名前は `checkedBy` のコマンドで誤りになります。

一覧は、CLI が `.infra` を読むときに使う表から作ります。

## 公開のログに出すとき

JSON には、部品の名前、Terraform のアドレス、ファイル名、CIDR などが入ります。指定なしの出力と同じく、見せられない構成では公開のログに出さないでください。
