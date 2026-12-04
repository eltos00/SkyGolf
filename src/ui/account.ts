// 帳號介面：訪客狀態、註冊並綁定（升級同一個 UID）、認證等待、登入、忘記密碼、重設密碼、帳號管理、服務狀態
// 純 DOM 面板（不在背景渲染 3D），沿用遊戲藍白金色面板樣式
import * as Auth from '../net/auth';
import { acct, onAccount } from '../net/auth';
import { services, SERVICE_NAME, STATE_NAME, type ServiceId } from '../net/services';
import { store, resetGuestSlot } from '../save';

type Ctx = { toast: (m: string, ms?: number) => void; onReplaced: () => void; sfx: () => void };
let ctx: Ctx;
const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAIL_KEY = 'sg-mail-at';
const mailCooldown = () => { try { return Math.max(0, 60 - Math.floor((Date.now() - (+(localStorage.getItem(MAIL_KEY) || 0))) / 1000)); } catch { return 0; } };
const markMail = () => { try { localStorage.setItem(MAIL_KEY, String(Date.now())); } catch { /* ignore */ } };
const hhmm = (t: number) => t ? new Date(t).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }) : '—';

let ov: HTMLElement | null = null; let unsub: (() => void) | null = null;
function panel(title: string, body: string, bind: (p: HTMLElement) => void) {
  ov?.remove(); unsub?.(); unsub = null;
  ov = document.createElement('div'); ov.className = 'overlay acct-ov';
  ov.innerHTML = `<div class="gpanel acct"><h3>${title}</h3>${body}<div class="acct-msg" id="a-msg" role="status"></div><div class="pbtn close" id="a-close">返回遊戲</div></div>`;
  document.getElementById('app')!.appendChild(ov);
  ov.addEventListener('pointerup', e => { const t = e.target as HTMLElement; if (t.id === 'a-close' || t === ov) closeAccount(); });
  // 顯示／隱藏密碼
  ov.querySelectorAll<HTMLInputElement>('.a-showpw').forEach(cb => cb.addEventListener('change', () => ov!.querySelectorAll<HTMLInputElement>('input[data-pw]').forEach(i => { i.type = cb.checked ? 'text' : 'password'; })));
  bind(ov);
  return ov;
}
export function closeAccount() { ov?.remove(); ov = null; unsub?.(); unsub = null; }
const msg = (p: HTMLElement, t: string, kind: 'err' | 'ok' | 'info' = 'info') => { const m = p.querySelector('#a-msg') as HTMLElement; m.className = 'acct-msg ' + kind; m.textContent = t; };
const val = (p: HTMLElement, id: string) => ((p.querySelector('#' + id) as HTMLInputElement)?.value || '').trim();
async function busy(btn: HTMLElement, fn: () => Promise<void>) {
  if (btn.classList.contains('off')) return;
  btn.classList.add('off'); const t = btn.textContent; btn.textContent = '處理中…';
  try { await fn(); } finally { if (btn.isConnected) { btn.classList.remove('off'); btn.textContent = t; } }
}
const pwFields = (a = '密碼（至少 8 個字元）', b = '再次確認密碼') => `
  <label class="opt col">${a}<input id="a-pw" data-pw type="password" autocomplete="new-password" minlength="8" maxlength="72"></label>
  <label class="opt col">${b}<input id="a-pw2" data-pw type="password" autocomplete="new-password" maxlength="72"></label>
  <label class="opt"><input type="checkbox" class="a-showpw"> 顯示密碼</label>`;
const checkPw = (p: HTMLElement) => { const a = (p.querySelector('#a-pw') as HTMLInputElement).value, b = (p.querySelector('#a-pw2') as HTMLInputElement).value; return a.length < 8 ? '密碼至少 8 個字元' : a !== b ? '兩次輸入的密碼不一致' : null; };

function serviceRows() {
  const all = services.all();
  return `<div class="acct-svc">${(Object.keys(SERVICE_NAME) as ServiceId[]).map(k => `<span class="s-${all[k].state}" title="${esc(all[k].msg)}">${SERVICE_NAME[k]}<i>${STATE_NAME[all[k].state]}</i></span>`).join('')}</div>`;
}
function localState() {
  const t = store.lastSavedAt || store.meta?.updatedAt || 0;
  return store.status === 'error' ? '本機儲存失敗（瀏覽器空間不足或隱私模式）' : `已自動保存 ${hhmm(t)}${store.idbOk ? '' : '（使用備用儲存）'}`;
}

/** 入口：依目前身分開啟訪客面板或帳號管理 */
export function openAccount(c: Ctx, view?: 'register' | 'login' | 'forgot' | 'reset' | 'setpw' | 'pending') {
  ctx = c;
  if (view === 'register') return showRegister();
  if (view === 'login') return showLogin();
  if (view === 'forgot') return showForgot();
  if (view === 'reset') return showReset();
  if (view === 'setpw') return showSetPassword();
  if (view === 'pending' || (acct.kind === 'guest' && acct.pendingEmail)) return showPending();
  return acct.kind === 'account' ? showManage() : showGuest();
}

function showGuest() {
  const s = store.data!;
  panel('玩家帳號 <small>訪客</small>', `
    <div class="acct-head"><b>${esc(s.name)}</b><span class="tag guest">訪客身分</span></div>
    <p class="note">${acct.kind === 'none' ? '目前離線：使用本機訪客資料遊玩，恢復網路後自動建立雲端身分。' : '不需要註冊即可遊玩。進度保存在這台裝置的瀏覽器中。'}　<b>${localState()}</b></p>
    <p class="note warn">訪客資料可能因清除瀏覽器資料、無痕模式、解除安裝或系統清理空間而遺失。綁定電子信箱後可在其他裝置恢復進度。</p>
    <div class="row2"><div class="pbtn gold" id="a-reg">註冊並綁定帳號</div><div class="pbtn" id="a-login">登入既有帳號</div></div>
    <h4 class="vs-h">服務狀態</h4>${serviceRows()}
    <div class="acct-danger"><span class="pbtn mini" id="a-reset">重置訪客資料</span></div>`,
    p => {
      p.querySelector('#a-reg')!.addEventListener('pointerup', () => { ctx.sfx(); showRegister(); });
      p.querySelector('#a-login')!.addEventListener('pointerup', () => { ctx.sfx(); showLogin(); });
      p.querySelector('#a-reset')!.addEventListener('pointerup', async () => {
        if (!confirm('重置後，這台裝置的訪客進度（等級、金幣、道具、紀錄）將永久消失且無法復原。確定要重置嗎？')) return;
        await resetGuestSlot(); ctx.onReplaced(); closeAccount(); ctx.toast('訪客資料已重置');
      });
    });
}

function showRegister() {
  if (acct.kind === 'account') return showManage();
  panel('註冊並綁定帳號', `
    <p class="note">綁定後沿用目前的訪客身分（UID 不變），等級、金幣、角色、道具與所有紀錄都會保留。</p>
    <label class="opt col">玩家暱稱<input id="a-nick" maxlength="16" value="${esc(store.data!.name)}"></label>
    <label class="opt col">電子信箱<input id="a-email" type="email" autocomplete="email" inputmode="email" maxlength="120" placeholder="任何可收信的信箱（Gmail、Outlook、Yahoo、iCloud…）"></label>
    ${pwFields()}
    <div class="row2"><div class="pbtn gold" id="a-go">註冊並綁定</div><div class="pbtn" id="a-back">返回</div></div>`,
    p => {
      p.querySelector('#a-back')!.addEventListener('pointerup', () => showGuest());
      const go = p.querySelector('#a-go') as HTMLElement;
      go.addEventListener('pointerup', () => busy(go, async () => {
        const nick = val(p, 'a-nick'), email = val(p, 'a-email');
        if (!nick) return msg(p, '請輸入玩家暱稱', 'err');
        if (!EMAIL.test(email)) return msg(p, '電子信箱格式不正確', 'err');
        const pe = checkPw(p); if (pe) return msg(p, pe, 'err');
        if (mailCooldown() > 0) return msg(p, `請 ${mailCooldown()} 秒後再寄送`, 'err');
        const e = await Auth.register(nick, email, (p.querySelector('#a-pw') as HTMLInputElement).value);
        if (e) return msg(p, e, 'err');
        markMail(); ctx.onReplaced(); showPending();
      }));
    });
}

function showPending() {
  panel('等待信箱認證', `
    <p class="acct-big">認證信已送出，請前往電子信箱完成帳號驗證。</p>
    <p class="note">收件信箱：<b>${esc(acct.pendingEmail || '')}</b>。在信中點擊連結後回到遊戲，按「重新整理認證狀態」。<br>認證完成前，你仍然可以用訪客身分正常遊玩，進度不會遺失。</p>
    <div class="row2"><div class="pbtn gold" id="a-chk">重新整理認證狀態</div><div class="pbtn" id="a-resend">重新寄送認證信</div></div>
    <div class="row2"><div class="pbtn" id="a-edit">修改錯誤信箱</div></div>
    <div class="acct-edit" hidden><label class="opt col">正確的電子信箱<input id="a-email2" type="email" inputmode="email" maxlength="120"></label><div class="pbtn" id="a-edit-go">改寄到這個信箱</div></div>`,
    p => {
      const rs = p.querySelector('#a-resend') as HTMLElement;
      const tick = () => { const s = mailCooldown(); rs.textContent = s ? `重新寄送（${s} 秒）` : '重新寄送認證信'; rs.classList.toggle('off', s > 0); if (s && p.isConnected) setTimeout(tick, 1000); };
      tick();
      const chk = p.querySelector('#a-chk') as HTMLElement;
      chk.addEventListener('pointerup', () => busy(chk, async () => {
        const r = await Auth.refreshStatus();
        if (r.err) return msg(p, r.err, 'err');
        if (!r.confirmed) return msg(p, '伺服器尚未收到認證，請確認已點擊信中的連結（也請檢查垃圾郵件匣）。', 'info');
        ctx.onReplaced();
        if (r.needPassword) return showSetPassword('信箱已認證！請設定登入密碼。');
        ctx.toast(r.uidSame ? '帳號綁定完成，玩家 UID 與遊戲進度完整保留' : '帳號綁定完成', 3500); showManage();
      }));
      rs.addEventListener('pointerup', () => { if (mailCooldown() > 0) return; busy(rs, async () => { const e = await Auth.resendBind(); if (e) return msg(p, e, 'err'); markMail(); msg(p, '已重新寄送認證信', 'ok'); setTimeout(tick, 50); }); });
      p.querySelector('#a-edit')!.addEventListener('pointerup', () => { (p.querySelector('.acct-edit') as HTMLElement).hidden = false; });
      const eg = p.querySelector('#a-edit-go') as HTMLElement;
      eg.addEventListener('pointerup', () => busy(eg, async () => {
        const email = val(p, 'a-email2'); if (!EMAIL.test(email)) return msg(p, '電子信箱格式不正確', 'err');
        if (mailCooldown() > 0) return msg(p, `請 ${mailCooldown()} 秒後再寄送`, 'err');
        const e = await Auth.changePendingEmail(email); if (e) return msg(p, e, 'err');
        markMail(); showPending();
      }));
    });
}

function showSetPassword(lead = '請設定登入密碼，之後可在其他裝置用電子信箱與密碼登入。') {
  panel('設定密碼', `<p class="note">${lead}</p>${pwFields()}<div class="row2"><div class="pbtn gold" id="a-go">確認</div></div>`, p => {
    const go = p.querySelector('#a-go') as HTMLElement;
    go.addEventListener('pointerup', () => busy(go, async () => {
      const pe = checkPw(p); if (pe) return msg(p, pe, 'err');
      const e = await Auth.setPassword((p.querySelector('#a-pw') as HTMLInputElement).value); if (e) return msg(p, e, 'err');
      ctx.toast('密碼設定完成', 2500); showManage();
    }));
  });
}

function showLogin() {
  const hasGuest = acct.kind !== 'account' && !!store.data?.created;
  panel('登入既有帳號', `
    <label class="opt col">電子信箱<input id="a-email" type="email" autocomplete="username" inputmode="email" maxlength="120"></label>
    <label class="opt col">密碼<input id="a-pw" data-pw type="password" autocomplete="current-password" maxlength="72"></label>
    <label class="opt"><input type="checkbox" class="a-showpw"> 顯示密碼</label>
    ${hasGuest ? `<p class="note warn">目前有尚未綁定的訪客進度（${esc(store.data!.name)}，Lv.${store.data!.level}）。登入其他帳號時，訪客進度會完整保留在本裝置的訪客存檔，不會覆蓋也不會自動合併；登出後即可回到訪客進度。若想保留這份進度到正式帳號，請改用「註冊並綁定帳號」。</p>` : ''}
    <div class="row2"><div class="pbtn gold" id="a-go">登入</div><div class="pbtn" id="a-forgot">忘記密碼？</div></div>`,
    p => {
      p.querySelector('#a-forgot')!.addEventListener('pointerup', () => showForgot(val(p, 'a-email')));
      const go = p.querySelector('#a-go') as HTMLElement;
      go.addEventListener('pointerup', () => busy(go, async () => {
        const email = val(p, 'a-email'), pw = (p.querySelector('#a-pw') as HTMLInputElement).value;
        if (!EMAIL.test(email) || !pw) return msg(p, '請輸入電子信箱與密碼', 'err');
        const e = await Auth.login(email, pw); if (e) return msg(p, e, 'err');
        ctx.onReplaced(); ctx.toast('登入成功，已載入帳號進度', 2500); showManage();
      }));
    });
}

function showForgot(prefill = '') {
  panel('忘記密碼', `
    <p class="note">輸入註冊時的電子信箱，我們會寄出密碼重設連結。</p>
    <label class="opt col">電子信箱<input id="a-email" type="email" inputmode="email" maxlength="120" value="${esc(prefill)}"></label>
    <div class="row2"><div class="pbtn gold" id="a-go">寄送重設信</div><div class="pbtn" id="a-back">返回登入</div></div>`,
    p => {
      p.querySelector('#a-back')!.addEventListener('pointerup', () => showLogin());
      const go = p.querySelector('#a-go') as HTMLElement;
      go.addEventListener('pointerup', () => busy(go, async () => {
        const email = val(p, 'a-email'); if (!EMAIL.test(email)) return msg(p, '電子信箱格式不正確', 'err');
        if (mailCooldown() > 0) return msg(p, `請 ${mailCooldown()} 秒後再寄送`, 'err');
        const e = await Auth.forgot(email); if (e) return msg(p, e, 'err');
        markMail(); msg(p, '如果此信箱已註冊且寄信服務可用，將會收到密碼重置信。', 'ok');
      }));
    });
}

function showReset() {
  panel('重設密碼', `<p class="note">請輸入新密碼。完成後其他裝置上的舊登入會失效。</p>${pwFields('新密碼（至少 8 個字元）', '再次確認新密碼')}
    <div class="row2"><div class="pbtn gold" id="a-go">確認重置</div><div class="pbtn" id="a-back">返回登入</div></div>`, p => {
    p.querySelector('#a-back')!.addEventListener('pointerup', () => showLogin());
    const go = p.querySelector('#a-go') as HTMLElement;
    go.addEventListener('pointerup', () => busy(go, async () => {
      const pe = checkPw(p); if (pe) return msg(p, pe, 'err');
      const e = await Auth.resetPassword((p.querySelector('#a-pw') as HTMLInputElement).value);
      if (e) { msg(p, e, 'err'); if (/無效|過期/.test(e)) setTimeout(() => showForgot(), 1800); return; }
      ctx.toast('密碼已重設，其他裝置的登入已失效', 3000); ctx.onReplaced(); showManage();
    }));
  });
}

function showManage() {
  if (acct.kind !== 'account') return showGuest();
  const s = store.data!;
  const syncTxt = ({ idle: '尚未同步', syncing: '同步中…', ok: '已同步', error: '同步失敗（本機進度已保存）', conflict: '已載入較新的雲端進度', offline: '離線（恢復網路後同步）' } as const)[acct.syncState];
  panel('帳號管理', `
    <div class="acct-head"><b>${esc(s.name)}</b><span class="tag acc">正式帳號</span></div>
    <div class="stats acct-stats">
      <div><span>電子信箱</span><b>${esc(Auth.maskEmail(acct.email))}</b></div>
      <div><span>信箱認證</span><b>${acct.email ? '已認證' : '未認證'}${acct.pendingEmail ? `（新信箱 ${esc(Auth.maskEmail(acct.pendingEmail))} 等待認證）` : ''}</b></div>
      <div><span>雲端同步</span><b id="a-sync">${syncTxt}</b></div>
      <div><span>最後同步</span><b>${hhmm(acct.lastSync)}</b></div>
    </div>
    <div class="row4"><div class="pbtn" id="a-nick">修改暱稱</div><div class="pbtn" id="a-mail">變更電子信箱</div><div class="pbtn" id="a-pass">修改密碼</div><div class="pbtn" id="a-syncnow">立即同步</div></div>
    <div class="acct-edit" hidden></div>
    <h4 class="vs-h">服務狀態</h4>${serviceRows()}
    <div class="row2"><div class="pbtn" id="a-out">登出帳號</div></div>`,
    p => {
      unsub = onAccount(() => { const el = p.querySelector('#a-sync'); if (el) el.textContent = ({ idle: '尚未同步', syncing: '同步中…', ok: '已同步', error: '同步失敗（本機進度已保存）', conflict: '已載入較新的雲端進度', offline: '離線（恢復網路後同步）' } as const)[acct.syncState]; });
      const ed = p.querySelector('.acct-edit') as HTMLElement;
      const form = (html: string, onGo: () => Promise<void>) => { ed.hidden = false; ed.innerHTML = html + '<div class="pbtn gold" id="a-ego">確認</div>'; ed.querySelectorAll<HTMLInputElement>('.a-showpw').forEach(cb => cb.addEventListener('change', () => ed.querySelectorAll<HTMLInputElement>('input[data-pw]').forEach(i => { i.type = cb.checked ? 'text' : 'password'; }))); const g = ed.querySelector('#a-ego') as HTMLElement; g.addEventListener('pointerup', () => busy(g, onGo)); };
      p.querySelector('#a-nick')!.addEventListener('pointerup', () => form(`<label class="opt col">新暱稱<input id="a-n" maxlength="16" value="${esc(s.name)}"></label>`, async () => { const n = val(p, 'a-n'); if (!n) return msg(p, '請輸入暱稱', 'err'); await Auth.setNickname(n); ctx.onReplaced(); showManage(); ctx.toast('暱稱已更新'); }));
      p.querySelector('#a-mail')!.addEventListener('pointerup', () => form(`<label class="opt col">新的電子信箱<input id="a-e" type="email" inputmode="email" maxlength="120"></label>`, async () => { const e = val(p, 'a-e'); if (!EMAIL.test(e)) return msg(p, '電子信箱格式不正確', 'err'); if (mailCooldown() > 0) return msg(p, `請 ${mailCooldown()} 秒後再寄送`, 'err'); const r = await Auth.changeEmail(e); if (r) return msg(p, r, 'err'); markMail(); msg(p, '確認信已寄出，完成信箱確認後才會變更。', 'ok'); }));
      p.querySelector('#a-pass')!.addEventListener('pointerup', () => form(pwFields('新密碼（至少 8 個字元）', '再次確認新密碼'), async () => { const pe = checkPw(p); if (pe) return msg(p, pe, 'err'); const r = await Auth.changePassword((p.querySelector('#a-pw') as HTMLInputElement).value); if (r) return msg(p, r, 'err'); msg(p, '密碼已更新', 'ok'); ed.hidden = true; }));
      const sn = p.querySelector('#a-syncnow') as HTMLElement;
      sn.addEventListener('pointerup', () => busy(sn, async () => { await Auth.sync('manual', true); msg(p, acct.syncState === 'ok' ? '同步完成' : '同步未完成：' + (services.get('cloud').msg || '請稍後再試'), acct.syncState === 'ok' ? 'ok' : 'err'); }));
      const out = p.querySelector('#a-out') as HTMLElement;
      out.addEventListener('pointerup', () => busy(out, async () => {
        if (!confirm('登出前會先同步雲端存檔，之後回到本裝置的訪客進度。確定登出？')) return;
        await Auth.logout(); ctx.onReplaced(); closeAccount(); ctx.toast('已登出，回到訪客進度');
      }));
    });
}
