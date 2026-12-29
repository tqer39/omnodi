# CLI の用意と版の確かめ方

SKILL.md の手順 0 で `schema` が動かないときに読む。

## 用意する

- CLI は Omnodi の checkout でビルドした `dist/cli.js` である。スキルをコピーしただけでは入らず、npm でも公開していない。
- checkout があれば、そのルートで `mise run setup`（初回）か `mise run build`（2 回目から）を実行する。以後のコマンドも同じルートで実行する。
- checkout がなければ、利用者に [README の導入法](https://github.com/tqer39/omnodi#クイックスタートdocker) を案内し、場所を聞く。勝手に取得しない。
- 用意できないときは、検証・点検・書き出しを「未実行」と伝える。

## 版が古いとき

`schema`、`--format json`、分岐、`simpleDescription`、`reconcile` は 0.4.0 で加わった機能で、v0.3.0 の Docker イメージにはない。0.4.0 より前の checkout は、版番号では見分けられない。次の 3 つで確かめる。

```sh
git rev-parse HEAD
node dist/cli.js schema agreement
node dist/cli.js validate examples/agreement-branch.infra --format json
```

| 出方                                                            | 意味とすること                                                                           |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `schema` が終了コード 1                                         | 古い CLI。対応する checkout で `mise run build` をやり直す                               |
| `--format json` を付けても JSON が出ない                        | 同上。日本語の文を読み解いて、判定の代わりにしない                                       |
| `attribute.unknown` で `decision` や `simpleDescription` を拒む | 同上。属性を消して通さない。生成に失敗したら、前に作った HTML を新しい出力と取り違えない |

## コマンドの一覧

| 目的                    | コマンド                                                                          | `--format json`   |
| ----------------------- | --------------------------------------------------------------------------------- | ----------------- |
| 書き方の一覧            | `schema agreement`・`schema architecture`・`schema aws-board`                     | 指定なしでも JSON |
| 書き方と参照の検証      | `validate design.infra`                                                           | 使える            |
| 点検                    | `inspect design.infra [--chapter ID] [--attack true]`                             | 使える            |
| 2 案の比較              | `compare before.infra after.infra [--chapter ID] [--attack true]`                 | 使える            |
| Terraform の取り込み    | `import repo [--root .] [--json plan.json] --out model.json [--dsl actual.infra]` | 使える            |
| 図と Terraform の照合   | `reconcile design.infra --code model.json [--chapter ID]`                         | 使える            |
| `trace` と clone の照合 | `trace-check design.infra --clone <source ID>=<clone のパス>`                     | 使える            |
| 書き出し                | `html`・`svg`・`png`・`pdf`（[渡し方](handoff.md)）                               | 使える            |

欄の一覧は checkout の `docs/cli-json.md`（[公開版](https://github.com/tqer39/omnodi/blob/main/docs/cli-json.md)）、構文の全体は `docs/dsl.md`（[公開版](https://github.com/tqer39/omnodi/blob/main/docs/dsl.md)）にある。
