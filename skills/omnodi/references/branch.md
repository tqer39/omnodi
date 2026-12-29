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

## 書き方の決まり

- 共通の手順を、結果ごとに複製しない。
- 判定の手順に `decision` と `outcomes`、各経路の手順に `branch` と `outcome`、最後の応答に `terminal=true` を書く。
- 入れ子の判定は、経路に属するステップに `decision` と `outcomes` を追加し、その結果のステップから新しい判定 ID を `branch` で参照する。同じ章・観点の前方参照や、存在しない `outcome` は使えない。
- 属性を消して直線の再生に置き換えない。`attribute.unknown` で拒まれたら、[CLI の版](cli.md#版が古いとき)を確かめる。

画面では、判定で止まること、不足の応答で止まること、直前の分岐に戻って反対を選ぶと前の経路が消えることを確かめる。静的な SVG では、凡例に判定の条件、結果ごとの手順番号、終わる応答が出る。
