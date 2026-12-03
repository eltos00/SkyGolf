import puppeteer from 'puppeteer-core'; import fs from 'fs';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage(); await p.setViewport({ width: 640, height: 360 });
await p.goto('http://localhost:4173/?play', { waitUntil: 'load', timeout: 120000 }); await new Promise(r=>setTimeout(r, 12000));
const [x0,z0,x1,z1] = JSON.parse(process.argv[2]||'[-30,330,70,430]');
const url = await p.evaluate((x0,z0,x1,z1)=>{const r=window.__round; const t=r.scene.textures.find(t=>t.name==='terrTex'); const c=t.getContext().canvas; const bd=r.hole.d.bounds; const W=c.width,H=c.height; const px=x=>(x-bd[0])/(bd[2]-bd[0])*W, py=z=>(bd[3]-z)/(bd[3]-bd[1])*H; const o=document.createElement('canvas'); o.width=500;o.height=500; const g=o.getContext('2d'); g.imageSmoothingEnabled=false; g.drawImage(c, px(x0), py(z1), px(x1)-px(x0), py(z0)-py(z1), 0,0,500,500); g.fillStyle='red'; const cx=(r.hole.cup.x-x0)/(x1-x0)*500, cz=(z1-r.hole.cup.z)/(z1-z0)*500; g.fillRect(cx-4,cz-4,8,8); return o.toDataURL();}, x0,z0,x1,z1);
fs.writeFileSync('/tmp/tex.png', Buffer.from(url.split(',')[1],'base64')); await b.close();
