# 《飛天高球》美術需求清單

規則：每批只列目前真正影響遊戲品質/功能的素材，批次之間不重複。
共通風格（每條提示詞都已內含）：日系動漫 3D 賽璐璐感插畫、與現有晴羽/標題主視覺同一畫風、明亮高彩度、乾淨線條。

## 交付狀態（2026-12-03）
- 已交付並導入：A01 推桿、A02 反應、A03 可可、A04 球桿圖示、B01 載入背景、B02 Logo、B03 大廳、B04 選角、B05 遠景島嶼、B06 懸崖貼圖、B07 繩索圍欄、B08 特效、B09 標題。
- A06 成績字樣：七張全部交付並導入（SKY SHOT!、HOLE IN ONE 於第三批補齊）。
- 第三批人物（V3.3）：11 名角色全身立繪＋揮桿 GIF 已導入（艾莉絲缺立繪）；原始檔存於 `assets/characters_batch03/`。
- 原始檔存於 `assets/art_batch02/`。

---

## 第 01 批（第一關試玩後提出）

### A01｜晴羽 推桿動畫圖集
- 用途：果嶺推桿（目前暫借一般揮桿格，畫面上是拿木桿推球）
- 優先：★★★★★（影響推桿手感與正確性）
- 格式：PNG 透明背景，8 格橫排圖集，每格 460×444 px（與現有揮桿圖集相同）
- 角度：與現有揮桿圖集相同的側面/四分之三角度，面向畫面右方
- 動作：0 推桿準備（定格）→1 小幅後拉→2 後拉頂點→3 前推→4 接觸球（球不畫入）→5 送桿→6 收桿→7 抬頭看球
- 定位點：雙腳腳底中心約 (176,434)，推桿頭接觸點約 (370,421)，與揮桿圖集一致
- 存放：`public/art/char/haneu/putt.png`
- 提示詞：
  `anime cel-shaded game sprite sheet, 8 frames in a single row, each frame 460x444, transparent background, the same brown-ponytail golf girl in white sleeveless top, pink plaid pleated skirt, white thigh-high socks with pink stripes, pink-white visor with flower, white-pink golf shoes, holding a slim silver PUTTER (not a driver), side three-quarter view facing right, putting stroke sequence: address, small backswing, top of backswing, forward stroke, impact, follow-through, finish, look up at the ball, feet planted at the same position in every frame, no ball, no shadow, no background, consistent scale and line art`

### A02｜晴羽 反應動畫圖集（歡呼／失誤）
- 用途：Birdie 以上歡呼、進洞慶祝、OB/落水失望反應
- 優先：★★★★
- 格式：PNG 透明背景，2 組各 4 格（共 8 格橫排），每格 460×444 px
- 動作：歡呼 0 握拳→1 跳起雙手高舉→2 空中→3 落地比 V；失誤 4 雙手抱頭→5 垂肩→6 嘆氣→7 重新打起精神
- 定位點：腳底 (176,434)
- 存放：`public/art/char/haneu/react.png`
- 提示詞：
  `anime cel-shaded game sprite sheet, 8 frames in one row, 460x444 each, transparent background, the same brown-ponytail golf girl in pink plaid skirt and white sleeveless golf top, holding a driver, frames 1-4 joyful celebration (fist pump, jump with both arms up, mid-air, landing with V sign and wink), frames 5-8 disappointment (hands on head, slumped shoulders, sigh, cheering herself up), three-quarter view facing right, feet anchored at the same spot, no background, no shadow`

### A03｜球僮「可可」完整透明立繪 + 動作
- 用途：球場內球僮（目前由參考圖去背暫用，尾巴遺失、右手被裁切）
- 優先：★★★★
- 格式：PNG 透明背景，4 格橫排，每格 320×400 px
- 動作：0 待機、1 鼓掌、2 跳起歡呼、3 失望垂耳
- 定位點：腳底中心 (160,392)
- 存放：`public/art/caddie/coco.png`
- 提示詞：
  `anime chibi cat caddie mascot sprite sheet, 4 frames in a row, 320x400 each, transparent background, chubby grey-and-white tabby cat standing on two legs, aviator cap with blue goggles, navy blue jacket with gold star badge, striped fluffy tail fully visible, frames: idle smile, clapping paws, jumping cheer with arms up, sad droopy ears, full body, consistent scale, no background, no shadow, clean cel shading`

### A04｜14 支球桿圖示
- 用途：左下球桿徽章（目前所有球桿都顯示木桿圖）、球桿選擇面板
- 優先：★★★
- 格式：PNG 透明背景，單張 1792×128（14 格 128×128 橫排），順序 1W 3W 5W 3I 4I 5I 6I 7I 8I 9I PW SW LW PT
- 存放：`public/art/ui/clubs.png`
- 提示詞：
  `game UI icon sheet, 14 golf club head icons in one row, 128x128 each, transparent background, glossy fantasy anime game style matching a blue crystal driver icon, order: driver, 3-wood, 5-wood, irons 3 to 9, pitching wedge, sand wedge, lob wedge, putter, each club head at the same angle, metallic silver with blue crystal accents, soft highlight, no text`

### A05｜碧海晴灣 360° 天空全景
- 用途：球場天空與遠景（目前為程式漸層天空 + 參考圖裁切的浮空城堡）
- 優先：★★★
- 格式：WebP/JPG，4096×2048 等距長方投影（equirectangular），地平線在正中
- 存放：`public/art/course/bihai/sky.webp`
- 提示詞：
  `equirectangular 360 panorama skybox, 4096x2048, anime fantasy tropical sky, bright blue sky with large fluffy white cumulus clouds, distant floating island castle with waterfalls on one side, distant lighthouse island and turquoise ocean horizon, soft sunlight, the horizon line exactly at the vertical center, lower half only distant ocean, no ground, no characters, no text, seamless left-right edges`

### A06｜成績字樣美術
- 用途：SKY SHOT!、HOLE IN ONE、ALBATROSS、EAGLE、BIRDIE、PAR、BOGEY 演出字（目前為 CSS 字）
- 優先：★★
- 格式：PNG 透明背景，每張 1024×256
- 存放：`public/art/ui/text/{skyshot,holeinone,albatross,eagle,birdie,par,bogey}.png`
- 提示詞（每張替換文字）：
  `game logo text "SKY SHOT!", bold italic arcade lettering, golden gradient fill with white highlight, thick navy blue outline, sparkles and small star bursts, transparent background, 1024x256, anime golf game style`

---

## 第 02 批（V3.2 環境導入後提出）

> 第 01 批 A05「360° 天空全景」已由使用者提供的碧海晴灣天空盒（02_tropical_skybox）取代，不再需要。

### B01｜載入畫面大背景（無 Logo）
- 用途：進入球場前的載入畫面（目前暫用天空盒局部 + 柔化 Logo）
- 優先：★★★★
- 格式：WebP，2800×1260（20:9，vivo X200 Pro 原生比例），中央上方保留 Logo 安全區（約寬 50%、高 30%）留白天空，下方 15% 保留讀取條區域
- 存放：`public/art/ui/loading_bihai.webp`
- 提示詞：
  `anime fantasy golf game loading screen background, 2800x1260, wide 20:9, bright tropical island golf course seen from the sea, turquoise lagoon, white sand beach, palm trees, a blue-domed gazebo on a cliff with waterfalls, a floating castle island with waterfalls in the sky on the right, large fluffy cumulus clouds, open clear sky area in the upper center for a title logo, calm water in the lower 15 percent, cel-shaded, vivid colors, no text, no logo, no characters, no UI`

### B02｜遊戲 Logo 正式透明版
- 用途：標題、載入畫面、球場左上角（目前 logo 為含樹葉背景的矩形截圖，只能用橢圓羽化遮罩柔化）
- 優先：★★★★★
- 格式：PNG 透明背景，2048×700，Logo 外圍保留 40px 透明邊界，含白色外描邊與淡藍外光（讓任何背景都能貼合）
- 存放：`public/art/ui/logo.png`（同時輸出 512×175 小圖 `logo_small.png`）
- 提示詞：
  `game title logo "飛天高球" with "SKY GOLF" subtitle, transparent background, same design as the existing logo: bold Chinese brush-style characters, 飛天 in white with blue outline, 高球 in yellow with deep blue outline, a white golf ball with a blue swoosh wave on the right, wing-like splash under the text, thick white outer stroke plus soft light-blue outer glow, clean alpha edges, no background, no leaves, no sky, 2048x700`

### B03｜大廳背景 無數值版
- 用途：大廳畫面（目前參考圖上烤有鑽石 3,680、體力 120/120 等數值；規格禁止體力限制）
- 優先：★★★★
- 格式：WebP，2800×1260，所有按鈕外框、數值、文字一律不畫（由程式 UI 疊上）；角色站位、按鈕位置與現有大廳參考圖相同
- 存放：`public/art/screens/lobby_clean.webp`
- 提示詞：
  `anime fantasy golf game lobby background, 2800x1260, same scene and composition as the existing lobby: sunny clubhouse terrace overlooking a tropical golf course and sea, floating islands in the sky, the brown-ponytail golf girl standing center-left, empty space where UI panels go, no buttons, no numbers, no currency, no stamina bar, no text, cel-shaded, vivid`

### B04｜角色選擇畫面 20:9 原生重繪（取代被拉寬的版本）
- 用途：選角畫面。原本 16:9 參考圖用程式拉寬到 2:1 時，文字、面板和人物都被橫向拉伸（使用者回報），已停用拉寬版，暫時改回原圖＋左右模糊補邊
- 優先：★★★★★
- 格式：WebP，2800×1260（20:9），**直接以 20:9 構圖重畫**，不可由 16:9 拉伸；所有元素比例須與原圖一致（圓形保持正圓、文字不得變寬）
- 版面（由左到右）：左上 Logo＋「選擇角色」標題；左側 3 個分類頁籤＋4×3 角色頭像格（12 格，可選中框）；中央晴羽全身立繪、球袋、球僮可可、圓形展示台、左右切換箭頭；右側角色資料面板（名稱、CV、介紹、5 項能力條、專屬球技、球技預覽圖）；底部：左「返回」、中「玩家名稱」輸入框＋骰子、右「確定選擇」金色翅膀按鈕。多出的寬度放在角色區與左右兩側的場景
- 存放：`public/art/screens/select_wide.webp`（交付後我會重新標定所有點擊熱區）
- 提示詞：
  `anime fantasy golf game character select screen, native 2800x1260 ultra-wide 20:9 composition, NOT stretched, all circles perfectly round and all text at normal proportions, left side: game logo "飛天高球 SKY GOLF", title "選擇角色", three filter tabs (全部, 女球手, 男球手), a 4x3 grid of 12 anime character portrait cards with names, the first card highlighted in gold; center: full-body brown-ponytail golf girl in pink plaid skirt and white sleeveless top holding a driver, a pink-white golf bag, a chubby grey cat caddie with aviator goggles, glowing circular stage, gold left and right arrows; right side: character info panel with name 晴羽, five colored stat bars, special skill card and a small skill preview picture; bottom: back button, player name input box with a dice icon, large gold winged "確定選擇" button; background: marble terrace with balustrade, flowers, tropical sea, lighthouse cliff with waterfall, floating castle island in a bright blue sky, cel-shaded, vivid`

### B09｜標題畫面 20:9 原生重繪
- 用途：標題畫面。目前同樣是 16:9 原圖以程式拉寬到 20:9，有變形風險
- 優先：★★★★
- 格式：WebP，2800×1260，構圖、Logo 與按鈕位置同現有標題圖，多出的寬度補在左右場景；不可由 16:9 拉伸
- 存放：`public/art/screens/title_wide.webp`
- 提示詞：
  `anime fantasy golf game title screen, native 2800x1260 ultra-wide 20:9 composition, NOT stretched, same design as the existing title screen: large game logo "飛天高球 SKY GOLF" in the upper center, the brown-ponytail golf girl and cat caddie, tropical island golf course, turquoise sea, floating castle island and airship in a bright sky, start buttons at the bottom, extra scenery on the far left and right, cel-shaded, vivid, all text and circles at correct proportions`

### B05｜碧海晴灣 遠景島嶼與度假村島（透明）
- 用途：取代目前程式產生的綠色遠山/燈塔島/度假村島地形（目前為頂點色塊，與原畫質感落差最大的項目）
- 優先：★★★★
- 格式：PNG 透明背景圖集 2048×2048，6 個物件：燈塔小島（含燈塔、小屋）、度假村島（會館、風車、白屋、棧橋）、兩座遠方綠色山島、一座遠方瀑布台地、一組小礁石群；每個物件底部為海平面切齊線
- 存放：`public/env/blue_bay/far_islands/atlas.webp`
- 提示詞：
  `game asset sprite atlas, 2048x2048, transparent background, 6 separate anime fantasy tropical islands seen from the side at sea level: a small rocky island with a red-white lighthouse and a cottage, a resort island with a white clubhouse, windmill, white houses and a wooden pier, two distant green mountain islands, a tall plateau island with waterfalls, a cluster of small reef rocks, each island cut flat at the waterline, cel-shaded, vivid, consistent lighting from the upper right, no water around them, no shadows on the background`

### B06｜海岸懸崖連續側面貼圖
- 用途：球道兩側懸崖的立面（目前用岩石磚三向投影，缺少原畫裡岩壁上方垂草與花的層次）
- 優先：★★★
- 格式：WebP，2048×512，左右無縫可平鋪；上緣 15% 為垂落草皮與小花，下緣為濕潤深色岩石
- 存放：`public/env/blue_bay/terrain/cliff_side.webp`
- 提示詞：
  `seamless horizontally tileable texture, 2048x512, anime tropical sea cliff face seen from the front, grey-beige layered rocks, grass and small pink flowers hanging over the top edge, darker wet rock at the bottom edge, cel-shaded painterly game texture, even lighting, no sky, no water, tileable left and right`

### B07｜繩索木樁圍欄（單段）
- 用途：海岸邊安全圍欄（參考圖 11/12 為木樁＋粗麻繩；目前為程式產生的木板圍欄）
- 優先：★★
- 格式：PNG 透明背景，1024×256，一段 = 左右各一根木樁 + 兩條下垂麻繩；左右木樁切在圖片邊緣中心，可首尾相接
- 存放：`public/env/blue_bay/buildings/rope_fence.png`
- 提示詞：
  `game asset, transparent background, 1024x256, one segment of a rope fence: two short round wooden posts at the far left and far right edges, two thick beige ropes sagging between them, anime cel-shaded, front view, seamlessly connectable end to end, no ground, no shadow`

### B08｜擊球與落地特效圖集
- 用途：沙坑爆沙、草地揚屑、落入球洞閃光、精準 PERFECT 擊球光圈（目前為程式粒子）
- 優先：★★★
- 格式：PNG 透明背景，2048×512，4 組 × 4 格動畫（每格 256×256，上下兩排）：爆沙、草屑、球洞星光、擊球光圈
- 存放：`public/art/fx/impact.png`
- 提示詞：
  `game VFX sprite sheet, transparent background, 2048x512, 4 effects with 4 animation frames each, 256x256 per frame: white sand burst explosion, green grass and dirt divot spray, golden sparkle star burst rising from a golf hole, blue-white circular shockwave ring with sparkles, anime cel-shaded effects, bright, no background`

---

## 第 03 批（V3.3 十二名球手整合後提出）

### C01｜選角乾淨背景（無人物、無變動文字）
- 用途：選角畫面底圖。目前中央晴羽、球袋、可可是用程式局部修補移除的，天空、海面、欄杆與展示台光環有明顯修補痕跡（人物站上去後大多被遮住，但空隙看得出來）
- 優先：★★★★★
- 格式：WebP，2800×1260，與 `select_wide.webp` **完全相同的構圖與 UI 外框**；只拿掉中央人物、球袋、可可，以及右側面板內會變動的文字（名稱、介紹、能力條填色與數字、球技名稱與說明、預覽圖內容），左上第一張頭像改為一般藍框（不要金色選中框）
- 存放：`public/art/screens/select_bg.webp`
- 提示詞：
  `exact same image as the provided character select screen, same layout, same UI frames and positions, but with the center stage empty: remove the girl, the golf bag and the cat, show the full marble terrace, balustrade, sea, waterfall cliffs, floating castle and the glowing circular stage behind them; in the right info panel keep only the empty frames, icons and labels (remove the character name, description text, stat bar fills, numbers, skill name, skill text and the preview picture content); first portrait card with a normal blue frame, 2800x1260, anime cel-shaded, no characters in the center`

### C02｜大廳乾淨背景（無人物）
- 用途：大廳底圖。人物改為依目前球手動態顯示，原圖晴羽以程式修補移除，天空與地面有修補痕跡
- 優先：★★★★
- 格式：WebP，2800×1260，與 `lobby_clean.webp` 相同構圖，只移除中央晴羽與球桿（球袋、可可可保留或一併移除）
- 存放：`public/art/screens/lobby_bg.webp`
- 提示詞：
  `exact same lobby background as provided: sunny clubhouse terrace, balustrade, golf course and mountains, blue sky with clouds, golf bag on the left and the cat caddie, but with NO golf girl and no driver in the center, the terrace floor and sky fully visible where she stood, 2800x1260, anime cel-shaded, no UI, no text`

### C03｜晴羽正式全身立繪
- 用途：選角、大廳（目前暫用反應圖集第 1 格的握拳姿勢放大）
- 優先：★★★★
- 格式：PNG 透明，1024×1536，與其他 11 人立繪相同規格（全身、站姿、手持木桿）
- 存放：`assets/characters_batch03/haneu_portrait.png` → 腳本輸出 `public/art/char/haneu/portrait.png`
- 提示詞：
  `full body standing portrait, transparent background, 1024x1536, the brown-ponytail golf girl Haneu: pink-white visor with flower, white sleeveless golf vest with pink trim, pink plaid ruffled mini skirt, white thigh-high socks with pink stripes, white-pink golf shoes, holding a driver, one hand reaching forward with a bright smile, same art style and scale as the other eleven character portraits, no background, no shadow`

### C04｜艾莉絲正式全身立繪
- 用途：選角、大廳（目前暫用揮桿 GIF 第 1 格放大，解析度不足）
- 優先：★★★★
- 格式：PNG 透明，1024×1536
- 存放：`assets/characters_batch03/alice_portrait.png`
- 提示詞：
  `full body standing portrait, transparent background, 1024x1536, Alice the purple-haired witch golf girl: large purple witch hat with gold trim and star ornaments, long wavy purple hair, white and purple sleeveless top, purple ruffled skirt with ribbons, white thigh-high socks with gold bands, white-purple golf shoes, holding a purple driver, playful pose, same art style and scale as the other character portraits, no background, no shadow`

### C05｜十一名角色推桿動畫（每人一張）
- 用途：果嶺推桿。目前其他 11 人以「準備姿勢 + 程式小幅推動」暫代（手上仍是木桿）
- 優先：★★★★
- 格式：與晴羽 putt 相同：PNG 透明，8 格（可為 GIF 或橫排圖集），正面四分之三角度、與各人揮桿 GIF 同角度同比例，手持銀色推桿，腳位每格固定，不畫球
- 存放：`assets/characters_batch03/{id}_putt.gif`（sena、ruri、yukine、alice、shalin、shota、kain、soma、leo、leon、futo）
- 提示詞（每人替換角色描述）：
  `8-frame putting animation, transparent background, the same character and outfit as in the provided swing animation, same camera angle and scale, holding a slim silver PUTTER, frames: address, small backswing, top, forward stroke, impact, follow-through, finish, look up, feet fixed in every frame, no ball, no shadow`

### C06｜十一名角色反應動畫（每人一張）
- 用途：Birdie 以上歡呼、失誤沮喪。目前以收桿格輕跳／準備格下沉暫代
- 優先：★★★
- 格式：8 格（前 4 歡呼、後 4 失誤），規格同晴羽 react
- 存放：`assets/characters_batch03/{id}_react.gif`
- 提示詞：
  `8-frame reaction animation, transparent background, same character, outfit, angle and scale as the provided swing animation, frames 1-4 celebration (fist pump, jump with arms up, mid-air, landing with V sign), frames 5-8 disappointment (hands on head, slumped shoulders, sigh, cheer up), feet anchored, no background, no shadow`

---

## 其他已知暫用項目（之後批次再提）
- 其他 11 名角色、服裝、7 名球僮、其餘 5 座球場美術。
- 背景音樂與角色語音（目前只有程式合成音效）。
