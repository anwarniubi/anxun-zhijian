/* 安巡智检 · 隐患分享详情页（免登录） v15 */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const fmt = iso => {
    if (!iso) return '';
    const d = new Date(iso), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  function toast(msg) {
    const el = $('#shToast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.hidden = true; }, 2400);
  }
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

  const state = { sid: '', share: null, hazards: [] };

  // v25：五定整改通知单的期限倒计时文案（与详情页 dueTxt 口径一致）
  // v26：按自然日差算（到期日当天 23:59:59 截止）：今天→今天到期；明天→还剩 1 天；过期按自然日差计逾期天数
  function orderDue(o) {
    if (!o || !/^\d{4}-\d{2}-\d{2}$/.test(o.deadline || '')) return '';
    const end = new Date(o.deadline + 'T00:00:00');
    if (isNaN(end.getTime())) return '';
    const t0 = new Date(); t0.setHours(0, 0, 0, 0);
    const dd = Math.round((end.getTime() - t0.getTime()) / 86400000);
    if (dd < 0) return `（已逾期 ${-dd} 天）`;
    if (dd === 0) return '（今天到期）';
    return `（还剩 ${dd} 天）`;
  }

  function hazardHtml(h) {
    const sid = state.sid;
    const lvCls = h.level === '重大' ? 'lv3' : h.level === '较大' ? 'lv2' : 'lv1';
    const stCls = h.status === 'done' ? 'done' : h.status === 'reviewing' ? 'lv2' : 'open';
    const stTxt = h.status === 'done' ? '已销号' : h.status === 'reviewing' ? '待审核' : '待整改';
    const imgs = (h.images || []).map(im => {
      const u = `/img-link/${sid}/${h.id}/${im.idx}`;
      return `<img src="${u}" data-lb="${u}" alt="现场照片">`;
    }).join('');
    const refs = (h.refs || []).map(r => `
      <div class="sh-ref">
        <b>${esc(r.title)}</b>
        <i>${esc(r.code || '')}${r.clause ? ' · ' + esc(r.clause) : ''}</i>
        <p>${esc(r.text || '').replace(/\n/g, '<br>')}</p>
        ${r.penalty ? `<div class="ref-penalty"><b>⚠ 罚则</b><span>${esc(r.penalty).replace(/\n/g, '<br>')}</span></div>` : ''}
        ${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">查看官方原文（${esc(r.site || '')}）↗</a>` : ''}
      </div>`).join('');
    let rectHtml = '';
    if (h.rectify) {
      const r = h.rectify;
      const ph = (r.photos || []).map(p => {
        const u = `/img-link/${sid}/r/${h.id}/${p.idx}`;
        return `<img src="${u}" data-lb="${u}" alt="整改后照片">`;
      }).join('');
      if (r.mode === 'progress') {
        let dueLine = '';
        const dueMs = r.dueAt ? new Date(r.dueAt).getTime() : (r.at ? new Date(r.at).getTime() + (Number(r.days) || 0) * 86400000 : NaN);
        if (isFinite(dueMs)) {
          const diff = Date.now() - dueMs;
          dueLine = diff > 0
            ? ` <i class="pill lv3">已逾期 ${Math.ceil(diff / 86400000)} 天</i>`
            : ` <i class="pill lv2">还剩 ${Math.max(0, Math.ceil(-diff / 86400000))} 天</i>`;
          dueLine += `（截止 ${fmt(new Date(dueMs).toISOString())}）`;
        }
        rectHtml = `<div class="sh-sec">整改进度</div>
          <p class="sh-note">${esc(r.byName || '整改人')}：还需 ${esc(String(r.days || '?'))} 天。${esc(r.note || '')}${dueLine}</p>`;
      } else {
        const ar = r.adminReview || null;
        const st = ar
          ? (ar.status === 'approved' ? '管理员已审核通过 · 已销号' : ar.status === 'rejected' ? '管理员退回整改' : '已提交，待管理员审核')
          : (r.manual ? '已销号' : '已提交');
        const cls = ar ? (ar.status === 'approved' ? 'done' : ar.status === 'rejected' ? 'open' : 'lv2') : 'lv2';
        rectHtml = `<div class="sh-sec">整改证据 <i class="pill ${cls}" style="margin-left:6px">${st}</i></div>
          ${ph ? `<div class="detail-hero">${ph}</div>` : ''}
          <p class="sh-note">${esc(r.byName || '')} · ${fmt(r.at)}${r.note ? ' · ' + esc(r.note) : ''}</p>
          ${r.comment ? `<p class="sh-note">AI 复核意见：${esc(r.comment)}</p>` : ''}
          ${ar && ar.comment ? `<p class="sh-note">管理员审核意见：${esc(ar.comment)}</p>` : ''}`;
      }
    }
    let formHtml = '';
    if (state.share.perm === 'rectify') {
      formHtml = `
        <div class="sh-sec">提交整改</div>
        <div class="sh-form" data-rect="${h.id}">
          <div class="seg">
            <button type="button" class="seg-btn active" data-rmode="done">整改完成</button>
            <button type="button" class="seg-btn" data-rmode="progress">还需几天</button>
          </div>
          <div class="rect-days" hidden>还要 <input class="input sh-days" type="number" min="1" max="60" value="3" inputmode="numeric"> 天</div>
          <input class="sh-file" type="file" accept="image/*" multiple hidden>
          <div class="rect-btns">
            <button type="button" class="primary sh-pick">📷 选整改后照片</button>
          </div>
          <div class="shot-list sh-shots" style="margin-top:8px"></div>
          <textarea class="input area sh-noteinput" rows="2" maxlength="200" placeholder="整改说明（选填），比如：已把通道杂物清走" style="margin-top:8px"></textarea>
          <input class="input sh-name" maxlength="20" placeholder="整改人姓名（选填）" style="margin-top:8px">
          <button type="button" class="primary full sh-submit" style="margin-top:8px">提交整改</button>
          <div class="sh-msg" hidden></div>
        </div>`;
    }
    return `
      <section class="sh-card">
        <div class="sh-title">
          <h2>${esc(h.location || '未填地点')}</h2>
          <i class="pill ${lvCls}">${esc(h.level || '一般')}</i>
          <i class="pill ${stCls}">${stTxt}</i>
        </div>
        <p class="sh-meta">${esc(h.code || '')} · ${esc(h.reporterName || '')} · ${fmt(h.createdAt)}</p>
        ${imgs ? `<div class="detail-hero">${imgs}</div><p class="zoom-tip">点照片可放大</p>` : ''}
        <div class="detail-block" style="margin-top:8px">
          <div class="detail-row"><span>隐患描述</span><b>${esc(h.desc || '—')}</b></div>
          ${(h.problems && h.problems.length) ? `<div class="detail-row"><span>问题点</span><b>${h.problems.map((p, i) => `问题${i + 1}${p.manual ? '（人工补充）' : ''}：${esc(p.name)}`).join('；')}</b></div>` : ''}
          ${h.violation ? `<div class="detail-row"><span>疑似违规</span><b>${esc((h.violation.verdict === 'confirmed' ? '已确认违规' : h.violation.verdict === 'cleared' ? '已排除（不构成违规）' : '待确认') + (h.violation.note ? ' · ' + h.violation.note : ''))}</b></div>` : ''}
          <div class="detail-row"><span>类型</span><b>${esc(h.type || '—')}</b></div>
          <div class="detail-row"><span>整改建议</span><b>${esc(h.advice || '—')}</b></div>
          <div class="detail-row"><span>整改责任人</span><b>${esc(h.rectifyOwner || '—')}</b></div>
          ${h.order ? `<div class="detail-row"><span>五定通知单</span><b>已下发 · 责任人 ${esc(h.order.owner || '—')} · 期限 ${esc(h.order.deadline || '—')}${orderDue(h.order)} · 验收人 ${esc(h.order.acceptor || '—')}</b></div>` : ''}
          <div class="detail-row"><span>照片</span><b>${(h.images || []).length} 张</b></div>
        </div>
        ${refs ? `<div class="sh-sec">违反的法律法规 / 判定依据${(h.refs || []).some(r => r && r.penalty) ? '<span class="pen-tag">⚠ 含罚款条款</span>' : ''}</div>${refs}` : ''}
        ${rectHtml}
        ${formHtml}
      </section>`;
  }

  function bindForms() {
    document.querySelectorAll('.sh-form[data-rect]').forEach(form => {
      const hid = form.dataset.rect;
      let mode = 'done';
      const picked = [];
      const segs = Array.from(form.querySelectorAll('.seg-btn'));
      const daysBox = form.querySelector('.rect-days');
      segs.forEach(b => b.onclick = () => {
        mode = b.dataset.rmode;
        segs.forEach(x => x.classList.toggle('active', x === b));
        daysBox.hidden = mode !== 'progress';
      });
      const fileInput = form.querySelector('.sh-file');
      const shotsEl = form.querySelector('.sh-shots');
      const renderShots = () => {
        shotsEl.innerHTML = picked.map((p, i) => `<div class="shot-item"><img src="${p.src}" alt="整改后照片"><button type="button" data-i="${i}">×</button></div>`).join('');
        shotsEl.querySelectorAll('button').forEach(b => b.onclick = () => { picked.splice(Number(b.dataset.i), 1); renderShots(); });
      };
      form.querySelector('.sh-pick').onclick = () => fileInput.click();
      fileInput.onchange = async e => {
        for (const f of Array.from(e.target.files || [])) {
          if (picked.length >= 3) { toast('整改照片最多 3 张'); break; }
          if (!/^image\//.test(f.type)) continue;
          if (f.size > 30 * 1024 * 1024) { toast('单张照片不能超过 30MB'); continue; }
          try {
            const src = await fileToDataURL(f);
            const ai = await makeAiCopy(src);
            picked.push({ src, ai });
          } catch { /* 忽略 */ }
        }
        e.target.value = '';
        renderShots();
      };
      const msg = form.querySelector('.sh-msg');
      const showMsg = (cls, text) => { msg.className = 'sh-msg ' + cls; msg.textContent = text; msg.hidden = false; };
      const btn = form.querySelector('.sh-submit');
      btn.onclick = async () => {
        msg.hidden = true;
        const body = {
          mode,
          note: form.querySelector('.sh-noteinput').value.trim(),
          name: form.querySelector('.sh-name').value.trim(),
        };
        if (mode === 'progress') {
          body.days = Number(daysBox.querySelector('.sh-days').value) || 0;
          if (!body.days) { showMsg('err', '填一下还需要几天（1~60）'); return; }
        } else {
          if (!picked.length) { showMsg('err', '整改完成至少选一张整改后的照片'); return; }
          body.images = picked.map(p => p.src);
          body.aiImages = picked.map(p => p.ai);
        }
        btn.disabled = true;
        btn.textContent = mode === 'done' ? 'AI 正在对比整改前后…' : '提交中…';
        try {
          const r = await fetch(`/api/link/${encodeURIComponent(state.sid)}/hazard/${encodeURIComponent(hid)}/rectify`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
          });
          const d = await r.json().catch(() => null);
          if (!r.ok) throw new Error((d && d.error) || '提交失败');
          toast(mode === 'progress' ? `已提交：还需 ${d.rectify.days} 天` : '已提交，等待管理员审核');
          await load();
        } catch (e) {
          showMsg('err', '提交失败：' + (e.message || '请稍后再试'));
          btn.disabled = false;
          btn.textContent = '提交整改';
        }
      };
    });
  }

  function render() {
    const sh = state.share;
    $('#shSub').textContent = `${sh.createdByName || '同事'} 分享 · ${sh.perm === 'rectify' ? '可以提交整改' : '仅查看'}`;
    $('#shMain').innerHTML = state.hazards.map(hazardHtml).join('') +
      (sh.perm !== 'rectify' ? '<p class="sh-note" style="text-align:center;padding:4px 10px">分享者给的权限是「仅查看」，如需提交整改请联系分享人重新分享。</p>' : '');
    bindForms();
  }

  async function load() {
    try {
      const r = await fetch('/api/link/' + encodeURIComponent(state.sid));
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error((d && d.error) || '链接已失效');
      state.share = d.share;
      state.hazards = d.hazards || [];
      render();
    } catch (e) {
      $('#shSub').textContent = '链接无效';
      $('#shMain').innerHTML = `<div class="empty"><div>🔗</div><b>打不开这个分享链接</b><span>${esc(e.message || '链接已失效')}</span></div>`;
    }
  }

  document.addEventListener('click', e => {
    const img = e.target.closest('[data-lb]');
    if (img) {
      $('#shLbImg').src = img.dataset.lb;
      $('#shLightbox').hidden = false;
      document.body.style.overflow = 'hidden';
      return;
    }
    if (e.target.id === 'shLightbox') {
      $('#shLightbox').hidden = true;
      document.body.style.overflow = '';
    }
  });

  state.sid = location.pathname.split('/').filter(Boolean).pop() || '';
  if (!state.sid) {
    $('#shMain').innerHTML = '<div class="empty"><div>🔗</div><b>缺少分享编号</b></div>';
  } else {
    load();
  }
})();