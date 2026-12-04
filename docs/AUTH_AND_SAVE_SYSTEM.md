# 飛天高球 Sky Golf — 訪客遊玩、正式帳號與雲端存檔（V3.8）

> 最高原則：不需要註冊就能立即遊玩，進度自動保存，日後綁定正式帳號也不會失去原有成果。
> 沿用既有的飛天高球專屬 Supabase 專案（`skygolf`），不新增其他後端，也不影響線上對戰。

## 1. 舊版限制（已移除）

| 位置 | 舊行為 | 現在 |
|---|---|---|
| `src/main.ts` 標題畫面「帳號登入」 | 只跳出提示「線上帳號於多人伺服器階段開放，目前使用訪客本機存檔」 | 開啟真正的登入／註冊／帳號管理面板 |
| `src/main.ts` 大廳左上「個人資料」頭像 | 開啟個人紀錄 | 開啟帳號面板（紀錄改由「成就」「紀錄」進入） |
| `src/main.ts` 設定「重置存檔」 | 直接刪除 localStorage | 只對訪客開放，並警告會永久失去進度；正式帳號不提供 |
| `src/net/sb.ts` | 只有線上對戰時才建立匿名身分 | 開機即在背景恢復或建立訪客身分 |

檢查過的項目：沒有其他 Coming Soon 旗標、模擬登入或假資料。`ONLINE_READY`（環境變數是否存在）是真實的設定檢查，所以保留。「單人巡迴賽」「錦標賽」等尚未開發的模式仍然標示為「下一階段開發」，不假裝可用。

## 2. 修改的程式

| 檔案 | 內容 |
|---|---|
| `src/save.ts` | 改用 IndexedDB 存檔槽：`guest`（本裝置訪客）、`acct:<uid>`（正式帳號）。事件驅動寫入、防抖，交易時立即寫入；IndexedDB 不能用時改存 localStorage；舊版存檔自動搬移。 |
| `src/net/sb.ts` | Supabase 單例。設定 `flowType: 'implicit'`、`detectSessionInUrl`。訪客 Session 另存備份；`ensureSession` 不會覆蓋原有身分。 |
| `src/net/auth.ts` | 帳號服務：開機與回呼處理、訪客升級、登入、登出、忘記與重設密碼、帳號管理、雲端同步、線上獎勵領取。 |
| `src/net/services.ts` | 六項服務各自的狀態：帳號、寄信、雲端、房間、即時、本機。另有管理者維護開關 `?maint=`。 |
| `src/net/api.ts` | 依錯誤種類回報對應服務的狀態；新增 `sg-save`；離線與維護時給出正確訊息。 |
| `src/net/online.ts` | 即時連線狀態回報到 `realtime` 服務。 |
| `src/ui/account.ts` | 帳號面板：訪客、註冊並綁定、等待認證、設定密碼、登入、忘記密碼、重設密碼、帳號管理、服務狀態。 |
| `src/main.ts` | 開機流程；標題與大廳右上角的帳號入口；設定內的「帳號管理」「音樂音量」；線上獎勵改由伺服器發放；首場比賽後的綁定提示；背景音樂；大廳人物腳部半透明。 |
| `src/bgm.ts` | 背景音樂（大廳 hall、練習場 bay，循環播放）。 |
| `supabase/migrations/0003_sg_saves.sql` | `sg_saves`、`sg_save_tx`、`sg_reward_claims` 三張表，以及相關 RPC。 |
| `supabase/functions/sg-save/index.ts` | `pull`、`push`、`claim`、`profile`。 |
| `tools/net_db_test.ts` | 新增雲端存檔測試 11 項，合計 37 項。 |

## 3. Supabase Auth 設定（已在後台完成）

| 項目 | 值 |
|---|---|
| Anonymous sign-ins | 開啟 |
| Email provider／Confirm email | 開啟 |
| Minimum password length | 8 |
| Site URL | `https://skygolf.dpdns.org` |
| Redirect URLs | `https://skygolf.dpdns.org/**`、`https://eltos00.github.io/SkyGolf/**`、`http://localhost:5173/**` |
| Email Confirmation Redirect | 程式指定 `https://skygolf.dpdns.org/?auth=bind`（變更信箱是 `?auth=email`） |
| Password Recovery Redirect | 程式指定 `https://skygolf.dpdns.org/?auth=recovery` |

### 認證回呼與路由
- 開機時先讀網址中的 `?auth=` 和 `#access_token`、`type`、`error_code`。有這些參數時，先處理認證，再初始化遊戲畫面。
- 遊戲自己的 hash 只有 `#room=CODE`，和 Supabase 的參數不會衝突。
- 處理完立即用 `history.replaceState` 清掉網址中的權杖。權杖不寫入日誌。Service Worker 拿不到 hash，所以也不會快取權杖。
- **為什麼用 implicit 而不是 PKCE：** 玩家常在 Gmail App 的內建瀏覽器或另一台裝置打開信件。PKCE 需要原本那個瀏覽器保存的驗證碼，換了瀏覽器就會失敗；implicit 在任何瀏覽器都能完成。

## 4. 訪客身分建立與恢復
1. 開機先從 IndexedDB 載入存檔，畫面立即可玩，不等網路。
2. 背景載入帳號模組，取得 Session 的順序：
   - 既有的 Session（SDK 會自動更新 Token）；
   - 若更新失敗但本機有保存的 Session（多半是網路問題），**不建立新訪客**；
   - 有訪客備份時，用備份找回原本的訪客 UID；
   - 確認本機沒有任何身分，才呼叫 `signInAnonymously()`。
3. 離線時用本機訪客資料單人遊玩，恢復網路後再建立或恢復身分。
4. 整個 App 只有一個 Supabase Client 和一個 Auth Listener。

## 5. 本機存檔結構（IndexedDB `sg-local` / `kv`）
- `save:guest`、`save:acct:<uid>` → `{ data: SaveData, meta: { slot, uid, rev, dirty, updatedAt, syncedAt } }`
- `conflict:<slot>:<time>`：同步衝突時保留的本機版本，不刪除、不合併。
- localStorage 只放少量資料：
  - 作用中存檔槽 `sg-slot`、裝置 ID `sg-device`；
  - SDK 的 Session（`sg-auth`）和訪客 Session 備份（`sg-guest-session`）；
  - 綁定流程暫存 `sg-bind`（只有信箱與 UID，**沒有密碼**）；
  - 寄信冷卻時間 `sg-mail-at`。
- `SaveData` 內容：
  - UID 在 meta；暱稱、等級、經驗、金幣、體力、道具；
  - 角色選擇與出戰順位（lineup）、球僮；
  - 單人紀錄、最佳成績、對戰電腦紀錄、線上對戰紀錄（onlineVs）；
  - 設定（每台裝置各自保存，不上傳）；
  - 預留欄位：教學狀態、已解鎖球場、服裝、球桿。
- 自動存檔時機：
  - 立即寫入：完成球洞或比賽（結算）、取得獎勵、購買、確定選角；
  - 防抖 600ms 寫入：更換道具與設定；
  - 返回大廳、切到背景、`pagehide` 時也會寫入。
  - 不會每個影格或每秒寫入。

## 6. 訪客升級正式帳號（UID 不變）
1. 在「註冊並綁定帳號」填入暱稱、信箱、密碼（至少 8 字）並再次確認。
2. 先把訪客進度推送到雲端，因為訪客也有自己的 UID。之後不論在哪個瀏覽器點認證信，都能找回同一份進度。
3. 用 `auth.updateUser({ email })` 把信箱綁到**原本的匿名使用者**，不使用 `signUp`。完成後比對回傳的 UID，與原本不一致就停止。
4. 密碼只留在記憶體裡。顯示「認證信已送出，請前往電子信箱完成帳號驗證。」，並提供：返回遊戲、重新整理認證狀態、重新寄送（60 秒冷卻）、修改錯誤信箱。
5. 「重新整理認證狀態」會呼叫 `auth.getUser()` 向伺服器確認，前端從不自行判定「已認證」。確認後依序：
   - 用 `updateUser({ password })` 設定密碼；
   - 把訪客存檔槽整份搬到 `acct:<uid>`；
   - 推送雲端，並更新公開暱稱。
6. 如果是在其他瀏覽器（例如 Gmail App）點認證信，那裡會顯示「設定密碼」畫面，並從雲端讀取同一份進度。
7. 認證完成前，訪客可以照常遊玩，進度不受影響。

## 7. 登入既有帳號（與升級不同）
- 登入前先保存訪客進度並備份訪客 Session，同時提示玩家「訪客進度保留在本裝置，不會合併」。
- 登入後切換到 `acct:<uid>` 存檔槽並讀取雲端存檔，**不會**把訪客的金幣、道具相加進來。
- 登出時：
  - 先同步一次（最多等 6 秒）；
  - 用 `signOut({ scope: 'local' })` 清除這台裝置的 Session；
  - 用備份找回原本的訪客 UID，回到訪客存檔槽。
- 本機存檔不會被刪除。
- 安全的訪客進度合併**尚未實作**，所以不宣稱可以自動合併。

## 8. 忘記密碼與重設密碼
- `resetPasswordForEmail(email, { redirectTo: ...?auth=recovery })`。畫面一律顯示「如果此信箱已註冊且寄信服務可用，將會收到密碼重置信。」，不透露帳號是否存在。
- 只有寄信額度、寄信服務限制、網路或伺服器錯誤會顯示真正的錯誤訊息。
- 點信中連結後會帶著 `type=recovery` 開啟「重設密碼」畫面（同時處理 `PASSWORD_RECOVERY` 事件）。
- 輸入新密碼與確認後呼叫 `updateUser({ password })`，接著 `signOut({ scope: 'others' })` 讓其他裝置的舊 Session 失效。
- 連結過期或已使用（`error_code=otp_expired`）時，顯示「連結已過期或已使用，請重新申請」並開啟帳號面板重新申請。
- 必須有伺服器簽發的 Recovery Session 才能改密碼；只知道信箱無法修改。

## 9. 雲端同步與衝突處理
- 只有正式帳號會定期同步；訪客只在綁定信箱時上傳一次。
- 同步時機都由事件觸發：開機或登入、結算、購買、改暱稱、返回大廳（至少間隔 20 秒）、切到背景、登出。不輪詢。
- `push(baseRev, data, txId)` 用 `pg_advisory_xact_lock` 序列化，`base_rev` 做樂觀鎖：
  - **伺服器版本較新 → `conflict`**：改用雲端資料，本機版本另存 `conflict:*` 備份，並提示玩家。舊手機重新上線不會覆蓋新進度。
  - **同一個 `txId` 重送** → 只寫入一次。
  - **合理性檢查**：金幣 0～99,999,999、等級 1～100、道具 0～999；單次推送的金幣增量不可超過 200,000、等級增量不可超過 10。違反時回傳 `rejected`，客戶端還原為伺服器版本。
- 設定（音量、畫質、操作）不上傳，每台裝置各自保存。
- **線上對戰獎勵**由伺服器發放：`sg_claim_online_reward` 依 `sg_match_results` 判定勝負（勝 300、平 60），每場每人只能領一次（`sg_reward_claims`）。正式帳號直接寫入雲端金幣；訪客由伺服器確認後才加到本機。

## 10. RLS 與資料安全
- `sg_saves`、`sg_reward_claims`：玩家只能讀取自己的資料（`user_id = auth.uid()`）；寫入只能經過 Edge Function（service_role）。
- 所有新 RPC 都收回 public、anon、authenticated 的執行權，只授權 service_role。
- 公開資料 `sg_profiles` 只有暱稱和出戰角色，自己可讀，不包含電子信箱（信箱只存在 `auth.users`）。
- 客戶端顯示的信箱會遮罩，例如 `e******1@gmail.com`。
- 不信任玩家修改過的 IndexedDB 或 localStorage：線上成績與獎勵由伺服器決定，雲端存檔有合理性檢查。
- **限制：** 單人模式在玩家裝置上執行，伺服器只能擋下明顯的竄改，無法逐桿驗證單人遊戲的獎勵。

## 11. 寄信服務：Brevo 免費方案（2026-12-04 設定完成）
- Supabase 後台 Authentication → Emails → SMTP Settings 已開啟自訂 SMTP：
  | 欄位 | 設定 |
  |---|---|
  | 寄件信箱 | eltos1024@gmail.com（Brevo 已驗證的寄件人） |
  | 寄件人名稱 | 飛天高球 Sky Golf |
  | 主機／連接埠 | smtp-relay.brevo.com／587 |
  | 帳號 | Brevo SMTP 登入帳號（Brevo → SMTP & API 頁面可查） |
  | 密碼 | 飛天高球專用 SMTP 金鑰 `supabase-skygolf`（由擁有者本人貼上；只存在 Supabase 加密欄位，不在程式碼或文件中） |
- 金鑰獨立：不共用月光酒館的 `supabase-moonlight` 金鑰，也沒有使用世界寫真館的任何寄信設定。
- 金鑰期限：建立日起一年（2027-12-04）；**連續 90 天沒有寄信也會自動失效**。失效時到 Brevo 產生新金鑰，再貼到 Supabase 密碼欄即可，程式不需修改。
- 額度：Brevo 免費方案每天 300 封；Supabase 開啟自訂 SMTP 後認證信上限為每小時 30 封（可在 Authentication → Rate Limits 調整）。
- 信件範本（中文）：
  - 綁定信箱（Change email address）：主旨「【飛天高球】請確認你要綁定的電子信箱」
  - 重設密碼（Reset password）：主旨「【飛天高球】重設你的密碼」
  - 連結回到 Site URL `https://skygolf.dpdns.org`（允許跳轉：skygolf.dpdns.org、eltos00.github.io/SkyGolf、localhost:5173）。
- 到達率：寄件人目前是 Gmail 免費信箱，部分信箱可能把信歸到垃圾郵件。之後可在 Brevo 驗證 `skygolf.dpdns.org` 網域（DKIM／DMARC 的 DNS 紀錄），再把寄件信箱改成該網域的地址。
- 寄信失敗時遊戲照實顯示錯誤（額度已滿、寄信服務錯誤），不會假裝寄出成功。

## 12. 測試結果
| # | 項目 | 結果 |
|---|---|---|
| 本機 SQL | `npm run test:net`：37 項，包含雲端存檔 11 項（樂觀鎖、交易 ID、增量上限、負數、RLS 讀寫、獎勵只能領一次、非參賽者不能領） | 37/37 通過 |
| 1 | 訪客自動建立、重新整理後恢復同一個 UID 與進度 | 見交付時的實測紀錄 |
| 2 | 訪客綁定信箱 → 認證 → 設定密碼，UID 與進度不變 | **需要你的信箱收信**（預設寄信服務只寄給組織成員） |
| 3 | 正式帳號在另一台裝置登入、舊裝置不能覆蓋 | 伺服器邏輯已測（conflict）；跨裝置實測需在第 2 項完成後進行 |
| 4 | 忘記密碼 → 重設 → 重新登入；無效連結不能改密碼 | **需要你的信箱收信** |
| 5 | 訪客與正式帳號線上對戰 | 對戰流程沿用 V3.7，已實測；正式帳號對戰需在第 2 項完成後進行 |

## 13. 尚未完成的設定
- [x] 設定免費 SMTP（Brevo，第 11 節）
- [ ] 用你的信箱實際完成第 2、3、4 項測試
- [ ] 訪客進度與既有正式帳號的「安全合併」（目前不提供，兩份資料分開保存）
- [ ] 帳號面板的頭像目前使用出戰角色頭像，沒有新增點陣美術
