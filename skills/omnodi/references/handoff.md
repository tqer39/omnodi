# 渡し方

SKILL.md の手順 7 で、書き出しを選ぶときと、画面を確かめるときに読む。

## 書き出しを選ぶ

| 図の種類                    | 使い道       | コマンド                                                                                  |
| --------------------------- | ------------ | ----------------------------------------------------------------------------------------- |
| `agreement`                 | 見て合意する | `html design.infra --style agreement --out shared.html`                                   |
| `agreement`                 | 資料に貼る   | `svg design.infra --style agreement --chapter ID --perspective network --out network.svg` |
| `architecture`・`aws-board` | 読む・貼る   | `svg design.infra --out actual.svg` か `png design.infra --out actual.png`                |
| `architecture`・`aws-board` | 図を触る     | `html design.infra --out actual.html`                                                     |
| `architecture`・`aws-board` | 印刷する     | `pdf design.infra --out actual.pdf --paper A3 --orientation landscape`                    |

- 合意用の図に `--style agreement` を付けないと、書き出さずに終了コード 1 で終わる。`png` と `pdf` は `--style agreement` を受け付けない。PDF が要るなら、HTML を開いてブラウザーで印刷する。
- HTML は 1 つのファイルで、通信なしで開ける。すべての章と観点を含むので、`--perspective` や `--chapter` で最初の表示を変えても、ほかの内容は除かれない。
- 構成図の HTML は編集画面で、ボタン・サンプルの一覧・右の欄も出る。読むだけの人には SVG か PNG を渡す。
- SVG は、選んだ章と観点の 1 枚だけである。合意用の SVG には Playwright と Chromium が要る。`code` が `cli.unavailable` なら、HTML の画面のメニューから書き出す。
- `--perspective` には、その章に手順がある観点だけを指定できる。

合意用の図では、次の指定で見せたい所から開ける。

| 見せたいもの             | 足す指定                                     |
| ------------------------ | -------------------------------------------- |
| エンジニア向けの文       | `--detail full`                              |
| 設定値                   | `--detail parameters`                        |
| 手順とコードの対応       | `--detail source`                            |
| 1 か所で止まる部品の印   | `--perspective network --single-points true` |
| 乗っ取りの届き方の印と表 | `--perspective security --attack true`       |

## 渡してよいものを分ける

| ファイル                                             | 含むもの                                                          | 渡してよい相手         |
| ---------------------------------------------------- | ----------------------------------------------------------------- | ---------------------- |
| 合意用の HTML・SVG                                   | 図の文のすべて。公開と書いていない `trace` と `code` は既定で除く | 図を見る人             |
| `.infra`                                             | `trace`・`code` を含むすべて                                      | コードを見てよい人だけ |
| `model.json`、取り込んだ構成図の HTML・SVG・PNG・PDF | Terraform のアドレスなど。既定で残り、知らせが出る                | コードを見てよい人だけ |
| `--exclude-code-info true` を付けた構成図            | 種別と番号の部品名、CIDR やアカウント ID などの設定値             | 設定値を見てよい人     |
| Terraform の plan・state の JSON                     | 秘密の値を含み得る                                                | 渡さない               |

- 公開すると確かめたリポジトリの `source` だけに `visibility=public` を書く。書かなければ非公開として扱われ、`trace` の対応・リポジトリ・コミットが書き出しから除かれる。
- 部品の `code` は、書かなければ除かれる。残るのは、`code=[...] source=ID` と書き、その `source` が `visibility=public` のときだけである。`source` には、その Terraform があるリポジトリを書く。アプリが公開で Terraform が非公開なら、アプリの `source` を付けない。分からなければ `source` を書かない。

  | 指定                            | 残るもの                                                                   |
  | ------------------------------- | -------------------------------------------------------------------------- |
  | なし                            | 公開と書いた `trace` と、公開の `source` を付けた `code`                   |
  | `--exclude-code-info true`      | なし。公開と書いたものと、取り込んだ構成図のアドレス・ファイル名・行も除く |
  | `--include-code true`           | 上の「なし」に加えて、すべての `code`                                      |
  | `--include-private-source true` | `trace`・リポジトリ・コミット・`code` のすべて                             |

- 除いたことと残したことは、`items` に出る。書き出したら、`code` で種類を見分けて必ず読む。`code` のない古い CLI では、`message` の文で見分ける。

  | `items[].code`                                         | すること                                                                                                                                             |
  | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `share.text-code`・`share.text-removed`                | `details.terms` の語が、`details.places` の場所に残っている。語が空なら場所の文を読む。非公開なら言い換えて書き出し直す                              |
  | `share.kept`                                           | `reasons` の情報が残っている。見せてよいと確かめていなければ `--exclude-code-info true` を付ける                                                     |
  | `share.text-credential`                                | 資格情報らしいものが `details.places` にある。渡さずに図から消し、書き出し直す。実際の値なら無効にして作り直すよう利用者に伝える。値は報告に写さない |
  | `share.agreement-hidden`                               | 合意用の図が出ていない。見せるなら `--style agreement` を付ける                                                                                      |
  | `share.removed`・`share.nothing-removed`・`share.none` | 直すことはない。除いたことは利用者に伝える                                                                                                           |

- 残す 2 つの指定は、共有先と含まれる内容を利用者が確かめて求めたときだけ付ける。
- 部品名や手順の文は、どの指定でも除かれない。非公開の関数名・ファイル名・ホスト名・Terraform のアドレスを書かない。CLI は Terraform のアドレスとファイル名に見える語だけを `share.text-code` で知らせる。ほかの名前は知らせないこともあるので、SKILL.md の手順 7 の検索も行う。

## 画面を確かめる

HTML を開いて、次を見る。見ていないものは「画面は未確認」と伝える。

1. 章と観点を切り替え、部品と手順が出ていること。手順のない観点は薄く、選べない。要望にない認証や接続を、4 観点を埋めるために作らない。
2. 「やさしく」と「くわしく」で文が替わり、それぞれの読み手に合うこと。
3. 仮の線が破線で、「仮」と「未定」が読めること。
4. 分岐があれば、判定で止まり、選んだ結果だけが進むこと。「直前の分岐に戻る」で反対側も見る。
5. 印や表を付けたなら、点検の結果と同じ部品に付いていること。

ループ、説明の幅、描き足しは画面の操作で、`.infra` には書かない。

開き方は環境に合わせる。

- Orca の中では、`orca-cli` のブラウザーの手順に従い、HTML の絶対 `file://` URL を右のペインに開く。
- ほかでは HTML の絶対パスを示す。macOS は `open`、Linux は `xdg-open`、Windows PowerShell は `Start-Process` で開ける。

## 報告の例

架空の受付サービスの例である。件数は実際の `summary.counts` を写す。

```markdown
受付サービスの合意用の図を作りました。`shared.html` を開いて確かめてください。

決めてほしいこと

- 本人を確かめる方法（図では未定）
- コードにある記録用の保管場所を、図に足すか

確かめた結果

- 点検：問題あり 1 項目・判断できない 0 項目・問題なし 0 項目。受付が止まると全体が止まります。
- 照合：部品 2 つはコードにもありました。中身は比べていません。

確かめていないこと

- IAM の中身、実際の設定、通信の成立
- Terraform は `.tf` だけを読んだので、図にあってコードにないものは分かりません。
- 検証で確かめたのは書き方と参照だけで、安全かどうかではありません。
```
