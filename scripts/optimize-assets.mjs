#!/usr/bin/env node
// 《飛天高球》美術資源最佳化工具
//   npm run assets:audit     掃描所有點陣美術：格式、尺寸、容量、透明、影格、是否被程式使用
//   npm run assets:optimize  增量轉換：原始檔移入 assets/source（不部署）→ 依分類品質輸出 WebP → 更新程式引用 → 產生清單
//   npm run assets:verify    部署前驗收：未轉換格式、失效引用、超大尺寸、重複資源、原始素材外洩、影格與透明通道
//   npm run assets:report    輸出 docs/asset-report.json 與摘要
//   npm run assets:watch     開發模式：監聽 public/ 新增美術並自動最佳化
// 編碼器：Pillow 內建 libwebp（scripts/webp_encode.py）；本環境無法安裝 sharp，故以 Python 執行同等的 libwebp 編碼。
// 增量規則：以「原始檔內容雜湊 + 設定版本」判斷是否重做，已最佳化且未修改的檔案不會被重複有損壓縮。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PUB = path.join(ROOT, 'public');
const SRC = path.join(ROOT, 'assets/source/public');          // 原始美術（保留、不部署）
const MANIFEST = path.join(ROOT, 'assets/asset-manifest.json');
const RUNTIME = path.join(PUB, 'data/asset_manifest.json');   // 執行期清單（解析度分級版本）
const REPORT = path.join(ROOT, 'docs/asset-report.json');
const SETTINGS_VERSION = 3;   // 3：人物／UI／特效同時試做無損 WebP，容量相近時採用無損
const RASTER = /\.(png|jpe?g|gif|bmp|tiff?|apng|webp)$/i;
const MAX_SIDE = 4096;

/** 格式例外白名單（必須說明原因） */
const EXCEPTIONS = {
  'art/icon-512.png': 'PWA 安裝圖示：部分作業系統（iOS 主畫面、舊版 Android）只接受 PNG 圖示',
};

/** 依用途分類的壓縮策略（品質依任務建議初始值） */
function category(rel) {
  const r = rel.replace(/\\/g, '/');
  if (/^art\/char\/[^/]+\/portrait\./.test(r)) return { cat: '人物正式立繪', quality: 88, alphaQuality: 100 };
  if (/^art\/char\/[^/]+\/avatar\./.test(r)) return { cat: '人物頭像', quality: 85, alphaQuality: 100 };
  if (/^art\/char\/[^/]+\/[^/]+\.gif$/.test(r)) return { cat: '人物動畫來源 GIF', quality: 90, alphaQuality: 100 };
  if (/^art\/char\//.test(r)) return { cat: '人物動畫圖集', quality: 90, alphaQuality: 100 };
  if (/^art\/caddie\//.test(r) || /select_coco/.test(r)) return { cat: '球僮', quality: 85, alphaQuality: 100 };
  if (/select_bag/.test(r)) return { cat: '球桿及球袋', quality: 85, alphaQuality: 100 };
  if (/^art\/screens\//.test(r) || /^art\/ui\/(loading_|bg_)/.test(r)) return { cat: '標題與大廳背景', quality: 85 };
  if (/^art\/ui\/(icon_|arrow_|club|av_)/.test(r)) return { cat: 'UI小圖示', quality: 90, alphaQuality: 100 };
  if (/^art\/ui\//.test(r)) return { cat: 'UI按鈕', quality: 90, alphaQuality: 100 };
  if (/^art\/fx\//.test(r)) return { cat: '特殊球技特效', quality: 85, alphaQuality: 100 };
  if (/^env\/[^/]+\/terrain\//.test(r)) return { cat: '地形貼圖', quality: 80, tryLossless: false };
  if (/^env\/[^/]+\/water\//.test(r)) return { cat: '水面貼圖', quality: 80, alphaQuality: 95 };
  if (/^env\//.test(r)) return { cat: '球場美術', quality: 82, alphaQuality: 100 };
  return { cat: '其他', quality: 85, alphaQuality: 100 };
}
/** 手機分級版本：2048 以上的球場圖集另出 1024 版本（手機平衡／省電模式使用，高畫質仍載入原尺寸） */
function variantsFor(rel, w, h) {
  if (/^env\/.+\/atlas\.webp$/.test(rel) && Math.max(w, h) >= 2048) return [{ key: '1k', maxSide: 1024, quality: 86 }];
  return [];
}

// ---------- 小工具 ----------
const read = (p) => fs.readFileSync(p);
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
const walk = (dir) => !fs.existsSync(dir) ? [] : fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]);
const relOf = (base, p) => path.relative(base, p).replace(/\\/g, '/');
const webpName = (rel) => rel.replace(RASTER, '.webp');
const variantName = (rel, key) => rel.replace(/\.webp$/, `@${key}.webp`);
const loadManifest = () => fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : { settingsVersion: SETTINGS_VERSION, files: {} };
const saveManifest = (m) => { fs.mkdirSync(path.dirname(MANIFEST), { recursive: true }); fs.writeFileSync(MANIFEST, JSON.stringify(m, null, 1)); };
const kb = (n) => (n / 1024).toFixed(0) + ' KB';
const mb = (n) => (n / 1048576).toFixed(2) + ' MB';

function py(jobs) {
  if (!jobs.length) return [];
  const r = spawnSync('python3', [path.join(ROOT, 'scripts/webp_encode.py')], { input: JSON.stringify(jobs), maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error('webp_encode.py 失敗：' + r.stderr.toString());
  return JSON.parse(r.stdout.toString());
}

// ---------- 程式引用 ----------
const TEXT_GLOBS = () => [
  ...walk(path.join(ROOT, 'src')).filter(f => /\.(ts|js|css|html)$/.test(f)),
  path.join(ROOT, 'index.html'),
  ...walk(path.join(PUB, 'data')).filter(f => f.endsWith('.json') && !f.endsWith('asset_manifest.json')),
  ...walk(path.join(PUB, 'env')).filter(f => f.endsWith('.json')),
  path.join(PUB, 'manifest.webmanifest'),
].filter(f => fs.existsSync(f));
const REF_RE = /((?:\.\.\/)?(?:art|env)\/[A-Za-z0-9_\-./${}]+?)\.(png|jpe?g|gif|bmp|tiff?|apng|webp)\b/g;
/** 收集所有引用（含 `${id}` 這類動態組合路徑，轉成萬用字元比對） */
function collectRefs() {
  const refs = [];
  for (const f of TEXT_GLOBS()) {
    const t = fs.readFileSync(f, 'utf8');
    for (const m of t.matchAll(REF_RE)) {
      const stem = m[1].replace(/^\.\.\//, '');
      const dynamic = stem.includes('${');
      const re = dynamic ? new RegExp('^' + stem.replace(/[.+?^()|[\]\\]/g, '\\$&').replace(/\$\{[^}]+\}/g, '[^/]+') + '$') : null;
      refs.push({ file: relOf(ROOT, f), stem, ext: m[2].toLowerCase(), dynamic, re });
    }
  }
  return refs;
}
/** 同一路徑主檔名有多個來源（例如 swing.png 與 swing.gif、portrait.png 與 portrait.webp）時，只有一個能產生成品：
 *  優先順序 PNG（無損原始）> 既有 WebP > JPEG > 其他 > GIF（GIF 只作美術來源保存，正式遊戲一律用圖集） */
const PRIORITY = { png: 0, webp: 1, jpg: 2, jpeg: 2, bmp: 3, tif: 3, tiff: 3, apng: 3, gif: 9 };
let PRODUCER = null;
function producers() {
  const m = {};
  for (const [base, list] of [[SRC, walk(SRC)], [PUB, walk(PUB)]]) for (const f of list.filter(f => RASTER.test(f))) {
    const rel = relOf(base, f); if (EXCEPTIONS[rel] || /@\w+\.webp$/.test(rel)) continue;
    const stem = rel.replace(RASTER, ''), ext = path.extname(rel).slice(1).toLowerCase();
    if (!m[stem] || PRIORITY[ext] < PRIORITY[m[stem].ext]) m[stem] = { rel, ext };
  }
  return m;
}
function isUsed(rel, refs) {
  const stem = rel.replace(RASTER, '');
  PRODUCER ||= producers();
  if (PRODUCER[stem] && PRODUCER[stem].rel !== rel) return false;  // 有更優先的同名來源
  if (rel.startsWith('env/')) return true;                          // 球場資源由索引 JSON 與程式組合載入，一律視為使用中
  return refs.some(r => r.dynamic ? r.re.test(stem) : r.stem === stem);
}
/** 把引用中的舊副檔名改成 .webp（只改有 WebP 成品的路徑；動態路徑需所有符合檔案都有成品） */
function updateRefs(outputs) {
  const outStems = new Set([...outputs].map(o => o.replace(/\.webp$/, '')));
  const changed = [];
  for (const f of TEXT_GLOBS()) {
    const t = fs.readFileSync(f, 'utf8');
    const n = t.replace(REF_RE, (all, stemRaw, ext) => {
      if (ext.toLowerCase() === 'webp') return all;
      const stem = stemRaw.replace(/^\.\.\//, '');
      if (EXCEPTIONS[`${stem}.${ext}`]) return all;
      if (stem.includes('${')) {
        const re = new RegExp('^' + stem.replace(/[.+?^()|[\]\\]/g, '\\$&').replace(/\$\{[^}]+\}/g, '[^/]+') + '$');
        const hits = [...outStems].filter(s => re.test(s));
        return hits.length ? `${stemRaw}.webp` : all;
      }
      return outStems.has(stem) ? `${stemRaw}.webp` : all;
    });
    if (n !== t) { fs.writeFileSync(f, n); changed.push(relOf(ROOT, f)); }
  }
  return changed;
}

// ---------- 動畫 metadata ----------
/** 為每個角色動畫設定補上標準 metadata（不改動既有錨點、接觸點、影格與時間） */
function writeAnimMeta() {
  const dir = path.join(PUB, 'data/characters'); const out = [];
  for (const f of walk(dir).filter(f => f.endsWith('.json'))) {
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!d.frameW || !d.anims) continue;
    const cols = d.cols || 8, rows = d.rows || 1, total = cols * rows;
    const rects = []; for (let i = 0; i < total; i++) rects.push([(i % cols) * d.frameW, Math.floor(i / cols) * d.frameH, d.frameW, d.frameH]);
    const impact = {}, durations = {}, loop = {};
    for (const [k, a] of Object.entries(d.anims)) {
      durations[k] = a.durations; loop[k] = !!a.loop;
      const ev = Object.entries(a.events || {}).find(([, v]) => v === 'contact');
      if (ev) impact[k] = a.frames[+ev[0]];
    }
    d.meta = { frameCount: total, frameWidth: d.frameW, frameHeight: d.frameH, frameDuration: durations, frameRects: rects, anchorX: d.foot[0], anchorY: d.foot[1], contact: d.contact, impactFrame: impact, loop };
    fs.writeFileSync(f, JSON.stringify(d));
    out.push(relOf(PUB, f));
  }
  return out;
}

// ---------- 指令 ----------
function audit(print = true) {
  const refs = collectRefs();
  const files = [...walk(PUB), ...walk(SRC)].filter(f => RASTER.test(f));
  const info = py(files.map(f => ({ src: f, probe: true })));
  const rows = files.map((f, i) => {
    const inPub = f.startsWith(PUB + path.sep);
    const rel = relOf(inPub ? PUB : SRC, f);
    return { where: inPub ? 'public' : 'source', rel, bytes: fs.statSync(f).size, ...info[i], cat: category(rel).cat, used: isUsed(rel, refs) };
  });
  if (print) {
    const pub = rows.filter(r => r.where === 'public');
    const byExt = {}; for (const r of pub) { const e = path.extname(r.rel).slice(1); byExt[e] = byExt[e] || { n: 0, b: 0 }; byExt[e].n++; byExt[e].b += r.bytes; }
    console.log('== 部署目錄（public）點陣美術 ==');
    for (const [e, v] of Object.entries(byExt)) console.log(`  ${e.padEnd(5)} ${String(v.n).padStart(4)} 個  ${mb(v.b)}`);
    const bad = pub.filter(r => !/\.webp$/.test(r.rel) && !EXCEPTIONS[r.rel]);
    console.log(`  未轉 WebP：${bad.length} 個；未被程式使用：${pub.filter(r => !r.used).length} 個`);
    for (const r of bad.slice(0, 80)) console.log(`   - ${r.rel}  ${kb(r.bytes)}  ${r.w}×${r.h}${r.alpha ? ' 透明' : ''}${r.frames > 1 ? ` ${r.frames}格` : ''}  [${r.cat}]${r.used ? '' : '（未使用）'}`);
  }
  return rows;
}

function optimize() {
  const man = loadManifest();
  if (man.settingsVersion !== SETTINGS_VERSION) { man.files = {}; man.settingsVersion = SETTINGS_VERSION; }
  const refs = collectRefs();
  const log = { moved: [], encoded: [], skipped: 0, failed: [], unusedRemoved: [], passthrough: [], variants: [] };
  // 1) public 中的原始格式（含新匯入）→ 移入 assets/source；原本就是 WebP 的來源檔複製一份保存
  for (const f of walk(PUB).filter(f => RASTER.test(f))) {
    const rel = relOf(PUB, f);
    if (EXCEPTIONS[rel] || /@\w+\.webp$/.test(rel)) continue;
    const dst = path.join(SRC, rel);
    const ent = Object.values(man.files).find(e => e.out === rel);
    if (/\.webp$/i.test(rel)) {
      if (ent && ent.outHash === sha(read(f))) continue;      // 本工具產出的成品，略過
      // 來源目錄已有同名的非 WebP 原始檔 → 這是成品（即使清單被重設），不可當成新來源
      const stem = rel.replace(RASTER, '');
      if (['png', 'jpg', 'jpeg', 'gif', 'bmp', 'tif', 'tiff', 'apng'].some(x => fs.existsSync(path.join(SRC, `${stem}.${x}`)))) continue;
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      if (!fs.existsSync(dst) || sha(read(dst)) !== sha(read(f))) { fs.copyFileSync(f, dst); log.moved.push(rel + '（WebP 來源，複製保存）'); }
      continue;
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(f, dst); fs.unlinkSync(f); log.moved.push(rel);
  }
  PRODUCER = null;
  // 2) 依來源產生成品（增量）
  const jobs = [], pending = [];
  for (const f of walk(SRC).filter(f => RASTER.test(f))) {
    const rel = relOf(SRC, f), out = webpName(rel), srcHash = sha(read(f));
    const used = isUsed(rel, refs);
    const outAbs = path.join(PUB, out);
    const prev = man.files[rel];
    if (!used) {
      // 未被程式使用：只保留在來源目錄，不部署（若別的來源已產生同名成品則不動）
      const owner = Object.entries(man.files).find(([k, e]) => e.out === out && k !== rel && e.used);
      if (!owner && fs.existsSync(outAbs) && prev?.out === out) { fs.unlinkSync(outAbs); log.unusedRemoved.push(out); }
      const pr = PRODUCER[rel.replace(RASTER, '')];
      man.files[rel] = { ...category(rel), srcHash, used: false, out: null, srcBytes: fs.statSync(f).size, note: pr && pr.rel !== rel ? `同名來源 ${pr.rel} 優先` : '程式未引用' };
      continue;
    }
    if (prev && prev.srcHash === srcHash && prev.out === out && fs.existsSync(outAbs) && sha(read(outAbs)) === prev.outHash && (prev.variants || []).every(v => fs.existsSync(path.join(PUB, v.out)))) { log.skipped++; continue; }
    const c = category(rel);
    if (/\.webp$/i.test(rel)) {
      // 已是 WebP 的原始美術：不再重新有損壓縮，直接部署原檔
      fs.mkdirSync(path.dirname(outAbs), { recursive: true }); fs.copyFileSync(f, outAbs);
      const pr = py([{ src: f, probe: true }])[0];
      man.files[rel] = { ...c, srcHash, used: true, out, outHash: sha(read(outAbs)), srcBytes: fs.statSync(f).size, outBytes: fs.statSync(outAbs).size, w: pr.w, h: pr.h, alpha: pr.alpha, frames: pr.frames, mode: 'passthrough' };
      log.passthrough.push(rel);
      for (const v of variantsFor(out, pr.w, pr.h)) { jobs.push({ src: f, out: path.join(PUB, variantName(out, v.key)), quality: v.quality, alphaQuality: 100, maxSide: v.maxSide }); pending.push({ rel, variant: v.key }); }
      continue;
    }
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    jobs.push({ src: f, out: outAbs, quality: c.quality, alphaQuality: c.alphaQuality ?? 100, lossless: !!c.lossless, tryLossless: c.tryLossless !== false, maxSide: MAX_SIDE });
    pending.push({ rel, srcHash, c });
  }
  const res = py(jobs);
  res.forEach((r, i) => {
    const p = pending[i];
    if (!r.ok) { log.failed.push({ rel: p.rel, error: r.error }); return; }
    if (p.variant) {
      const e = man.files[p.rel]; const out = variantName(e.out, p.variant);
      e.variants = (e.variants || []).filter(v => v.key !== p.variant).concat([{ key: p.variant, out, w: r.w, h: r.h, bytes: r.bytes }]);
      log.variants.push(out); return;
    }
    const out = webpName(p.rel), abs = path.join(PUB, out);
    const srcAbs = path.join(SRC, p.rel);
    man.files[p.rel] = { ...p.c, srcHash: p.srcHash, used: true, out, outHash: sha(read(abs)), srcBytes: fs.statSync(srcAbs).size, outBytes: r.bytes, w: r.w, h: r.h, alpha: r.alpha, frames: r.frames, mode: 'encoded', encoding: r.encoding };
    log.encoded.push(`${p.rel} → ${out}  ${kb(man.files[p.rel].srcBytes)} → ${kb(r.bytes)}（${r.encoding === 'lossless' ? '無損' : '有損 q' + p.c.quality}）`);
  });
  // 來源已不存在的清單項目移除（例如美術被刪除）
  for (const k of Object.keys(man.files)) if (!fs.existsSync(path.join(SRC, k))) delete man.files[k];
  // 3) 更新程式引用、動畫 metadata、執行期清單
  const outputs = new Set(Object.values(man.files).filter(e => e.out).map(e => e.out));
  log.refsChanged = updateRefs(outputs);
  log.animMeta = writeAnimMeta();
  const variants = {};
  for (const e of Object.values(man.files)) for (const v of e.variants || []) (variants[e.out] ||= {})[v.key] = v.out;
  fs.mkdirSync(path.dirname(RUNTIME), { recursive: true });
  const build = sha(Buffer.from(JSON.stringify(Object.values(man.files).map(e => e.outHash || e.srcHash))));
  fs.writeFileSync(RUNTIME, JSON.stringify({ build, variants }));
  man.updated = new Date().toISOString();
  saveManifest(man);
  console.log(`移入來源 ${log.moved.length}｜新轉換 ${log.encoded.length}｜直接部署 WebP ${log.passthrough.length}｜分級版本 ${log.variants.length}｜未變更略過 ${log.skipped}｜未使用移出 ${log.unusedRemoved.length}｜失敗 ${log.failed.length}｜更新引用檔案 ${log.refsChanged.length}`);
  for (const l of log.encoded) console.log('  ' + l);
  for (const f of log.failed) console.log('  失敗：' + f.rel + ' ' + f.error);
  return log;
}

function verify() {
  const errors = [], warns = [];
  const man = loadManifest();
  // 未轉換格式
  for (const f of walk(PUB).filter(f => RASTER.test(f))) {
    const rel = relOf(PUB, f);
    if (!/\.webp$/i.test(rel) && !EXCEPTIONS[rel]) errors.push(`未轉換的正式美術：${rel}`);
  }
  // 失效引用
  const pubStems = new Set(walk(PUB).filter(f => RASTER.test(f)).map(f => relOf(PUB, f)));
  for (const r of collectRefs()) {
    const name = `${r.stem}.${r.ext}`;
    if (r.dynamic) { if (![...pubStems].some(s => r.re.test(s.replace(RASTER, '')) && s.endsWith('.' + r.ext))) errors.push(`動態圖片引用找不到任何檔案：${name}（${r.file}）`); }
    else if (!pubStems.has(name)) errors.push(`失效的圖片引用：${name}（${r.file}）`);
  }
  // 尺寸、透明、重複、動畫影格
  const info = py(walk(PUB).filter(f => RASTER.test(f)).map(f => ({ src: f, probe: true })));
  const byHash = {};
  for (const i of info) {
    const rel = relOf(PUB, i.src);
    if (Math.max(i.w, i.h) > MAX_SIDE) errors.push(`超出合理尺寸（>${MAX_SIDE}px）：${rel} ${i.w}×${i.h}`);
    const h = sha(read(i.src)); (byHash[h] ||= []).push(rel);
    const e = Object.values(man.files).find(e => e.out === rel);
    if (e && e.mode === 'encoded') {
      const srcInfo = py([{ src: path.join(SRC, Object.keys(man.files).find(k => man.files[k] === e)), probe: true }])[0];
      if (srcInfo.alpha && !i.alpha) errors.push(`透明通道遺失：${rel}`);
      if (srcInfo.w !== i.w || srcInfo.h !== i.h) errors.push(`尺寸與原始美術不同（不得改變比例或裁切）：${rel}`);
    }
  }
  for (const [, list] of Object.entries(byHash)) if (list.length > 1) warns.push(`重複資源：${list.join('、')}`);
  for (const f of walk(path.join(PUB, 'data/characters')).filter(f => f.endsWith('.json'))) {
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    const img = info.find(i => relOf(PUB, i.src) === d.atlas);
    if (!img) { errors.push(`動畫圖集不存在：${d.atlas}`); continue; }
    if ((d.cols || 8) * d.frameW > img.w || (d.rows || 1) * d.frameH > img.h) errors.push(`動畫影格缺失（圖集尺寸不足）：${d.atlas}`);
    if (!img.alpha) errors.push(`動畫圖集沒有透明通道：${d.atlas}`);
    if (!d.meta) warns.push(`缺少動畫 metadata：${relOf(PUB, f)}`);
  }
  // 原始素材不得進入部署
  const dist = path.join(ROOT, 'dist');
  if (fs.existsSync(dist) && walk(dist).some(f => /assets[\\/]source|\.(gif|psd)$/.test(relOf(dist, f)))) errors.push('原始素材被打包進正式網站（dist）');
  for (const w of warns) console.log('⚠ ' + w);
  for (const e of errors) console.log('✗ ' + e);
  console.log(errors.length ? `驗收失敗：${errors.length} 項錯誤、${warns.length} 項警告` : `驗收通過（${warns.length} 項警告）`);
  return { errors, warns };
}

function report() {
  const man = loadManifest();
  const ents = Object.entries(man.files);
  const used = ents.filter(([, e]) => e.used && e.out);
  const srcTotal = ents.reduce((s, [, e]) => s + (e.srcBytes || 0), 0);
  const deployed = walk(PUB).filter(f => RASTER.test(f));
  const outTotal = deployed.reduce((s, f) => s + fs.statSync(f).size, 0);
  const usedSrc = used.reduce((s, [, e]) => s + e.srcBytes, 0), usedOut = used.reduce((s, [, e]) => s + e.outBytes, 0);
  const r = {
    generated: new Date().toISOString(), encoder: 'libwebp（Pillow ' + (spawnSync('python3', ['-c', 'import PIL;print(PIL.__version__)']).stdout.toString().trim()) + '）', settingsVersion: man.settingsVersion,
    originalCount: ents.length,
    convertedWebp: used.filter(([, e]) => e.mode === 'encoded').length,
    passthroughWebp: used.filter(([, e]) => e.mode === 'passthrough').length,
    losslessWebp: used.filter(([, e]) => e.encoding === 'lossless').length,
    lossyWebp: used.filter(([, e]) => e.encoding === 'lossy').length,
    animationAtlases: used.filter(([, e]) => e.cat === '人物動畫圖集').length,
    gifSourcesKept: ents.filter(([k]) => k.endsWith('.gif')).length,
    unusedNotDeployed: ents.filter(([, e]) => !e.used).map(([k, e]) => k + (e.note ? `（${e.note}）` : '')),
    originalTotalBytes: srcTotal, deployedRasterBytes: outTotal,
    usedOriginalBytes: usedSrc, usedOptimizedBytes: usedOut,
    compressionOfUsed: +(1 - usedOut / usedSrc).toFixed(3),
    reductionVsAllOriginals: +(1 - outTotal / srcTotal).toFixed(3),
    variants: used.flatMap(([, e]) => (e.variants || []).map(v => ({ from: e.out, to: v.out, size: `${v.w}×${v.h}`, bytes: v.bytes }))),
    exceptions: EXCEPTIONS,
    byCategory: Object.values(used.reduce((m, [, e]) => { const c = (m[e.cat] ||= { category: e.cat, files: 0, before: 0, after: 0 }); c.files++; c.before += e.srcBytes; c.after += e.outBytes; return m; }, {})),
    files: Object.fromEntries(ents),
  };
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, JSON.stringify(r, null, 1));
  console.log(`原始美術 ${r.originalCount} 個／${mb(srcTotal)}；部署點陣圖 ${deployed.length} 個／${mb(outTotal)}（整體減少 ${(r.reductionVsAllOriginals * 100).toFixed(1)}%）`);
  console.log(`使用中美術 ${used.length} 個：${mb(usedSrc)} → ${mb(usedOut)}（減少 ${(r.compressionOfUsed * 100).toFixed(1)}%）`);
  for (const c of r.byCategory) console.log(`  ${c.category.padEnd(10, '　')} ${String(c.files).padStart(3)} 個  ${mb(c.before)} → ${mb(c.after)}`);
  return r;
}

function watch() {
  let t = 0;
  console.log('監聽 public/ 新增或修改的美術…');
  fs.watch(PUB, { recursive: true }, (_, f) => {
    if (!f || !RASTER.test(f) || /@\w+\.webp$/.test(f)) return;
    clearTimeout(t); t = setTimeout(() => { try { optimize(); } catch (e) { console.error(e.message); } }, 800);
  });
}

const cmd = process.argv[2] || 'audit';
const fn = { audit, optimize, verify, report, watch }[cmd];
if (!fn) { console.error('用法：optimize-assets.mjs audit|optimize|verify|report|watch'); process.exit(2); }
const out = fn();
if (cmd === 'verify' && out.errors.length) process.exit(1);
