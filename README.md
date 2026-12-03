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
目前版本：V3.5（package.json 3.5.0）——12 名角色、晴羽背後視角測試、低功耗排程、WebP 美術管線。
尚未實作：雙人線上對戰、玩家對電腦（AI 對手）。

## 美術資源
- `public/`：正式部署用 WebP（由 `npm run assets:optimize` 產生）
- `assets/source/public/`：原始美術（PNG／GIF，保留不部署）
- `assets/art_batch02/`、`assets/characters_batch03/`、`assets/environment/`：使用者交付的原始美術批次
- `npm run assets:audit | optimize | verify | report | watch`

## 文件
`docs/GAME_DESIGN.md`、`docs/ART_REQUESTS.md`、`docs/PERFORMANCE_OPTIMIZATION.md`、`docs/ASSET_OPTIMIZATION.md`

## 環境變數
複製 `.env.example` 為 `.env.local`。真實金鑰不可提交。
