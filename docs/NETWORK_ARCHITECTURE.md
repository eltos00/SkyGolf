# 飛天高球 Sky Golf — 雙人線上對戰架構（V3.7）

> 狀態（2026-12-03）：專屬 Supabase 專案 `skygolf`（ref `gryaulrcrxqeftiqewwi`，東京 ap-northeast-1）已建立；
> migration 0001、0002 已套用；Edge Functions `sg-room`、`sg-match`、`sg-shot` 已部署（verify_jwt 開啟）。
> 本機資料庫邏輯測試 26/26 通過；Edge Function 打包檔在 Node 模擬環境驗證過擊球結果與前端一致、非白名單來源回 403。
> 匿名登入已開啟；儲存庫改為公開，GitHub Pages 已上線，正式網址 **https://skygolf.dpdns.org/**（DigitalPlat 免費網域，DNS 由 DigitalPlat 管理：4 筆 A、4 筆 AAAA 指向 GitHub Pages，www 為 CNAME；網域到期日 2027-12-03，到期前 120 天內可免費續約）。
> 線上煙霧測試（從 Pages 網域實際呼叫）：匿名登入 → 建房 → 加入 → 準備 → 開始 → 伺服器擊球（PERFECT，首桿約 2.9 秒含冷啟動）→ 同 shotId 重送只算一次 → 輪到對手 → 離開，全部成功。
> **尚未完成：兩台真實裝置在遊戲畫面中跨網路對戰驗收。**
> 注意：claude.ai 的 artifact 頁面禁止連線到外部網站，線上對戰只能在 GitHub Pages（或本機 `npm run dev`）上使用。

## 1. 總覽

| 層 | 技術 | 責任 |
|---|---|---|
| 前端 | Vite + TypeScript + Babylon.js | 輸入、畫面、播放伺服器回傳的球路；不決定任何正式結果 |
| 身分 | Supabase Auth 匿名登入（之後可綁定 Email） | 每台裝置一個 `user_id`，存在 `localStorage['sg-auth']` |
| 權威邏輯 | Supabase Edge Functions（Deno） | 驗證輸入、跑物理（`resolveShot`）、寫入結果 |
| 一致性 | Postgres RPC（`security definer`，僅 service_role 可執行） | advisory lock 序列化同一場比賽、回合／版本檢查、冪等 |
| 即時 | Realtime `postgres_changes` 監聽 `sg_match_events` | 推播事件；RLS 讓非成員收不到 |
| 本機 | IndexedDB `sg-local` | 最近房間、歷史紀錄（離線可讀） |

核心原則：**客戶端只送「擊球輸入」，伺服器算出結果**。球位、桿數、回合、勝負只有 Edge Function 透過 RPC 能寫。

## 2. 專案隔離

- 使用飛天高球**專屬** Supabase 專案；不共用其他任何專案的 URL、Key、使用者、資料表、Edge Functions 或 Secret。
- 前端只讀 `VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY`；程式中沒有任何預設或備援連線。
- 缺少環境變數 → 線上卡片顯示「伺服器設定未完成」，訓練模式與對戰電腦照常運作。
- Service Role Key 只存在 Edge Functions 執行環境（Supabase 自動注入 `SUPABASE_SERVICE_ROLE_KEY`），永不進前端或儲存庫。

## 3. 資料庫（`supabase/migrations/0001_sg_core.sql`）

RLS 輔助函式 `sg_is_member`、`sg_match_room` 放在 `sg_private` schema（migration 0002；不經 REST 暴露，只給 authenticated 在 policy 內使用）。

| 資料表 | 內容 | 客戶端權限 |
|---|---|---|
| `sg_profiles` | 暱稱、角色 | 自己可讀／新增；只可改 `nickname`、`char_id` |
| `sg_rooms` | 6 碼房號（不含易混淆字元）、房主、公開與否、狀態 | 成員可讀 |
| `sg_room_members` | 座位、準備狀態、角色 | 成員可讀 |
| `sg_matches` | `version`、`turn_user`、`turn_id`、標準桿、風、發球台、球洞 | 成員可讀 |
| `sg_match_players` | 球位、桿數、完成／進洞、結果 | 成員可讀 |
| `sg_shots` | `id` = 客戶端 shotId、輸入、結果、狀態（reserved/committed/failed） | 成員可讀已提交者 |
| `sg_match_events` | `room_id`、`match_id`、`version`、`type`、`payload` | 成員可讀（Realtime） |
| `sg_match_results` | 勝者、win/draw、摘要、原因 | 成員可讀 |
| `sg_rate_limits`、`sg_request_stats` | 頻率限制、請求統計 | 無 |

所有表都啟用 RLS；權威表**沒有**任何 insert/update/delete policy。

### RPC（全部 `revoke` 自 public/anon/authenticated，只授權 service_role）
- `sg_room_create`、`sg_room_join`（重複加入冪等，不佔新座位；滿 2 人回 `ROOM_FULL`）
- `sg_room_ready`、`sg_room_leave`（比賽中離開＝`FORFEIT` 判負；房主離開自動移交）
- `sg_match_start`（僅房主、全員準備、≥2 人；開球順序依座位）
- `sg_shot_reserve` → `sg_shot_commit` / `sg_shot_fail`
- `sg_finish_match`、`sg_room_snapshot`、`sg_match_snapshot`、`sg_emit`、`sg_rate_hit`、`sg_stat_hit`、`sg_cleanup`

### 擊球一致性
1. `reserve`：`pg_advisory_xact_lock(match)`；同一 shotId 已提交 → 直接回傳原結果；檢查 `turn_user`、`turn_id`、`version`；同一回合已有進行中的預留且未超過 30 秒 → `SHOT_IN_PROGRESS`；超過 30 秒的預留標記 failed。
2. Edge Function 用**預留時存下的輸入與球位**執行 `resolveShot`（與前端同一份 `rules.ts`）。
3. `commit`：再次加鎖；更新球員；決定下一位（尚未開球者依座位 → 之後離洞最遠者先打）；`version+1`；產生新 `turn_id`；寫 `shot` 事件；全員完成則結算。
4. `(match_id, turn_id)` 唯一索引（排除 failed）保證每回合只會有一桿成立。

## 4. Edge Functions

| 函式 | 動作 | 限制 |
|---|---|---|
| `sg-room` | `create`、`join`、`leave`、`ready`、`start`、`list`（公開房間） | create 5/分；join 10/分、60/時 |
| `sg-match` | `snapshot`、`events(afterId)` | 僅成員 |
| `sg-shot` | `shoot`、`status(shotId)` | 驗證：power ≤ 105、accPos ∈ [-5, 110]、球桿合法、heading 有限值 |

共用：`_shared/http.ts`（CORS 白名單 `SG_ALLOWED_ORIGINS`、JWT 驗證、錯誤碼對應 HTTP 狀態與 retryable、request id、統計）、`_shared/course.ts`（標準桿、發球台、球洞、隨機風）、`_shared/game/*`（由 `npm run sync:shared` 從 `src/game` 複製，確保前後端物理完全一致）。

線上對戰暫不開放特殊球技與道具（避免雙方能量／庫存不對等）。

## 5. 客戶端流程（`src/net/*`、`src/game/round.ts`）

```
大廳 → 多人對戰 → 線上對戰 → 建立／輸入房號／公開房間列表／邀請連結 #room=CODE
房間：成員、準備、開始（房主）、複製邀請、連線狀態
開始 → match_start 事件 → 兩端進入同一洞（同風、同發球台）
輪到自己：正常操作 → shoot(shotId) → 等待伺服器 → 播放伺服器球路
輪到對手：鎖定輸入 → 收到 shot 事件 → 播放對手揮桿與球路
match_finish → 結算畫面（勝利 +300 金幣）→ 回到房間／再戰
```

### 斷線與重連
- Realtime 頻道斷線 → 指數退避重新訂閱；`online`／`visibilitychange` 時立即補齊。
- 補齊：`events(afterId)` + `snapshot`；事件以 id 去重；版本跳號 → 直接以快照重新同步。
- 擊球逾時 → 先查 `status(shotId)`，再以**相同 shotId** 重送（最多 3 次），不會重複計桿。
- 等待伺服器超過 45 秒 → 以快照強制重新同步。
- 重新整理頁面 → 匿名身分保留，`lastRoom` 自動重新加入（不佔新座位）。

## 6. 測試

### 已完成：本機資料庫邏輯測試（`npm run test:net`）
以 PGlite（PostgreSQL WASM）載入實際 migration，替身 `auth.uid()`、角色與 publication，以實際 `resolveShot` 物理打完整一洞。**26 / 26 通過**：

- 建房、錯誤房號、加入、滿房、重新加入不佔座位
- RLS：非成員讀不到房間；玩家無法直接改桿數或回合
- 未準備／非房主不能開始
- 開球順序、非本人回合拒絕
- 相同 shotId 重送只算一次；過期回合拒絕；預留後中斷可用同 shotId 恢復
- 打完一洞（範例：A 6 桿、B 4 桿 PAR → B 勝）、事件版本連續、`match_finish`
- 再戰、比賽中離開判負、頻率限制 10 次／分

這是**本機邏輯測試**，不是跨裝置驗收，也沒有測到真正的 Realtime、Edge Functions 執行環境或網路延遲。

### 尚未完成（部署後才能做）
- [x] 建立專屬 Supabase 專案 `skygolf`
- [x] Authentication → Sign In / Providers → 開啟 Allow anonymous sign-ins
- [x] 套用 migration 0001、0002；部署 sg-room、sg-match、sg-shot
- [x] 允許來源：Edge Function Secret `SG_ALLOWED_ORIGINS` = `https://skygolf.dpdns.org,https://www.skygolf.dpdns.org,https://eltos00.github.io`；程式內建清單同步加入（下次部署生效）
- [x] 前端公開連線資訊：`pages.yml` 內建飛天高球專屬專案的 URL 與 publishable key（可用 Repository Variables 覆蓋）；本機 `.env.local`（不提交）
- [x] GitHub Pages：儲存庫改公開，Source = GitHub Actions，https://eltos00.github.io/SkyGolf/
- [ ] 兩台真實裝置（含 vivo X200 Pro）跨網路對戰：建房、邀請連結、輪流擊球、切背景／斷網重連、離開判負
- [ ] 排程 `sg_cleanup()`（pg_cron，清理過期房間與頻率紀錄）

## 7. 部署指令（專屬專案建立後）

```bash
supabase link --project-ref <skygolf-project-ref>
supabase db push
npm run sync:shared
supabase functions deploy sg-room sg-match sg-shot
supabase secrets set SG_ALLOWED_ORIGINS=https://eltos00.github.io
# 前端
VITE_SUPABASE_URL=https://<ref>.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=<publishable key> npm run build
```

GitHub Actions：`.github/workflows/supabase-deploy.yml`（手動觸發、需 `production` 環境核准，使用 Secrets `SUPABASE_ACCESS_TOKEN`、`SUPABASE_PROJECT_REF`、`SUPABASE_DB_PASSWORD`）；`.github/workflows/pages.yml`（推送 main 時建置並部署 GitHub Pages，使用 Variables `VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY`）。
