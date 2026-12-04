#!/usr/bin/env node
// 把前端的純規則程式複製到 Edge Functions 共用目錄，讓伺服器與客戶端使用同一份物理與擊球規則。
// Deno 需要明確的 .ts 副檔名，複製時自動補上；球場資料轉成 TS 模組一併打包。
// 用法：npm run sync:shared（npm run build 前會自動執行）
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'supabase/functions/_shared/game');
const FILES = { 'src/game/course.ts': 'course.ts', 'src/game/physics.ts': 'physics.ts', 'src/game/shot.ts': 'shot.ts', 'src/game/rules.ts': 'rules.ts', 'src/game/bonus.ts': 'bonus.ts', 'src/data/gameData.ts': 'gameData.ts', 'src/data/balance.ts': 'balance.ts', 'src/data/progression.ts': 'progression.ts' };
fs.mkdirSync(OUT, { recursive: true });
const header = (src) => `// ⚠ 自動產生：請修改 ${src}，再執行 npm run sync:shared\n`;
for (const [src, dst] of Object.entries(FILES)) {
  let t = fs.readFileSync(path.join(ROOT, src), 'utf8');
  t = t.replace(/from '\.\.\/data\/(gameData|balance|progression)'/g, "from './$1.ts'")
       .replace(/from '\.\.\/game\/(bonus|shot|rules|course|physics)'/g, "from './$1.ts'")
       .replace(/from '\.\/(course|physics|shot|rules|bonus|gameData|balance|progression)'/g, "from './$1.ts'");
  fs.writeFileSync(path.join(OUT, dst), header(src) + t);
}
for (const f of fs.readdirSync(path.join(ROOT, 'public/data/courses'))) {
  if (!f.endsWith('.json')) continue;
  const id = f.replace(/\.json$/, '');
  const data = fs.readFileSync(path.join(ROOT, 'public/data/courses', f), 'utf8');
  fs.writeFileSync(path.join(OUT, `course_${id}.ts`), header(`public/data/courses/${f}`) + `import type { CourseData } from './course.ts';\nconst data = (${data.trim()}) as unknown as CourseData;\nexport default data;\n`);
}
console.log('已同步共用規則到', path.relative(ROOT, OUT));
