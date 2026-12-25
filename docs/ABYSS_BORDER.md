# グランドアビス 共通ボーダー履歴

Webの画面で既に測定した結果の「共有用JSONを保存」からJSONを出力し、管理者が Actions の Publish Abyss Border を実行して observation に内容を貼り付ける。公開するのは地域・開催ID・実測時刻・確定ボーダーだけ。公式ランキングのスコア・アカウントを変更する処理は追加していない。

各地域の最新24件を保持する。KBC Webの `/api/ranking/abyss-border` が開催IDと時刻を照合し、両Botが読み取る。初期状態は空の履歴であり未計測を表す。毎時取得する仕組みから実測済みの正規な結果を供給できる場合は同じ形式で公開する。

## 自動更新（読み取り専用の提供元）

Refresh Abyss Border は1時間間隔（毎時50分、Actionsの起動遅延あり）で開催情報を確認する。対象は開催中かつ同一rankingIdの実測結果が無い、または最新観測から60分経過した地域のみ。全対象地域分の取得をまとめ、受信が新しい観測だけを共有JSONへ追記する。期間外、取得失敗、古い応答は既存履歴を消さない。

リポジトリの Settings → Secrets and variables → Actions → Variables に、運用者が利用を許可された読み取り専用の HTTPS JSON 提供元 `ABYSS_BORDER_SOURCE_URL` を設定する。未設定時は自動更新ジョブを実行しない。Botの設定変更は不要。提供元は既存の共通APIと同じ regions/snapshot/current 形式、または `{"observations":[{"region":"jp","rankingId":123,"observedAtMs":1800000000000,"borders":[{"percentile":10,"floor":28,"remainingCharacters":13}]}]}` を返す。値は実際に測定した値と時刻に限定し、公式ランキングへのテストスコア送信・アカウント作成は自動化しない。

## Web手動測定からの自動共有

Webの手動ボーダー確認完了時、管理者認証済みの場合だけ Publish Abyss Border を起動する。automatic=true の場合は共有履歴に同一地域・開催の10分以内の観測があれば更新を省略し、競合時も既に記録された新しい結果を上書きしない。元の手動起動は引き続き利用可能。公式サーバーへの追加スコア送信は行わない。
