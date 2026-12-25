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

対応するコマンドは `validate`、`inspect`（`--attack true` を含む）、`compare`、`reconcile`、`trace-check`、`import`、`dsl`、`html`、`svg`、`png`、`pdf` です。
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
| `code`       | 診断のコード。`import` の診断と誤りにだけ付く                                         |
| `location`   | ファイルと行。分かるときだけ付く                                                      |
| `details`    | 文にする前の値。台数、経路、Terraform のアドレスなど                                  |

`code` は診断のコードだけに使います。Terraform のアドレスは `details.address`（1 つ）と `details.addresses`（図の部品の `code` に書かれた一覧）に入ります。

`location.base` が `input` なら `file` は渡されたファイル、`repository` なら読み取ったリポジトリの中の相対パスです。

ファイルの相対パスは、渡されたまま返します。絶対パスは手元のフォルダーの名前を残さないよう、作業フォルダーの中なら相対パス、外ならファイル名だけにします。

### ID

直す前と後の結果を `id` で対応付けられるのは、対象の ID やアドレスから作る項目だけです。

| 項目                         | `id` の形                                                                        | 実行をまたいだ対応付け                             |
| ---------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------- |
| `check`・`violation`・`stop` | `single-point:submit` など、点検の種類と、章か部品の ID                          | 図の ID を変えなければ使える                       |
| `change`                     | `change:part:api->api` など、対象の種類と前後の ID。追加と削除では片方が空       | 図の ID を変えなければ使える                       |
| `change` の線                | `change:line:ecs1->rds1` など、送り手と受け手の部品の ID                         | 部品の ID を変えなければ使える。行の順は関係ない   |
| `component`・`trace`         | `component:store`、`<手順の ID>/<call か check の名前>`                          | 図の ID を変えなければ使える                       |
| `resource`                   | `resource:1:aws_security_group.app` など、何番目の `--code` かと、アドレス       | `--code` の順番とアドレスを変えなければ使える      |
| `diagnostic`                 | `diagnostic:TF_SOURCE:module.network` など、コードと、分かればアドレスかファイル | 下の `#2` が付かなければ使える                     |
| `notice`・`error`            | `notice:1` など、並び順の番号                                                    | 使えない。`code`・`location`・`message` で見比べる |

同じ `id` になる項目が 2 つ以上あるときは、2 つ目から `#2`、`#3` を付けます。並び順の番号なので、番号のない 1 つ目も含めて、実行をまたいで使わないでください。
AWS 構成図の線は、同じ向きに 1 本だけ書けます。2 本以上あると入力の誤りになるので、線の `id` は重なりません。
線の `details.beforeId`・`details.afterId` は図の中の線の ID です。`id=` を書いていない線では `edge-1` などの並び順の番号になるので、対応付けには `id` を使ってください。
AWS 構成図で後から足した区画の ID は連番です。区画を足したり消したりすると、同じ区画でも変わることがあります。

## コマンドごとの種類と状態

| コマンド              | `kind`               | `status`                                                                                                                                                             |
| --------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `validate`            | なし                 | 有効なら `items` は空。誤りは下の「誤り」                                                                                                                            |
| `inspect`             | `check`・`violation` | `fail` 問題あり、`unknown` 判断できない、`pass` 問題なし                                                                                                             |
| `compare`             | `check`・`stop`      | `worse` 悪くなった、`unknown` 判断できない、`better` 良くなった、`excepted` 例外にした、`same` 変わらない、`only` 片方の図だけ                                       |
| `compare`             | `change`             | `added` 追加、`removed` 削除、`modified` 変更。`details.type` は `part`・`line`・`step`・`frame`・`group`                                                            |
| `reconcile`           | `resource`           | `unlisted` コードにあって図にない                                                                                                                                    |
| `reconcile`           | `component`          | `missing` 図にあってコードにない、`differ` 中身が違う、`unknown` 判断できない、`same` 比べた値も同じ、`present` 両方にあるが中身は比べていない、`outside` コードの外 |
| `trace-check`         | `trace`              | `matched` 一致、`unverified` 未再確認                                                                                                                                |
| `import`              | `diagnostic`         | `warning`。`code` は [`TF_PLAN_INCOMPLETE` など](terraform.md#読み切れたかどうかの診断)                                                                              |
| `html`・合意用の`svg` | `notice`             | `notice`。書き出しに含めるコードの情報と、取り除いたものの知らせ                                                                                                     |
| `dsl`・`png`・`pdf`   | なし                 | `items` は空。書き出したファイルは `outputs`                                                                                                                         |

`compare` の `stop`（部品が止まったら影響する流れ）は、`worse` でも終了コードに数えません。

`inspect --attack true` の項目は `id` が `attack` で始まります。`details.count` は示した経路で乗っ取る台数、`details.route` は経路、`details.missingBlocks` は止めると言い切れない組（`from` から `to`）です。
`count` は、2 台以上のときと、経路を示せないときには出しません。

`reconcile` は、図とコードのどちらが正しいかを判断しません。`scope.unread` にもそう出します。差があっても、コードに合わせて図を直すとは決めず、正しい方を人に確かめてください。

`trace-check` の `details.digest` は、図に `digest` の記録がないときだけ出る値です。`location` の行を読み、`call`・`check` の `description` と合うことを確かめたときだけ、図に追記してください。読まずに追記すると、確かめていない行が「一致」になります。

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

## 公開のログに出すとき

JSON には、部品の名前、Terraform のアドレス、ファイル名、CIDR などが入ります。指定なしの出力と同じく、見せられない構成では公開のログに出さないでください。
