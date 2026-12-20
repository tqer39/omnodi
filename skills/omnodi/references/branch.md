# 再生途中の分岐とシーケンス図

これは架空の資料受付で、必要な内容の有無を利用者が選ぶ例です。条件式を実行せず、実環境の確認結果も推測しません。

```text
diagram "架空の資料受付" {
  agreement {
    component visitor "利用者" role="依頼する人"
    component desk "受付" role="内容を確認する窓口"
    component archive "保管先" role="資料を保管する場所"
    flow intake "資料を受け付ける" {
      chapter reception "内容の確認" components=[visitor, desk, archive] {
        step submit visitor -> desk perspective=process action="資料を送る" description="利用者から受付へ資料を送信する設計で、通信方式・受信を確認する方法・送信できない場合の応答は未定です。" simpleDescription="利用者が受付へ資料を送ります。" intent=allow
        step check desk -> desk perspective=process action="内容を確認する" description="受付が必要な内容の有無を確認して結果を選ぶ設計で、確認方式と確認できない場合の応答は未定です。" simpleDescription="受付が必要な内容の有無を確認します。" intent=allow decision="必要な内容がそろっているか" outcomes=["そろっている", "不足している"]
        step rejected desk -> visitor perspective=process action="不足を知らせる" description="受付から利用者へ不足している内容を返して経路を終了する設計で、通信方式と応答の確認方法、返せない場合の対応は未定です。" simpleDescription="受付が不足を知らせ、この依頼を終了します。" intent=allow branch=check outcome="不足している" terminal=true
        step store desk -> archive perspective=process action="資料を保管する" description="受付から保管先へ資料を書き込む設計で、保存方式・確認方法・失敗時の応答は未定です。" simpleDescription="受付が資料を保管先に送ります。" intent=allow branch=check outcome="そろっている" {
          fact flowStatus state=tentative value="提案した保管の流れ"
        }
        step accepted desk -> visitor perspective=process action="受付を知らせる" description="受付から利用者へ受付完了を返して経路を終了する設計で、通信方式と応答の確認方法、返せない場合の対応は未定です。" simpleDescription="受付が完了を知らせます。" intent=allow branch=check outcome="そろっている" terminal=true
      }
    }
  }
}
```

共通の送信と確認は一度だけ書きます。判定で自動再生が停止し、条件と選択肢が出ます。不足を選ぶと不足の応答で停止し、そろっている場合は保管・受付の経路だけを再生します。

## 作成と検証

1. このコードを作業用の `design.infra` に保存する。分岐対応の checkout のルートで `mise run build` を実行する。
2. `node dist/cli.js validate design.infra` が終了 0 になることを確認する。
3. `node dist/cli.js html design.infra --style agreement --out shared.html` で生成する。
4. HTML を実ブラウザーで開き、広い幅と 400〜600px の両方で再生する。判定で止まること、不足の応答で止まること、直前の分岐に戻って反対を選ぶと前の経路がシーケンスから消えることを確かめる。
5. 地図の配置が変わらず、説明と現在の矢印・シーケンスの処理名が一致することを確認する。保管の処理には破線と「仮」が残る。

入れ子の判定は、経路に属するステップに `decision` と `outcomes` を追加し、その結果のステップから新しい判定 ID を `branch` で参照する。同じ章・観点の前方参照や、存在しない `outcome` は使えない。

静的な SVG を書き出した場合も、可視の凡例で判定条件、結果ごとの手順番号、終了応答を確認する。HTML では章・観点を行き来しても、それぞれの選択が保持される。

## 旧 CLI を見分ける

公開済み v0.3.0 の CLI は分岐属性を知らないため、`attribute.unknown` と「合意用データの未知の属性 decision です。」などを出して終了 1 になる。JSON からの HTML 出力でも「合意用データの形式・属性名・ソース位置を確認してください。」と表示して終了 1 になり、出力を作らない。生成に失敗したら以前の HTML を新しい出力と取り違えない。

checkout の版は `node -p "JSON.parse(require('fs').readFileSync('package.json', 'utf8')).version"`、コミットは `git rev-parse HEAD` で確認する。今回はリリースしないため版番号は変わらない。対応確認には `node dist/cli.js validate examples/agreement-branch.infra` も使う。スキルのコピー先と CLI の実行場所は別なので、変更を含む checkout でビルドした `dist/cli.js` を使う。

## 章を繰り返して確認する

画面の「ループ」をオンにすると、選択済みの経路を同じ章で繰り返します。最後の応答も通常の待ち時間だけ表示してから戻り、失敗の経路もその応答までで繰り返します。まだ選んでいない判定では停止します。ループ用のDSL属性はありません。ループで経路を保つ動作と、ループがオフの状態で最初から再生し直すと同じ流れの選択を消す動作を区別してください。
