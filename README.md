# 飛天高球 Sky Golf — 第一關試玩版

## 本機執行
```
npm install
npm run dev      # 開發
npm run build    # 產出 dist/
npx vite preview # 預覽建置
npx tsx tools/autoplay.ts   # 自動化球洞可達性測試
```
網址參數：`?play` 直接進第一洞、`?lobby` 大廳、`?select` 選角、`?debug` 顯示熱區框。

## 結構
- `src/game/physics.ts` 固定步進球體物理（可重現）
- `src/game/course.ts` 資料驅動球洞地形（`public/data/courses/*.json`）
- `src/game/shot.ts` 三段式擊球判定與擊球參數
- `src/game/sprite.ts` 通用 Sprite 動畫控制器（`public/data/characters/*.json`）
- `src/game/scene.ts` 3D 球場場景
- `src/game/round.ts` 單洞比賽流程、鏡頭、輸入
- `tools/crop_ui.py` 從參考美術裁切 HUD 按鈕

## 版本
目前版本：V3.9（package.json 3.9.0）——進階擊球：SHOT 長按擊球點面板（連續二維擊球點、前旋／後旋／側旋／複合旋轉）、力量鎖定後方向指令（手機方向鍵／方向鍵＋WASD）、8 種旋轉球、地形有效力量（埋入、坡度、球桿適性）、技巧獎金 GP（同桿數以 GP 定勝負）、待確認獎金與奇蹟進洞演出、對戰結算畫面（第六批美術 E01–E06）。V3.8：訪客自動身分、正式帳號、IndexedDB 存檔與雲端同步、背景音樂；12 名角色、對戰電腦、雙人線上對戰。

進階擊球文件：`docs/ADVANCED_SHOT_SYSTEM.md`、`docs/TERRAIN_PHYSICS.md`、`docs/SKILL_BONUS_SYSTEM.md`。短測：`npm run test:shot`（擊球規則）、`npm run test:net`（資料庫）、`node tools/v39_ui_probe.mjs`（介面，需先 `npm run build` 並啟動 `npx vite preview --port 4173`）。
大廳「快速開始」＝訓練模式（單人）；「多人對戰」／「比洞賽」→ 對戰電腦或線上對戰。
線上對戰：Supabase（匿名登入＋Postgres RLS＋Edge Functions 權威物理＋Realtime），詳見 `docs/NETWORK_ARCHITECTURE.md`、`docs/AUTH_AND_SAVE_SYSTEM.md`。未設定 `VITE_SUPABASE_URL`／`VITE_SUPABASE_PUBLISHABLE_KEY` 時線上按鈕顯示「線上設定未完成」，單人與對戰電腦不受影響。
資料庫邏輯測試：`npm run test:net`（本機 PGlite，非跨裝置驗收）

自動測試：`node tools/versus_test.mjs http://localhost:4173/ normal`（玩家回合以完美擊球代打，完整打完一洞並輸出結算）

## 美術資源
- `public/`：正式部署用 WebP（由 `npm run assets:optimize` 產生）
- `assets/source/public/`：原始美術（PNG／GIF，保留不部署）
- `assets/art_batch02/`、`assets/characters_batch03/`、`assets/environment/`：使用者交付的原始美術批次
- `npm run assets:audit | optimize | verify | report | watch`

## 文件
`docs/GAME_DESIGN.md`、`docs/ART_REQUESTS.md`、`docs/PERFORMANCE_OPTIMIZATION.md`、`docs/ASSET_OPTIMIZATION.md`、`docs/NETWORK_ARCHITECTURE.md`、`docs/AUTH_AND_SAVE_SYSTEM.md`

字型：芫荽 Iansui（SIL OFL 1.1，`public/fonts/iansui/OFL.txt`）

## 環境變數
複製 `.env.example` 為 `.env.local`。真實金鑰不可提交。
