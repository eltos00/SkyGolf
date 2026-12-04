# 《飛天高球》音樂與音效需求清單

規則：只列目前遊戲裡**已經存在的畫面或時機**需要的音樂；尚未開發的模式（單人巡迴賽、錦標賽、其他球場）等開發時再列。
共通風格（每條提示詞都已內含）：明亮的日系動漫遊戲配樂、熱帶度假島嶼、清爽輕快、空氣感；純器樂、**不要人聲歌詞**；不可模仿任何現有遊戲或動畫的旋律。

## 交付狀態（2026-12-04）
- 已交付並導入：
  - `hall`：大廳、標題、選角，循環播放。
  - `bay`：練習場（碧海晴灣），循環播放。
- 原始檔存放在 `assets/source/audio/`。
- 導入時由程式轉成兩種格式：Opus 64 kbps（`*.opus.ogg`）與 AAC 80 kbps（`*.m4a`，給 iOS Safari）。每首 3 分鐘約 1.4～1.8 MB。

## 交付格式（全部適用）
- **檔案：** WAV 44.1 kHz／16-bit 或 24-bit 最佳；也可以給 320 kbps MP3 或 OGG。我會壓縮、轉檔並放到 `public/audio/`。
- **循環曲：**
  - 長度 90～150 秒就好（手機下載量小、記憶體占用低）；
  - 結尾要能**無縫接回開頭**：同調、同速、最後一小節自然銜接第一小節，不要淡出、不要殘響尾巴；
  - 如果有前奏不該重播，請註明「循環起點」秒數。
- **短樂句（Jingle）：** 2～6 秒，不循環，結尾自然收掉。
- **音量：**
  - 循環曲大約 −16 LUFS，短樂句大約 −14 LUFS；
  - 低頻不要太厚，中頻留空間給擊球聲和人物語音。
- **檔名：** 用下表的 `id`，例如 `match_bay.wav`。

---

## 第 M01 批（V3.8，目前畫面最缺的）

### M01｜碧海晴灣 正式比賽曲 `match_bay`
- **用途：** 快速開始（訓練）、對戰電腦、線上對戰在碧海晴灣打球時。目前這些模式沒有背景音樂，只有練習場播 `bay`。
- **優先：** ★★★★★
- **規格：** 循環曲，105～115 BPM，約 120 秒，大調。與 `bay` 同一個世界觀，但多一點比賽的專注感。
- **配器：** 木吉他、鋼鼓（steel drum）、輕打擊、長笛或口哨旋律、柔和弦樂鋪底。
- **提示詞：**
  `bright anime game background music, tropical island golf course during a competition, 110 BPM, major key, acoustic guitar, steel drums, light percussion, flute melody, soft strings pad, focused but cheerful, instrumental only, no vocals, seamless loop, 120 seconds, clean mix with room for sound effects`

### M02｜對戰曲 `versus`
- **用途：** 對戰電腦、線上雙人對戰（取代 M01，讓對戰和單人有不同氣氛）。
- **優先：** ★★★★
- **規格：** 循環曲，125～135 BPM，約 120 秒。有競爭感，但不要太緊張或太吵，因為一桿要瞄準 10～20 秒。
- **配器：** 流行搖滾鼓組（輕）、貝斯、明亮的電吉他切音、合成器琶音、銅管短句。
- **提示詞：**
  `upbeat anime sports game battle music, friendly golf rivalry on a sunny tropical island, 130 BPM, light pop-rock drums, bass, bright clean electric guitar, synth arpeggios, short brass stabs, energetic but not aggressive, instrumental only, no vocals, seamless loop, 120 seconds, leave midrange space for sound effects`

### M03｜成績短樂句（7 首）
- **用途：** 球進洞時跳出成績字樣的同時播放。目前只有程式合成的「叮叮」聲。
- **優先：** ★★★★
- **規格：** 不循環，長度如下。同一組動機（3～4 個音的主旋律），依成績好壞變化編制與長度。

| id | 時機 | 長度 | 感覺 |
|---|---|---|---|
| `jingle_holeinone` | 一桿進洞 | 5～6 秒 | 最華麗：全樂團＋鐘琴＋上行號角，結尾閃亮 |
| `jingle_albatross` | 信天翁 | 4～5 秒 | 華麗，比一桿進洞少一層 |
| `jingle_eagle` | 老鷹 | 3～4 秒 | 興奮的銅管上行 |
| `jingle_birdie` | 小鳥 | 2～3 秒 | 輕快開心，木琴＋長笛 |
| `jingle_par` | 標準桿 | 2 秒 | 簡潔溫和，吉他和弦收尾 |
| `jingle_bogey` | 柏忌以上 | 2 秒 | 俏皮地「啊喔」一聲，不要悲傷 |
| `jingle_giveup` | 放棄／OB 過多 | 2～3 秒 | 卡通式下行滑音，輕鬆不打擊 |

- **提示詞（每首替換最後一段）：**
  `short anime game victory jingle, tropical golf game, bright orchestral pop, instrumental only, no vocals, ends cleanly with no reverb tail, ` + 上表的感覺與長度（例如 `glorious full fanfare with glockenspiel and rising horns, 6 seconds`）

### M04｜比賽結果短樂句（3 首）
- **用途：** 對戰結算畫面的「勝利／平手／落敗」。目前沒有聲音。
- **優先：** ★★★
- **規格：** 不循環，4～6 秒，和 M03 使用同一個主旋律動機。

| id | 感覺 |
|---|---|
| `result_win` | 熱鬧凱旋，鼓組＋銅管＋拍手感 |
| `result_draw` | 友好收尾，吉他＋木琴 |
| `result_lose` | 溫和、帶點可惜但鼓勵，鋼琴＋弦樂，不要悲傷 |

- **提示詞：**
  `short anime sports game result jingle, tropical golf game, instrumental only, no vocals, 5 seconds, ends cleanly, ` + 上表的感覺

### M05｜線上房間等待曲 `online_room`
- **用途：** 線上對戰的大廳與房間，也就是等待對手加入、準備、開始前的畫面。
- **優先：** ★★★
- **規格：** 循環曲，95～105 BPM，約 90 秒。輕鬆、期待感，比大廳曲 `hall` 簡單一點、更低調。
- **提示詞：**
  `relaxed anime game menu music, waiting for an online golf match on a tropical island resort, 100 BPM, soft electric piano, light bossa nova guitar, gentle shaker, warm bass, anticipation, calm, instrumental only, no vocals, seamless loop, 90 seconds`

### M06｜球技與 SKY SHOT 短音效 `sting_skill`、`sting_skyshot`
- **用途：** 發動角色專屬球技、打出 SKY SHOT! 的瞬間，配合特效。
- **優先：** ★★★
- **規格：** 不循環，1～2 秒。魔法感的上升音（可加鐘琴、風聲、閃光音），結尾乾淨。
- **提示詞：**
  `short magical power-up sting for an anime golf game, rising shimmering glockenspiel and whoosh, sparkle, 1.5 seconds, bright, no vocals, ends cleanly`

### M07｜回合切換提示 `sting_turn`
- **用途：** 「YOUR TURN／CPU TURN」字卡出現時（對戰電腦與線上對戰）。
- **優先：** ★★
- **規格：** 不循環，約 1 秒，兩三個音的清脆提示，不能蓋過背景音樂。
- **提示詞：**
  `short bright UI notification sting, two-note rising chime with soft whoosh, anime game, 1 second, clean, no vocals`

---

## 第 A01 批：球場環境音（不是音樂，但會大幅提升臨場感）

### A01｜碧海晴灣環境音 `amb_bay`
- **用途：** 球場內持續播放，壓在背景音樂底下（音量約 30%）。
- **優先：** ★★★
- **規格：** 循環，60～90 秒，立體聲，無縫。內容是遠處海浪、微風吹過棕櫚葉、偶爾海鷗與熱帶鳥叫。不要人聲、不要音樂。
- **提示詞：**
  `seamless looping ambience, tropical island golf course by the sea, distant gentle ocean waves, light breeze through palm leaves, occasional seagulls and tropical birds, peaceful daytime, no music, no voices, 90 seconds, stereo`

### A02｜擊球與落地真實音效（替換程式合成聲）
- **用途：** 目前木桿、鐵桿、推桿、完美擊球、草地落地、落沙、落水、進洞、歡呼都是程式合成的簡單聲音。
- **優先：** ★★★
- **規格：** 每個 0.2～2 秒的 WAV，可以各給 2～3 個變化版本（避免重複感）。
  - `hit_wood`：木桿清脆擊球
  - `hit_iron`：鐵桿紮實擊球
  - `hit_putt`：推桿輕擊
  - `hit_perfect`：完美擊球（擊球聲加閃光）
  - `land_grass`：落在草地
  - `land_sand`：落在沙坑
  - `splash`：落水
  - `cup_in`：球落入洞杯並滾動碰杯
  - `cheer_small`：小規模觀眾掌聲
  - `cheer_big`：大規模觀眾歡呼
  - `ui_tap`：UI 點擊
  - `ui_confirm`：UI 確認
- **提示詞：** 每個音效各自描述，例如 `realistic golf driver impact sound, crisp titanium club hitting a golf ball, single hit, close microphone, no music, 0.5 seconds`。

---

## 之後批次再提（目前沒有對應畫面）
- 其他 5 座球場各自的練習曲與比賽曲（等球場開發）。
- 單人巡迴賽、錦標賽、商城、成就頒獎等模式的專屬曲（等模式開發）。
- 角色語音（擊球吆喝、歡呼、失誤反應）：12 名角色，每人約 10 句。
