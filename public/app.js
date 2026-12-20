/* 安巡智检 · 多账户版 v15 前端：整改闭环（AI复核+管理员审核）、执法文书、分享链接、管理员看板、录音备注 */
(() => {
  'use strict';

  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const setTxt = (sel, v) => { const el = $(sel); if (el) el.textContent = v; };
  const TOKEN_KEY = 'ax_token';
  const ADMIN_TOKEN_KEY = 'ax_admin_token';
  const ADMIN_NAME_KEY = 'ax_admin_name';

  const state = {
    token: localStorage.getItem(TOKEN_KEY) || '',
    me: null,
    sector: localStorage.getItem('ax_sector') || '',   // v35：登录/注册时选择的身份 gov | ent | org
    ws: localStorage.getItem('ax_ws') || '',           // v37：登录后选的界面 check（执法检查端）| ent（企业自查端）
    insp: null,          // v37：执法检查第一步的「检查信息表」
    inspStarted: false,
    inspGeo: null,
    cites: [],           // v37：AI 判定依据（法规+条号，服务端已按法律库核验，编造的不会出现）
    refsCats: [],        // v37：法律库分类
    entProfile: null,    // v38：一企一档——当前被检查企业的档案
    entHistory: [],      // v38：一企一档——该企业历史检查记录
    stats: null,
    hazards: [],
    inbox: [],
    sent: [],
    users: [],
    colleagues: { list: [], incoming: [], outgoing: [], myId: '' },
    sendIds: null,
    shots: [],          // { src: 原图dataURL, ai: 给小模型看的缩略图dataURL, focus: [x,y,w,h]|null }
    marks: { problems: [], guide: '', suspect: false, suspectNote: '', suspectVerdict: '' },
    cases: [],          // 案例库
    caseType: 'all',
    aiDescAuto: false,   // 隐患描述是否仍是 AI 自动写的（用户没手改）
    aiDescLast: null,    // 最近一次自动写入的描述文本
    aiLawText: '',       // AI 匹配到的法条简写（重写描述时拼回去）
    refIds: [],
    level: '一般',
    authMode: 'login',
    detail: null,
    filter: 'all',
    typeFilter: 'all',   // 台账按隐患类型二次筛选（与状态筛选叠加）
    recScope: 'mine',
    fbCat: '使用疑问',
    audio: null,        // 录音备注 { dataUrl, dur, mime }
    aiAdvice: '',       // AI 参考建议（不默认填进输入框）
    refsLib: [],        // 法规库
    admHazards: [],     // 管理员看板用的全部隐患
  };

  /* ---------- 基础 ---------- */
  function toast(msg, ms = 2200) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.hidden = true; }, ms);
  }

  async function api(path, { method = 'GET', body } = {}) {
    const headers = {};
    if (state.token) headers.Authorization = 'Bearer ' + state.token;
    if (body) headers['Content-Type'] = 'application/json';
    const r = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    let data = null;
    try { data = await r.json(); } catch { /* 非 JSON */ }
    if (!r.ok) {
      const err = new Error((data && data.error) || ('请求失败 ' + r.status));
      err.code = data && data.code;
      err.sector = data && data.sector;
      throw err;
    }
    return data;
  }

  const SECTOR_TEXT = { gov: '政府执法部门', ent: '企业自查', org: '检查机构' };
  const roleText = (r, sector) => (r === 'admin' ? '创始人 · 管理员' : (SECTOR_TEXT[sector] || '企业自查'));
  const lvClass = l => (l === '重大' ? 'lv3' : l === '较大' ? 'lv2' : 'lv1');
  const fmt = iso => {
    const d = new Date(iso), p = n => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const imgUrl = (id, idx) => `/img/${id}/${idx}?t=${encodeURIComponent(state.token)}`;
  const imgUrlR = (id, idx) => `/img/${id}/r/${idx}?t=${encodeURIComponent(state.token)}`;
  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const escapeHtml = esc;
  const stLabel = h => (h.status === 'done' ? '已销号' : h.status === 'reviewing' ? '待审核' : '待整改');
  const stCls = h => (h.status === 'done' ? 'done' : h.status === 'reviewing' ? 'lv2' : 'open');
  const stPill = h => `<i class="pill ${stCls(h)}">${stLabel(h)}</i>`;
  const dueInfo = h => {
    const r = h && h.rectify;
    if (!h || h.status !== 'open' || !r || r.mode !== 'progress') return null;
    const due = r.dueAt ? new Date(r.dueAt).getTime() : (r.at ? new Date(r.at).getTime() + (Number(r.days) || 0) * 86400000 : NaN);
    if (!isFinite(due)) return null;
    const diff = Date.now() - due;
    if (diff > 0) return { overdue: true, days: Math.ceil(diff / 86400000), due };
    return { overdue: false, days: Math.max(0, Math.ceil(-diff / 86400000)), due };
  };
  const dueBadge = h => {
    const d = dueInfo(h);
    return d && d.overdue ? `<i class="pill lv3">已逾期 ${d.days} 天</i>` : '';
  };
  // v26：五定通知单整改期限——到期日当天 23:59:59 截止，按自然日差算（今天 12-20，期限 12-23 → 还剩 3 天；期限 12-19 → 已逾期 1 天）
  const orderDeadlineInfo = dl => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dl || '')) return null;
    const end = new Date(dl + 'T00:00:00');
    if (isNaN(end.getTime())) return null;
    const t0 = new Date(); t0.setHours(0, 0, 0, 0);
    const dd = Math.round((end.getTime() - t0.getTime()) / 86400000);
    if (dd < 0) return { state: 'overdue', days: -dd };
    if (dd === 0) return { state: 'today', days: 0 };
    return { state: 'left', days: dd };
  };
  const orderDueInfo = h => (h && h.status === 'done' ? null : orderDeadlineInfo(h && h.order && h.order.deadline));
  const orderBadge = h => {
    const d = orderDueInfo(h);
    const sv = (h && h.order && h.order.service && h.order.service.state) || '';
    const svTxt = sv === 'signed' ? ' · 已签收' : sv === 'refused' ? ' · 拒签' : sv === 'left' ? ' · 留置送达' : '';   // v43：送达结果
    if (!d) return `<span class="rec-order">📋 通知单${svTxt}</span>`;
    if (d.state === 'overdue') return `<span class="rec-order od">📋 通知单 · 已逾期 ${d.days} 天${svTxt}</span>`;
    if (d.state === 'today') return `<span class="rec-order soon">📋 通知单 · 今天到期${svTxt}</span>`;
    return `<span class="rec-order">📋 通知单 · 还剩 ${d.days} 天${svTxt}</span>`;
  };
  const isOverdue = h => { const d = dueInfo(h); const od = orderDueInfo(h); return Boolean((d && d.overdue) || (od && od.state === 'overdue')); };
  const orderOdBadge = h => { const d = orderDueInfo(h); return d && d.state === 'overdue' ? `<i class="pill lv3">通知单逾期 ${d.days} 天</i>` : ''; };

  /* ---------- 图片：原图不压缩；另做一张小图只给 AI 看 ---------- */
  function fileToDataURL(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }
  function makeAiCopy(dataUrl, max = 1280, quality = 0.82) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        try {
          const scale = Math.min(1, max / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * scale));
          c.height = Math.max(1, Math.round(img.height * scale));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', quality));
        } catch { resolve(dataUrl); }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }
  async function imgToAiDataUrl(url, max = 1024) {
    const r = await fetch(url, { headers: { Authorization: 'Bearer ' + state.token } });
    if (!r.ok) throw new Error('取原图失败');
    const blob = await r.blob();
    const dataUrl = await new Promise((res, rej) => {
      const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob);
    });
    return makeAiCopy(dataUrl, max, 0.8);
  }

  /* ---------- 登录 ---------- */
  function setAuthMode(mode) {
    // v37：登录页只有「登录」按钮（没有身份选择、没有注册入口）；进去后再选 执法检查端 / 企业自查端
    state.authMode = 'login';
    $('#passHint').textContent = '（第一次来的昵称会自动注册，老用户填原来的密码）';
    $('#authBtn').textContent = '登录';
    $('#authErr').hidden = true;
    $('#authForm').hidden = false;
    $('#forgotBox').hidden = true;
    const tabs = document.querySelector('.auth-tabs'); if (tabs) tabs.hidden = true;
    const foot = $('#authFoot'); if (foot) foot.hidden = false;
  }

  /* ---------- v35：三类身份 + 三套首页 ---------- */
  const SECTOR_KEYS = ['gov', 'ent', 'org'];
  const SECTOR_DEFS = {
    gov: {
      name: '政府执法部门', tag: '政府执法', title: '执法检查工作台', sub: '现场执法检查 · 执法文书 · 法规依据',
      tab1: '执法台', add: '＋ 新增执法检查（拍照取证）', locPh: '输入被检查单位、地点或部位', submit: '提交执法检查记录',
      stats: ['检查记录', '待整改', '待审核', '已销号'],
      actions: [
        ['shoot', '📷 现场执法检查', () => switchTab('shoot')],
        ['doc', '📄 执法文书', () => openLatestDoc()],
        ['ents', '🏢 企业档案', () => openEntLib()],
        ['laws', '📖 法规库', () => openLawLib()],
        ['lib', '🗂 隐患库', () => openPhotoGallery()],
        ['orders', '📋 五定通知单', () => applyFilter('orders')],
        ['overdue', '⚠ 逾期未改', () => applyFilter('overdue')],
      ],
    },
    ent: {
      name: '企业自查', tag: '企业自查', title: '企业自查工作台', sub: '隐患自查上报 · 整改闭环 · 五定通知单',
      tab1: '台账', add: '＋ 新增隐患（拍照自查）', locPh: '输入车间、部位或设备名称', submit: '提交到我的台账',
      stats: ['自查记录', '待整改', '待审核', '已销号'],
      actions: [
        ['shoot', '＋ 隐患自查上报', () => switchTab('shoot')],
        ['open', '🧾 待整改', () => applyFilter('open')],
        ['reviewing', '✅ 待审核', () => applyFilter('reviewing')],
        ['orders', '📋 五定通知单', () => applyFilter('orders')],
        ['lib', '🗂 隐患库', () => openPhotoGallery()],
        ['laws', '📖 法律库', () => openLawLib()],
        ['cases', '📚 案例库', () => openCaseLibrary()],
      ],
    },
    org: {
      name: '检查机构', tag: '第三方检查', title: '第三方检查工作台', sub: '受委托检查 · 检查记录 · 隐患报告',
      tab1: '检查台', add: '＋ 新建检查记录（拍照）', locPh: '输入被检查单位、地点或部位', submit: '提交检查记录',
      stats: ['检查记录', '待整改', '待审核', '已销号'],
      actions: [
        ['shoot', '📷 新建检查', () => switchTab('shoot')],
        ['send', '📤 发送检查记录', () => openPickHazards()],
        ['laws', '📖 法规库', () => openLawLib()],
        ['lib', '🗂 隐患库', () => openPhotoGallery()],
        ['cases', '📚 案例库', () => openCaseLibrary()],
        ['orders', '📋 五定通知单', () => applyFilter('orders')],
      ],
    },
  };
  function setSector(s) {
    state.sector = SECTOR_KEYS.includes(s) ? s : '';
    try {
      if (state.sector) localStorage.setItem('ax_sector', state.sector);
      else localStorage.removeItem('ax_sector');
    } catch (e) { /* 忽略 */ }
    $$('#sectorRow .sector-opt').forEach(b => {
      const on = b.dataset.sector === state.sector;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function curSector() {
    if (state.ws === 'ent') return 'ent';             // v37：登录后选了「企业自查端」
    if (state.ws === 'check') return 'gov';           // v37：执法检查端（政府执法 / 检查机构 合并成一套）
    if (state.me && state.me.role === 'admin') return SECTOR_KEYS.includes(state.sector) ? state.sector : 'gov';
    const s = state.me && state.me.sector;
    return s === 'ent' ? 'ent' : 'gov';
  }
  function curSectorDef() { return SECTOR_DEFS[curSector()] || SECTOR_DEFS.gov; }
  const WS_CHECK = () => curSector() !== 'ent';   // 是否执法检查端（政府执法 / 检查机构）
// v37：顶栏/我的页身份标签跟着当前所选界面走（执法检查端 / 企业自查端），不再固定显示注册时的身份
const wsRoleText = () => ((state.me && state.me.role === 'admin') ? '创始人 · 管理员' : (WS_CHECK() ? '执法检查人员' : '企业自查'));

  function applySectorUI() {
    if (!state.me) return;
    const k = curSector();
    const d = SECTOR_DEFS[k] || SECTOR_DEFS.ent;
    document.body.setAttribute('data-sector', k);
    const hero = $('#roleHero');
    if (hero) {
      hero.hidden = false;
      hero.setAttribute('data-sector', k);
      const tag = $('#rhTag'); if (tag) tag.textContent = d.tag + (state.me.role === 'admin' ? ' · 创始人预览' : '');
      const t = $('#rhTitle'); if (t) t.textContent = d.title;
      const sb = $('#rhSub'); if (sb) sb.textContent = d.sub;
      d.stats.forEach((lab, i) => { const el = $('#rhL' + (i + 1)); if (el) el.textContent = lab; });
      const box = $('#rhActions');
      if (box) {
        box.innerHTML = d.actions.map(([key, label]) => `<button type="button" class="rh-act" data-rh-act="${key}">${label}</button>`).join('');
        box.onclick = e => {
          const b = e.target.closest('[data-rh-act]');
          if (!b) return;
          const item = d.actions.find(x => x[0] === b.dataset.rhAct);
          if (item && typeof item[2] === 'function') item[2]();
        };
      }
    }
    const t1 = document.querySelector('.tab[data-tab="records"] span');
    if (t1) t1.textContent = d.tab1;
    const add = $('#addHazardBtn'); if (add) add.textContent = d.add;
    const sub = $('#submitBtn'); if (sub && !sub.disabled) sub.textContent = d.submit;
    const hrl = $('#helloRole'); if (hrl) hrl.textContent = wsRoleText();
  const mrl = $('#meRole'); if (mrl) mrl.textContent = wsRoleText();
  applyInspUI();                                   // v37：执法检查端先显示「检查信息表」
    const inboxTab = document.querySelector('.tab[data-tab="inbox"]');
    if (inboxTab) inboxTab.hidden = (k === 'ent');   // v37：企业自查端更简洁，不显示收件箱
    if (k === 'ent') { const av = document.querySelector('.view[data-view="inbox"]'); if (av) av.classList.remove('active'); }
  }

  function openForgot() {
    $('#authForm').hidden = true;
    const tabs = document.querySelector('.auth-tabs'); if (tabs) tabs.hidden = true;
    const foot = $('#authFoot'); if (foot) foot.hidden = true;
    $('#forgotBox').hidden = false;
    $('#authErr').hidden = true;
    const nick = $('#nickInput').value.trim();
    if (nick) {
      if (!$('#frNick').value) $('#frNick').value = nick;
      if (!$('#frNick2').value) $('#frNick2').value = nick;
    }
    $('#frErr').hidden = true;
    $('#frStatus').textContent = '';
    $('#frResult').hidden = true;
  }

  function closeForgot() {
    const nick = $('#frNick').value.trim() || $('#frNick2').value.trim();
    $('#forgotBox').hidden = true;
    setAuthMode('login');
    if (nick && !$('#nickInput').value) $('#nickInput').value = nick;
  }

  async function sendResetRequest() {
    const nickname = $('#frNick').value.trim();
    const note = $('#frNote').value.trim();
    const err = $('#frErr'), res = $('#frResult'), btn = $('#frSend');
    err.hidden = true;
    if (!nickname) { err.textContent = '先填你的昵称'; err.hidden = false; return; }
    btn.disabled = true; btn.textContent = '发送中…'; res.hidden = true;
    try {
      const d = await api('/api/password-reset/request', { method: 'POST', body: { nickname, note } });
      $('#frNick2').value = nickname;
      res.hidden = false;
      res.innerHTML = `<b>申请已发送，等待创始人同意</b>申请码：<span class="reset-code">${esc(d.request.code)}</span>请记下这个申请码；创始人同意后，在下面第 ② 步填申请码和新密码。<span class="fb-note">如果忘了申请码，也可以请创始人直接在后台帮你重置密码。</span>`;
      $('#frCode').value = '';
      $('#frStatus').textContent = '';
      toast('重置申请已发送');
    } catch (e) {
      err.textContent = e.message; err.hidden = false;
    } finally {
      btn.disabled = false; btn.textContent = '发送重置申请';
    }
  }

  async function checkResetStatus() {
    const nick = $('#frNick2').value.trim() || $('#frNick').value.trim();
    const el = $('#frStatus'), err = $('#frErr');
    err.hidden = true;
    if (!nick) { el.textContent = '先填昵称再检查'; return; }
    el.textContent = '正在查进度…';
    try {
      const d = await api('/api/password-reset/status?nickname=' + encodeURIComponent(nick));
      const map = {
        none: '还没有提交过重置申请',
        pending: '创始人还没同意，请稍等（同意后再来设置新密码）',
        approved: '创始人已经同意，可以凭申请码设置新密码了',
        used: '这条申请已经改好密码，请直接登录',
        rejected: '申请被拒绝了，请联系创始人或重新提交',
      };
      el.textContent = map[d.status] || '';
    } catch (e) { el.textContent = e.message; }
  }

  async function confirmResetPassword() {
    const nickname = $('#frNick2').value.trim();
    const code = $('#frCode').value.trim();
    const p1 = $('#frPass').value, p2 = $('#frPass2').value;
    const err = $('#frErr'), btn = $('#frConfirm');
    err.hidden = true;
    if (!nickname) { err.textContent = '先填昵称'; err.hidden = false; return; }
    if (!/^\d{6}$/.test(code)) { err.textContent = '申请码是 6 位数字'; err.hidden = false; return; }
    if (p1.length < 4) { err.textContent = '新密码至少 4 位'; err.hidden = false; return; }
    if (p1 !== p2) { err.textContent = '两次输入的新密码不一样'; err.hidden = false; return; }
    btn.disabled = true; btn.textContent = '保存中…';
    try {
      const d = await api('/api/password-reset/confirm', { method: 'POST', body: { nickname, code, password: p1 } });
      toast(d.message || '密码改好了，请登录');
      $('#nickInput').value = nickname;
      $('#passInput').value = '';
      $('#frPass').value = ''; $('#frPass2').value = ''; $('#frCode').value = '';
      closeForgot();
      $('#nickInput').value = nickname;
      $('#passInput').focus();
    } catch (e) {
      err.textContent = e.message; err.hidden = false;
    } finally {
      btn.disabled = false; btn.textContent = '设置新密码';
    }
  }

  async function doAuth(e) {
    e && e.preventDefault();
    const nickname = $('#nickInput').value.trim();
    const password = $('#passInput').value;
    const err = $('#authErr');
    err.hidden = true;
    if (!nickname) { err.textContent = '先填个昵称'; err.hidden = false; return; }
    $('#authBtn').disabled = true;
    try {
      // v37：登录页只有登录按钮（不选身份）；没见过的昵称仍由服务端自动注册
      const data = await api('/api/login', { method: 'POST', body: { nickname, password } });
      state.token = data.token;
      state.me = data.user;
      state.ws = '';                       // v37：每次登录后先选「执法检查端 / 企业自查端」
      localStorage.setItem(TOKEN_KEY, data.token);
      localStorage.removeItem(ADMIN_TOKEN_KEY);
      localStorage.removeItem(ADMIN_NAME_KEY);
      await enterApp();
      showPick();
      toast(data.autoRegistered
        ? `新昵称已自动注册，同事ID ${data.user.publicId || ''}`
        : '欢迎回来，' + state.me.nickname);
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    } finally {
      $('#authBtn').disabled = false;
    }
  }

  /* ---------- 进入应用 ---------- */
  function updateImpBar() {
    const bar = $('#impBar');
    if (!bar) return;
    const on = Boolean(localStorage.getItem(ADMIN_TOKEN_KEY)) && state.me && state.me.role !== 'admin';
    bar.hidden = !on;
    const main = $('#screenMain'); if (main) main.classList.toggle('imp-on', Boolean(on));
    if (on) $('#impName').textContent = state.me.nickname || '';
  }

  function applyRoleUI() {
    const admin = Boolean(state.me && state.me.role === 'admin');
    const tab = $('#tabAdmin');
    if (tab) tab.hidden = !admin;
    const nav = $('#tabbar');
    if (nav) nav.classList.toggle('five', admin);
    if (!admin) {
      const av = document.querySelector('.view[data-view="admin"]');
      if (av) av.classList.remove('active');
    }
    applySectorUI();
    updateImpBar();
  }

  async function enterApp() {
    $('#screenAuth').classList.add('hidden');
    const pk0 = $('#screenPick'); if (pk0) pk0.hidden = true;
    $('#screenMain').hidden = false;
    window.scrollTo(0, 0);
    await refreshMe();
    if (!state.insp) resetInspForm();
    applyRoleUI();
    await refreshColleagues().catch(() => {});
    switchTab('records');
    await refreshHazards();
    await refreshInbox();
    loadVisionModels();
    $('#shotEmpty').querySelector('b').textContent = '拍一张现场照片';
  }

  /* ---------- v37：登录后先选界面（执法检查端 / 企业自查端） ---------- */
  function showPick() {
    $('#screenMain').hidden = true;
    $('#screenAuth').classList.add('hidden');
    const pk = $('#screenPick'); if (pk) pk.hidden = false;
    const who = state.me ? `当前账号：${state.me.nickname}${state.me.role === 'admin' ? '（创始人 · 两端都能进）' : ''}` : '';
    const ph = $('#pickHello'); if (ph) ph.textContent = who;
    const bar = $('#impBar'); if (bar) bar.hidden = true;
    window.scrollTo(0, 0);
  }
  function pickWs(ws) {
    state.ws = ws === 'ent' ? 'ent' : 'check';
    try { localStorage.setItem('ax_ws', state.ws); } catch (e) { /* 忽略 */ }
    const pk = $('#screenPick'); if (pk) pk.hidden = true;
    $('#screenMain').hidden = false;
    applyRoleUI();
    updateImpBar();
    switchTab('records');
    refreshHazards().catch(() => {});
    refreshInbox().catch(() => {});
    window.scrollTo(0, 0);
    toast(state.ws === 'ent' ? '已进入企业自查端' : '已进入执法检查端');
  }

  /* ---------- v37：执法检查第一步——检查信息表 ---------- */
  const INSP_IDS = ['ifUnit', 'ifIndustry', 'ifDate', 'ifTime', 'ifPlace', 'ifAddr', 'ifLegalName', 'ifLegalJob', 'ifLegalPhone', 'ifSiteName', 'ifSiteJob', 'ifSitePhone', 'ifInspectors'];
  /* ---------- v39：一业一单（按行业内置检查表：可勾选、法条直达原文 /law/<refId>?art=<条号>） ---------- */
  const CHECKLISTS = {
    '化工 / 危险化学品': [
      { t: '可燃和有毒有害气体泄漏的场所未按国家标准设置检测报警装置；爆炸危险场所未安装使用防爆电气设备', ref: 'r_huagong', art: '十二' },
      { t: '安全阀、爆破片等安全附件未正常投用', ref: 'r_huagong', art: '十五' },
      { t: '动火、进入受限空间等特殊作业未审批，或特殊作业管理制度未有效执行', ref: 'r_huagong', art: '十八' },
      { t: '进入作业现场人员未正确佩戴符合 GB 39800.1 要求的个体防护装备', ref: 'r_30871', art: '4.3' },
      { t: '受限空间作业未配置移动式气体检测报警仪连续检测，或未每 2 h 记录 1 次', ref: 'r_30871', art: '6.5' },
      { t: '受限空间作业监护人未在受限空间外全程监护', ref: 'r_30871', art: '6.8 a）' },
      { t: '危险化学品单位未建立健全安全管理规章制度和岗位安全责任制度，未对从业人员进行安全教育培训', ref: 'r_591', art: '第四条' },
      { t: '未建立并落实事故隐患排查治理制度，或未如实记录、未向从业人员通报', ref: 'r_aqsc41', art: '第四十一条' },
      { t: '有较大危险因素的生产经营场所和有关设施、设备上未设置明显的安全警示标志', ref: 'r_aqsc35', art: '第三十五条' },
    ],
    '工贸 · 金属冶炼': [
      { t: '主要负责人未履行建立健全全员安全生产责任制、组织制定并实施安全生产规章制度等职责', ref: 'r_aqsc21', art: '第二十一条' },
      { t: '从业人员未经安全生产教育和培训合格即上岗作业', ref: 'r_aqsc28', art: '第二十八条' },
      { t: '有较大危险因素的生产经营场所和有关设施、设备上未设置明显的安全警示标志', ref: 'r_aqsc35', art: '第三十五条' },
      { t: '未为从业人员提供符合国家标准或行业标准的劳动防护用品，或未监督、教育其按规定佩戴使用', ref: 'r_aqsc45', art: '第四十五条' },
      { t: '未建立并落实事故隐患排查治理制度，或未如实记录、未向从业人员通报', ref: 'r_aqsc41', art: '第四十一条' },
      { t: '未按规定至少每半年组织 1 次生产安全事故应急救援预案演练', ref: 'r_yjtl', art: '第八条' },
      { t: '电工、焊工、高处作业等特种作业人员未持证上岗', ref: 'r_tzzy', art: '第五条' },
    ],
    '工贸 · 粉尘涉爆': [
      { t: '未落实粉尘清理制度，造成作业现场积尘严重', ref: 'r_gongmao', art: '第十一条（十）' },
      { t: '有限空间作业未审批，或未执行“先通风、再检测、后作业”要求，或作业现场未设监护人员', ref: 'r_gongmao', art: '第十三条（二）' },
      { t: '进入作业现场人员未正确佩戴符合要求的个体防护装备', ref: 'r_30871', art: '4.3' },
      { t: '从业人员未经安全生产教育和培训合格即上岗作业', ref: 'r_aqsc28', art: '第二十八条' },
      { t: '有较大危险因素的场所和有关设施、设备上未设置明显的安全警示标志', ref: 'r_aqsc35', art: '第三十五条' },
      { t: '未为从业人员提供符合标准的劳动防护用品，或未监督、教育其按规定佩戴使用', ref: 'r_aqsc45', art: '第四十五条' },
      { t: '未按规定至少每半年组织 1 次生产安全事故应急救援预案演练', ref: 'r_yjtl', art: '第八条' },
    ],
    '工贸 · 有限空间': [
      { t: '有限空间作业未审批，或未执行“先通风、再检测、后作业”要求，或作业现场未设监护人员', ref: 'r_gongmao', art: '第十三条（二）' },
      { t: '受限空间作业未配置移动式气体检测报警仪连续检测，或未每 2 h 记录 1 次', ref: 'r_30871', art: '6.5' },
      { t: '监护人未在受限空间外全程监护，或无防护措施探入、进入受限空间', ref: 'r_30871', art: '6.8 a）' },
      { t: '进入作业现场人员未正确佩戴符合要求的个体防护装备', ref: 'r_30871', art: '4.3' },
      { t: '电焊等特种作业人员未经专门安全技术培训考核合格、未取得特种作业操作证', ref: 'r_tzzy', art: '第五条' },
      { t: '有较大危险因素的有限空间作业场所未设置明显的安全警示标志', ref: 'r_aqsc35', art: '第三十五条' },
      { t: '从业人员未经安全生产教育和培训合格即上岗作业', ref: 'r_aqsc28', art: '第二十八条' },
    ],
    '工贸 · 机械制造': [
      { t: '主要负责人未履行建立健全全员安全生产责任制、组织制定并实施安全生产规章制度等职责', ref: 'r_aqsc21', art: '第二十一条' },
      { t: '从业人员未经安全生产教育和培训合格即上岗作业', ref: 'r_aqsc28', art: '第二十八条' },
      { t: '有较大危险因素的场所和有关设施、设备上未设置明显的安全警示标志', ref: 'r_aqsc35', art: '第三十五条' },
      { t: '未为从业人员提供符合标准的劳动防护用品，或未监督、教育其按规定佩戴使用', ref: 'r_aqsc45', art: '第四十五条' },
      { t: '电工、焊工等特种作业人员未持证上岗', ref: 'r_tzzy', art: '第五条' },
      { t: '未建立并落实事故隐患排查治理制度，或未如实记录、未向从业人员通报', ref: 'r_aqsc41', art: '第四十一条' },
      { t: '未按规定至少每半年组织 1 次生产安全事故应急救援预案演练', ref: 'r_yjtl', art: '第八条' },
    ],
    '建筑施工': [
      { t: '高处作业人员未正确配戴符合 GB 6095 要求的安全带', ref: 'r_30871', art: '8.2 b）' },
      { t: '电工、焊工、高处作业等特种作业人员未持证上岗', ref: 'r_tzzy', art: '第五条' },
      { t: '从业人员未经安全生产教育和培训合格即上岗作业', ref: 'r_aqsc28', art: '第二十八条' },
      { t: '有较大危险因素的场所和有关设施、设备上未设置明显的安全警示标志', ref: 'r_aqsc35', art: '第三十五条' },
      { t: '未为从业人员提供符合标准的劳动防护用品（安全帽等），或未监督其按规定佩戴使用', ref: 'r_aqsc45', art: '第四十五条' },
      { t: '未建立并落实事故隐患排查治理制度，或未如实记录、未向从业人员通报', ref: 'r_aqsc41', art: '第四十一条' },
      { t: '未按规定至少每半年组织 1 次生产安全事故应急救援预案演练', ref: 'r_yjtl', art: '第八条' },
    ],
    '消防安全重点单位': [
      { t: '占用、堵塞、封闭疏散通道、安全出口或者消防车通道', ref: 'r_xiaofang', art: '第二十八条' },
      { t: '埋压、圈占、遮挡消火栓或者占用防火间距', ref: 'r_xiaofang', art: '第二十八条' },
      { t: '门窗设置影响逃生和灭火救援的障碍物', ref: 'r_xiaofang', art: '第二十八条' },
      { t: '未落实消防安全责任制，未制定消防安全制度、消防安全操作规程和灭火应急疏散预案', ref: 'r_xiaofang16', art: '第十六条' },
      { t: '未按国家标准、行业标准配置消防设施、器材并保持完好有效', ref: 'r_xiaofang16', art: '第十六条' },
      { t: '未每年至少进行一次建筑消防设施全面检测，或检测记录不完整', ref: 'r_xiaofang16', art: '第十六条' },
      { t: '灭火器配置数量、类型、位置不符合规范，或压力不足、超期未检', ref: 'r_gb50140', art: '' },
      { t: '防火间距、防火分区不符合消防技术标准', ref: 'r_gb50016', art: '' },
    ],
    '特种设备使用单位': [
      { t: '特种设备未经定期检验或者检验不合格仍继续使用', ref: 'r_tzsb', art: '第四十条' },
      { t: '安全附件、安全保护装置未定期校验、检修并作出记录', ref: 'r_tzsb', art: '第三十九条' },
      { t: '锅炉、压力容器、起重机械、叉车等特种设备作业人员未持证上岗', ref: 'r_tzzy', art: '第五条' },
      { t: '有较大危险因素的场所和有关设施、设备上未设置明显的安全警示标志', ref: 'r_aqsc35', art: '第三十五条' },
      { t: '从业人员未经安全生产教育和培训合格即上岗作业', ref: 'r_aqsc28', art: '第二十八条' },
      { t: '未建立并落实事故隐患排查治理制度，或未如实记录、未向从业人员通报', ref: 'r_aqsc41', art: '第四十一条' },
      { t: '未为从业人员提供符合标准的劳动防护用品，或未监督其按规定佩戴使用', ref: 'r_aqsc45', art: '第四十五条' },
    ],
    '人员密集场所': [
      { t: '占用、堵塞、封闭疏散通道、安全出口', ref: 'r_xiaofang', art: '第二十八条' },
      { t: '人员密集场所的门窗设置影响逃生和灭火救援的障碍物', ref: 'r_xiaofang', art: '第二十八条' },
      { t: '埋压、圈占、遮挡消火栓或者占用防火间距', ref: 'r_xiaofang', art: '第二十八条' },
      { t: '消防安全职责不落实：责任制、消防安全制度、灭火和应急疏散预案、消防设施器材完好有效', ref: 'r_xiaofang16', art: '第十六条' },
      { t: '未按规定至少每半年组织 1 次生产安全事故应急救援预案演练', ref: 'r_yjtl', art: '第八条' },
      { t: '灭火器配置数量、类型、位置不符合规范，或压力不足、超期未检', ref: 'r_gb50140', art: '' },
      { t: '有较大危险因素的场所和有关设施、设备上未设置明显的安全警示标志', ref: 'r_aqsc35', art: '第三十五条' },
      { t: '从业人员未经安全生产教育和培训合格即上岗作业', ref: 'r_aqsc28', art: '第二十八条' },
    ],
    '其他行业': [
      { t: '主要负责人未履行建立健全全员安全生产责任制、组织制定并实施安全生产规章制度等职责', ref: 'r_aqsc21', art: '第二十一条' },
      { t: '从业人员未经安全生产教育和培训合格即上岗作业', ref: 'r_aqsc28', art: '第二十八条' },
      { t: '有较大危险因素的场所和有关设施、设备上未设置明显的安全警示标志', ref: 'r_aqsc35', art: '第三十五条' },
      { t: '未为从业人员提供符合标准的劳动防护用品，或未监督、教育其按规定佩戴使用', ref: 'r_aqsc45', art: '第四十五条' },
      { t: '未建立并落实事故隐患排查治理制度，或未如实记录、未向从业人员通报', ref: 'r_aqsc41', art: '第四十一条' },
      { t: '未按规定组织生产安全事故应急救援预案演练', ref: 'r_yjtl', art: '第八条' },
    ],
  };
  let inspClCur = '', inspClPicked = new Set();
  function clLawHref(ref, art) {
    return '/law/' + encodeURIComponent(ref) + '?art=' + encodeURIComponent(art || '') + '&t=' + encodeURIComponent(state.token || '');
  }
  function renderInspClForm() {
    const box = $('#inspCl'); if (!box) return;
    const ind = ($('#ifIndustry') && $('#ifIndustry').value) || '';
    const list = CHECKLISTS[ind] || null;
    if (!list) { box.hidden = true; box.innerHTML = ''; inspClCur = ''; inspClPicked = new Set(); return; }
    if (ind !== inspClCur) { inspClCur = ind; inspClPicked = new Set(list.map((_, i) => i)); }
    box.hidden = false;
    box.innerHTML = `<div class="cl-head"><div><b>📋 一业一单 · ${esc(ind)}检查表</b><span class="cl-sub">共 ${list.length} 项 · 已勾选 <b id="clCnt">${inspClPicked.size}</b> 项</span></div><div class="cl-ops"><button type="button" class="ghost small" id="clAll">全选</button><button type="button" class="ghost small" id="clNone">清空</button></div></div>
      <p class="cl-tip">按行业检查表逐项对照排查：勾选本次要检查的项（默认全选），点「法条」可直达原文；勾选的事项会写进检查记录表（一业一单）。</p>
      <div class="cl-list">${list.map((it, i) => `<label class="cl-item"><input type="checkbox" data-cl="${i}" ${inspClPicked.has(i) ? 'checked' : ''}><span class="cl-t">${esc(it.t)}</span>${it.ref ? `<a class="cl-law" href="${esc(clLawHref(it.ref, it.art))}" target="_blank" rel="noopener">${it.art ? '法条 ' + esc(it.art) : '法条'} ›</a>` : ''}</label>`).join('')}</div>`;
    const upd = () => { const c = $('#clCnt'); if (c) c.textContent = String(inspClPicked.size); };
    box.onchange = e => {
      const cb = e.target.closest('input[data-cl]'); if (!cb) return;
      const i = Number(cb.dataset.cl);
      if (cb.checked) inspClPicked.add(i); else inspClPicked.delete(i);
      upd();
    };
    box.onclick = e => {
      if (e.target.closest('a.cl-law')) return;
      const b = e.target.closest('button'); if (!b) return;
      if (b.id === 'clAll') list.forEach((_, i) => inspClPicked.add(i));
      else if (b.id === 'clNone') inspClPicked = new Set();
      else return;
      box.querySelectorAll('input[data-cl]').forEach(cb => { cb.checked = inspClPicked.has(Number(cb.dataset.cl)); });
      upd();
    };
  }
  function currentInspChecklist() {
    const ind = ($('#ifIndustry') && $('#ifIndustry').value) || '';
    const list = CHECKLISTS[ind] || [];
    if (ind !== inspClCur) return [];
    const prevDone = new Set(((state.insp && Array.isArray(state.insp.checklist)) ? state.insp.checklist : []).filter(x => x && x.done).map(x => x.t));
    return list.filter((_, i) => inspClPicked.has(i)).map(it => ({ t: it.t, ref: it.ref || '', art: it.art || '', done: prevDone.has(it.t) }));
  }
  function renderInspClBar() {
    const box = $('#inspClBar'); if (!box) return;
    if (curSector() === 'ent' || !state.inspStarted || !state.insp) { box.hidden = true; box.innerHTML = ''; return; }
    const cl = Array.isArray(state.insp.checklist) ? state.insp.checklist : [];
    if (!cl.length) { box.hidden = true; box.innerHTML = ''; return; }
    const done = cl.filter(x => x && x.done).length;
    box.hidden = false;
    box.innerHTML = `<div class="cb-main"><span class="cb-ico">📋</span><div class="cb-body"><div class="cb-t">一业一单 · ${esc(state.insp.industry || '')}对照检查 <b>${cl.length}</b> 项<span class="cb-done">已查 <b>${done}</b> 项</span></div><div class="cb-bar"><i style="width:${Math.round(done / cl.length * 100)}%"></i></div></div></div><button type="button" class="ghost small" id="inspClOpen">对照清单 ›</button>`;
    const b = $('#inspClOpen'); if (b) b.onclick = openInspClSheet;
  }
  function openInspClSheet() {
    if (!state.insp || !Array.isArray(state.insp.checklist) || !state.insp.checklist.length) return toast('本次检查没有选对照清单');
    const cl = state.insp.checklist;
    const body = $('#sheetBody');
    const subTxt = () => `${state.insp.industry || ''} · 共 ${cl.length} 项，已查 ${cl.filter(x => x && x.done).length} 项。每核实一项就勾一项；清单与已查结果会写入检查记录表。`;
    body.innerHTML = `<h4>📋 一业一单 · 对照检查清单</h4>
      <p class="muted small" id="clSheetSub">${esc(subTxt())}</p>
      <div class="cl-list cl-sheet" id="clSheetList">${cl.map((it, i) => `<label class="cl-item"><input type="checkbox" data-cld="${i}" ${it.done ? 'checked' : ''}><span class="cl-t">${esc(it.t)}</span>${it.ref ? `<a class="cl-law" href="${esc(clLawHref(it.ref, it.art))}" target="_blank" rel="noopener">${it.art ? '法条 ' + esc(it.art) : '法条'} ›</a>` : ''}</label>`).join('')}</div>
      <button type="button" class="primary big full" id="clSheetDone">完成，返回排查</button>`;
    body.onchange = null;
    const sl = $('#clSheetList');
    if (sl) sl.onchange = e => {
      const cb = e.target.closest('input[data-cld]'); if (!cb) return;
      cl[Number(cb.dataset.cld)].done = cb.checked;
      const sb = $('#clSheetSub'); if (sb) sb.textContent = subTxt();
      renderInspClBar();
    };
    const doneBtn = $('#clSheetDone');
    if (doneBtn) doneBtn.onclick = () => { renderInspClBar(); closeSheet(); };
    showSheet();
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function readInspForm() {
    const v = id => { const el = $('#' + id); return el ? String(el.value || '').trim() : ''; };
    return {
      unit: v('ifUnit'), industry: v('ifIndustry'), address: v('ifAddr'), checkDate: v('ifDate'), checkTime: v('ifTime'), place: v('ifPlace'),
      legalName: v('ifLegalName'), legalJob: v('ifLegalJob'), legalPhone: v('ifLegalPhone'),
      siteName: v('ifSiteName'), siteJob: v('ifSiteJob'), sitePhone: v('ifSitePhone'), inspectors: v('ifInspectors'),
      lat: (state.inspGeo && state.inspGeo.lat) || 0, lng: (state.inspGeo && state.inspGeo.lng) || 0,
    };
  }
  function resetInspForm() {
    state.insp = null; state.inspStarted = false; state.inspGeo = null; state.entProfile = null; state.entHistory = [];
    INSP_IDS.forEach(id => { const el = $('#' + id); if (el) el.value = ''; });
    const now = new Date();
    if ($('#ifDate')) $('#ifDate').value = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    if ($('#ifTime')) $('#ifTime').value = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    if ($('#ifInspectors') && state.me) $('#ifInspectors').value = state.me.nickname || '';
    const gl = $('#ifGeoLine'); if (gl) gl.hidden = true;
    const er = $('#inspErr'); if (er) er.hidden = true;
    const uh = $('#inspHist'); if (uh) { uh.hidden = true; uh.innerHTML = ''; }
    inspClCur = ''; inspClPicked = new Set();
    const clf = $('#inspCl'); if (clf) { clf.hidden = true; clf.innerHTML = ''; }
    const clb = $('#inspClBar'); if (clb) { clb.hidden = true; clb.innerHTML = ''; }
    hideUnitSug();
  }
  function applyInspUI() {
    const check = curSector() !== 'ent';
    const form = $('#inspForm'), bar = $('#inspBar'), body = $('#shootBody');
    if (form) form.hidden = !(check && !state.inspStarted);
    if (bar) bar.hidden = !(check && state.inspStarted);
    if (body) body.hidden = check && !state.inspStarted;
    if (bar && check && state.inspStarted && state.insp) {
      setTxt('#inspBarTitle', state.insp.unit || '—');
      const bits = [state.insp.industry, `${state.insp.checkDate || ''} ${state.insp.checkTime || ''}`.trim(), state.insp.place].filter(Boolean);
      setTxt('#inspBarSub', bits.join(' · '));
    }
    renderInspHist();
    renderInspClBar();
  }
  function startInsp() {
    const d = readInspForm();
    const miss = [];
    if (!d.unit) miss.push('被检查单位名称');
    if (!d.industry) miss.push('行业 / 领域');
    if (!d.address) miss.push('企业地址');
    if (!d.checkDate) miss.push('检查日期');
    if (!d.checkTime) miss.push('检查时间');
    if (!d.legalName) miss.push('法定代表人姓名');
    if (!d.siteName) miss.push('现场负责人姓名');
    if (!d.inspectors) miss.push('检查人员姓名');
    const er = $('#inspErr');
    if (miss.length) {
      if (er) { er.hidden = false; er.textContent = '还有没填的：' + miss.join('、'); }
      toast('先把检查信息表填完整：' + miss[0]);
      return;
    }
    if (er) er.hidden = true;
    d.checklist = currentInspChecklist();
    state.insp = d;
    state.inspStarted = true;
    applyInspUI();
    loadEntProfileForInsp(d.unit);
    toast('检查信息已建表，开始拍照排查');
    const sa = $('#shotArea'); if (sa && sa.scrollIntoView) sa.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function editInsp() {
    state.inspStarted = false;
    applyInspUI();
    const f = $('#inspForm'); if (f && f.scrollIntoView) f.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  async function reverseGeo(lat, lng) {
    const gl = $('#ifGeoLine');
    if (gl) { gl.hidden = false; gl.textContent = `已定位：纬度 ${lat}，经度 ${lng}，正在解析地址…`; }
    try {
      const g = await api(`/api/geo/reverse?lat=${lat}&lng=${lng}`);
      const addr = g.ok && g.address ? g.address : '';
      if (addr) {
        const p = $('#ifPlace'); if (p) p.value = addr;
        if (gl) gl.textContent = `📍 ${addr}（${g.provider || '地图'} · 纬度 ${lat}，经度 ${lng}）`;
        toast('已定位并填入检查地点');
      } else {
        if (gl) gl.textContent = `📍 已取到经纬度：${lat}, ${lng}（地址解析没成功${g.error ? '：' + g.error : ''}，检查地点请手填）`;
        toast('已取到经纬度，地址请手填一下');
      }
    } catch (e) {
      if (gl) gl.textContent = `📍 已取到经纬度：${lat}, ${lng}（地址解析失败，检查地点请手填）`;
    }
  }
  function locateNow() {
    const btn = $('#ifLocBtn');
    const manual = () => {
      const s = window.prompt('这个浏览器拿不到定位权限，可以手动输入经纬度（纬度,经度，例：38.9140,121.6147）：', '');
      if (!s) return;
      const m = String(s).split(/[,，\s]+/).map(Number);
      if (m.length >= 2 && isFinite(m[0]) && isFinite(m[1]) && Math.abs(m[0]) <= 90 && Math.abs(m[1]) <= 180) {
        state.inspGeo = { lat: m[0], lng: m[1] };
        reverseGeo(m[0], m[1]);
      } else toast('经纬度格式不对，例：38.9140,121.6147');
    };
    if (!navigator.geolocation) { manual(); return; }
    btn.disabled = true; btn.textContent = '定位中…';
    navigator.geolocation.getCurrentPosition(
      pos => {
        const lat = Number(pos.coords.latitude.toFixed(6)), lng = Number(pos.coords.longitude.toFixed(6));
        state.inspGeo = { lat, lng };
        btn.disabled = false; btn.textContent = '📍 定位';
        reverseGeo(lat, lng);
      },
      () => { btn.disabled = false; btn.textContent = '📍 定位'; manual(); },
      { enableHighAccuracy: true, timeout: 9000, maximumAge: 60000 }
    );
  }


  /* ---------- v38：一企一档（企业档案自动联想 / 检查历史 / 企业档案库） ---------- */
  let unitSugTimer = null, unitSugItems = [];
  function hideUnitSug() { const b = $('#unitSug'); if (b) { b.hidden = true; b.innerHTML = ''; } }
  function renderUnitSug() {
    const b = $('#unitSug'); if (!b) return;
    if (!unitSugItems.length) { hideUnitSug(); return; }
    b.innerHTML = `<div class="unit-sug-hd">📁 一企一档 · 点选自动带出企业信息</div>` + unitSugItems.map((p, i) => `<button type="button" class="unit-sug-item" data-sug="${i}">
      <div class="us-top"><b>${esc(p.unit)}</b><span>${p.checks >= 1 ? `已查 ${p.checks} 次` : '已建档'}</span></div>
      <div class="us-meta">${esc(p.industry || '—')}${p.address ? ' · ' + esc(p.address) : ''}</div>
      <div class="us-tags">${p.open ? `<i class="tag-red">待整改 ${p.open}</i>` : ''}${p.overdue ? `<i class="tag-red">逾期 ${p.overdue}</i>` : ''}${p.reviewing ? `<i class="tag-amber">待审核 ${p.reviewing}</i>` : ''}${p.done ? `<i class="tag-green">已销号 ${p.done}</i>` : ''}${p.penalty ? `<i class="tag-pen">含罚款项 ${p.penalty}</i>` : ''}</div>
    </button>`).join('');
    b.hidden = false;
  }
  async function fetchUnitSug(q) {
    try {
      const r = await api('/api/enterprises?q=' + encodeURIComponent(q || '') + '&limit=6');
      unitSugItems = r.items || [];
      renderUnitSug();
    } catch (e) { unitSugItems = []; hideUnitSug(); }
  }
  function onUnitInput() {
    clearTimeout(unitSugTimer);
    const el = $('#ifUnit');
    const q = (el && el.value || '').trim();
    unitSugTimer = setTimeout(() => fetchUnitSug(q), 180);
  }
  function setSelectValue(sel, val) {
    const el = $(sel); if (!el || !val) return;
    if (!Array.from(el.options).some(o => o.value === val)) {
      const op = document.createElement('option'); op.textContent = val; el.appendChild(op);
    }
    el.value = val;
  }
  function fillFromEnterprise(p, fromPick) {
    if (!p) return;
    const put = (id, v) => { const el = $('#' + id); if (el && v) el.value = v; };
    if (fromPick && $('#ifUnit')) $('#ifUnit').value = p.unit || '';
    setSelectValue('#ifIndustry', p.industry);
    renderInspClForm();
    put('ifAddr', p.address); put('ifPlace', p.place);
    put('ifLegalName', p.legalName); put('ifLegalJob', p.legalJob); put('ifLegalPhone', p.legalPhone);
    put('ifSiteName', p.siteName); put('ifSiteJob', p.siteJob); put('ifSitePhone', p.sitePhone);
    if (p.lat && p.lng) {
      state.inspGeo = { lat: Number(p.lat), lng: Number(p.lng) };
      const gl = $('#ifGeoLine'); if (gl) { gl.hidden = false; gl.textContent = `📍 沿用该企业档案上次定位：纬度 ${p.lat}，经度 ${p.lng}`; }
    }
    state.entProfile = p; state.entHistory = [];
    const er = $('#inspErr'); if (er) er.hidden = true;
    hideUnitSug();
    toast(`已带出「${p.unit}」企业档案（${p.checks >= 1 ? '已查 ' + p.checks + ' 次' : '首次建档'}）`);
  }
  async function loadEntProfileForInsp(unit) {
    state.entProfile = null; state.entHistory = [];
    try {
      const r = await api('/api/enterprises/detail?unit=' + encodeURIComponent(unit));
      if (state.insp && state.insp.unit === unit) { state.entProfile = r.profile; state.entHistory = r.history || []; }
    } catch (e) {
      state.entHistory = [];
      state.entProfile = (state.insp && state.insp.unit === unit)
        ? { unit, checks: 0, open: 0, overdue: 0, reviewing: 0, done: 0, penalty: 0 }
        : null;
    }
    renderInspHist();
  }
  function renderInspHist() {
    const box = $('#inspHist'); if (!box) return;
    if (curSector() === 'ent' || !state.inspStarted || !state.insp) { box.hidden = true; return; }
    box.hidden = false;
    const p = state.entProfile;
    if (!p) {
      box.innerHTML = `<div class="ih-main"><span class="ih-ico">📁</span><span class="ih-txt">一企一档：正在读取「${esc(state.insp.unit || '')}」的企业档案…</span></div>`;
      return;
    }
    const prior = p.checks || 0;
    const total = prior + 1;
    const thisOne = prior >= 1 ? `这是第 <b>${total}</b> 次检查该企业` : '首次检查该企业，已自动建档';
    const bits = [];
    if (p.open) bits.push(`<i class="tag-red">待整改 ${p.open}</i>`);
    if (p.overdue) bits.push(`<i class="tag-red">逾期未改 ${p.overdue}</i>`);
    if (p.reviewing) bits.push(`<i class="tag-amber">待审核 ${p.reviewing}</i>`);
    if (p.done) bits.push(`<i class="tag-green">已销号 ${p.done}</i>`);
    if (p.penalty) bits.push(`<i class="tag-pen">含罚款项 ${p.penalty}</i>`);
    if (!bits.length) bits.push(`<i class="tag-green">目前没有待整改记录</i>`);
    box.innerHTML = `<div class="ih-main"><span class="ih-ico">📁</span><div><div class="ih-t">一企一档 · ${thisOne}</div><div class="ih-tags">${bits.join(' ')}</div></div></div>
      ${prior >= 1 ? `<button type="button" class="ghost small" id="inspHistBtn">查看历史 ›</button>` : ''}`;
    const b = $('#inspHistBtn'); if (b) b.onclick = () => openEnterpriseSheet(p.unit);
  }
  /* 企业档案库（执法检查端首页入口） */
  async function openEntLib() {
    $('#sheetBody').innerHTML = `<h4>🏢 企业档案（一企一档）</h4>
      <p class="muted small">同一家企业每次检查自动归到同一份档案：历史检查、待整改、逾期、罚款项一目了然。输入企业名 / 行业 / 地址可检索。</p>
      <input id="entQ" class="input" placeholder="搜索企业名称、行业或地址…" autocomplete="off">
      <div id="entList" class="ent-list"><p class="muted small">加载中…</p></div>
      <div class="detail-actions" style="margin-top:10px"><button type="button" class="ghost full" id="entLibClose">关闭</button></div>`;
    showSheet();
    $('#entLibClose').onclick = closeSheet;
    const q = $('#entQ');
    let timer = null;
    const load = async () => {
      const box = $('#entList'); if (!box) return;
      try {
        const r = await api('/api/enterprises?q=' + encodeURIComponent((q.value || '').trim()) + '&limit=60');
        const items = r.items || [];
        if (!items.length) {
          box.innerHTML = `<p class="muted small">${(q.value || '').trim() ? '没搜到匹配的企业。' : '还没有企业档案：在「现场执法检查」里填一次检查信息表就会自动建立。'}</p>`;
          return;
        }
        box.innerHTML = items.map(p => `<button type="button" class="ent-item" data-unit="${esc(p.unit)}">
          <div class="ent-top"><b>${esc(p.unit)}</b><span class="ent-n">${p.checks} 次检查</span></div>
          <div class="ent-meta">${esc(p.industry || '—')}${p.address ? ' · ' + esc(p.address) : ''}</div>
          <div class="ent-tags">${p.open ? `<i class="tag-red">待整改 ${p.open}</i>` : ''}${p.overdue ? `<i class="tag-red">逾期 ${p.overdue}</i>` : ''}${p.reviewing ? `<i class="tag-amber">待审核 ${p.reviewing}</i>` : ''}${p.done ? `<i class="tag-green">已销号 ${p.done}</i>` : ''}${p.penalty ? `<i class="tag-pen">含罚款项 ${p.penalty}</i>` : ''}<i class="tag-gray">最近 ${esc(String(p.lastCheckDate || '').slice(0, 10))}</i></div>
        </button>`).join('');
      } catch (e) { box.innerHTML = `<p class="muted small">加载失败：${esc(e.message)}</p>`; }
    };
    q.oninput = () => { clearTimeout(timer); timer = setTimeout(load, 200); };
    $('#entList').onclick = e => { const b = e.target.closest('.ent-item'); if (b) openEnterpriseSheet(b.dataset.unit); };
    load();
  }
  /* 单个企业档案：基本信息 + 统计 + 历史检查记录 */
  async function openEnterpriseSheet(unit) {
    let r;
    try { r = await api('/api/enterprises/detail?unit=' + encodeURIComponent(unit)); }
    catch (e) { toast(e.message); return; }
    const p = r.profile || {}, hs = r.history || [];
    const rows = [
      ['行业 / 领域', p.industry], ['企业地址', p.address],
      ['法定代表人', [p.legalName, p.legalJob, p.legalPhone].filter(Boolean).join(' · ')],
      ['现场负责人', [p.siteName, p.siteJob, p.sitePhone].filter(Boolean).join(' · ')],
    ].filter(x => x[1]);
    $('#sheetBody').innerHTML = `<h4>🏢 ${esc(p.unit || unit)}</h4>
      <div class="ent-stat">
        <div><b>${p.checks || 0}</b><span>检查次数</span></div>
        <div><b class="${p.open ? 'red' : ''}">${p.open || 0}</b><span>待整改</span></div>
        <div><b class="${p.overdue ? 'red' : ''}">${p.overdue || 0}</b><span>逾期未改</span></div>
        <div><b>${p.done || 0}</b><span>已销号</span></div>
        <div><b class="${p.penalty ? 'red' : ''}">${p.penalty || 0}</b><span>含罚款项</span></div>
      </div>
      ${rows.length ? `<div class="ent-info">${rows.map(([k, v]) => `<div class="detail-row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>` : ''}
      <h5 class="ent-h5">历史检查记录（${hs.length} 条）</h5>
      <div class="ent-hist-list">${hs.length ? hs.map(h => `<button type="button" class="ent-hist-item" data-hid="${esc(h.id)}">
        <div class="eh-top"><b>${esc(h.checkDate || '')} ${esc(h.checkTime || '')}</b><span class="eh-status ${h.status === 'done' ? 'ok' : (h.overdueDays ? 'od' : 'warn')}">${esc(h.statusText)}${h.overdueDays ? ' · 逾期 ' + h.overdueDays + ' 天' : ''}</span></div>
        <div class="eh-desc">${esc(h.desc || '—')}</div>
        <div class="eh-meta">${esc(h.place || '—')}${h.level ? ' · ' + esc(h.level) : ''}${h.penalty ? ' · ⚠ 含罚款项' : ''} · ${esc(h.code || '')}</div>
      </button>`).join('') : '<p class="muted small">暂无检查记录</p>'}</div>
      <div class="detail-actions" style="margin-top:10px"><button type="button" class="ghost full" id="entSheetClose">关闭</button></div>`;
    showSheet();
    $('#entSheetClose').onclick = closeSheet;
    $('#sheetBody').querySelectorAll('.ent-hist-item').forEach(btn => { btn.onclick = () => openDetail(btn.dataset.hid); });
  }

  async function loadVisionModels() {
    try {
      const r = await fetch('/api/health').then(x => x.json());
      const tag = $('#aiModelTag');
      if (!tag || !r) return;
      const zp = r.zhipuModel ? (String(r.zhipuModel).includes('4.6v') ? 'GLM-4.6V-Flash' : String(r.zhipuModel).toUpperCase()) : '';
      const ds = r.deepseekModel ? 'DeepSeek-V4.1-Flash' : '';
      const label = [zp ? '智谱 ' + zp : '', ds].filter(Boolean).join(' + ');
      if (label) tag.textContent = label;
    } catch { /* 离线时保留默认文案 */ }
  }

  function showAuth() {
    $('#screenMain').hidden = true;
    const pk = $('#screenPick'); if (pk) pk.hidden = true;
    $('#screenAuth').classList.remove('hidden');
    const bar = $('#impBar'); if (bar) bar.hidden = true;
    setAuthMode('login');
    $('#passInput').value = '';
  }

  async function refreshMe() {
    const d = await api('/api/me');
    state.me = d.user;
    state.stats = d.stats;
    const initial = (state.me.nickname || '安').slice(0, 1);
    $('#avatar').textContent = initial;
    $('#avatar2').textContent = initial;
    $('#helloName').textContent = state.me.nickname;
    $('#helloRole').textContent = wsRoleText();
    $('#meName').textContent = state.me.nickname;
    $('#meRole').textContent = wsRoleText();
    const mid = $('#meId');
    if (mid) mid.textContent = state.me.publicId || '—';
    setTxt('#statHazards', d.stats.hazards);
    setTxt('#statImages', d.stats.images);
    setTxt('#statPending', d.stats.pending);
    setTxt('#meHazards', d.stats.hazards);
    setTxt('#meSent', d.stats.sent);
    setTxt('#meRecv', d.stats.received);
    setTxt('#meUnread', d.stats.unread);
    const dot = $('#tabDot'); if (dot) dot.hidden = !d.stats.unread;
    const sc = $('#sentCnt');
    if (sc) sc.textContent = d.stats.sent ? `(${d.stats.sent})` : '';
  }

  /* ---------- 同事：双向同意后才能互发隐患 ---------- */
  async function refreshColleagues() {
    const d = await api('/api/colleagues');
    state.colleagues = {
      list: d.colleagues || [],
      incoming: d.incoming || [],
      outgoing: d.outgoing || [],
      myId: d.myId || (state.me && state.me.publicId) || '',
    };
    const idEl = $('#meId');
    if (idEl) idEl.textContent = state.colleagues.myId || '—';
    const cnt = $('#colCount');
    if (cnt) cnt.textContent = `${state.colleagues.list.length} 位`;
    renderColleagueHint();
    renderColleaguePanel($('#colleagueBox'));
    if (!$('#sheetMask').hidden && state.sendIds) renderSendSheet();
    return state.colleagues;
  }

  function renderColleagueHint() {
    const el = $('#colleagueHint');
    if (!el) return;
    if (!state.me) { el.innerHTML = ''; return; }
    const cs = state.colleagues;
    if (!cs.list.length) {
      const pending = cs.outgoing.length ? ` 已发出 ${cs.outgoing.length} 条申请，等对方同意。` : '';
      el.innerHTML = `<div class="colleague-hint-box">
        <span>你还没有同事。把同事ID <b>${esc(cs.myId || '')}</b> 发给对方，或添加对方并等对方同意，才能发送隐患记录。${pending}</span>
        <button class="ghost small" type="button" data-goto-colleagues>去添加同事</button>
      </div>`;
    } else {
      const pendingIn = cs.incoming.length ? `，有 ${cs.incoming.length} 条申请等你处理` : '';
      el.innerHTML = `<div class="colleague-hint-box ok">
        <span>已添加 ${cs.list.length} 位同事，可以互发隐患记录了${pendingIn}。</span>
        <button class="ghost small" type="button" data-goto-colleagues>管理同事</button>
      </div>`;
    }
  }

  function renderColleaguePanel(container) {
    if (!container) return;
    const cs = state.colleagues;
    const myId = cs.myId || (state.me && state.me.publicId) || '';
    let html = `
      <div class="id-row">
        <span class="id-code" title="你的同事ID">${esc(myId || '—')}</span>
        <button class="ghost small" data-col-copy="${esc(myId)}" type="button">复制我的ID</button>
      </div>
      <div class="colleague-add-row">
        <input class="input col-add-input" placeholder="输入对方6位同事ID" maxlength="12" autocomplete="off">
        <button class="primary small" data-col-add type="button">添加同事</button>
      </div>`;
    if (cs.incoming.length) {
      html += `<div class="col-section"><b class="col-title">收到的申请（${cs.incoming.length}）</b>
        ${cs.incoming.map(r => `<div class="col-item">
          <span class="avatar">${esc((r.fromName || '?').slice(0, 1))}</span>
          <div class="u-main"><b>${esc(r.fromName)}</b><i>同事ID ${esc(r.fromPublicId || '—')}</i></div>
          <div class="col-actions">
            <button class="primary small" data-col-accept="${esc(r.id)}" type="button">同意</button>
            <button class="ghost small" data-col-reject="${esc(r.id)}" type="button">拒绝</button>
          </div>
        </div>`).join('')}</div>`;
    }
    if (cs.outgoing.length) {
      html += `<div class="col-section"><b class="col-title">等待对方同意（${cs.outgoing.length}）</b>
        ${cs.outgoing.map(r => `<div class="col-item waiting">
          <span class="avatar">${esc((r.toName || '?').slice(0, 1))}</span>
          <div class="u-main"><b>${esc(r.toName)}</b><i>同事ID ${esc(r.toPublicId || '—')} · 已申请，等对方同意</i></div>
          <span class="pill lv1">等待中</span>
        </div>`).join('')}</div>`;
    }
    if (cs.list.length) {
      html += `<div class="col-section"><b class="col-title">我的同事（${cs.list.length}）</b>
        ${cs.list.map(u => `<div class="col-item">
          <span class="avatar">${esc((u.nickname || '?').slice(0, 1))}</span>
          <div class="u-main"><b>${esc(u.nickname)}</b><i>${roleText(u.role, u.sector)} · 同事ID ${esc(u.publicId || '—')}</i></div>
          <span class="pill done">同事</span>
        </div>`).join('')}</div>`;
    } else if (!cs.incoming.length && !cs.outgoing.length) {
      html += `<div class="col-empty">还没有同事。添加后对方同意，才会出现在这里，也才能给对方发送隐患记录。</div>`;
    }
    container.innerHTML = html;
  }

  async function copyColleagueId(code) {
    const txt = String(code || '').trim();
    if (!txt) return toast('还没有同事ID');
    try {
      await navigator.clipboard.writeText(txt);
      toast('同事ID已复制：' + txt);
      return;
    } catch { /* 继续 fallback */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast('同事ID已复制：' + txt);
    } catch {
      toast('复制失败，请手动记下：' + txt);
    }
  }

  /* ---------- v32：法规条文一键复制（粘贴到微信 / 执法文书） ---------- */
  function refPlainText(r) {
    const head = '《' + (r.title || '') + '》' + [r.code, r.clause].filter(Boolean).map(s => ' ' + s).join('');
    const parts = [head];
    if (r.text) parts.push(r.text);
    if (r.penalty) parts.push('⚠ 罚则：' + r.penalty);
    if (r.url) parts.push('来源：' + (r.site || '官方') + ' ' + r.url);
    return parts.join('\n');
  }
  async function copyRefText(txt, btn, okMsg) {
    let ok = false;
    try { await navigator.clipboard.writeText(txt); ok = true; } catch (e) { ok = false; }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        ok = document.execCommand('copy') === true;
        ta.remove();
      } catch (e) { ok = false; }
    }
    if (ok) {
      toast(okMsg || '已复制条文，可直接粘贴到微信或文书');
      if (btn) {
        if (!btn.dataset.rawText) btn.dataset.rawText = btn.textContent;
        btn.textContent = '✓ 已复制';
        btn.classList.add('done');
        clearTimeout(btn._t);
        btn._t = setTimeout(() => { btn.textContent = btn.dataset.rawText; btn.classList.remove('done'); }, 1800);
      }
    } else {
      toast('复制失败：请长按条文手动选中复制');
    }
    return ok;
  }

  async function requestColleague(rawCode) {
    const raw = String(rawCode || '').trim().toUpperCase();
    if (!raw) return toast('请输入对方的同事ID');
    try {
      const d = await api('/api/colleagues/request', { method: 'POST', body: { publicId: raw } });
      toast(d.message || '申请已发送');
      await refreshColleagues();
    } catch (e) {
      toast(e.message || '申请失败');
    }
  }

  async function respondColleague(requestId, accept) {
    try {
      const d = await api('/api/colleagues/respond', { method: 'POST', body: { requestId, accept: Boolean(accept) } });
      toast(d.message || '已处理');
      await refreshColleagues();
    } catch (e) {
      toast(e.message || '处理失败');
    }
  }

  /* ---------- 拍照 ---------- */
  async function addFiles(files) {
    const list = Array.from(files || []);
    if (!list.length) return;
    let added = 0;
    for (const f of list) {
      if (state.shots.length >= 6) { toast('同一处最多 6 张照片'); break; }
      if (!/^image\//.test(f.type)) continue;
      if (f.size > 30 * 1024 * 1024) { toast('单张照片不能超过 30MB'); continue; }
      try {
        toast('正在读取原图…', 900);
        const src = await fileToDataURL(f);
        const ai = await makeAiCopy(src);
        state.shots.push({ src, ai, focus: null });
        added++;
      } catch { toast('有一张读不出来，换一张试试'); }
    }
    if (added) {
      clearMarks();
      renderShots();
      renderMarks();
    }
  }

  function renderShots() {
    const wrap = $('#shotList');
    const empty = $('#shotEmpty');
    const hint = $('#shotHint');
    if (!state.shots.length) {
      wrap.hidden = true;
      empty.hidden = false;
      if (hint) hint.hidden = true;
      $('#submitBtn').disabled = true;
      $('#aiBtn').disabled = true;
      return;
    }
    empty.hidden = true;
    wrap.hidden = false;
    if (hint) hint.hidden = false;
    wrap.innerHTML = state.shots.map((s, i) => {
      const n = state.marks.problems.filter(p => (p.img || 0) === i && p.box && p.ok !== false).length;
      const fb = s.focus ? `<i class="focus-box" style="left:${s.focus[0] * 100}%;top:${s.focus[1] * 100}%;width:${s.focus[2] * 100}%;height:${s.focus[3] * 100}%"></i>` : '';
      return `
      <div class="shot-item" data-idx="${i}">
        <img src="${s.src}" data-focus="${i}" alt="照片${i + 1}">
        ${fb}
        <button type="button" data-del="${i}" aria-label="删除">×</button>
        <span class="shot-tag ${s.focus ? 'has' : ''}">${s.focus ? '◎ 已圈重点' : '◎ 圈重点'}</span>
        ${n ? `<span class="ai-tag">AI标了${n}处</span>` : ''}
      </div>`;
    }).join('') +
      (state.shots.length < 6 ? `
        <button class="shot-add txt" id="shotCamAdd" type="button">📷<br>再拍一张</button>
        <button class="shot-add txt" id="shotAdd" type="button">🖼<br>相册添加</button>` : '');
    $('#submitBtn').disabled = false;
    $('#aiBtn').disabled = false;
    const add = $('#shotAdd');
    if (add) add.onclick = () => $('#albumInput').click();
    const camAdd = $('#shotCamAdd');
    if (camAdd) camAdd.onclick = () => $('#camInput').click();
  }

  /* ---------- 照片上的红框 / 重点框 ---------- */
  function clearMarks() {
    state.marks = { problems: [], guide: '', suspect: false, suspectNote: '', suspectVerdict: '' };
    state.aiDescAuto = false;
    state.aiDescLast = null;
    state.aiLawText = '';
  }

  // 按「已勾选的问题点」拼出隐患描述（带 AI 匹配到的法条）
  function aiDescText() {
    const names = (state.marks.problems || []).filter(p => p.ok !== false).map(p => String(p.name || '').trim()).filter(Boolean);
    if (!names.length) return '';
    let t = '发现隐患：' + names.map((n, i) => `${i + 1}）${n}`).join('；') + '。';
    if (state.aiLawText) t += '违反' + state.aiLawText + '。';
    return t.slice(0, 300);
  }

  // 勾选变化后：描述仍是 AI 自动写的（用户没手改）就同步重写；手动改过则不覆盖，等用户点「按勾选重写」
  function afterProbChange() {
    const descEl = $('#descInput');
    let updated = false;
    if (descEl && state.aiDescAuto) {
      const t = aiDescText();
      descEl.value = t;
      state.aiDescLast = t;
      updated = true;
    }
    renderShots();
    renderMarks();
    return updated;
  }

  function renderMarks() {
    const panel = $('#markPanel');
    if (!panel) return;
    const probs = state.marks.problems || [];
    const guide = state.marks.guide || '';
    const suspect = Boolean(state.marks.suspect);
    const cites = state.cites || [];
    if (!probs.length && !guide && !suspect && !cites.length) { panel.hidden = true; panel.innerHTML = ''; return; }
    const stages = [];
    state.marks.problems.forEach((p, k) => { p._no = k + 1; if (p.ok === undefined) p.ok = true; });
    const okProbs = probs.filter(p => p.ok !== false);
    state.shots.forEach((s, i) => {
      const myProbs = okProbs.filter(p => (p.img || 0) === i && p.box);
      if (!myProbs.length && !s.focus) return;
      const boxes = [];
      if (s.focus) {
        boxes.push(`<div class="mk mk-focus" style="left:${s.focus[0] * 100}%;top:${s.focus[1] * 100}%;width:${s.focus[2] * 100}%;height:${s.focus[3] * 100}%"><span>我标的位置</span></div>`);
      }
      myProbs.forEach(p => {
        const [x1, y1, x2, y2] = p.box;
        boxes.push(`<div class="mk mk-ai" style="left:${x1 / 10}%;top:${y1 / 10}%;width:${(x2 - x1) / 10}%;height:${(y2 - y1) / 10}%"><span>${esc(p.name || '隐患')}</span></div>`);
      });
      stages.push(`
        <div class="mark-stage">
          <img src="${s.src}" alt="标注照片${i + 1}">
          ${boxes.join('')}
        </div>`);
    });
    const boxAll = probs.filter(p => p.box).length;
    const boxOk = okProbs.filter(p => p.box).length;
    const capExtra = [];
    if (boxAll > boxOk) capExtra.push(`${boxAll - boxOk} 处已取消勾选`);
    if (probs.length > boxAll) capExtra.push(`${probs.length - boxAll} 处没有位置框`);
    const list = probs.map((p, k) => `
      <label class="prob-item${p.ok === false ? ' off' : ''}${p.manual ? ' manual' : ''}">
        <input type="checkbox" data-prob-chk="${k}"${p.ok === false ? '' : ' checked'}>
        <b>问题${k + 1}${p.manual ? ' · 人工补充' : ''}</b>
        <span>${esc(p.name || '')}</span>
      </label>`).join('');
    const citesHtml = cites.length ? `
      <div class="cite-box">
        <div class="cite-head"><b>⚖ 法律依据（点条例直达原文）</b><span>已对照法律库核验；乱编的条文不会显示</span></div>
        ${cites.map(c => `
          <div class="cite-item">
            <a class="cite-link" href="${esc(c.url)}&t=${encodeURIComponent(state.token)}" target="_blank" rel="noopener"><b>《${esc(c.law)}》${esc(c.article)}</b><span>查看原文 ›</span></a>
            <p class="cite-text">${esc(c.text || '')}</p>
            ${c.penalty ? `<div class="pen-red"><b>⚠ 罚款项</b>${esc(c.penalty)}</div>` : ''}
            <i class="cite-src">来源：${esc(c.site || '')}${c.code ? ' · ' + esc(c.code) : ''}</i>
          </div>`).join('')}
      </div>` : '';
    const sv = state.marks.suspectVerdict || '';
    const suspectHtml = suspect ? `
      <div class="suspect-box">
        <div class="suspect-head"><b>⚠ AI 初判：疑似违规</b>${state.marks.suspectNote ? `<span>${esc(state.marks.suspectNote)}</span>` : ''}</div>
        <div class="seg suspect-seg" id="suspectSeg">
          <button type="button" class="seg-btn${sv === 'confirmed' ? ' active' : ''}" data-suspect="confirmed">确认违规</button>
          <button type="button" class="seg-btn${sv === 'cleared' ? ' active' : ''}" data-suspect="cleared">不构成违规</button>
        </div>
        <p class="muted small">疑似违规要你人工确认后才算数；不选就记「待确认」，之后在「编辑这条」里还能改。</p>
      </div>` : '';
    panel.hidden = false;
    panel.innerHTML = `
      ${stages.length ? `<p class="mark-cap">AI 在照片上标出了 ${boxOk} 处问题${capExtra.length ? '（' + capExtra.join('，') + '）' : ''}：</p>` : ''}
      ${stages.join('')}
      ${citesHtml}
      ${suspectHtml}
      ${probs.length ? `
        <div class="prob-head"><b>核对问题点</b><span>认可的保持勾选，误报的取消勾选 · 已确认 ${okProbs.length} / ${probs.length} 条</span></div>
        <div class="prob-list">${list}</div>
        <div class="prob-tools">
          <button type="button" class="ghost small" id="probAddBtn">＋ 补充一条（AI 没看出来的）</button>
          <button type="button" class="link-btn inline" id="probRewrite">按勾选重写隐患描述</button>
        </div>
        <div class="prob-addbox" id="probAddBox" hidden>
          <input type="text" id="probAddInput" class="input" maxlength="30" placeholder="比如：通道内堆放杂物 / 灭火器被遮挡">
          <button type="button" class="primary small" id="probAddOk">加入清单</button>
          <button type="button" class="ghost small" id="probAddCancel">取消</button>
        </div>
        <p class="muted small prob-tip">取消勾选 = 当作误报，不画框也不写进描述。描述被你自己改过的话，点「按勾选重写隐患描述」才会覆盖。</p>` : ''}
      ${guide ? `<div class="ai-guide"><b>✦ AI 下一步引导</b><span>${esc(guide)}</span></div>` : ''}
      <div class="mark-actions">
        <button type="button" class="ghost small" id="markCam">📷 靠近再拍一张细节</button>
        <button type="button" class="ghost small" id="markRe">↻ 重新识别</button>
      </div>
      <p class="muted small" style="margin-top:6px">红框是 AI 自动标注，仅供参考；点「圈重点」可以告诉 AI 你怀疑的位置（整张图它仍会全部检查）。</p>`;
    panel.querySelectorAll('[data-prob-chk]').forEach(cb => {
      cb.onchange = () => {
        const p = state.marks.problems[Number(cb.dataset.probChk)];
        if (!p) return;
        p.ok = cb.checked;
        const updated = afterProbChange();
        toast(updated ? (cb.checked ? '已勾选，隐患描述已同步更新' : '已取消勾选（当误报剔除），描述已更新') : '已更新勾选；描述你手改过，要覆盖就点「按勾选重写隐患描述」');
      };
    });
    const susSeg = $('#suspectSeg');
    if (susSeg) susSeg.onclick = e => {
      const b = e.target.closest('[data-suspect]');
      if (!b) return;
      state.marks.suspectVerdict = b.dataset.suspect;
      renderMarks();
      toast(b.dataset.suspect === 'confirmed' ? '已确认：疑似违规' : '已标为：不构成违规');
    };
    const addBtn = $('#probAddBtn');
    if (addBtn) addBtn.onclick = () => {
      const box = $('#probAddBox');
      if (box) box.hidden = false;
      addBtn.hidden = true;
      const inp = $('#probAddInput');
      if (inp) inp.focus();
    };
    const addCancel = $('#probAddCancel');
    if (addCancel) addCancel.onclick = () => renderMarks();
    const addOk = $('#probAddOk');
    if (addOk) addOk.onclick = () => {
      const inp = $('#probAddInput');
      const name = String((inp && inp.value) || '').trim().slice(0, 30);
      if (!name) { toast('先写一句补充的问题'); if (inp) inp.focus(); return; }
      state.marks.problems.push({ name, img: 0, box: null, manual: true, ok: true });
      const updated = afterProbChange();
      toast(updated ? '已补充并写进隐患描述' : '已补充到清单；点「按勾选重写隐患描述」可写进描述');
    };
    const rw = $('#probRewrite');
    if (rw) rw.onclick = () => {
      const t = aiDescText();
      if (!t) { toast('没有勾选任何问题点，描述不能空'); return; }
      const descEl = $('#descInput');
      descEl.value = t;
      state.aiDescAuto = true;
      state.aiDescLast = t;
      toast('已按勾选重写隐患描述');
    };
    const mc = $('#markCam');
    if (mc) mc.onclick = () => $('#camInput').click();
    const mr = $('#markRe');
    if (mr) mr.onclick = runAI;
  }

  /* ---------- 圈重点编辑器 ---------- */
  const focusEd = { idx: -1, box: null, dragging: false, sx: 0, sy: 0 };
  function openFocusEditor(idx) {
    const s = state.shots[idx];
    if (!s) return;
    focusEd.idx = idx;
    focusEd.box = s.focus ? s.focus.slice() : null;
    $('#focusImg').src = s.src;
    drawFocusRect();
    $('#focusMask').hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeFocusEditor() {
    $('#focusMask').hidden = true;
    document.body.style.overflow = '';
    focusEd.idx = -1; focusEd.dragging = false;
  }
  function drawFocusRect() {
    const r = $('#focusRect');
    if (!focusEd.box) { r.hidden = true; return; }
    const [x, y, w, h] = focusEd.box;
    r.hidden = false;
    r.style.left = (x * 100) + '%';
    r.style.top = (y * 100) + '%';
    r.style.width = (w * 100) + '%';
    r.style.height = (h * 100) + '%';
  }
  function stagePos(e) {
    const rect = $('#focusStage').getBoundingClientRect();
    const img = $('#focusImg');
    const shown = img.getBoundingClientRect();
    const x = (e.clientX - shown.left) / shown.width;
    const y = (e.clientY - shown.top) / shown.height;
    return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)), rect };
  }
  function bindFocusEditor() {
    const stage = $('#focusStage');
    stage.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      const p = stagePos(e);
      focusEd.dragging = true;
      focusEd.sx = p.x; focusEd.sy = p.y;
      focusEd.box = [p.x, p.y, 0, 0];
      try { stage.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
      drawFocusRect();
      e.preventDefault();
    });
    stage.addEventListener('pointermove', e => {
      if (!focusEd.dragging) return;
      const p = stagePos(e);
      const x = Math.min(focusEd.sx, p.x), y = Math.min(focusEd.sy, p.y);
      const w = Math.abs(p.x - focusEd.sx), h = Math.abs(p.y - focusEd.sy);
      focusEd.box = [x, y, w, h];
      drawFocusRect();
    });
    const end = () => {
      if (!focusEd.dragging) return;
      focusEd.dragging = false;
      if (focusEd.box && (focusEd.box[2] < 0.04 || focusEd.box[3] < 0.04)) focusEd.box = null;
      drawFocusRect();
    };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
    $('#focusCancel').onclick = closeFocusEditor;
    $('#focusClear').onclick = () => { focusEd.box = null; drawFocusRect(); };
    $('#focusOk').onclick = () => {
      const s = state.shots[focusEd.idx];
      if (s) {
        s.focus = focusEd.box ? focusEd.box.map(v => Math.round(v * 1000) / 1000) : null;
        if (s.focus) { clearMarks(); }
      }
      closeFocusEditor();
      renderShots();
      renderMarks();
      if (s && s.focus) toast('已圈出重点，点「AI 识别」时会更重点看这里');
    };
  }

  /* ---------- 录音备注（拍照后补充说明，最长 60 秒） ---------- */
  const rec = { mr: null, stream: null, chunks: [], startAt: 0, timer: null };

  function resetAudio() {
    if (rec.mr && rec.mr.state === 'recording') { try { rec.mr.stop(); } catch { /* 忽略 */ } }
    if (rec.stream) { try { rec.stream.getTracks().forEach(t => t.stop()); } catch { /* 忽略 */ } }
    clearTimeout(rec.timer);
    rec.mr = null; rec.stream = null; rec.chunks = [];
    state.audio = null;
    const st = $('#audioState'), pl = $('#audioPlay'), rb = $('#recBtn');
    if (st) { st.hidden = true; st.innerHTML = ''; }
    if (pl) { pl.hidden = true; pl.removeAttribute('src'); }
    if (rb) { rb.textContent = '🎤 录一段'; rb.disabled = false; }
  }

  function setAudio(dataUrl, dur, mime) {
    state.audio = { dataUrl, dur: Math.round(dur || 0), mime: mime || '' };
    const st = $('#audioState'), pl = $('#audioPlay'), rb = $('#recBtn');
    if (st) {
      st.hidden = false;
      st.innerHTML = `已添加录音${state.audio.dur ? '（约 ' + state.audio.dur + ' 秒）' : ''} <button type="button" class="link-btn inline" id="audioDel">删除重录</button>`;
      const del = $('#audioDel');
      if (del) del.onclick = () => resetAudio();
    }
    if (pl) { pl.hidden = false; pl.src = dataUrl; }
    if (rb) rb.textContent = '🎤 录一段';
  }

  async function toggleRec() {
    const rb = $('#recBtn');
    if (rec.mr && rec.mr.state === 'recording') {
      try { rec.mr.stop(); } catch { /* 忽略 */ }
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      toast('这个浏览器不能直接录音，请点「选音频文件」');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      rec.stream = stream;
      rec.chunks = [];
      const mr = new MediaRecorder(stream);
      rec.mr = mr;
      mr.ondataavailable = e => { if (e.data && e.data.size) rec.chunks.push(e.data); };
      mr.onstop = async () => {
        const ms = Date.now() - rec.startAt;
        const blob = new Blob(rec.chunks, { type: mr.mimeType || 'audio/webm' });
        try { rec.stream && rec.stream.getTracks().forEach(t => t.stop()); } catch { /* 忽略 */ }
        rec.stream = null; rec.mr = null;
        clearTimeout(rec.timer);
        rb.textContent = '🎤 录一段';
        if (blob.size < 200) { toast('没录到声音，再试一次'); return; }
        if (blob.size > 8 * 1024 * 1024) { toast('录音太长了，60 秒以内最好'); return; }
        try {
          const dataUrl = await fileToDataURL(blob);
          setAudio(dataUrl, ms / 1000, blob.type || 'audio/webm');
          toast('录音已添加，提交时会一起保存');
        } catch { toast('录音保存失败，再试一次'); }
      };
      mr.start();
      rec.startAt = Date.now();
      rb.textContent = '⏹ 停止录音';
      toast('正在录音，再点一次停止（最长 60 秒）');
      rec.timer = setTimeout(() => { if (rec.mr && rec.mr.state === 'recording') { try { rec.mr.stop(); } catch { /* 忽略 */ } } }, 60000);
    } catch (e) {
      toast('没拿到麦克风权限，可以点「选音频文件」');
    }
  }

  async function addAudioFile(file) {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { toast('音频不能超过 8MB'); return; }
    try {
      const dataUrl = await fileToDataURL(file);
      let dur = 0;
      try {
        dur = await new Promise(res => {
          const a = new Audio();
          a.onloadedmetadata = () => res(a.duration || 0);
          a.onerror = () => res(0);
          a.src = dataUrl;
        });
      } catch { /* 忽略 */ }
      setAudio(dataUrl, dur, file.type);
      toast('录音已添加，提交时会一起保存');
    } catch { toast('这个音频文件读不出来'); }
  }

  /* ---------- AI ---------- */
  async function runAI() {
    if (!state.shots.length) return;
    const btn = $('#aiBtn');
    btn.disabled = true;
    btn.classList.add('busy');
    btn.innerHTML = '<span>✦</span> 识别中…';
    const tip = $('#aiTip');
    if (tip) { tip.hidden = false; tip.textContent = `AI 正在用智谱 + DeepSeek 双重识别看这 ${state.shots.length} 张照片，一般 5～20 秒。`; }
    try {
      const focuses = state.shots.map((s, i) => (s.focus ? { img: i, box: s.focus } : null)).filter(Boolean);
      const d = await api('/api/analyze', {
        method: 'POST',
        body: {
          images: state.shots.map(s => s.ai),
          hint: [WS_CHECK() && state.insp ? [state.insp.unit, state.insp.industry, state.insp.place].filter(Boolean).join(' ') : '', (($('#sceneInput') && $('#sceneInput').value.trim()) ? '现场情况：' + $('#sceneInput').value.trim() : ''), $('#descInput').value.trim()].filter(Boolean).join(' '),
          focuses,
        },
      });
      if (!d.ok) throw new Error(d.error || 'AI 没看出来');
      const r = d.data;
      const lawText = r.lawText || (Array.isArray(r.refs) ? r.refs.map(x => x.law).filter(Boolean).join(' ') : '');
      let aiDesc = String(r.desc || '').trim();
      if (aiDesc && lawText && !/违反/.test(aiDesc)) {
        aiDesc = aiDesc.replace(/[。.\s]+$/, '') + '。违反' + lawText;
      }
      if (aiDesc) {
        $('#descInput').value = aiDesc.slice(0, 300);
        state.aiDescAuto = true;
        state.aiDescLast = $('#descInput').value;
      } else {
        state.aiDescAuto = false;
        state.aiDescLast = null;
      }
      state.aiLawText = lawText || '';
      const lawTip = $('#aiLawTip');
      if (lawTip) lawTip.hidden = !(lawText && aiDesc);
      if (r.type) {
        const opt = Array.from($('#typeInput').options).find(o => o.text === r.type || o.text.includes(r.type));
        if (opt) $('#typeInput').value = opt.text;
      }
      if (r.level) setLevel(r.level);
      if (r.basis) $('#basisInput').value = r.basis;
      state.refIds = r.refIds || [];
      state.cites = Array.isArray(r.cites) ? r.cites : [];   // v37：法律库核验过的条文（带条号、原文、罚款项、直达链接）
      // 整改建议不默认代入，只作参考，用户点「采用」才填
      state.aiAdvice = String(r.advice || '').trim();
      const advBox = $('#aiAdviceBox'), advTxt = $('#aiAdviceText');
      if (advBox && advTxt) {
        if (state.aiAdvice) { advBox.hidden = false; advTxt.textContent = state.aiAdvice; }
        else advBox.hidden = true;
      }
      state.marks = {
        problems: (Array.isArray(r.problems) ? r.problems : []).map(p => ({ ...p, ok: true })),
        guide: r.guide || '',
        suspect: Boolean(r.suspect),
        suspectNote: r.suspectNote || '',
        suspectVerdict: '',
      };
      renderShots();
      renderMarks();
      const n = state.marks.problems.filter(p => p.box).length;
      const engs = Array.isArray(r.engines) ? r.engines : [];
      const okNames = engs.filter(e => e.ok).map(e => (e.engine === 'zhipu' ? '智谱' : e.engine === 'deepseek' ? 'DeepSeek' : e.engine));
      const engLabel = okNames.length > 1 ? '智谱 + DeepSeek 双模型交叉识别' : (okNames[0] ? okNames[0] + ' 模型识别' : 'AI 识别');
      const failNote = engs.some(e => !e.ok) ? '（有一个模型暂时没响应，已采用另一个的结果）' : '';
      const histN = Number(r.historyUsed || 0);
      const histNote = histN ? ` 已参考以往隐患 ${histN} 条来统一描述口径（不会照抄）。` : '';
      const histImgN = Number(r.historyImgUsed || 0);   // v30：隐患库历史同类隐患照片参考张数（v34：最多 4 张，提示里列出参考到的隐患类型）
      const histImgRefs = Array.isArray(r.historyImgRefs) ? r.historyImgRefs : [];
      const histImgTypes = Array.from(new Set(histImgRefs.map(x => x && x.type).filter(Boolean)));
      const histImgNote = histImgN ? ` 另从隐患库调取 ${histImgN} 张历史同类隐患照片${histImgTypes.length ? '（' + histImgTypes.join('、') + '类）' : ''}作比对参考（只参考，不会照搬）。` : '';
      if (tip) tip.textContent = (n
        ? `${engLabel}已按照片填好${failNote}，AI 在图上标出了 ${n} 处问题点；在下面逐条勾选确认（误报的取消勾选，漏了的点「补充一条」），再核对提交。`
        : `${engLabel}已按照片填好${failNote}，自己再核一遍更稳；点照片上的「圈重点」可以再让 AI 重点看某处。`)
        + (r.suspect ? ' AI 初判疑似违规，请在下面点「确认违规」或「不构成违规」。' : '') + histNote + histImgNote;
      toast(n ? `AI 标出了 ${n} 处问题点` : 'AI 填好了，检查一下再提交');
      const panel = $('#markPanel');
      if (panel && !panel.hidden) panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (e) {
      if (tip) { tip.hidden = false; tip.textContent = 'AI 这次没成功：' + e.message + '。可以先手写，或再点一次。'; }
      toast('AI 暂时不可用，可手动填写');
    } finally {
      btn.disabled = false;
      btn.classList.remove('busy');
      btn.innerHTML = '<span>✦</span> AI 识别';
    }
  }

  function setLevel(lv) {
    state.level = lv;
    $$('#levelSeg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.level === lv));
  }

  function useAiAdvice() {
    if (!state.aiAdvice) return toast('AI 没有给出建议');
    $('#adviceInput').value = state.aiAdvice.slice(0, 200);
    const more = document.querySelector('.more');
    if (more) more.open = true;
    toast('已填入整改建议，可以自己再改');
  }

  async function submitHazard() {
    if (!state.shots.length) return;
    const desc = $('#descInput').value.trim();
    if (!desc) { toast('先写一句发现了什么问题'); $('#descInput').focus(); return; }
    const checkMode = WS_CHECK();
    const insp = (checkMode && state.insp && state.inspStarted) ? state.insp : null;
    if (checkMode && !insp) { toast('先填检查信息表，点「开始排查」'); applyInspUI(); return; }
    const btn = $('#submitBtn');
    btn.disabled = true;
    btn.textContent = '正在保存原图…';
    try {
      await api('/api/hazards', {
        method: 'POST',
        body: {
          location: insp ? insp.place : '',
          unit: insp ? insp.unit : '',
          industry: insp ? insp.industry : '',
          inspector: insp ? insp.inspectors : '',
          inspection: insp || undefined,
          cites: state.cites || [],
          marks: state.marks.problems.filter(p => p.ok !== false).map(p => ({ name: p.name, img: p.img || 0, box: p.box || null, manual: !!p.manual })),
          desc,
          aiHint: ($('#sceneInput') && $('#sceneInput').value.trim()) || '',
          type: $('#typeInput').value,
          level: state.level,
          advice: $('#adviceInput').value.trim(),
          basis: $('#basisInput').value.trim(),
          refIds: state.refIds || [],
          aiUsed: $('#aiTip').textContent.includes('已按照片'),
          rectifyOwner: ($('#ownerInput') ? $('#ownerInput').value.trim() : ''),
          images: state.shots.map(s => s.src),
          aiImages: state.shots.map(s => s.ai),
          audios: state.audio ? [state.audio.dataUrl] : [],
          audioDur: state.audio ? [state.audio.dur || 0] : [],
          problems: state.marks.problems.filter(p => p.ok !== false).map(p => ({ name: p.name, manual: !!p.manual })),
          suspectVerdict: state.marks.suspectVerdict || '',
          suspectNote: state.marks.suspectNote || '',
        },
      });
      state.shots = [];
      clearMarks();
      state.refIds = [];
      state.cites = [];
      state.aiAdvice = '';
      $('#descInput').value = '';
      if ($('#sceneInput')) $('#sceneInput').value = '';
      $('#adviceInput').value = '';
      $('#basisInput').value = '';
      if ($('#ownerInput')) $('#ownerInput').value = '';
      const advBox = $('#aiAdviceBox'); if (advBox) advBox.hidden = true;
      const lawTip = $('#aiLawTip'); if (lawTip) lawTip.hidden = true;
      resetAudio();
      $('.more').open = false;
      const tip = $('#aiTip');
      if (tip) { tip.textContent = ''; tip.hidden = true; }
      setLevel('一般');
      renderShots();
      renderMarks();
      if (checkMode) { resetInspForm(); applyInspUI(); }
      await refreshMe();
      await refreshHazards();
      switchTab('records');
      toast('已存进你的账户，原图未压缩');
    } catch (e) {
      toast('提交失败：' + e.message);
    } finally {
      btn.disabled = state.shots.length === 0;
      btn.textContent = curSectorDef().submit;
    }
  }

  /* ---------- 我的记录 ---------- */
  async function refreshHazards() {
    const q = ($('#searchInput') && $('#searchInput').value.trim()) || '';
    const d = await api('/api/hazards' + (q ? '?q=' + encodeURIComponent(q) : ''));
    state.hazards = d.hazards;
    renderRecords();
  }

  function filteredHazards() {
    let arr = state.hazards;
    if (state.filter === 'open') arr = arr.filter(h => h.status === 'open');
    else if (state.filter === 'overdue') arr = arr.filter(h => isOverdue(h));
    else if (state.filter === 'orders') arr = arr.filter(h => h.order);   // v29：只看已下发五定整改通知单的隐患
    else if (state.filter === 'reviewing') arr = arr.filter(h => h.status === 'reviewing');
    else if (state.filter === 'done') arr = arr.filter(h => h.status === 'done');
    else if (state.filter === 'major') arr = arr.filter(h => h.level === '重大');
    if (state.typeFilter !== 'all') arr = arr.filter(h => (h.type || '其他') === state.typeFilter);
    return arr;
  }

  // 台账「按类型」筛选条：按本人记录里实际出现过的类型动态生成，数量多的排前面
  function renderTypeChips() {
    const box = $('#typeChips');
    if (!box) return;
    const counts = {};
    state.hazards.forEach(h => { const t = h.type || '其他'; counts[t] = (counts[t] || 0) + 1; });
    const types = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
    if (state.typeFilter !== 'all' && !counts[state.typeFilter]) state.typeFilter = 'all';   // 搜索后该类型没了就复位
    if (types.length < 2) { box.hidden = true; box.innerHTML = ''; state.typeFilter = 'all'; return; }
    box.hidden = false;
    box.innerHTML = `<button type="button" class="chip${state.typeFilter === 'all' ? ' on' : ''}" data-type="all">全部类型 <span class="chip-num">${state.hazards.length}</span></button>` +
      types.map(t => `<button type="button" class="chip${state.typeFilter === t ? ' on' : ''}" data-type="${esc(t)}">${esc(t)} <span class="chip-num">${counts[t]}</span></button>`).join('');
  }

  function renderRecords() {
    const list = $('#recordList');
    const empty = $('#recordEmpty');
    const total = state.hazards.length;
    const done = state.hazards.filter(h => h.status === 'done').length;
    const reviewing = state.hazards.filter(h => h.status === 'reviewing').length;
    const major = state.hazards.filter(h => h.level === '重大').length;
    const photos = state.hazards.reduce((a, h) => a + ((h.images || []).length), 0);
    const overdue = state.hazards.filter(h => isOverdue(h)).length;
    setTxt('#rhS1', total);
    setTxt('#rhS2', total - done - reviewing);
    setTxt('#rhS3', reviewing);
    setTxt('#rhS4', done);
    setTxt('#cntAll', total);
    setTxt('#cntOpen', total - done - reviewing);
    setTxt('#cntOverdue', overdue);
    setTxt('#cntOrders', state.hazards.filter(h => h.order).length);   // v29：已下发通知单条数
    setTxt('#cntReviewing', reviewing);
    setTxt('#cntDone', done);
    setTxt('#cntMajor', major);
    setTxt('#cntPhotos', photos);
    setTxt('#cntCases', state.hazards.filter(h => h.status === 'done' || h.level === '重大' || (h.violation && h.violation.verdict === 'confirmed')).length);
    // v27：逾期提醒横幅——整改逾期或五定通知单超期都会计数，点一下直接筛出逾期项
    const oa = $('#overdueAlert');
    if (oa) {
      oa.hidden = !overdue;
      if (overdue) oa.innerHTML = `⚠ 有 <b>${overdue}</b> 条隐患已逾期（整改或五定通知单超期）· 点这里只看逾期 ›`;
    }
    renderTypeChips();
    const shown = filteredHazards();
    if (!shown.length) {
      list.innerHTML = '';
      empty.hidden = false;
      const b = empty.querySelector('b');
      if (b) b.textContent = total ? '这个筛选下没有记录' : '还没有记录';
      return;
    }
    empty.hidden = true;
    list.innerHTML = shown.map(h => `
      <article class="rec" data-id="${h.id}">
        <div class="rec-thumb">${h.images.length ? `<img src="${imgUrl(h.id, 0)}" alt="" loading="lazy" decoding="async">` : '📷'}</div>
        <div class="rec-main">
          <div class="rec-top">
            <b>${esc(h.location || h.type)}</b>
            <i class="pill ${lvClass(h.level)}">${h.level}</i>
          </div>
          <div class="rec-desc">${esc(h.desc || '—')}</div>
          <div class="rec-meta">
            <span>${h.code}</span><span class="rec-type">${esc(h.type || '其他')}</span><span>${fmt(h.createdAt)}</span>
            <span>${h.images.length} 张${(h.audios && h.audios.length) ? ' · 🎤录音' : ''}${h.rectify ? ' · 有整改记录' : ''}</span>${h.order ? orderBadge(h) : ''}
            ${dueBadge(h)}${stPill(h)}
          </div>
        </div>
      </article>`).join('');
    list.querySelectorAll('.rec').forEach(el => {
      el.onclick = () => openDetail(el.dataset.id);
    });
  }

  function openPhotoGallery() {
    const photos = [];
    state.hazards.forEach(h => (h.images || []).forEach((im, i) => {
      photos.push({ h, idx: im.idx != null ? im.idx : i });
    }));
    if (!photos.length) return toast('还没有照片，去拍一张吧');
    $('#sheetBody').innerHTML = `
      <h4>我的照片（${photos.length} 张）</h4>
      <p class="muted small" style="margin:0 0 10px">点任意一张可放大查看。</p>
      <div class="photo-grid">
        ${photos.map(p => {
          const u = imgUrl(p.h.id, p.idx);
          return `<button class="photo-cell" type="button" data-zoom="${u}">
            <img src="${u}" alt="" loading="lazy">
            <span>${esc(p.h.location || p.h.type || '现场照片')}</span>
          </button>`;
        }).join('')}
      </div>
      <div class="detail-actions" style="margin-top:12px"><button class="ghost full" id="photosClose" type="button">关闭</button></div>`;
    showSheet();
    $$('#sheetBody [data-zoom]').forEach(el => {
      el.onclick = () => openLightbox(el.dataset.zoom);
    });
    $('#photosClose').onclick = closeSheet;
  }

  /* ---------- 案例库：已销号 / 重大隐患 / 已确认违规 的典型案例 ---------- */
  async function openCaseLibrary() {
    try {
      const d = await api('/api/cases');
      state.cases = d.cases || [];
    } catch (e) { toast(e.message); return; }
    state.caseType = 'all';
    renderCaseLibrary();
  }

  function renderCaseLibrary() {
    const all = state.cases || [];
    const types = Array.from(new Set(all.map(h => h.type || '其他')));
    const list = state.caseType === 'all' ? all : all.filter(h => (h.type || '其他') === state.caseType);
    const chips = [`<button type="button" class="chip${state.caseType === 'all' ? ' on' : ''}" data-ctype="all">全部 ${all.length}</button>`]
      .concat(types.map(t => `<button type="button" class="chip${state.caseType === t ? ' on' : ''}" data-ctype="${esc(t)}">${esc(t)} ${all.filter(h => (h.type || '其他') === t).length}</button>`)).join('');
    const body = list.length ? list.map(h => {
      const r = h.rectify || null;
      const doneInfo = h.status === 'done'
        ? `已销号${r && r.note ? ' · ' + esc(String(r.note).slice(0, 50)) : ''}`
        : (h.status === 'reviewing' ? '待审核' : '待整改');
      const lawTxt = (h.refs || []).map(x => `${x.title}${x.clause ? '（' + x.clause + '）' : ''}`).filter(Boolean).join('；') || h.basis || '';
      return `<article class="case-card" data-case="${h.id}" role="button" tabindex="0">
        <div class="case-cover">${h.images && h.images.length ? `<img src="${imgUrl(h.id, 0)}" alt="" loading="lazy">` : '<span>📷</span>'}</div>
        <div class="case-main">
          <div class="case-top"><b>${esc(h.location || h.type || '隐患案例')}</b><i class="pill ${lvClass(h.level)}">${h.level}</i></div>
          <p class="case-desc">${esc(h.desc || '—')}</p>
          <div class="rec-meta"><span>${esc(h.type || '其他')}</span><span>${h.code}</span><span>${fmt(h.createdAt)}</span></div>
          ${lawTxt ? `<div class="case-law">📎 ${esc(lawTxt)}</div>` : ''}
          ${h.advice ? `<div class="case-advice">整改：${esc(h.advice)}</div>` : ''}
          <div class="case-foot"><span class="case-done">${doneInfo}</span>${(h.rectify && h.rectify.photos && h.rectify.photos.length) ? '<span class="case-after">有整改后照片</span>' : ''}</div>
        </div>
      </article>`;
    }).join('') : '<div class="empty compact"><div>📚</div><b>还没有案例</b><span>已销号、重大隐患或已确认违规的隐患会自动收进案例库</span></div>';
    $('#sheetBody').innerHTML = `
      <h4>案例库（${all.length} 条）</h4>
      <p class="muted small" style="margin:0 0 8px">已销号（闭环）、重大隐患、已确认违规的隐患会自动收进案例库，可作现场检查参考。点任意一条看详情。</p>
      <div class="chips" id="caseChips">${chips}</div>
      <div class="case-list">${body}</div>
      <div class="detail-actions" style="margin-top:10px"><button class="ghost full" id="caseClose" type="button">关闭</button></div>`;
    showSheet();
    $('#caseClose').onclick = closeSheet;
    const cc = $('#caseChips');
    if (cc) cc.onclick = e => {
      const c = e.target.closest('[data-ctype]');
      if (!c) return;
      state.caseType = c.dataset.ctype;
      renderCaseLibrary();
    };
    $$('#sheetBody [data-case]').forEach(el => el.onclick = () => openDetail(el.dataset.case));
  }

  function openLevelHelpSheet() {
    $('#sheetBody').innerHTML = `
      <h4>风险等级评判标准</h4>
      <p class="muted small" style="margin:0 0 10px">现场初判参考，用来快速分级；重大隐患最终以现行法规和专家判定为准。</p>
      <div class="level-guide">
        <div class="level-item">
          <b>一般</b>
          <p>危害较小、能立即整改，一般不会直接造成人身伤害或较大财产损失。例：标识缺失、通道轻微堆物、个别劳保用品佩戴不规范。</p>
        </div>
        <div class="level-item lv2">
          <b>较大</b>
          <p>需要一定整改周期，可能造成人员受伤或较大财产损失，存在明显的火灾、触电、机械伤害等风险。例：配电箱门敞开、接线端子裸露、临时线路不规范、防护罩缺失。</p>
        </div>
        <div class="level-item lv3">
          <b>重大</b>
          <p>危害大、整改难度大，可能造成重大人身伤亡或重大财产损失，或违反行业重大事故隐患判定标准。例：受限空间无监护作业、危化品超量或混存、安全设施失效、违规动火。</p>
        </div>
      </div>
      <div class="detail-actions"><button class="ghost full" id="lvlClose" type="button">知道了</button></div>`;
    showSheet();
    $('#lvlClose').onclick = closeSheet;
  }

  /* ---------- 我发出的记录（查看 / 整改状态） ---------- */
  async function refreshSent() {
    try {
      const d = await api('/api/sent');
      state.sent = d.sent || [];
      renderSent();
    } catch (e) { /* 忽略 */ }
  }

  function renderSent() {
    const wrap = $('#sentList');
    const empty = $('#sentEmpty');
    if (!wrap) return;
    const sent = state.sent || [];
    const sc = $('#sentCnt');
    if (sc && state.stats) sc.textContent = state.stats.sent ? `(${state.stats.sent})` : '';
    if (!sent.length) {
      wrap.innerHTML = '';
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    const stText = { unviewed: '未查看', viewed: '已查看', reviewing: '待审核', rectified: '已销号' };
    const stCls = { unviewed: 'st-unviewed', viewed: 'st-viewed', reviewing: 'st-viewed', rectified: 'st-done' };
    wrap.innerHTML = sent.map(s => {
      const sm = s.summary;
      const overall = sm.unviewed === sm.total
        ? '<span class="pill st-unviewed">对方还没查看</span>'
        : sm.rectified === sm.total
          ? '<span class="pill st-done">全部已销号</span>'
          : `<span class="pill st-viewed">已查看 ${sm.total - sm.unviewed}/${sm.total}</span>`;
      const items = s.items.map(it => {
        const st = it.status;
        const detail = st === 'unviewed' ? '对方还没打开这条记录'
          : st === 'rectified' ? `${fmt(it.rectifiedAt || it.viewedAt || s.createdAt)} 已销号`
            : st === 'reviewing' ? '已提交整改，待管理员审核'
              : `${fmt(it.viewedAt || s.createdAt)} 已查看`;
        return `
          <div class="sent-item" data-open="${it.id}" role="button" tabindex="0">
            <div class="si-main">
              <b>${esc(it.location || it.type || '未填地点')}</b>
              <small>${esc(it.desc || '').slice(0, 46)}</small>
              <small class="si-status"><i>${esc(s.toName)}</i> · ${detail}</small>
            </div>
            <i class="pill ${stCls[st]}">${stText[st]}</i>
          </div>`;
      }).join('');
      return `
      <article class="sent-card">
        <div class="share-top">
          <span class="avatar">${esc((s.toName || '?').slice(0, 1))}</span>
          <b>发给 ${esc(s.toName)} · ${s.count} 条</b>
          ${overall}
        </div>
        <div class="rec-meta">
          <span>${fmt(s.createdAt)}</span>
          <span>未查看 ${sm.unviewed}</span><span>已查看 ${sm.viewed}</span>${sm.reviewing ? `<span>待审核 ${sm.reviewing}</span>` : ''}<span>已销号 ${sm.rectified}</span>
        </div>
        ${s.note ? `<div class="share-note">${esc(s.note)}</div>` : ''}
        <div class="sent-items">${items}</div>
      </article>`;
    }).join('');
    wrap.querySelectorAll('[data-open]').forEach(el => {
      el.onclick = () => openDetail(el.dataset.open);
    });
  }

  /* ---------- 详情 ---------- */
  async function openDetail(id) {
    try {
      const d = await api('/api/hazards/' + id);
      state.detail = d;
      renderDetail(d.hazard, d.mine, d.canRectify);
    } catch (e) { toast(e.message); }
  }

  function verdictInfo(r) {
    if (!r) return null;
    const v = r.verdict;
    const map = {
      done: ['AI 复核通过 · 已整改', 'done'],
      partial: ['AI 复核：部分整改', 'open'],
      no: ['AI 复核：未整改', 'st-unviewed'],
      unknown: ['待人工确认', 'lv1'],
    };
    const [txt, cls] = map[v] || map.unknown;
    return { txt, cls, comment: r.comment || '' };
  }

  /* ---------- v40：手写签名裁边（去掉大片透明空白） + 签字板 ---------- */
  function cropSignature(canvas) {
    const w = canvas.width, hh = canvas.height;
    const data = canvas.getContext('2d').getImageData(0, 0, w, hh).data;
    let minX = w, minY = hh, maxX = -1, maxY = -1;
    for (let y = 0; y < hh; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 20) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return null;
    const pad = 10;
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
    maxX = Math.min(w - 1, maxX + pad); maxY = Math.min(hh - 1, maxY + pad);
    const cw = maxX - minX + 1, ch = maxY - minY + 1;
    if (cw < 24 || ch < 10) return null;
    const out = document.createElement('canvas');
    out.width = cw; out.height = ch;
    out.getContext('2d').drawImage(canvas, minX, minY, cw, ch, 0, 0, cw, ch);
    return { dataUrl: out.toDataURL('image/png'), w: cw, h: ch };
  }

  function initSignPad(h, signDefs, signs) {
    const sc = $('#signCanvas');
    if (!sc) return;
    const insp = h.inspection || {};
    const ctx = sc.getContext('2d');
    let drawing = false, ink = false, last = null;
    const showPh = () => { const ph = $('#signPh'); if (ph) ph.hidden = ink; };
    const posOf = ev => { const r = sc.getBoundingClientRect(); return { x: (ev.clientX - r.left) * sc.width / r.width, y: (ev.clientY - r.top) * sc.height / r.height }; };
    const clearPad = () => { ctx.clearRect(0, 0, sc.width, sc.height); ink = false; showPh(); };
    const roleSel = $('#signRole'), nameIn = $('#signName');
    const fillName = () => {
      const who = roleSel.value === 'insp' ? (insp.inspectors || h.inspector || h.reporterName || '')
        : roleSel.value === 'site' ? (insp.siteName || '') : (insp.legalName || '');
      nameIn.value = who;
    };
    sc.addEventListener('pointerdown', ev => {
      ev.preventDefault();
      try { sc.setPointerCapture(ev.pointerId); } catch { /* 忽略 */ }
      drawing = true; ink = true; showPh();
      const p = posOf(ev); last = p;
      ctx.strokeStyle = '#101c2c'; ctx.fillStyle = '#101c2c'; ctx.lineWidth = 3.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.arc(p.x, p.y, 1.5, 0, Math.PI * 2); ctx.fill();
    });
    sc.addEventListener('pointermove', ev => {
      if (!drawing) return;
      ev.preventDefault();
      const p = posOf(ev);
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p;
    });
    const end = ev => { if (!drawing) return; drawing = false; try { sc.releasePointerCapture(ev.pointerId); } catch { /* 忽略 */ } };
    sc.addEventListener('pointerup', end);
    sc.addEventListener('pointercancel', end);
    $('#signClear').onclick = clearPad;
    roleSel.onchange = () => { fillName(); clearPad(); };
    const firstOpen = ['insp', 'site', 'legal'].find(k => !(signs[k] && signs[k].file)) || 'insp';
    roleSel.value = firstOpen;
    fillName();
    clearPad();
    const btn = $('#signSave');
    btn.onclick = async () => {
      if (!ink) { toast('先在上面的框里手写签名'); return; }
      const role = roleSel.value;
      const roleDef = signDefs.find(x => x.k === role) || signDefs[0];
      const name = nameIn.value.trim();
      if (!name) { toast('请填写签字人姓名'); nameIn.focus(); return; }
      const out = cropSignature(sc);
      if (!out) { toast('签名写得太小，清除后写大一点再保存'); return; }
      btn.disabled = true; btn.textContent = '保存中…';
      try {
        await api(`/api/hazards/${h.id}/sign`, { method: 'POST', body: { role, name, image: out.dataUrl, w: out.w, h: out.h } });
        toast(`已保存「${roleDef.label}」电子签名，并写入检查记录表`);
        refreshHazards().catch(() => {});
        openDetail(h.id);
      } catch (e) {
        btn.disabled = false; btn.textContent = '保存签名';
        toast('保存签名失败：' + e.message);
      }
    };
  }

  function renderDetail(h, mine, canRectify) {
    const isAdmin = Boolean(state.me && state.me.role === 'admin');
    const showDoc = isAdmin || curSector() === 'gov';   // v35：执法文书只给政府执法部门（创始人照旧）
    const hMarks = Array.isArray(h.marks) ? h.marks : [];
    const mkHtml = k => hMarks.filter(p => (p.img || 0) === k && p.box && p.box.length === 4)
      .map(p => `<i class="dh-mk" style="left:${p.box[0] / 10}%;top:${p.box[1] / 10}%;width:${(p.box[2] - p.box[0]) / 10}%;height:${(p.box[3] - p.box[1]) / 10}%"><span>${esc(p.name)}</span></i>`).join('');
    const imgs = h.images.length
      ? `<div class="detail-hero">${h.images.map((im, k) => `<div class="dh-item"><img src="${imgUrl(h.id, im.idx)}" data-zoom="${imgUrl(h.id, im.idx)}" alt="现场照片${k + 1}">${mkHtml(k)}</div>`).join('')}</div>
         <p class="zoom-tip">🔍 点照片可放大（${h.images.length} 张原图，未压缩）</p>`
      : '';
    const insp = h.inspection || null;
    const entSame = insp && insp.unit ? (state.hazards || []).filter(x => x.inspection && x.inspection.unit === insp.unit) : [];
    const entNo = entSame.filter(x => String(x.createdAt || '') <= String(h.createdAt || '')).length;
    const inspRows = insp && (insp.unit || insp.industry || insp.address || insp.legalName || insp.siteName) ? `
        ${insp.unit ? `<div class="detail-row"><span>🏢 一企一档</span><b>${entSame.length > 1 ? `该企业第 ${entNo} 次检查 · 历史共 ${entSame.length} 条` : '该企业首次检查 · 已自动建档'}</b></div>` : ''}
        ${insp.industry ? `<div class="detail-row"><span>行业领域</span><b>${esc(insp.industry)}</b></div>` : ''}
        ${insp.address ? `<div class="detail-row"><span>企业地址</span><b>${esc(insp.address)}</b></div>` : ''}
        ${(insp.checkDate || insp.checkTime) ? `<div class="detail-row"><span>检查日期</span><b>${esc(insp.checkDate || '—')} ${esc(insp.checkTime || '')}</b></div>` : ''}
        ${insp.place ? `<div class="detail-row"><span>检查地点</span><b>${esc(insp.place)}</b></div>` : ''}
        ${insp.legalName ? `<div class="detail-row"><span>法定代表人</span><b>${esc(insp.legalName)}${insp.legalJob ? ' · ' + esc(insp.legalJob) : ''}${insp.legalPhone ? ' · ' + esc(insp.legalPhone) : ''}</b></div>` : ''}
        ${insp.siteName ? `<div class="detail-row"><span>现场负责人</span><b>${esc(insp.siteName)}${insp.siteJob ? ' · ' + esc(insp.siteJob) : ''}${insp.sitePhone ? ' · ' + esc(insp.sitePhone) : ''}</b></div>` : ''}
        ${insp.inspectors ? `<div class="detail-row"><span>检查人员</span><b>${esc(insp.inspectors)}</b></div>` : ''}
        ${(Array.isArray(insp.checklist) && insp.checklist.length) ? `<div class="detail-row"><span>📋 一业一单</span><b>对照检查 ${insp.checklist.length} 项 · 已查 ${insp.checklist.filter(x => x && x.done).length} 项</b></div>` : ''}` : '';
    const inspClHtml = (insp && Array.isArray(insp.checklist) && insp.checklist.length) ? `<details class="detail-cl"><summary>📋 展开一业一单对照清单（${insp.checklist.length} 项）</summary><div class="cl-list">${insp.checklist.map(it => `<div class="cl-item cl-ro"><span class="cl-chk">${it.done ? '✔ 已查' : '○ 未查'}</span><span class="cl-t">${esc(it.t)}</span>${it.ref ? `<a class="cl-law" href="${esc(clLawHref(it.ref, it.art))}" target="_blank" rel="noopener">${it.art ? '法条 ' + esc(it.art) : '法条'} ›</a>` : ''}</div>`).join('')}</div></details>` : '';
    const hCites = Array.isArray(h.cites) ? h.cites : [];
    const hCitesHtml = hCites.length ? `
      <div class="cite-box detail-cites">
        <div class="cite-head"><b>⚖ 违反的法律条款与罚款项</b><span>点条例直达原文</span></div>
        ${hCites.map(c => `
          <div class="cite-item">
            <a class="cite-link" href="${esc(c.url)}&t=${encodeURIComponent(state.token)}" target="_blank" rel="noopener"><b>《${esc(c.law)}》${esc(c.article)}</b><span>查看原文 ›</span></a>
            <p class="cite-text">${esc(c.text || '')}</p>
            ${c.penalty ? `<div class="pen-red"><b>⚠ 罚款项</b>${esc(c.penalty)}</div>` : ''}
            <i class="cite-src">来源：${esc(c.site || '')}${c.code ? ' · ' + esc(c.code) : ''}</i>
          </div>`).join('')}
      </div>` : '';
    const refs = h.refs || [];
    const basisTxt = h.basis || (refs[0] ? `${refs[0].title} ${refs[0].clause || ''}` : '');
    // 判定依据涉及的法规里含罚款条款时，直接挂个提示（点「查看条文」可看具体罚则）——文档：罚款项识别，让企业先自行整改
    const penRefs = refs.filter(r => r && r.penalty);
    const penBadge = penRefs.length ? ` <button type="button" class="pen-tag pen-btn" id="dPenBtn" title="${esc(penRefs[0].penalty || '')}">⚠ 含罚款条款 ›</button>` : '';
    const basisCell = basisTxt
      ? `<button class="basis-link" id="dBasis" type="button">📎 ${esc(basisTxt)} <em>查看条文 ›</em></button>${penBadge}`
      : `<button class="basis-link plain" id="dBasis" type="button">暂未填写，点这里看参考条文 ›</button>${penBadge}`;
    const audios = (h.audios || []).length
      ? `<div class="detail-block"><div class="detail-row"><span>录音备注</span><b><div class="audio-list">${h.audios.map(a => `<audio controls preload="none" src="/audio/${h.id}/${a.idx}?t=${encodeURIComponent(state.token)}"></audio>`).join('')}</div></b></div></div>`
      : '';
    let rectifyHtml = '';
    if (h.rectify) {
      const r = h.rectify;
      const ph = (r.photos || []).map(p => `<img src="${imgUrlR(h.id, p.idx)}" data-zoom="${imgUrlR(h.id, p.idx)}" alt="整改后照片">`).join('');
      if (r.mode === 'progress') {
        const di = dueInfo(h);
        const duePill = di
          ? (di.overdue ? `<i class="pill lv3">已逾期 ${di.days} 天</i>` : `<i class="pill lv2">还剩 ${di.days} 天</i>`)
          : `<i class="pill lv2">还需 ${esc(String(r.days || '?'))} 天</i>`;
        const dueTxt = di ? ` · 截止 ${fmt(new Date(di.due).toISOString())}${di.overdue ? '（已逾期 ' + di.days + ' 天）' : ''}` : '';
        rectifyHtml = `
          <div class="rectify-box">
            <div class="rb-head"><b>整改中</b>${duePill}</div>
            ${ph ? `<div class="detail-hero">${ph}</div>` : ''}
            <p class="rb-meta">${esc(r.byName || '')} · ${fmt(r.at)}${dueTxt}${r.note ? ' · ' + esc(r.note) : ''}</p>
          </div>`;
      } else {
        const vi = verdictInfo(r);
        const ar = r.adminReview || null;
        const reviewTxt = ar
          ? (ar.status === 'approved' ? '管理员已审核通过 · 已销号' : ar.status === 'rejected' ? '管理员已退回整改' : '待管理员审核')
          : (r.manual ? '人工确认 · 已销号' : vi.txt);
        const reviewCls = ar ? (ar.status === 'approved' ? 'done' : ar.status === 'rejected' ? 'open' : 'lv2') : (r.manual ? 'done' : vi.cls);
        rectifyHtml = `
          <div class="rectify-box">
            <div class="rb-head">
              <b>整改证据</b>
              <i class="pill ${reviewCls}">${reviewTxt}</i>
            </div>
            ${ph ? `<div class="detail-hero">${ph}</div>` : ''}
            <p class="rb-meta">${esc(r.byName || '')} · ${fmt(r.at)}${r.note ? ' · ' + esc(r.note) : ''}</p>
            <p class="ai-comment">AI 复核意见：${esc(vi.comment || '—')}</p>
            ${ar && ar.comment ? `<p class="ai-comment">管理员审核意见：${esc(ar.comment)}（${esc(ar.byName || '管理员')} · ${fmt(ar.at)}）</p>` : ''}
            ${ar && ar.status === 'rejected' ? '<p class="muted small">已退回整改，可补充整改说明、重新拍照提交。</p>' : ''}
          </div>`;
      }
    }
    let orderHtml = '';
    if (h.order) {
      const o = h.order;
      let dueTxt = '';
      const od = orderDeadlineInfo(o.deadline);
      if (od) dueTxt = od.state === 'overdue' ? `（已逾期 ${od.days} 天）` : od.state === 'today' ? '（今天到期）' : `（还剩 ${od.days} 天）`;
      const issuedTxt = (o.issuedBy ? esc(o.issuedBy) + ' · ' : '') + (o.issuedAt ? fmt(o.issuedAt) : '—');
      // v43：通知单编号 pill + 送达状态 pill + 送达情况行
      const sv = (o.service && o.service.state) ? o.service : null;
      const svLabel = { signed: '已签收', refused: '拒签', left: '留置送达' };
      const ordPill = sv
        ? (sv.state === 'refused' ? '<i class="pill lv3">已拒签</i>' : sv.state === 'left' ? '<i class="pill lv3">留置送达</i>' : '<i class="pill done">已签收</i>')
        : '<i class="pill lv2">已下发</i>';
      const svcRow = sv
        ? `${esc(sv.label || svLabel[sv.state] || sv.state)}${sv.receiver ? ' · 受送达人：' + esc(sv.receiver) : ''}${sv.at ? ' · ' + fmt(sv.at) : ''}${sv.by ? ' · 送达人：' + esc(sv.by) : ''}${sv.witness ? ' · 见证人：' + esc(sv.witness) : ''}${sv.note ? ' · 说明：' + esc(sv.note) : ''}`
        : '未登记';
      orderHtml = `
        <div class="order-box">
          <div class="rb-head"><b>📋 五定整改通知单</b>${o.no ? `<i class="pill lv2">${esc(o.no)}</i>` : ''}${ordPill}</div>
          <div class="orow"><span>定责任人</span><b>${esc(o.owner || '—')}</b></div>
          <div class="orow"><span>整改期限</span><b>${esc(o.deadline || '—')}${esc(dueTxt)}</b></div>
          <div class="orow"><span>整改措施</span><b>${esc(o.measure || '—')}</b></div>
          <div class="orow"><span>整改资金</span><b>${esc(o.fund || '—')}</b></div>
          <div class="orow"><span>应急预案</span><b>${esc(o.emergency || '—')}</b></div>
          <div class="orow"><span>验收人</span><b>${esc(o.acceptor || '—')}</b></div>
          <div class="orow"><span>下发人/时间</span><b>${issuedTxt}</b></div>
          <div class="orow"><span>送达情况</span><b>${svcRow}</b></div>
          <button class="primary full" id="dOrderOpen" type="button">打开 / 打印整改通知单 ›</button>
        </div>`;
    }
    const signDefs = [
      { k: 'insp', label: '检查人员', who: (insp && insp.inspectors) || h.inspector || h.reporterName || '' },
      { k: 'site', label: '被检查单位现场负责人', who: (insp && insp.siteName) || '' },
      { k: 'legal', label: '被检查单位负责人', who: (insp && insp.legalName) || '' },
    ];
    const signs = (h.signs && typeof h.signs === 'object') ? h.signs : {};
    const signedN = signDefs.filter(sd => signs[sd.k] && signs[sd.k].file).length;
    const signImgs = signDefs.map(sd => {
      const s = signs[sd.k];
      if (!s || !s.file) return `<div class="sign-slot"><span class="sign-who">${sd.label}${sd.who ? ' · ' + esc(sd.who) : ''}</span><i class="sign-miss">未签字</i></div>`;
      return `<div class="sign-slot sign-done"><span class="sign-who">${sd.label}${s.name ? ' · ' + esc(s.name) : (sd.who ? ' · ' + esc(sd.who) : '')}</span><img class="sign-img" src="/sign/${h.id}/${sd.k}?t=${encodeURIComponent(state.token)}" alt="${sd.label}电子签名"><i class="sign-time">已签 · ${esc(fmt(s.at))}</i></div>`;
    }).join('');
    const signHtml = `
      <details class="sign-box"${signedN ? ' open' : ''}>
        <summary>✍ 现场电子签字确认 · ${signedN ? '已签 ' + signedN + ' / 3 人' : '尚未签字'}</summary>
        <p class="muted small">现场三方核对记录内容后，在下方框里手写签字；签完自动写入《安全生产执法检查记录表》的签字栏，打印或另存 PDF 时一并带上。</p>
        <div class="sign-grid">${signImgs}</div>
        ${(mine || isAdmin) ? `
        <div class="sign-pad">
          <div class="row-2">
            <label class="field"><span>签字身份</span><select id="signRole" class="input">
              <option value="insp">检查人员</option>
              <option value="site">被检查单位现场负责人</option>
              <option value="legal">被检查单位负责人</option>
            </select></label>
            <label class="field"><span>签字人姓名 <em>（自动带出，可改）</em></span><input id="signName" class="input" maxlength="30" placeholder="签字人姓名"></label>
          </div>
          <div class="sign-canvas-wrap"><canvas id="signCanvas" width="640" height="220"></canvas><span id="signPh" class="sign-ph">请在这里用手指或鼠标手写签名</span></div>
          <div class="sign-btns">
            <button type="button" class="ghost" id="signClear">清除重写</button>
            <button type="button" class="primary" id="signSave">保存签名</button>
          </div>
          <p class="muted small" style="margin:6px 0 0">同一身份重新签会覆盖上一次；企业负责人不在现场时，可先签检查人员和现场负责人。</p>
        </div>` : `<p class="muted small">电子签字由记录所属人或管理员现场收集。</p>`}
      </details>`;
    let reviewHtml = '';
    if (isAdmin && h.status === 'reviewing') {
      reviewHtml = `
        <div class="review-box">
          <b>管理员审核</b>
          <p class="muted small">AI 复核只是参考；请对照整改前后照片确认后，批准销号或退回整改。</p>
          <textarea id="revComment" class="input area" rows="2" maxlength="200" placeholder="审核意见（退回时必填；通过时选填）"></textarea>
          <div class="review-btns">
            <button class="primary" id="revApprove" type="button">✓ 批准销号</button>
            <button class="ghost" id="revReject" type="button">↩ 退回整改</button>
          </div>
        </div>`;
    }
    const actions = [];
    if (mine) {
      actions.push(`<button class="ghost" id="dSave" type="button">保存 Excel</button>`);
      actions.push(`<button class="ghost" id="dShare" type="button">分享 Excel</button>`);
      actions.push(`<button class="ghost" id="dLink" type="button">🔗 分享网页链接</button>`);
      if (showDoc) actions.push(`<button class="ghost" id="dDoc" type="button">📄 执法文书</button>`);
      actions.push(`<button class="ghost" id="dOrder" type="button">📋 五定整改通知单</button>`);
      actions.push(`<button class="ghost" id="dSend" type="button">发送给同事</button>`);
      actions.push(`<button class="ghost" id="dEdit" type="button">✎ 编辑这条</button>`);
      actions.push(`<button class="primary" id="dRectify" type="button">${h.status === 'done' ? '重新提交整改' : h.status === 'reviewing' ? '修改整改内容' : '提交整改'}</button>`);
      if (h.status === 'done') actions.push(`<button class="ghost full" id="dToggle" type="button">改回待整改</button>`);
      actions.push(`<button class="ghost full" id="dDel" type="button" style="color:#c03a3a">删除这条</button>`);
    } else if (canRectify) {
      actions.push(`<p class="sent-to-me">这是 ${esc(h.reporterName || '同事')} 发给你的记录，可以查看并提交整改。</p>`);
      actions.push(`<button class="primary" id="dRectify" type="button">${h.status === 'done' ? '重新提交整改' : h.status === 'reviewing' ? '修改整改内容' : '提交整改'}</button>`);
      if (showDoc) actions.push(`<button class="ghost" id="dDoc" type="button">📄 执法文书</button>`);
    } else if (isAdmin) {
      actions.push(`<button class="ghost" id="dDoc" type="button">📄 执法文书</button>`);
      actions.push(`<button class="ghost" id="dOrder" type="button">📋 五定整改通知单</button>`);
    } else {
      actions.push(`<p class="muted small" style="grid-column:1/-1;text-align:center;padding:4px 0">只读查看</p>`);
    }
    if (mine || canRectify) {
      actions.push(`<button class="ghost full" id="dReAI" type="button">AI 再次识别这些照片</button>`);
    }
    $('#sheetBody').innerHTML = `
      ${imgs}
      ${audios}
      <div class="detail-title">
        <h3>${esc(h.location || '未填地点')}</h3>
        <i class="pill ${lvClass(h.level)}">${h.level}</i>
        ${stPill(h)}
      </div>
      <p class="muted small" style="margin-bottom:12px">${h.code} · ${esc(h.reporterName || '')} · ${fmt(h.createdAt)}</p>
      <div class="detail-block">
        <div class="detail-row"><span>隐患描述</span><b>${esc(h.desc || '—')}</b></div>
        <div class="detail-row"><span>类型</span><b>${esc(h.type || '—')}</b></div>
        ${h.aiHint ? `<div class="detail-row"><span>AI 现场提示</span><b>${esc(h.aiHint)}</b></div>` : ''}
        <div class="detail-row"><span>整改建议</span><b>${esc(h.advice || '—')}</b></div>
        <div class="detail-row"><span>判定依据</span><b>${basisCell}</b></div>
        <div class="detail-row"><span>整改责任人</span><b>${esc(h.rectifyOwner || '—')}</b></div>
        <div class="detail-row"><span>被检查单位</span><b>${esc(h.unit || '—')}</b></div>
        ${inspRows}
        ${inspClHtml}
        ${(h.problems && h.problems.length) ? `<div class="detail-row"><span>问题点</span><b>${h.problems.map((p, i) => `${i + 1}. ${esc(p.name)}${p.manual ? '（人工补充）' : ''}`).join('；')}</b></div>` : ''}
        ${h.violation ? `<div class="detail-row"><span>疑似违规</span><b>${esc((h.violation.verdict === 'confirmed' ? '✔ 已确认违规（人工确认）' : h.violation.verdict === 'cleared' ? '已排除（人工确认不构成违规）' : '待人工确认') + (h.violation.note ? ' · AI 初判理由：' + h.violation.note : ''))}</b></div>` : ''}
        <div class="detail-row"><span>照片</span><b>${h.images.length} 张</b></div>
      </div>
      ${hCitesHtml}
      ${rectifyHtml}
      ${orderHtml}
      ${signHtml}
      ${reviewHtml}
      <div id="detailAIBox" class="reai-box" hidden></div>
      <div class="detail-actions">${actions.join('')}</div>`;
    showSheet();

    $$('#sheetBody [data-zoom]').forEach(el => {
      el.onclick = () => openLightbox(el.dataset.zoom);
    });
    const dBasis = $('#dBasis');
    if (dBasis) dBasis.onclick = () => openRefSheet(h);
    const dPen = $('#dPenBtn');
    if (dPen) dPen.onclick = () => openRefSheet(h);   // 手机没有悬浮提示：点罚款徽标直接看罚则原文
    const dReAI = $('#dReAI');
    if (dReAI) dReAI.onclick = () => reanalyzeHazard(h, dReAI, $('#detailAIBox'));

    const afterChange = async msg => {
      closeSheet();
      await refreshMe().catch(() => {});
      await refreshHazards().catch(() => {});
      refreshInbox(); refreshSent();
      if (state.me && state.me.role === 'admin') refreshAdmin().catch(() => {});
      if (msg) toast(msg);
    };

    const fileBase = `隐患_${h.code}`;
    if (mine) {
      $('#dSave').onclick = () => saveFile(`/api/export.xlsx?ids=${h.id}&t=${encodeURIComponent(state.token)}`, fileBase + '.xlsx');
      $('#dShare').onclick = () => shareFile(`/api/export.xlsx?ids=${h.id}&t=${encodeURIComponent(state.token)}`, fileBase + '.xlsx', { ids: [h.id] });
      $('#dSend').onclick = () => openSend([h.id]);
      $('#dLink').onclick = () => openLinkSheet(h);
      $('#dEdit').onclick = () => openEditSheet(h);
      $('#dDel').onclick = async () => {
        if (!confirm('删掉这条记录？照片也会一起删，不能恢复。')) return;
        try { await api('/api/hazards/' + h.id, { method: 'DELETE' }); } catch (e) { toast(e.message); return; }
        await afterChange('已删除');
      };
    }
    const dDoc = $('#dDoc');
    if (dDoc) dDoc.onclick = () => openDoc(h);
    const dOrder = $('#dOrder');
    if (dOrder) dOrder.onclick = () => openOrderSheet(h);
    const dOrderOpen = $('#dOrderOpen');
    if (dOrderOpen) dOrderOpen.onclick = () => openOrderPage(h);
    initSignPad(h, signDefs, signs);
    const dRect = $('#dRectify');
    if (dRect) dRect.onclick = () => openRectifySheet(h);
    const dToggle = $('#dToggle');
    if (dToggle) dToggle.onclick = async () => {
      if (!confirm('把这条改回「待整改」？')) return;
      try { await api(`/api/hazards/${h.id}/status`, { method: 'POST', body: { status: 'open' } }); } catch (e) { toast(e.message); return; }
      await afterChange('已改回待整改');
    };
    const revApprove = $('#revApprove');
    if (revApprove) revApprove.onclick = async () => {
      const comment = ($('#revComment') && $('#revComment').value.trim()) || '';
      revApprove.disabled = true;
      try { await api(`/api/hazards/${h.id}/review`, { method: 'POST', body: { approve: true, comment } }); }
      catch (e) { toast(e.message); revApprove.disabled = false; return; }
      await afterChange('已批准销号');
    };
    const revReject = $('#revReject');
    if (revReject) revReject.onclick = async () => {
      const comment = ($('#revComment') && $('#revComment').value.trim()) || '';
      if (!comment) { toast('退回整改要写一句审核意见'); const el = $('#revComment'); if (el) el.focus(); return; }
      revReject.disabled = true;
      try { await api(`/api/hazards/${h.id}/review`, { method: 'POST', body: { approve: false, comment } }); }
      catch (e) { toast(e.message); revReject.disabled = false; return; }
      await afterChange('已退回整改');
    };
  }

  function openDoc(h) {
    const url = `/doc/${h.id}?t=${encodeURIComponent(state.token)}`;
    const w = window.open(url, '_blank');
    if (!w) location.href = url;
  }

  function openOrderPage(h) {
    const url = `/order/${h.id}?t=${encodeURIComponent(state.token)}`;
    const w = window.open(url, '_blank');
    if (!w) location.href = url;
  }

  /* ---------- 五定整改通知单（定责任人 / 定整改期限 / 定整改措施 / 定整改资金 / 定应急预案 / 定验收人） ---------- */
  function openOrderSheet(h) {
    const o = h.order || {};
    const pad = n => String(n).padStart(2, '0');
    const addDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
    const defDeadline = o.deadline || addDays(3);
    $('#sheetBody').innerHTML = `
      <h4>📋 五定整改通知单</h4>
      <p class="muted small" style="margin-bottom:10px">按「五定」要求填写：定责任人、定整改期限、定整改措施、定整改资金、定应急预案、定验收人。带 * 必填，生成后可直接打印或另存 PDF 发微信。</p>
      <label class="field"><span>定责任人 *</span><input id="ordOwner" class="input" maxlength="30" placeholder="谁负责改，如：张建国" value="${esc(o.owner || h.rectifyOwner || '')}"></label>
      <label class="field"><span>定整改期限 *</span><input id="ordDeadline" class="input" type="date" value="${esc(defDeadline)}"></label>
      <label class="field"><span>定整改措施 *</span><textarea id="ordMeasure" class="input area" rows="2" maxlength="300" placeholder="怎么改，如：立即移走通道内清洁车，恢复应急通道畅通">${esc(o.measure || h.advice || '')}</textarea></label>
      <label class="field"><span>定整改资金</span><input id="ordFund" class="input" maxlength="40" placeholder="约需多少钱，如：约 2000 元（材料+人工）" value="${esc(o.fund || '')}"></label>
      <label class="field"><span>定应急预案</span><input id="ordEmergency" class="input" maxlength="200" placeholder="整改期间的安全措施，如：临时设警示围挡并每日巡查" value="${esc(o.emergency || '')}"></label>
      <label class="field"><span>定验收人</span><input id="ordAcceptor" class="input" maxlength="30" placeholder="改完谁来验收，如：安全主管 王工" value="${esc(o.acceptor || '')}"></label>
      <div id="ordMsg" class="rect-msg" hidden></div>
      <div class="detail-actions" style="margin-top:10px">
        <button class="primary full" id="ordGo" type="button">${o.issuedAt ? '更新并打开通知单' : '生成五定整改通知单'}</button>
        ${o.issuedAt ? '<button class="ghost full" id="ordCancel" type="button" style="color:#c03a3a">撤销这张通知单</button>' : ''}
        <button class="ghost full" id="ordLater" type="button">取消</button>
      </div>`;
    showSheet();
    $('#ordLater').onclick = closeSheet;
    const btn = $('#ordGo'), msg = $('#ordMsg');
    btn.onclick = async () => {
      const body = {
        owner: $('#ordOwner').value.trim(),
        deadline: $('#ordDeadline').value,
        measure: $('#ordMeasure').value.trim(),
        fund: $('#ordFund').value.trim(),
        emergency: $('#ordEmergency').value.trim(),
        acceptor: $('#ordAcceptor').value.trim(),
      };
      if (!body.owner) { toast('请填写整改责任人（定责任人）'); $('#ordOwner').focus(); return; }
      if (!body.deadline) { toast('请选择整改期限（定时间）'); $('#ordDeadline').focus(); return; }
      if (!body.measure) { toast('请填写整改措施（定措施）'); $('#ordMeasure').focus(); return; }
      btn.disabled = true; btn.textContent = '生成中…';
      try {
        await api(`/api/hazards/${h.id}/order`, { method: 'PUT', body });
      } catch (e) {
        btn.disabled = false; btn.textContent = o.issuedAt ? '更新并打开通知单' : '生成五定整改通知单';
        msg.hidden = false; msg.textContent = e.message || '保存失败'; return;
      }
      await refreshHazards().catch(() => {});
      toast('五定整改通知单已生成');
      openOrderPage(h);
      openDetail(h.id);
    };
    const oc = $('#ordCancel');
    if (oc) oc.onclick = async () => {
      if (!confirm('撤销这张整改通知单？撤销后通知单页面将打不开，可随时重新生成。')) return;
      oc.disabled = true;
      try { await api(`/api/hazards/${h.id}/order`, { method: 'DELETE' }); } catch (e) { toast(e.message); oc.disabled = false; return; }
      await refreshHazards().catch(() => {});
      toast('已撤销整改通知单');
      openDetail(h.id);
    };
  }

  /* ---------- 详情里再次调用 AI 识别照片 ---------- */
  async function reanalyzeHazard(h, btn, box) {
    if (!box) return;
    btn.disabled = true;
    btn.textContent = 'AI 正在重新识别…';
    box.hidden = false;
    box.innerHTML = '<p class="muted small" style="margin:0">正在用智谱 + DeepSeek 重新看这些照片，一般 5～20 秒，请稍等…</p>';
    try {
      const d = await api(`/api/hazards/${h.id}/reanalyze`, { method: 'POST' });
      if (!d.ok) throw new Error(d.error || '识别失败');
      const r = d.data || {};
      const probs = Array.isArray(r.problems) ? r.problems : [];
      const engs = Array.isArray(r.engines) ? r.engines : [];
      const okNames = engs.filter(e => e.ok).map(e => e.engine === 'zhipu' ? '智谱' : e.engine === 'deepseek' ? 'DeepSeek' : e.engine);
      const engLabel = okNames.length > 1 ? '智谱 + DeepSeek 双模型' : (okNames.join(' + ') || r.model || 'AI');
      box.innerHTML = `
        <h4>AI 重新识别结果</h4>
        <div class="reai-model">${esc(engLabel)}${r.model ? ' · ' + esc(r.model) : ''}</div>
        <div class="reai-row"><span>隐患描述</span><b>${esc(r.desc || '—')}</b></div>
        <div class="reai-row"><span>类型 / 等级</span><b>${esc(r.type || '—')} · ${esc(r.level || '—')}</b></div>
        <div class="reai-row"><span>问题点</span><b>${probs.length ? probs.length + ' 处：' + esc(probs.map(p => p.name || p.label || p.title || p.text || '').filter(Boolean).join('；') || '已标注') : '未标出具体框选'}</b></div>
        <div class="reai-row"><span>整改建议</span><b>${esc(r.advice || '—')}</b></div>
        <div class="reai-row"><span>判定依据</span><b>${esc(r.basis || '—')}</b></div>
        <p class="muted small" style="margin:7px 0 0">这是重新识别的参考结果，不会改动原记录；点照片可放大对照。</p>`;
      btn.disabled = false;
      btn.textContent = '再识别一次';
    } catch (e) {
      box.innerHTML = `<div class="reai-err">识别失败：${esc(e.message || '请稍后再试')}</div>`;
      btn.disabled = false;
      btn.textContent = 'AI 再次识别这些照片';
    }
  }

  /* ---------- 判定依据条文 ---------- */
  function openRefSheet(h) {
    const refs = h.refs || [];
    const basis = h.basis || '';
    $('#sheetBody').innerHTML = `
      <h4>判定依据</h4>
      <p class="muted small" style="margin-bottom:10px">${basis ? '记录里写的依据：' + esc(basis) : '这条记录没有填写依据，下面是可按隐患类型参考的条文'}</p>
      ${refs.length ? refs.map((r, i) => `
        <div class="ref-card">
          <b>${esc(r.title)}</b>
          <i>${esc(r.code)}${r.clause ? ' · ' + esc(r.clause) : ''}</i>
          <p>${esc(r.text).replace(/\n/g, '<br>')}</p>
          ${(r.articles && r.articles.length) ? `<div class="ref-art-links">${r.articles.map(a => `<a class="ref-art-link" href="/law/${esc(r.id)}?art=${encodeURIComponent(a.no)}&t=${encodeURIComponent(state.token)}" target="_blank" rel="noopener">${esc(a.no)} · 直达原文 ›</a>`).join('')}</div>` : ''}
          ${r.penalty ? `<div class="ref-penalty"><b>⚠ 罚款项</b><span>${esc(r.penalty).replace(/\n/g, '<br>')}</span></div>` : ''}
          <a class="ref-link" href="${r.url}" target="_blank" rel="noopener">打开官方原文（${esc(r.site)}）↗</a>
          <button type="button" class="ref-copy" data-copy-ref="${i}">📋 复制条文</button>
        </div>`).join('') : `
        <div class="ref-card"><p>“${esc(basis || '未填写')}”暂未收录到条文摘录，可以点下面的官方标准库检索原文。</p></div>`}
      <a class="ref-link ghost-link" href="https://openstd.samr.gov.cn/bzgk/std/std_list?p.p1=0&p.p90=circulation_date&p.p91=desc&p.p2=${encodeURIComponent(basis || h.type || '')}" target="_blank" rel="noopener">在国家标准全文公开系统检索「${esc(basis || h.type || '')}」↗</a>
      <p class="muted small" style="margin-top:10px">依据由 AI 初步匹配，仅供参考；条文以官方原文为准。</p>
      ${refs.length ? `<button type="button" class="ghost full ref-copy-all" id="refCopyAll">📋 复制全部条文（${refs.length} 条）</button>` : ''}
      <div class="detail-actions"><button class="ghost full" id="refClose" type="button">关闭</button></div>`;
    showSheet();
    $('#refClose').onclick = closeSheet;
    if (refs.length) {
      $$('#sheetBody [data-copy-ref]').forEach(btn => {
        btn.onclick = () => copyRefText(refPlainText(refs[Number(btn.dataset.copyRef)] || {}), btn, '已复制这条条文');
      });
      const allBtn = $('#refCopyAll');
      if (allBtn) allBtn.onclick = () => copyRefText((basis ? '判定依据：' + basis + '\n\n' : '') + refs.map(refPlainText).join('\n\n'), allBtn, '已复制全部 ' + refs.length + ' 条条文');
    }
  }

  /* ---------- 提交整改（整改完成 → AI 复核 → 管理员审核 / 还需几天 → 整改中） ---------- */
  function openRectifySheet(h) {
    const picked = [];
    let mode = (h.rectify && h.rectify.mode === 'progress' && h.status !== 'reviewing') ? 'progress' : 'done';
    $('#sheetBody').innerHTML = `
      <h4>提交整改</h4>
      <div class="seg" id="rectMode">
        <button class="seg-btn active" data-rmode="done" type="button">整改完成</button>
        <button class="seg-btn" data-rmode="progress" type="button">还需几天</button>
      </div>
      <div id="rectDaysBox" class="rect-days" hidden>
        还要 <input id="rectDays" class="input" type="number" min="1" max="60" value="3" inputmode="numeric"> 天完成
      </div>
      <p class="muted small" id="rectTip"></p>
      <input id="rectCamInput" type="file" accept="image/*" capture="environment" hidden>
      <input id="rectAlbumInput" type="file" accept="image/*" multiple hidden>
      <div class="rect-btns">
        <button class="primary" id="rectCamBtn" type="button">📷 拍照留证</button>
        <button class="ghost" id="rectAlbumBtn" type="button">🖼 从相册选</button>
      </div>
      <div id="rectShots" class="shot-list" style="margin-top:10px"></div>
      <textarea id="rectNote" class="input area" rows="2" maxlength="200" placeholder="整改说明（选填），比如：已把通道杂物清走并贴了警示牌" style="margin-top:10px"></textarea>
      <div id="rectMsg" class="rect-msg" hidden></div>
      <div class="detail-actions" style="margin-top:10px">
        <button class="primary full" id="rectGo" type="button">提交</button>
        <button class="ghost full" id="rectLater" type="button">取消</button>
      </div>`;
    showSheet();
    const render = () => {
      $('#rectShots').innerHTML = picked.map((s, i) => `
        <div class="shot-item"><img src="${s}" alt="整改后照片${i + 1}"><button type="button" data-rdel="${i}">×</button></div>`).join('');
      const go = $('#rectGo');
      if (go) go.disabled = mode === 'done' && !picked.length;
      $$('#rectShots [data-rdel]').forEach(b => b.onclick = () => { picked.splice(Number(b.dataset.rdel), 1); render(); });
    };
    const syncMode = () => {
      $$('#rectMode .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.rmode === mode));
      $('#rectDaysBox').hidden = mode !== 'progress';
      $('#rectTip').textContent = mode === 'done'
        ? '整改完成：最多 3 张整改后照片 + 整改说明 → AI 对比整改前后照片复核 → 管理员人工审核 → 确认销号。'
        : '还没改完：填一下还需要几天（可写说明、可不传照片），状态仍是「待整改」。';
      const go = $('#rectGo');
      if (go) go.textContent = mode === 'done' ? '提交整改（AI 复核）' : '提交「还需几天」';
      render();
    };
    $$('#rectMode .seg-btn').forEach(b => b.onclick = () => { mode = b.dataset.rmode; syncMode(); });
    syncMode();
    const add = async files => {
      for (const f of Array.from(files || [])) {
        if (picked.length >= 3) { toast('整改照片最多 3 张'); break; }
        if (!/^image\//.test(f.type)) continue;
        if (f.size > 30 * 1024 * 1024) { toast('单张照片不能超过 30MB'); continue; }
        try { picked.push(await fileToDataURL(f)); } catch { /* 忽略 */ }
      }
      render();
    };
    $('#rectCamBtn').onclick = () => $('#rectCamInput').click();
    $('#rectAlbumBtn').onclick = () => $('#rectAlbumInput').click();
    $('#rectCamInput').onchange = e => { add(e.target.files); e.target.value = ''; };
    $('#rectAlbumInput').onchange = e => { add(e.target.files); e.target.value = ''; };
    $('#rectLater').onclick = closeSheet;
    $('#rectGo').onclick = async () => {
      const btn = $('#rectGo'), msg = $('#rectMsg');
      if (mode === 'done' && !picked.length) { toast('整改完成至少拍一张整改后的照片'); return; }
      btn.disabled = true;
      msg.hidden = true;
      const body = { mode, note: $('#rectNote').value.trim() };
      try {
        if (mode === 'progress') {
          body.days = Number($('#rectDays').value) || 0;
          if (!body.days) { toast('填一下还需要几天（1~60）'); btn.disabled = false; return; }
          btn.textContent = '提交中…';
          const d = await api(`/api/hazards/${h.id}/rectify`, { method: 'POST', body });
          closeSheet();
          await refreshMe().catch(() => {}); await refreshHazards().catch(() => {});
          refreshInbox(); refreshSent();
          toast(`已记录：还需 ${d.rectify.days} 天`);
          openDetail(h.id);
          return;
        }
        btn.textContent = 'AI 正在对比整改前后…一般 5～15 秒';
        const aiImages = [];
        for (const s of picked) aiImages.push(await makeAiCopy(s));
        let beforeAi = '';
        if (h.images.length) {
          try { beforeAi = await imgToAiDataUrl(imgUrl(h.id, h.images[0].idx)); } catch { /* 服务端会用自己的小图 */ }
        }
        body.images = picked; body.aiImages = aiImages; body.beforeAi = beforeAi;
        const d = await api(`/api/hazards/${h.id}/rectify`, { method: 'POST', body });
        const rc = d.rectify || {};
        closeSheet();
        await refreshMe().catch(() => {}); await refreshHazards().catch(() => {});
        refreshInbox(); refreshSent();
        const vt = rc.verdict === 'done' ? 'AI 复核通过' : rc.verdict === 'partial' ? 'AI 认为部分整改' : rc.verdict === 'no' ? 'AI 认为未整改' : 'AI 复核待确认';
        toast(`已提交，${vt}；等待管理员审核`);
        openDetail(h.id);
      } catch (e) {
        msg.hidden = false;
        msg.textContent = '提交失败：' + e.message;
        btn.disabled = false;
        btn.textContent = mode === 'done' ? '提交整改（AI 复核）' : '提交「还需几天」';
      }
    };
  }

  /* ---------- 编辑隐患（本人 / 管理员） ---------- */
  function openEditSheet(h) {
    const types = ['电气', '消防', '机械', '高处作业', '受限空间', '化学品', '劳保用品', '标识缺失', '其他'];
    $('#sheetBody').innerHTML = `
      <h4>编辑隐患</h4>
      <label class="field"><span>地点 / 部位</span><input id="edLoc" class="input" maxlength="60" value="${esc(h.location || '')}"></label>
      <label class="field"><span>隐患描述</span><textarea id="edDesc" class="input area" rows="4" maxlength="600">${esc(h.desc || '')}</textarea></label>
      <div class="row-2">
        <label class="field"><span>隐患类型</span><select id="edType" class="input">${types.map(t => `<option${t === h.type ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
        <label class="field"><span>风险等级</span><select id="edLevel" class="input">${['一般', '较大', '重大'].map(l => `<option${l === h.level ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>
      <label class="field"><span>整改建议</span><textarea id="edAdvice" class="input area" rows="2" maxlength="400">${esc(h.advice || '')}</textarea></label>
      <label class="field"><span>判定依据</span><input id="edBasis" class="input" maxlength="200" value="${esc(h.basis || '')}"></label>
      <div class="row-2">
        <label class="field"><span>整改责任人</span><input id="edOwner" class="input" maxlength="30" value="${esc(h.rectifyOwner || '')}" placeholder="如：王班长"></label>
        <label class="field"><span>被检查单位</span><input id="edUnit" class="input" maxlength="60" value="${esc(h.unit || '')}" placeholder="如：XX化工"></label>
      </div>
      <label class="field"><span>执法人员（检查人）</span><input id="edInspector" class="input" maxlength="30" value="${esc(h.inspector || h.reporterName || '')}"></label>
      <label class="field"><span>疑似违规（人工确认）</span><select id="edViolation" class="input">
        <option value=""${!h.violation || !h.violation.verdict ? ' selected' : ''}>待确认</option>
        <option value="confirmed"${h.violation && h.violation.verdict === 'confirmed' ? ' selected' : ''}>确认违规</option>
        <option value="cleared"${h.violation && h.violation.verdict === 'cleared' ? ' selected' : ''}>不构成违规</option>
      </select></label>
      <p id="edErr" class="err" hidden></p>
      <div class="detail-actions">
        <button class="primary full" id="edSave" type="button">保存修改</button>
        <button class="ghost full" id="edCancel" type="button">取消</button>
      </div>`;
    showSheet();
    $('#edCancel').onclick = () => openDetail(h.id);
    $('#edSave').onclick = async () => {
      const err = $('#edErr'), btn = $('#edSave');
      err.hidden = true;
      const body = {
        location: $('#edLoc').value.trim(), desc: $('#edDesc').value.trim(), type: $('#edType').value,
        level: $('#edLevel').value, advice: $('#edAdvice').value.trim(), basis: $('#edBasis').value.trim(),
        rectifyOwner: $('#edOwner').value.trim(), unit: $('#edUnit').value.trim(), inspector: $('#edInspector').value.trim(),
        refIds: h.refIds || [], suspectVerdict: $('#edViolation') ? $('#edViolation').value : '',
      };
      if (!body.desc) { err.textContent = '隐患描述不能空'; err.hidden = false; return; }
      btn.disabled = true; btn.textContent = '保存中…';
      try {
        await api('/api/hazards/' + h.id, { method: 'PUT', body });
        toast('已保存修改');
        await refreshMe().catch(() => {});
        await refreshHazards().catch(() => {});
        if (state.me && state.me.role === 'admin') refreshAdmin().catch(() => {});
        openDetail(h.id);
      } catch (e) {
        err.textContent = e.message; err.hidden = false;
        btn.disabled = false; btn.textContent = '保存修改';
      }
    };
  }

  /* ---------- 生成网页分享链接（仅查看 / 可整改） ---------- */
  function openLinkSheet(h) {
    let perm = 'view';
    let made = '';
    $('#sheetBody').innerHTML = `
      <h4>分享网页链接</h4>
      <p class="muted small" style="margin:0 0 8px">对方不用登录、不用装 App，微信里点开就能看到这条隐患（含照片和法条）。隐患描述只读，只能改整改部分。</p>
      <div class="seg" id="linkPerm">
        <button class="seg-btn active" data-perm="view" type="button">仅查看</button>
        <button class="seg-btn" data-perm="rectify" type="button">可整改</button>
      </div>
      <p class="muted small" id="linkPermTip" style="margin:8px 0 10px">仅查看：对方只能看隐患详情和照片。</p>
      <button class="primary full" id="linkMake" type="button">生成分享链接（30 天有效）</button>
      <div id="linkOut" hidden>
        <div class="xl-link-row" style="margin-top:10px">
          <input id="linkUrl" class="input" readonly>
          <button class="ghost" id="linkCopy" type="button">复制</button>
        </div>
        <div class="row-2" style="margin-top:8px">
          <a class="ghost btn-link" id="linkOpen" target="_blank" rel="noopener">打开看效果</a>
          <button class="ghost" id="linkAgain" type="button">换权限重新生成</button>
        </div>
        <p class="muted small" style="margin-top:8px">复制链接发到微信 / QQ，对方点开就是隐患详情页；30 天内有效。</p>
      </div>
      <div class="detail-actions" style="margin-top:10px"><button class="ghost full" id="linkClose" type="button">关闭</button></div>`;
    showSheet();
    const tips = { view: '仅查看：对方只能看隐患详情和照片，不能提交整改。', rectify: '可整改：对方可以填写整改说明、拍整改照片提交，走 AI 复核 + 管理员审核。' };
    $$('#linkPerm .seg-btn').forEach(b => b.onclick = () => {
      perm = b.dataset.perm;
      $$('#linkPerm .seg-btn').forEach(x => x.classList.toggle('active', x === b));
      $('#linkPermTip').textContent = tips[perm];
    });
    $('#linkClose').onclick = closeSheet;
    $('#linkMake').onclick = async () => {
      const btn = $('#linkMake');
      btn.disabled = true; btn.textContent = '生成中…';
      try {
        const d = await api(`/api/hazards/${h.id}/link`, { method: 'POST', body: { perm } });
        made = location.origin + d.url;
        $('#linkUrl').value = made;
        $('#linkOpen').href = made;
        $('#linkOut').hidden = false;
        btn.hidden = true;
        toast('链接已生成，复制发给对方即可');
      } catch (e) { toast(e.message); btn.disabled = false; btn.textContent = '生成分享链接（30 天有效）'; }
    };
    $('#linkUrl').onclick = () => $('#linkUrl').select();
    $('#linkCopy').onclick = async () => {
      const ok = await copyText(made || '');
      toast(ok ? '链接已复制，去微信 / QQ 粘贴发送' : '复制失败，请长按输入框手动复制');
    };
    $('#linkAgain').onclick = () => {
      $('#linkOut').hidden = true;
      $('#linkMake').hidden = false;
      $('#linkMake').disabled = false;
      $('#linkMake').textContent = '生成分享链接（30 天有效）';
    };
  }

  /* ---------- 图片放大查看（支持双指 / 滚轮 / 按钮缩放、拖动） ---------- */
  const lb = { scale: 1, x: 0, y: 0, pointers: new Map(), pinchDist: 0, pinchScale: 1, moved: 0, lastTap: 0 };
  function lbApply() {
    const img = $('#lbImg');
    img.style.transform = `translate(${lb.x}px, ${lb.y}px) scale(${lb.scale})`;
    $('#lbPct').textContent = Math.round(lb.scale * 100) + '%';
  }
  function lbClamp() {
    if (lb.scale <= 1) { lb.x = 0; lb.y = 0; return; }
    const st = $('#lbStage').getBoundingClientRect();
    const maxX = (st.width * (lb.scale - 1)) / 2;
    const maxY = (st.height * (lb.scale - 1)) / 2;
    lb.x = Math.max(-maxX, Math.min(maxX, lb.x));
    lb.y = Math.max(-maxY, Math.min(maxY, lb.y));
  }
  function lbZoom(factor) {
    const ns = Math.max(1, Math.min(6, lb.scale * factor));
    lb.scale = ns;
    lbClamp(); lbApply();
  }
  function openLightbox(url) {
    lb.scale = 1; lb.x = 0; lb.y = 0; lb.pointers.clear(); lb.moved = 0;
    $('#lbImg').src = url;
    $('#lightbox').hidden = false;
    document.body.style.overflow = 'hidden';
    lbApply();
  }
  function closeLightbox() {
    lb.pointers.clear();
    $('#lightbox').hidden = true;
    document.body.style.overflow = '';
  }
  function bindLightbox() {
    const stage = $('#lbStage');
    stage.addEventListener('pointerdown', e => {
      lb.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      lb.moved = 0;
      try { stage.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
      if (lb.pointers.size === 2) {
        const [a, b] = Array.from(lb.pointers.values());
        lb.pinchDist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        lb.pinchScale = lb.scale;
      }
      e.preventDefault();
    });
    stage.addEventListener('pointermove', e => {
      const p = lb.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      lb.moved += Math.abs(dx) + Math.abs(dy);
      if (lb.pointers.size === 1 && lb.scale > 1) {
        lb.x += dx; lb.y += dy;
        lbClamp(); lbApply();
      } else if (lb.pointers.size === 2) {
        const [a, b] = Array.from(lb.pointers.values());
        const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        lb.scale = Math.max(1, Math.min(6, lb.pinchScale * dist / lb.pinchDist));
        lbClamp(); lbApply();
      }
    });
    const up = e => {
      if (!lb.pointers.has(e.pointerId)) return;
      lb.pointers.delete(e.pointerId);
      if (lb.pointers.size === 0 && lb.moved < 8) {
        const now = Date.now();
        if (now - lb.lastTap < 320) {
          lb.scale = lb.scale > 1.1 ? 1 : 2.5;
          lb.x = 0; lb.y = 0; lbApply();
          lb.lastTap = 0;
        } else lb.lastTap = now;
      }
    };
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
    stage.addEventListener('wheel', e => {
      e.preventDefault();
      lbZoom(e.deltaY < 0 ? 1.15 : 0.87);
    }, { passive: false });
    $('#lbIn').onclick = () => lbZoom(1.35);
    $('#lbOut').onclick = () => lbZoom(0.74);
    $('#lbClose').onclick = closeLightbox;
  }

  /* ---------- 文件：保存 / 分享 ---------- */
  async function fetchBlob(url) {
    const r = await fetch(url, { headers: { Authorization: 'Bearer ' + state.token } });
    if (!r.ok) throw new Error('文件生成失败');
    return r.blob();
  }

  function downloadBlob(blob, filename) {
    const a = document.createElement('a');
    const u = URL.createObjectURL(blob);
    a.href = u; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 4000);
  }

  async function saveFile(url, filename) {
    try {
      toast('正在生成表格…', 1200);
      const blob = await fetchBlob(url);
      downloadBlob(blob, filename);
      toast('已保存，去「下载」里找一下');
    } catch (e) { toast(e.message); }
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch { /* 用下面的兼容方式 */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.focus(); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch { return false; }
  }

  async function shareFile(url, filename, opts = {}) {
    let blob;
    try {
      toast('正在准备 Excel 文件…', 1400);
      blob = await fetchBlob(url);
    } catch (e) {
      toast('文件准备失败：' + (e.message || '请稍后再试'));
      return;
    }
    let link = opts.fixedLink || '';
    if (!link) {
      try {
        const d = await api('/api/export/share', { method: 'POST', body: { ids: Array.isArray(opts.ids) ? opts.ids : [] } });
        link = location.origin + d.url;
      } catch {
        link = location.origin + url;   // 兜底：带当前登录令牌的完整地址
      }
    }
    const file = new File([blob], filename, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    let canSystemShare = false;
    try { canSystemShare = !!(navigator.canShare && navigator.canShare({ files: [file] })); } catch { canSystemShare = false; }
    const sizeKb = Math.max(1, Math.round(blob.size / 1024));
    $('#sheetBody').innerHTML = `
      <h4>保存 / 分享 Excel</h4>
      <p class="muted small" style="margin:0 0 10px">文件：${esc(filename)}（${sizeKb} KB）</p>
      <div class="share-excel-box">
        <button class="primary full" id="xlDownload" type="button">保存 Excel 到本机</button>
        ${canSystemShare ? `<button class="ghost full" id="xlSystem" type="button">用系统分享发给微信 / QQ</button>` : ''}
        <div class="xl-link-row">
          <input id="xlLink" class="input" readonly value="${esc(link)}">
          <button class="ghost" id="xlCopy" type="button">复制链接</button>
        </div>
        <p class="muted small">方式一：保存文件后，打开微信 / QQ 选这个文件发送。<br>方式二：复制链接粘贴到微信 / QQ，对方点开就能下载 Excel（链接 7 天内有效）。</p>
      </div>
      <div class="detail-actions" style="margin-top:10px"><button class="ghost full" id="xlClose" type="button">关闭</button></div>`;
    showSheet();
    $('#xlDownload').onclick = () => {
      downloadBlob(blob, filename);
      toast('已保存到「下载」文件夹，去微信 / QQ 选文件发送');
    };
    if ($('#xlSystem')) {
      $('#xlSystem').onclick = async () => {
        try {
          await navigator.share({ files: [file], title: filename, text: '安巡智检 · 隐患上报表' });
          closeSheet();
        } catch (e) {
          if (e && e.name !== 'AbortError') toast('系统分享没成功，请用保存文件或复制链接');
        }
      };
    }
    $('#xlLink').onclick = () => $('#xlLink').select();
    $('#xlCopy').onclick = async () => {
      const ok = await copyText(link);
      toast(ok ? '链接已复制，去微信 / QQ 粘贴发送' : '复制失败，请长按输入框手动复制');
    };
    $('#xlClose').onclick = closeSheet;
  }

  /* ---------- 站内发送（仅限已互相同意的同事） ---------- */
  function openPickHazards() {
    if (!state.hazards.length) return toast('还没有记录可以发');
    const rows = state.hazards.map(h => `
      <label class="pick-item">
        <input type="checkbox" class="pick-check" value="${h.id}">
        <div class="pick-main">
          <b>${esc(h.location || h.type || '未填地点')} · <i class="pill ${lvClass(h.level)}" style="display:inline;padding:1px 6px">${h.level}</i></b>
          <i>${esc(h.desc || '—')}</i>
          <i>${h.code} · ${fmt(h.createdAt)} · ${(h.images || []).length} 张照片</i>
        </div>
      </label>`).join('');
    $('#sheetBody').innerHTML = `
      <h4>选择要发送的记录</h4>
      <p class="muted small" style="margin:0 0 10px">勾选要发给同事的记录，可多选；下一步再选同事。</p>
      <div class="pick-list">${rows}</div>
      <div class="pick-actions">
        <button class="ghost" id="pickAll" type="button">全选</button>
        <button class="primary" id="pickNext" type="button" disabled>下一步：选择同事</button>
      </div>
      <div class="detail-actions" style="margin-top:9px"><button class="ghost full" id="pickCancel" type="button">取消</button></div>`;
    showSheet();
    const getBoxes = () => $$('#sheetBody .pick-check');
    const sync = () => {
      const all = getBoxes();
      const n = all.filter(b => b.checked).length;
      const next = $('#pickNext');
      next.disabled = !n;
      next.textContent = n ? `下一步选同事（${n}）` : '下一步：选择同事';
      $('#pickAll').textContent = n === all.length && n > 0 ? '取消全选' : '全选';
    };
    $('#pickAll').onclick = () => {
      const all = getBoxes();
      const want = all.some(b => !b.checked);
      all.forEach(b => { b.checked = want; });
      sync();
    };
    getBoxes().forEach(b => { b.onchange = sync; });
    $('#pickNext').onclick = () => {
      const ids = getBoxes().filter(b => b.checked).map(b => b.value);
      if (!ids.length) return;
      openSend(ids);
    };
    $('#pickCancel').onclick = closeSheet;
  }

  async function openSend(hazardIds) {
    const ids = hazardIds || [];
    state.sendIds = null;
    try {
      await refreshColleagues();
    } catch (e) { toast(e.message); return; }
    state.sendIds = ids;
    renderSendSheet();
    showSheet();
  }

  function renderSendSheet() {
    const hazardIds = state.sendIds || [];
    if (!hazardIds.length) { closeSheet(); toast('还没有记录可以发'); return; }
    const cs = state.colleagues;
    if (!cs.list.length) {
      $('#sheetBody').innerHTML = `
        <h4>还不能发送：你还没有同事</h4>
        <p class="muted small" style="margin-bottom:12px">先到「我的 → 添加同事」里互相添加，对方同意后才能发送隐患记录。</p>
        <div class="detail-actions">
          <button class="ghost full" data-goto-colleagues type="button">去添加同事</button>
        </div>`;
      return;
    }
    const list = cs.list.map(u => `
      <div class="send-user" data-uid="${esc(u.id)}">
        <span class="avatar">${esc((u.nickname || '?').slice(0, 1))}</span>
        <div class="u-main">
          <b>${esc(u.nickname)}</b>
          <i>${roleText(u.role, u.sector)} · 同事ID ${esc(u.publicId || '—')} · 已上报 ${u.hazardCount || 0} 条</i>
        </div>
        <span class="pill lv1">选他</span>
      </div>`).join('');
    $('#sheetBody').innerHTML = `
      <h4>发送给同事（${hazardIds.length} 条记录）</h4>
      <p class="muted small" style="margin-bottom:12px">只显示已经互相添加的同事。对方会在「收件箱」收到这些记录和照片；发送后可在「记录 → 我发出的」看对方有没有查看、有没有整改。</p>
      ${list}
      <details class="col-manage">
        <summary>添加 / 管理同事</summary>
        <div class="send-colleague-box col-panel"></div>
      </details>
      <textarea id="shareNote" class="input area" rows="2" maxlength="120"
        placeholder="附一句话，比如：王主管，三号车间这几处今天要处理" style="margin:10px 0"></textarea>
      <div class="detail-actions">
        <button class="primary full" id="sendGo" type="button" disabled>发送</button>
      </div>`;
    renderColleaguePanel($('#sheetBody .send-colleague-box'));
    let picked = '';
    $$('#sheetBody .send-user').forEach(el => {
      el.onclick = () => {
        picked = el.dataset.uid;
        $$('#sheetBody .send-user').forEach(x => x.classList.toggle('on', x === el));
        $('#sendGo').disabled = false;
      };
    });
    $('#sendGo').onclick = async () => {
      if (!picked) return;
      $('#sendGo').disabled = true;
      try {
        await api('/api/share', {
          method: 'POST',
          body: { toUserId: picked, hazardIds, note: ($('#shareNote') && $('#shareNote').value.trim()) || '' },
        });
        closeSheet();
        await refreshMe();
        await refreshSent();
        setRecScope('sent');
        toast('已发出，可在「我发出的」看对方查看状态');
      } catch (e) {
        toast('发送失败：' + e.message);
        $('#sendGo').disabled = false;
      }
    };
  }

  /* ---------- 收件箱 ---------- */
  async function refreshInbox() {
    const d = await api('/api/inbox');
    state.inbox = d.shares;
    renderInbox();
    if (state.stats) $('#tabDot').hidden = !state.stats.unread;
  }

  function renderInbox() {
    const list = $('#inboxList');
    $('#inboxCount').textContent = state.inbox.length;
    if (!state.inbox.length) {
      list.innerHTML = '';
      $('#inboxEmpty').hidden = false;
      return;
    }
    $('#inboxEmpty').hidden = true;
    list.innerHTML = state.inbox.map(s => `
      <article class="share-card">
        <div class="share-top">
          <span class="avatar" style="background:#eef4f2;color:#0e5c4a;border:none">${esc(s.fromName.slice(0, 1))}</span>
          <b>${esc(s.fromName)} 发来 ${s.count} 条隐患</b>
          ${s.readAt ? '' : '<i class="pill lv3">新</i>'}
        </div>
        <div class="rec-meta"><span>${fmt(s.createdAt)}</span><span>点击查看后对方会看到「已查看」</span></div>
        ${s.note ? `<div class="share-note">${esc(s.note)}</div>` : ''}
        <div class="share-actions">
          <button class="ghost" data-view-share="${s.id}" type="button">查看内容</button>
          <button class="primary" data-dl-share="${s.id}" type="button">下载 / 转发</button>
        </div>
        <button class="link-btn share-del" data-del-share="${s.id}" type="button">删除这条</button>
      </article>`).join('');

    list.querySelectorAll('[data-view-share]').forEach(b => {
      b.onclick = () => openShareView(b.dataset.viewShare);
    });
    list.querySelectorAll('[data-dl-share]').forEach(b => {
      b.onclick = () => {
        const s = state.inbox.find(x => x.id === b.dataset.dlShare);
        const shareUrl = `/api/share/${s.id}/download?t=${encodeURIComponent(state.token)}`;
        shareFile(shareUrl, `隐患上报表_${s.fromName}.xlsx`, { fixedLink: location.origin + shareUrl });
      };
    });
    list.querySelectorAll('[data-del-share]').forEach(b => {
      b.onclick = async () => {
        const id = b.dataset.delShare;
        if (!confirm('删除这条同事发来的隐患记录？删除后你的收件箱不再显示，对方那边不受影响。')) return;
        b.disabled = true;
        try {
          await api('/api/inbox/' + id, { method: 'DELETE' });
          await refreshInbox();
          await refreshMe();
          toast('已删除');
        } catch (e) {
          toast('删除失败：' + (e.message || '请稍后再试'));
          b.disabled = false;
        }
      };
    });
  }

  async function openShareView(id) {
    const s = state.inbox.find(x => x.id === id);
    if (!s) return;
    try { await api(`/api/share/${s.id}/read`, { method: 'POST' }); } catch { /* 忽略 */ }
    const items = s.hazards.map(h => `
      <div class="share-hz">
        <div class="detail-title" style="margin-bottom:6px">
          <h3 style="font-size:14.5px">${esc(h.location || h.type)}</h3>
          <i class="pill ${lvClass(h.level)}">${h.level}</i>
          ${stPill(h)}
        </div>
        <p class="small" style="color:#4c5f58;margin-bottom:8px">${esc(h.desc)}</p>
        <div class="detail-hero" style="margin-bottom:8px">
          ${h.images.map(im => `<img src="${imgUrl(h.id, im.idx)}" data-zoom="${imgUrl(h.id, im.idx)}" alt="" style="height:120px">`).join('')}
        </div>
        <button class="ghost small" data-open-hz="${h.id}" type="button">打开记录 · 看大图 / 上传整改证据 ›</button>
      </div>`).join('');
    $('#sheetBody').innerHTML = `
      <h4>${esc(s.fromName)} 的上报 · ${s.count} 条</h4>
      <p class="muted small" style="margin-bottom:12px">${fmt(s.createdAt)}${s.note ? ' · ' + esc(s.note) : ''}</p>
      ${items}
      <div class="detail-actions">
        <button class="primary full" id="svDl" type="button">下载这份 Excel</button>
      </div>`;
    showSheet();
    $$('#sheetBody [data-zoom]').forEach(el => el.onclick = () => openLightbox(el.dataset.zoom));
    $$('#sheetBody [data-open-hz]').forEach(el => el.onclick = () => openDetail(el.dataset.openHz));
    $('#svDl').onclick = () => {
      const shareUrl = `/api/share/${s.id}/download?t=${encodeURIComponent(state.token)}`;
      shareFile(shareUrl, `隐患上报表_${s.fromName}.xlsx`, { fixedLink: location.origin + shareUrl });
    };
    await refreshMe();
    await refreshInbox();
  }

  /* ---------- 意见箱 ---------- */
  function renderMyFeedback(list) {
    const box = $('#myFbBox');
    if (!box) return;
    $('#myFbCount').textContent = list.length;
    box.hidden = list.length === 0;
    $('#myFbList').innerHTML = list.map(f => `
      <div class="fb-item">
        <div class="fb-meta">
          <span class="pill lv1">${esc(f.category || '其他')}</span>
          <span>${fmt(f.createdAt)}</span>
          ${f.handledAt ? '<span class="pill done">已处理</span>' : '<span class="pill open">待处理</span>'}
        </div>
        <p class="fb-text">${esc(f.text)}</p>
        ${f.aiReply ? `<div class="fb-reply"><b>AI 回复</b>${esc(f.aiReply)}</div>` : ''}
      </div>`).join('');
  }

  async function refreshMyFeedback() {
    try {
      const d = await api('/api/feedback/mine');
      renderMyFeedback(d.feedback || []);
    } catch { /* 忽略 */ }
  }

  async function submitFeedback() {
    const text = $('#fbInput').value.trim();
    if (text.length < 2) { toast('先写两句再提交'); $('#fbInput').focus(); return; }
    const btn = $('#fbSend'), res = $('#fbResult');
    btn.disabled = true; btn.textContent = '提交中…'; res.hidden = true;
    try {
      const d = await api('/api/feedback', { method: 'POST', body: { category: state.fbCat, text } });
      $('#fbInput').value = '';
      res.hidden = false;
      res.innerHTML = d.feedback.aiReply
        ? `<b>AI 回复</b>${esc(d.feedback.aiReply)}<span class="fb-note">这条意见也已送到创始人后台，他会在后台看到。</span>`
        : `<b>已收到</b>已送到创始人后台，他看到后会处理。`;
      toast('已提交，谢谢你的意见');
      refreshMyFeedback();
    } catch (e) {
      toast('提交失败：' + e.message);
    } finally {
      btn.disabled = false; btn.textContent = '提交';
    }
  }

  /* ---------- 管理后台（创始人） ---------- */
  async function refreshAdmin() {
    if (!state.me || state.me.role !== 'admin') return;
    const [ov, fb, us, hz, pr, rf] = await Promise.all([
      api('/api/admin/overview'), api('/api/admin/feedback'),
      api('/api/admin/users'), api('/api/admin/hazards'),
      api('/api/admin/password-requests'), api('/api/refs').catch(() => ({ refs: [] })),
    ]);
    $('#adUsers').textContent = ov.activeUsers;
    $('#adHazards').textContent = ov.hazards;
    $('#adImages').textContent = ov.images;
    $('#adUnread').textContent = ov.unreadFeedback;
    state.refsLib = rf.refs || [];
    state.admHazards = hz.hazards || [];
    renderAdminPasswordRequests(pr.requests || []);
    renderAdminFeedback(fb.feedback || []);
    renderAdminUsers(us.users || []);
    renderAdminHazards(state.admHazards);
    renderAdminDashboard();
    renderAdminReviews();
    const dash = $('#admDash');
    if (dash && !dash._bound) {
      dash._bound = true;
      dash.onclick = e => {
        const card = e.target.closest('[data-dash]');
        if (card) openDashList(card.dataset.dash);
      };
    }
  }

  function renderAdminDashboard() {
    const list = state.admHazards || [];
    const now = new Date();
    const month = list.filter(h => {
      const d = new Date(h.createdAt);
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    }).length;
    setTxt('#dMonth', month);
    setTxt('#dOpen', list.filter(h => h.status === 'open').length);
    setTxt('#dReviewing', list.filter(h => h.status === 'reviewing').length);
    setTxt('#dDone', list.filter(h => h.status === 'done').length);
    setTxt('#dMajor', list.filter(h => h.level === '重大').length);
    setTxt('#dLaws', state.refsLib.length);
    const overdue = list.filter(h => isOverdue(h)).length;
    const odEl = $('#dOverdue');
    if (odEl) { odEl.textContent = overdue ? `逾期 ${overdue}` : ''; odEl.hidden = !overdue; }
    // v33：隐患库——全司累计的隐患照片张数与类别数（AI 识别时会从隐患库调取同类历史照片作比对参考）
    const libPhotos = list.reduce((a, h) => a + ((h.images || []).length), 0);
    const libTypes = new Set(list.filter(h => (h.images || []).length).map(h => h.type || '其他')).size;
    setTxt('#dLib', libPhotos);
    const libSub = $('#dLibSub');
    if (libSub) { libSub.textContent = libPhotos ? (libTypes + ' 类') : ''; libSub.hidden = !libPhotos; }
    // v28：五定整改通知单卡片——已下发张数 + 其中逾期张数
    const orderList = list.filter(h => h.order);
    setTxt('#dOrders', orderList.length);
    const ooEl = $('#dOrdersOd');
    if (ooEl) {
      const oo = orderList.filter(h => { const d = orderDueInfo(h); return d && d.state === 'overdue'; }).length;
      ooEl.textContent = oo ? `逾期 ${oo}` : ''; ooEl.hidden = !oo;
    }
  }

  function renderAdminReviews() {
    const wrap = $('#adReviewList');
    if (!wrap) return;
    const list = (state.admHazards || []).filter(h => h.status === 'reviewing');
    $('#adReviewCount').textContent = `${list.length} 条`;
    if (!list.length) {
      wrap.innerHTML = '<div class="empty compact"><div>✅</div><b>没有待审核的整改</b><span>整改人提交「整改完成」后会出现在这里</span></div>';
      return;
    }
    wrap.innerHTML = list.map(h => `
      <article class="share-card review-item">
        <div class="share-top">
          <span class="avatar" style="background:var(--brand-soft);color:var(--brand-deep);border:none">${esc((h.reporterName || '?').slice(0, 1))}</span>
          <b>${esc(h.location || h.type || '隐患')} <i class="pill lv2">待审核</i></b>
        </div>
        <div class="rec-meta"><span>${h.code}</span><span>${esc(h.reporterName || '')}</span><span>${fmt(h.createdAt)}</span></div>
        <div class="fb-text">${esc(h.desc || '—')}</div>
        <div class="share-actions">
          <button class="primary" data-review-open="${h.id}" type="button">查看并审核 ›</button>
        </div>
      </article>`).join('');
    wrap.querySelectorAll('[data-review-open]').forEach(b => b.onclick = () => openDetail(b.dataset.reviewOpen));
  }

  function openDashList(kind) {
    const list = state.admHazards || [];
    const now = new Date();
    let title = '';
    let items = [];
    let html = '';
    let libTotal = 0;
    if (kind === 'library') {
      // v33：管理员隐患库——全员累计隐患照片墙（按类型筛选 + 关键词搜索 + 点图放大）
      const cells = [];
      list.forEach(h => (h.images || []).forEach((im, i) => {
        const idx = im.idx != null ? im.idx : i;
        cells.push({ h, idx, url: imgUrl(h.id, idx), type: h.type || '其他', at: im.at || h.createdAt });
      }));
      cells.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
      libTotal = cells.length;
      const types = [];
      const typeCount = {};
      cells.forEach(c => { if (!typeCount[c.type]) { typeCount[c.type] = 0; types.push(c.type); } typeCount[c.type]++; });
      title = `隐患库（${cells.length} 张照片${cells.length ? ' · ' + types.length + ' 类' : ''}）`;
      html = cells.length ? `
        <div class="lib-tools" id="libTools">
          <input class="input search lib-q" id="libQ" type="search" placeholder="搜索隐患类型、地点、描述…" autocomplete="off">
          <div class="chips" id="libChips">
            <button type="button" class="chip on" data-lib-type="all">全部 <span class="chip-num">${cells.length}</span></button>
            ${types.map(t => `<button type="button" class="chip" data-lib-type="${esc(t)}">${esc(t)} <span class="chip-num">${typeCount[t]}</span></button>`).join('')}
          </div>
          <div class="law-count" id="libCount">共 ${cells.length} 张照片</div>
        </div>
        <p class="muted small lib-note">隐患库会随每次排查不断积累；AI 识别时会自动从这里调取同类历史照片作比对参考（最多 4 张），照片越多、识别越准。点照片可放大查看，点右上角「详情 ›」直达这条隐患记录。</p>
        <div class="lib-grid" id="libGrid">${cells.map(c => `
          <button type="button" class="lib-cell" data-zoom="${c.url}" data-lib-type="${esc(c.type)}" data-hay="${esc([c.h.type, c.h.location, c.h.desc, c.h.code, c.h.reporterName].join(' ').toLowerCase())}">
            <img src="${c.url}" alt="" loading="lazy">
            <span>${esc(c.type)}${c.h.location ? ' · ' + esc(c.h.location) : ''}</span>
            <i>${esc(fmt(c.at))}</i>
            <em class="lib-go" data-dash-open="${c.h.id}" title="查看这条隐患的完整记录">详情 ›</em>
          </button>`).join('')}</div>
        <div class="empty compact" id="libEmpty" hidden><div>🔍</div><b>没有匹配的照片</b><span>换个关键词，或点「全部」再试</span></div>`
        : '<div class="empty compact"><div>🗂</div><b>隐患库还是空的</b><span>每条隐患提交的照片都会自动收进这里</span></div>';
    } else if (kind === 'laws') {
      const nPen = state.refsLib.filter(r => r.penalty).length;
      const catNames = (state.refsCats && state.refsCats.length) ? state.refsCats : Array.from(new Set(state.refsLib.map(r => r.cat || '综合管理')));
      const catCount = {};
      state.refsLib.forEach(r => { const c = r.cat || '综合管理'; catCount[c] = (catCount[c] || 0) + 1; });
      title = `法律库（${state.refsLib.length} 部${nPen ? ' · ' + nPen + ' 部含罚款项' : ''}）`;
      // v37：法律库分类（综合管理 / 消防安全 / 电气安全…）+ 搜索 + 「仅看含罚款项」（专门给企业看的地方）
      html = `
        <div class="law-tools" id="lawTools">
          <div class="law-search-row">
            <input class="law-q" id="lawQ" type="search" placeholder="搜索法规标题、条文或罚则关键词…" autocomplete="off">
            <button type="button" class="chip law-pen-chip" id="lawPenOnly" aria-pressed="false">💰 罚款项（仅看含罚款项） <span class="chip-num">${nPen}</span></button>
          </div>
          <div class="chips law-cat-chips" id="lawCats">
            <button type="button" class="chip on" data-law-cat="all">全部 <span class="chip-num">${state.refsLib.length}</span></button>
            ${catNames.filter(c => catCount[c]).map(c => `<button type="button" class="chip" data-law-cat="${esc(c)}">${esc(c)} <span class="chip-num">${catCount[c]}</span></button>`).join('')}
          </div>
          <div class="law-count" id="lawCount">共 ${state.refsLib.length} 部</div>
        </div>
        <div id="lawList">${state.refsLib.map((r, i) => `
        <div class="ref-card" data-law-idx="${i}">
          <b>${esc(r.title)}</b>${r.penalty ? '<em class="pen-tag">含罚款条款</em>' : ''}
          <i>${esc(r.code || '')}${r.clause ? ' · ' + esc(r.clause) : ''}</i>
          <p>${esc(r.text || '').replace(/\n/g, '<br>')}</p>
          ${(r.articles && r.articles.length) ? `<div class="ref-art-links">${r.articles.map(a => `<a class="ref-art-link" href="/law/${esc(r.id)}?art=${encodeURIComponent(a.no)}&t=${encodeURIComponent(state.token)}" target="_blank" rel="noopener">${esc(a.no)} · 直达原文 ›</a>`).join('')}</div>` : ''}
          ${r.penalty ? `<div class="ref-penalty"><b>⚠ 罚款项</b><span>${esc(r.penalty).replace(/\n/g, '<br>')}</span></div>` : ''}
          <a class="ref-link" href="${esc(r.url || '#')}" target="_blank" rel="noopener">打开官方原文（${esc(r.site || '')}）↗</a>
          <button type="button" class="ref-copy" data-copy-law="${i}">📋 复制条文</button>
        </div>`).join('')}</div>
        <div class="empty compact" id="lawEmpty" hidden><div>🔍</div><b>没有匹配的法规</b><span>换个关键词，或关掉「仅看含罚款条款」再试</span></div>
        ${state.refsLib.length ? '' : '<div class="empty compact"><b>法规库是空的</b></div>'}`;
    } else {
      if (kind === 'month') {
        items = list.filter(h => { const d = new Date(h.createdAt); return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth(); });
        title = `本月检查（${items.length} 条）`;
      } else if (kind === 'open') {
        items = list.filter(h => h.status === 'open').sort((a, b) => {
          const oa = isOverdue(a) ? 1 : 0, ob = isOverdue(b) ? 1 : 0;
          if (ob - oa) return ob - oa;
          const da = orderDueInfo(a), db2 = orderDueInfo(b);
          return ((db2 && db2.days) || 0) - ((da && da.days) || 0);
        });
        const od = items.filter(h => isOverdue(h)).length;
        title = `待整改（${items.length} 条${od ? '，已逾期 ' + od + ' 条' : ''}）`;
      } else if (kind === 'orders') {
        items = list.filter(h => h.order).sort((a, b) => {
          const da = orderDueInfo(a), db2 = orderDueInfo(b);
          const oa = da && da.state === 'overdue' ? 1 : 0, ob = db2 && db2.state === 'overdue' ? 1 : 0;
          if (ob - oa) return ob - oa;
          return ((db2 && db2.days) || 0) - ((da && da.days) || 0);
        });
        const od = items.filter(h => { const d = orderDueInfo(h); return d && d.state === 'overdue'; }).length;
        title = `五定整改通知单（${items.length} 张${od ? '，已逾期 ' + od + ' 张' : ''}）`;
      } else if (kind === 'reviewing') {
        items = list.filter(h => h.status === 'reviewing'); title = `待审核（${items.length} 条）`;
      } else if (kind === 'done') {
        items = list.filter(h => h.status === 'done'); title = `闭环案例（${items.length} 条）`;
      } else {
        items = list.filter(h => h.level === '重大'); title = `经典案例 · 重大隐患（${items.length} 条）`;
      }
      html = items.length ? items.map(h => `
        <div class="sent-item" data-dash-open="${h.id}" role="button" tabindex="0">
          <div class="si-main">
            <b>${esc(h.location || h.type || '未填地点')}</b>
            <small>${esc((h.desc || '').slice(0, 52))}</small>
            ${kind === 'orders' && h.order ? `<small>责任人 ${esc(h.order.owner || '—')} · 期限 ${esc(h.order.deadline || '—')} · ${esc(String(h.order.measure || '').slice(0, 30))}</small>` : ''}
            <small class="si-status"><i>${esc(h.reporterName || '')}</i> · ${h.code} · ${fmt(h.createdAt)} · ${stLabel(h)}</small>
          </div>
          ${dueBadge(h)}${orderOdBadge(h)}<i class="pill ${lvClass(h.level)}">${h.level}</i>
        </div>`).join('') : '<div class="empty compact"><div>📭</div><b>暂无记录</b></div>';
    }
    $('#sheetBody').innerHTML = `<h4>${esc(title)}</h4>${html}<div class="detail-actions" style="margin-top:10px"><button class="ghost full" id="dashClose" type="button">关闭</button></div>`;
    showSheet();
    $('#dashClose').onclick = closeSheet;
    if (kind === 'library' && libTotal > 0) {
      const applyLibFilter = () => {
        const q = ($('#libQ').value || '').trim().toLowerCase();
        const onChip = $('#libChips .chip.on');
        const active = onChip ? onChip.dataset.libType : 'all';
        let shown = 0;
        $$('#libGrid .lib-cell').forEach(cell => {
          const ok = (active === 'all' || cell.dataset.libType === active) && (!q || (cell.dataset.hay || '').includes(q));
          cell.hidden = !ok;
          if (ok) shown++;
        });
        setTxt('#libCount', shown === libTotal ? `共 ${libTotal} 张照片` : `显示 ${shown} / ${libTotal} 张照片`);
        const emp = $('#libEmpty'); if (emp) emp.hidden = !(libTotal > 0 && shown === 0);
      };
      $('#libQ').addEventListener('input', applyLibFilter);
      $('#libChips').onclick = e => {
        const c = e.target.closest('[data-lib-type]');
        if (!c) return;
        $$('#libChips .chip').forEach(x => x.classList.toggle('on', x === c));
        applyLibFilter();
      };
      $$('#libGrid .lib-cell').forEach(cell => { cell.onclick = e => { if (e.target.closest('[data-dash-open]')) return; openLightbox(cell.dataset.zoom); }; });
      applyLibFilter();
    }
    if (kind === 'laws') {
      // v31：法规库实时筛选（关键词匹配 标题/文号/条款/正文/罚则/来源）+ 仅看含罚款条款
      const applyLawFilter = () => {
        const q = ($('#lawQ').value || '').trim().toLowerCase();
        const penOnly = $('#lawPenOnly').getAttribute('aria-pressed') === 'true';
        const onCat = $('#lawCats .chip.on');
        const cat = onCat ? onCat.dataset.lawCat : 'all';
        let shown = 0;
        $$('#lawList .ref-card').forEach(card => {
          const r = state.refsLib[Number(card.dataset.lawIdx)] || {};
          const hay = [r.title, r.code, r.clause, r.text, r.penalty, r.site, r.cat, (r.articles || []).map(a => a.no + ' ' + a.text).join(' ')].join(' ').toLowerCase();
          const ok = (!q || hay.includes(q)) && (!penOnly || !!r.penalty) && (cat === 'all' || (r.cat || '综合管理') === cat);
          card.hidden = !ok;
          if (ok) shown++;
        });
        const total = state.refsLib.length;
        setTxt('#lawCount', shown === total ? `共 ${total} 部` : `显示 ${shown} / ${total} 部`);
        const emp = $('#lawEmpty'); if (emp) emp.hidden = !(total > 0 && shown === 0);
      };
      $('#lawQ').addEventListener('input', applyLawFilter);
      $('#lawCats').onclick = e => {
        const c = e.target.closest('[data-law-cat]');
        if (!c) return;
        $$('#lawCats .chip').forEach(x => x.classList.toggle('on', x === c));
        applyLawFilter();
      };
      $('#lawPenOnly').onclick = () => {
        const btn = $('#lawPenOnly');
        const on = btn.getAttribute('aria-pressed') === 'true';
        btn.setAttribute('aria-pressed', on ? 'false' : 'true');
        btn.classList.toggle('on', !on);
        applyLawFilter();
      };
      applyLawFilter();
      $$('#lawList [data-copy-law]').forEach(btn => {
        btn.onclick = () => copyRefText(refPlainText(state.refsLib[Number(btn.dataset.copyLaw)] || {}), btn, '已复制条文，可直接粘贴到微信或文书');
      });
    }
    $$('#sheetBody [data-dash-open]').forEach(el => el.onclick = () => openDetail(el.dataset.dashOpen));
  }

  function renderAdminPasswordRequests(list) {
    const pending = list.filter(r => r.status === 'pending').length;
    $('#adPwdCount').textContent = `${pending} 条待同意`;
    const wrap = $('#adPwdList');
    if (!list.length) {
      wrap.innerHTML = '<div class="empty compact"><div>🔑</div><b>还没有重置申请</b><span>用户在登录页点「忘记密码」并提交申请后会出现在这里</span></div>';
      return;
    }
    const stText = { pending: '待同意', approved: '已同意 · 等用户改密码', used: '已完成', rejected: '已拒绝' };
    const stClass = { pending: 'lv3', approved: 'lv1', used: 'done', rejected: 'open' };
    wrap.innerHTML = list.slice(0, 15).map(r => `
      <article class="share-card pwd-req-card" data-prid="${r.id}">
        <div class="share-top">
          <span class="avatar" style="background:var(--brand-soft);color:var(--brand-deep);border:none">${esc((r.nickname || '?').slice(0, 1))}</span>
          <b>${esc(r.nickname)} <i class="pill ${stClass[r.status] || 'lv1'}">${stText[r.status] || r.status}</i></b>
        </div>
        <div class="rec-meta">
          <span>${fmt(r.createdAt)}</span>
          ${(r.status === 'pending' || r.status === 'approved') ? `<span>申请码 <b class="reset-code">${esc(r.code || '')}</b></span>` : ''}
        </div>
        ${r.note ? `<div class="fb-text">说明：${esc(r.note)}</div>` : ''}
        <div class="share-actions">
          ${(r.status === 'pending' || r.status === 'rejected') ? `<button class="primary" data-pwd-approve="${r.id}" type="button">${r.status === 'rejected' ? '重新同意' : '同意重置'}</button>` : ''}
          ${(r.status === 'pending' || r.status === 'approved') ? `<button class="ghost" data-pwd-reject="${r.id}" type="button">${r.status === 'approved' ? '撤回同意' : '拒绝'}</button>` : ''}
          ${r.status === 'used' ? `<span class="muted small">已处理${r.usedAt ? ' · ' + fmt(r.usedAt) : ''}</span>` : ''}
        </div>
      </article>`).join('');
    wrap.querySelectorAll('[data-pwd-approve]').forEach(b => b.onclick = async () => {
      try {
        await api(`/api/admin/password-requests/${b.dataset.pwdApprove}/approve`, { method: 'POST' });
        toast('已同意，对方现在可以用申请码改密码了');
        refreshAdmin();
      } catch (e) { toast(e.message); }
    });
    wrap.querySelectorAll('[data-pwd-reject]').forEach(b => b.onclick = async () => {
      try {
        await api(`/api/admin/password-requests/${b.dataset.pwdReject}/reject`, { method: 'POST' });
        toast('已拒绝这条申请');
        refreshAdmin();
      } catch (e) { toast(e.message); }
    });
  }

  function renderAdminFeedback(list) {
    $('#adFbCount').textContent = list.length;
    const wrap = $('#adFbList');
    if (!list.length) {
      wrap.innerHTML = '<div class="empty"><div>📮</div><b>还没有人提意见</b><span>用户在「我的」页意见箱提交后会出现在这里</span></div>';
      return;
    }
    wrap.innerHTML = list.map(f => `
      <article class="share-card" data-fbid="${f.id}">
        <div class="share-top">
          <span class="avatar" style="background:var(--brand-soft);color:var(--brand-deep);border:none">${esc((f.nickname || '?').slice(0, 1))}</span>
          <b>${esc(f.nickname || '')} · ${esc(f.category || '其他')}</b>
          ${f.handledAt ? '<i class="pill done">已处理</i>' : (f.readAt ? '<i class="pill lv1">已读</i>' : '<i class="pill lv3">新</i>')}
        </div>
        <div class="rec-meta"><span>${fmt(f.createdAt)}</span></div>
        <div class="fb-text">${esc(f.text)}</div>
        ${f.aiReply ? `<div class="fb-reply"><b>AI 当时的回复</b>${esc(f.aiReply)}</div>` : ''}
        <div class="share-actions">
          <button class="ghost" data-fb-read="${f.id}" type="button" ${f.readAt ? 'disabled' : ''}>已读</button>
          <button class="primary" data-fb-handle="${f.id}" type="button">${f.handledAt ? '改回未处理' : '标为已处理'}</button>
          <button class="ghost" data-fb-del="${f.id}" type="button" style="color:#d92b2b">删除</button>
        </div>
      </article>`).join('');
    wrap.querySelectorAll('[data-fb-read]').forEach(b => b.onclick = async () => {
      try { await api(`/api/admin/feedback/${b.dataset.fbRead}/read`, { method: 'POST' }); refreshAdmin(); } catch (e) { toast(e.message); }
    });
    wrap.querySelectorAll('[data-fb-handle]').forEach(b => b.onclick = async () => {
      try { await api(`/api/admin/feedback/${b.dataset.fbHandle}/handled`, { method: 'POST' }); refreshAdmin(); } catch (e) { toast(e.message); }
    });
    wrap.querySelectorAll('[data-fb-del]').forEach(b => b.onclick = async () => {
      if (!confirm('删掉这条意见？')) return;
      try { await api(`/api/admin/feedback/${b.dataset.fbDel}`, { method: 'DELETE' }); refreshAdmin(); } catch (e) { toast(e.message); }
    });
  }

  function renderAdminUsers(list) {
    const wrap = $('#adUserList');
    wrap.innerHTML = list.map(u => `
      <div class="admin-user ${u.disabled ? 'off' : ''}">
        <span class="avatar">${esc((u.nickname || '?').slice(0, 1))}</span>
        <div class="u-main">
          <b>${esc(u.nickname)}${u.role === 'admin' ? '<i class="pill lv3">管理员</i>' : ''}</b>
          <i>${roleText(u.role, u.sector)} · 记录 ${u.hazardCount} 条${u.disabled ? ' · 已停用' : ''}</i>
        </div>
        ${u.role === 'admin' ? '' : `<div class="u-actions">
          <button class="ghost small" data-reset-pwd="${u.id}" data-nick="${esc(u.nickname)}" type="button">重置密码</button>
          <button class="primary small" data-takeover="${u.id}" data-nick="${esc(u.nickname)}" type="button" ${u.disabled ? 'disabled title="停用账户不能接管"' : ''}>接管登录</button>
          <button class="ghost small" data-uid="${u.id}" data-dis="${u.disabled ? '0' : '1'}" type="button">${u.disabled ? '启用' : '停用'}</button>
        </div>`}
      </div>`).join('');
    wrap.querySelectorAll('[data-uid]').forEach(b => b.onclick = async () => {
      try {
        await api(`/api/admin/users/${b.dataset.uid}/status`, { method: 'POST', body: { disabled: b.dataset.dis === '1' } });
        toast(b.dataset.dis === '1' ? '已停用' : '已启用');
        refreshAdmin();
      } catch (e) { toast(e.message); }
    });
    wrap.querySelectorAll('[data-reset-pwd]').forEach(b => b.onclick = () => openResetPwd({ id: b.dataset.resetPwd, nickname: b.dataset.nick }));
    wrap.querySelectorAll('[data-takeover]').forEach(b => b.onclick = () => takeoverUser(b.dataset.takeover, b.dataset.nick));
  }

  function openResetPwd(u) {
    $('#sheetBody').innerHTML = `
      <div class="detail-block">
        <h3 style="margin-bottom:6px">重置「${esc(u.nickname)}」的密码</h3>
        <p class="muted small" style="margin-bottom:12px">重置后对方原来的登录会失效，请把新密码告诉本人。新密码至少 4 位。</p>
        <label class="field"><span>新密码</span><input id="admNewPwd" class="input" type="password" maxlength="64" placeholder="输入新密码"></label>
        <label class="field"><span>再输一遍</span><input id="admNewPwd2" class="input" type="password" maxlength="64" placeholder="确认新密码"></label>
        <p id="admPwdErr" class="err" hidden></p>
        <div class="detail-actions">
          <button id="admPwdCancel" class="ghost" type="button">取消</button>
          <button id="admPwdOk" class="primary" type="button">确定重置</button>
        </div>
      </div>`;
    showSheet();
    $('#admPwdCancel').onclick = closeSheet;
    $('#admPwdOk').onclick = async () => {
      const p1 = $('#admNewPwd').value, p2 = $('#admNewPwd2').value, err = $('#admPwdErr');
      err.hidden = true;
      if (p1.length < 4) { err.textContent = '新密码至少 4 位'; err.hidden = false; return; }
      if (p1 !== p2) { err.textContent = '两次输入的密码不一样'; err.hidden = false; return; }
      const btn = $('#admPwdOk'); btn.disabled = true; btn.textContent = '重置中…';
      try {
        await api(`/api/admin/users/${u.id}/reset-password`, { method: 'POST', body: { password: p1 } });
        closeSheet();
        toast(`已重置「${u.nickname}」的密码`);
        refreshAdmin();
      } catch (e) {
        err.textContent = e.message; err.hidden = false;
        btn.disabled = false; btn.textContent = '确定重置';
      }
    };
  }

  async function takeoverUser(id, nickname) {
    if (!confirm(`接管「${nickname}」的账号？\n你将能以他的身份查看记录和操作，顶部可以随时点「返回管理员」。`)) return;
    try {
      const d = await api(`/api/admin/users/${id}/impersonate`, { method: 'POST' });
      localStorage.setItem(ADMIN_TOKEN_KEY, state.token);
      localStorage.setItem(ADMIN_NAME_KEY, state.me.nickname || '管理员');
      state.token = d.token;
      state.me = d.user;
      localStorage.setItem(TOKEN_KEY, d.token);
      await enterApp();
      toast(`已接管 ${d.user.nickname} 的账号`);
    } catch (e) { toast(e.message); }
  }

  async function backToAdmin() {
    const adminToken = localStorage.getItem(ADMIN_TOKEN_KEY);
    if (!adminToken) return;
    try { await api('/api/logout', { method: 'POST' }); } catch { /* 接管会话可能已过期 */ }
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    localStorage.removeItem(ADMIN_NAME_KEY);
    state.token = adminToken;
    localStorage.setItem(TOKEN_KEY, adminToken);
    try {
      await enterApp();
      switchTab('admin');
      toast('已返回管理员账户');
    } catch (e) {
      state.token = ''; state.me = null;
      localStorage.removeItem(TOKEN_KEY);
      applyRoleUI();
      showAuth();
      toast('管理员登录已过期，请重新登录');
    }
  }

  function renderAdminHazards(list) {
    $('#adHzCount').textContent = list.length;
    const wrap = $('#adHzList');
    if (!list.length) {
      wrap.innerHTML = '<div class="empty"><div>🗂</div><b>还没有任何记录</b><span>用户在「拍照」页提交后会出现在这里</span></div>';
      return;
    }
    wrap.innerHTML = list.map(h => `
      <article class="rec" data-adhz="${h.id}">
        <div class="rec-thumb">${h.images.length ? `<img src="${imgUrl(h.id, 0)}" alt="" loading="lazy" decoding="async">` : '📷'}</div>
        <div class="rec-main">
          <div class="rec-top"><b>${esc(h.location || h.type)}</b><i class="pill ${lvClass(h.level)}">${h.level}</i></div>
          <div class="rec-desc">${esc(h.desc || '—')}</div>
          <div class="rec-meta">
            <span>${esc(h.reporterName || '')}</span><span>${h.code}</span><span>${fmt(h.createdAt)}</span>
            <span>${h.images.length} 张</span>
            ${stPill(h)}
          </div>
        </div>
      </article>`).join('');
    wrap.querySelectorAll('[data-adhz]').forEach(el => el.onclick = () => openDetail(el.dataset.adhz));
  }

  /* ---------- 弹层 ---------- */
  function showSheet() { $('#sheetMask').hidden = false; document.body.style.overflow = 'hidden'; }
  function closeSheet() { $('#sheetMask').hidden = true; state.sendIds = null; document.body.style.overflow = ''; }

  /* ---------- tab ---------- */
  function switchTab(name) {
    $$('.view').forEach(v => v.classList.toggle('active', v.dataset.view === name));
    $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
    if (name === 'records') {
      refreshMe().catch(() => {});
      refreshColleagues().catch(() => {});
      refreshHazards().catch(() => {});
      if (state.recScope === 'sent') refreshSent();
    }
    if (name === 'shoot') applyInspUI();
    if (name === 'inbox') refreshInbox().catch(() => {});
    if (name === 'me') { refreshMe().catch(() => {}); refreshColleagues().catch(() => {}); refreshMyFeedback(); }
    if (name === 'admin') refreshAdmin().catch(() => {});
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function setRecScope(scope) {
    state.recScope = scope === 'sent' ? 'sent' : 'mine';
    $$('#recScope .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.scope === state.recScope));
    $('#recMineBox').hidden = state.recScope !== 'mine';
    $('#recSentBox').hidden = state.recScope !== 'sent';
    if (state.recScope === 'sent') refreshSent(); else refreshHazards().catch(() => {});
  }

  /* ---------- v35：工作台快捷入口 ---------- */
  function applyFilter(f) {
    state.filter = f || 'all';
    state.typeFilter = 'all';
    $$('#filterChips .chip').forEach(x => x.classList.toggle('on', x.dataset.filter === state.filter));
    if (state.recScope === 'sent') setRecScope('mine');
    else renderRecords();
    const el = $('#filterChips');
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function openLatestDoc() {
    const list = state.hazards || [];
    if (!list.length) { toast('还没有检查记录，先点「现场执法检查」新增一条'); return; }
    const sorted = list.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    openDoc(sorted[0]);
  }
  async function openLawLib() {
    try { const d = await api('/api/refs'); state.refsLib = d.refs || []; state.refsCats = Array.isArray(d.cats) ? d.cats : []; }
    catch (e) { toast(e.message); return; }
    openDashList('laws');
  }

  /* ---------- 事件绑定 ---------- */
  function bind() {
    const sectorRow = $('#sectorRow');
    if (sectorRow) sectorRow.onclick = e => {
      const b = e.target.closest('[data-sector]');
      if (b) { setSector(b.dataset.sector); const er = $('#authErr'); if (er) er.hidden = true; }
    };
    /* v37：登录页只有登录按钮；登录后选界面；执法检查先填检查信息表 */
    $('#authForm').onsubmit = doAuth;
    $('#pickCheck').onclick = () => pickWs('check');
    $('#pickEnt').onclick = () => pickWs('ent');
    $('#pickLogout').onclick = logout;
    $('#switchWsBtn').onclick = () => showPick();
    $('#inspStart').onclick = startInsp;
    $('#inspEditBtn').onclick = editInsp;
    const ifIndEl = $('#ifIndustry'); if (ifIndEl) ifIndEl.onchange = () => renderInspClForm();
    $('#ifLocBtn').onclick = locateNow;
    /* v38：被检查单位名称自动联想（一企一档） */
    const ifUnitEl = $('#ifUnit');
    if (ifUnitEl) {
      ifUnitEl.oninput = onUnitInput;
      ifUnitEl.onfocus = () => { if (!unitSugItems.length) fetchUnitSug(ifUnitEl.value.trim()); };
      ifUnitEl.onblur = () => { setTimeout(hideUnitSug, 220); };
    }
    const unitSugEl = $('#unitSug');
    if (unitSugEl) unitSugEl.onmousedown = e => { e.preventDefault(); const b = e.target.closest('[data-sug]'); if (b) { const p = unitSugItems[Number(b.dataset.sug)]; fillFromEnterprise(p, true); } };
    $('#forgotLink').onclick = openForgot;
    $('#forgotBack').onclick = closeForgot;
    $('#frSend').onclick = sendResetRequest;
    $('#frCheck').onclick = checkResetStatus;
    $('#frConfirm').onclick = confirmResetPassword;
    $('#impBack').onclick = backToAdmin;

    $('#camBtn').onclick = () => $('#camInput').click();
    $('#albumBtn').onclick = () => $('#albumInput').click();
    $('#camInput').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
    $('#albumInput').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
    $('#shotList').onclick = e => {
      const del = e.target.closest('[data-del]');
      if (del) {
        state.shots.splice(Number(del.dataset.del), 1);
        clearMarks();
        renderShots(); renderMarks();
        return;
      }
      const img = e.target.closest('[data-focus]');
      if (img) openFocusEditor(Number(img.dataset.focus));
    };
    $('#aiBtn').onclick = runAI;
    const descEl = $('#descInput');
    if (descEl) descEl.addEventListener('input', () => {
      // 用户手改了隐患描述 → 之后勾选问题点不再自动覆盖，需要点「按勾选重写隐患描述」
      if (state.aiDescAuto && descEl.value !== state.aiDescLast) state.aiDescAuto = false;
    });
    const advUse = $('#aiAdviceUse');
    if (advUse) advUse.onclick = useAiAdvice;
    const addHz = $('#addHazardBtn');
    if (addHz) addHz.onclick = () => switchTab('shoot');
    const recBtn = $('#recBtn');
    if (recBtn) recBtn.onclick = toggleRec;
    const audioInput = $('#audioInput');
    if (audioInput) audioInput.onchange = e => { addAudioFile(e.target.files[0]); e.target.value = ''; };
    const levelHelp = $('#levelHelp');
    if (levelHelp) levelHelp.onclick = openLevelHelpSheet;
    $('#submitBtn').onclick = submitHazard;
    $('#levelSeg').onclick = e => {
      const b = e.target.closest('[data-level]');
      if (b) setLevel(b.dataset.level);
    };

    $('#recScope').onclick = e => {
      const b = e.target.closest('[data-scope]');
      if (b) setRecScope(b.dataset.scope);
    };
    $('#sendAllBtn').onclick = openPickHazards;
    $('#exportAllBtn').onclick = () => saveFile(`/api/export.xlsx?t=${encodeURIComponent(state.token)}`, `隐患台账_${state.me.nickname}.xlsx`);
    $('#shareAllBtn').onclick = () => shareFile(`/api/export.xlsx?t=${encodeURIComponent(state.token)}`, `隐患台账_${state.me.nickname}.xlsx`, { ids: [] });
    $('#filterChips').onclick = e => {
      const c = e.target.closest('.chip');
      if (!c) return;
      if (c.id === 'photoChip') { openPhotoGallery(); return; }
      if (c.id === 'caseChip') { openCaseLibrary(); return; }
      state.filter = c.dataset.filter || 'all';
      $$('#filterChips .chip').forEach(x => x.classList.toggle('on', x === c));
      renderRecords();
    };
    const oaBtn = $('#overdueAlert');
    if (oaBtn) oaBtn.onclick = () => {
      state.filter = 'overdue';
      $$('#filterChips .chip').forEach(x => x.classList.toggle('on', x.dataset.filter === 'overdue'));
      renderRecords();
    };
    $('#typeChips').onclick = e => {
      const c = e.target.closest('.chip');
      if (!c) return;
      state.typeFilter = c.dataset.type || 'all';
      renderRecords();
    };
    const admCasesBtn = $('#admCasesBtn');
    if (admCasesBtn) admCasesBtn.onclick = openCaseLibrary;
    $('#switchBtn').onclick = logout;

    let st = null;
    $('#searchInput').oninput = () => {
      clearTimeout(st);
      st = setTimeout(() => refreshHazards().catch(() => {}), 260);
    };

    $('#fbCats').onclick = e => {
      const c = e.target.closest('.chip');
      if (!c) return;
      state.fbCat = c.dataset.cat;
      $$('#fbCats .chip').forEach(x => x.classList.toggle('on', x === c));
    };
    $('#fbSend').onclick = submitFeedback;

    $$('.tab').forEach(t => t.onclick = () => switchTab(t.dataset.tab));
    $('#logoutBtn').onclick = logout;
    $('#logoutBtn2').onclick = logout;
    $('#sheetMask').onclick = e => { if (e.target === $('#sheetMask')) closeSheet(); };
    const copyMe = $('#copyMeId');
    if (copyMe) copyMe.onclick = () => copyColleagueId(state.colleagues.myId || (state.me && state.me.publicId) || '');

    document.addEventListener('click', e => {
      const goto = e.target.closest('[data-goto-colleagues]');
      if (goto) {
        closeSheet();
        switchTab('me');
        setTimeout(() => {
          const card = $('#colleagueCard');
          if (card) {
            card.open = true;
            card.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
          const inp = document.querySelector('#colleagueBox .col-add-input');
          if (inp) inp.focus();
        }, 260);
        return;
      }
      const copy = e.target.closest('[data-col-copy]');
      if (copy) { copyColleagueId(copy.dataset.colCopy); return; }
      const add = e.target.closest('[data-col-add]');
      if (add) {
        const wrap = add.closest('.col-panel') || add.closest('#sheetBody') || document;
        const inp = wrap.querySelector('.col-add-input');
        requestColleague(inp ? inp.value : '');
        return;
      }
      const acc = e.target.closest('[data-col-accept]');
      if (acc) { respondColleague(acc.dataset.colAccept, true); return; }
      const rej = e.target.closest('[data-col-reject]');
      if (rej) { respondColleague(rej.dataset.colReject, false); return; }
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target && e.target.classList && e.target.classList.contains('col-add-input')) {
        e.preventDefault();
        requestColleague(e.target.value);
      }
    });

    bindFocusEditor();
    bindLightbox();
  }

  async function logout() {
    try { await api('/api/logout', { method: 'POST' }); } catch { /* 忽略 */ }
    state.token = '';
    state.me = null;
    state.shots = [];
    clearMarks();
    state.sent = [];
    state.aiAdvice = '';
    state.ws = '';
    state.cites = [];
    state.insp = null; state.inspStarted = false; state.inspGeo = null; state.entProfile = null; state.entHistory = [];
    resetAudio();
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    localStorage.removeItem(ADMIN_NAME_KEY);
    applyRoleUI();
    renderShots();
    renderMarks();
    showAuth();
  }

  /* ---------- 启动 ---------- */
  async function boot() {
    bind();
    setSector(state.sector);
    setAuthMode('login');
    renderShots();
    if (!state.token) { showAuth(); return; }
    try {
      await enterApp();
      if (!state.ws) showPick();
    } catch (e) {
      console.error('enterApp failed', e);
      const adminToken = localStorage.getItem(ADMIN_TOKEN_KEY);
      if (adminToken) {
        localStorage.removeItem(ADMIN_TOKEN_KEY);
        localStorage.removeItem(ADMIN_NAME_KEY);
        state.token = adminToken;
        localStorage.setItem(TOKEN_KEY, adminToken);
        try {
          await enterApp();
          switchTab('admin');
          toast('接管会话已过期，已自动回到管理员');
          return;
        } catch {
          state.token = '';
          localStorage.removeItem(TOKEN_KEY);
        }
      }
      state.token = '';
      localStorage.removeItem(TOKEN_KEY);
      showAuth();
    }
  }

  boot();
})();