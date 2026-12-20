/* 安巡智检 v43 · 五定整改通知单页：服务端数据 → A4 可打印整改通知单（定责任人/定期限/定措施/定资金/定预案/定验收人） */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const parts = location.pathname.split('/').filter(Boolean);
  const hid = parts[parts.length - 1] || '';
  const token = new URLSearchParams(location.search).get('t') || localStorage.getItem('ax_token') || '';
  let lastHazard = null;
  let canEdit = false;
  let saving = false;

  function dateStr(iso) {
    if (!iso) return '';
    const d = new Date(iso), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()} 年 ${p(d.getMonth() + 1)} 月 ${p(d.getDate())} 日`;
  }
  function dateTimeStr(iso) {
    if (!iso) return '';
    const d = new Date(iso), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  // v26：整改期限倒计时（到期日当天 23:59:59 截止；按自然日差算：今天→今天到期；明天→还剩 1 天）
  function dueInfo(deadline) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(deadline || '')) return null;
    const end = new Date(deadline + 'T00:00:00');
    if (isNaN(end.getTime())) return null;
    const t0 = new Date(); t0.setHours(0, 0, 0, 0);
    const dd = Math.round((end.getTime() - t0.getTime()) / 86400000);
    if (dd < 0) return { overdue: true, days: -dd };
    return { overdue: false, days: dd };
  }

  function render(h) {
    lastHazard = h;
    const q = '?t=' + encodeURIComponent(token);
    const o = h.order;
    if (!o) {
      $('#ordWrap').innerHTML = '<div class="doc-err">这条记录还没有下发「五定整改通知单」。<br>请回到安巡智检 → 打开这条隐患 → 点「📋 五定整改通知单」填写生成。</div>';
      return;
    }
    const ed = (f, v, ph = '点击填写') => canEdit
      ? `<span class="ed" contenteditable="true" data-f="${f}" data-ph="${esc(ph)}" spellcheck="false">${esc(v == null ? '' : v)}</span>`
      : (v == null || String(v).trim() === '' ? '—' : esc(v));
    const edBlock = (f, v, ph = '点击填写') => canEdit
      ? `<span class="ed ed-block" contenteditable="true" data-f="${f}" data-ph="${esc(ph)}" spellcheck="false">${esc(v == null ? '' : v)}</span>`
      : (v == null || String(v).trim() === '' ? '—' : esc(v));
    const refs = h.refs || [];
    const refsHtml = refs.length
      ? refs.map((r, i) => `
          <div class="ref-item">
            <span class="rt">${i + 1}. 《${esc(r.title)}》${r.clause ? '（' + esc(r.clause) + '）' : ''}</span>
            <div class="rc">${esc(r.code || '')}</div>
            <p>${esc(r.text || '').replace(/\n/g, '<br>')}</p>
            ${r.penalty ? `<p class="ref-pen"><b>罚则：</b>${esc(r.penalty).replace(/\n/g, '<br>')}</p>` : ''}
          </div>`).join('')
      : `<p class="ref-item">${h.basis ? esc(h.basis) : '未匹配到直接条款。'}</p>`;

    const photos = (h.images || []).length
      ? `<div class="doc-photos" style="display:grid;grid-template-columns:repeat(2,1fr);gap:4mm;margin-top:2mm">${h.images.slice(0, 4).map((im, i) => `
          <div style="border:1px solid #999;padding:2mm;text-align:center">
            <img src="/img/${esc(h.id)}/${im.idx}${q}" alt="取证照片${i + 1}" style="max-width:100%;max-height:58mm;display:block;margin:0 auto">
            <span style="display:block;font-size:11.5px;color:#444;margin-top:1.2mm">附图 ${i + 1}　取证时间：${esc(dateTimeStr(im.at || h.createdAt))}</span>
          </div>`).join('')}</div>`
      : '<p>（无照片附件）</p>';

    const di = dueInfo(o.deadline);
    const dueTag = di
      ? (di.overdue ? `<span class="due-tag">已逾期 ${di.days} 天</span>` : (di.days <= 0 ? `<span class="due-tag">今天到期</span>` : `<span class="due-tag ok">还剩 ${di.days} 天</span>`))
      : '';
    const violTxt = h.violation
      ? (h.violation.verdict === 'confirmed' ? '已确认违规（人工确认）' : h.violation.verdict === 'cleared' ? '已排除（人工确认不构成违规）' : '待人工确认')
      : '—';
    const statusTxt = h.status === 'done' ? '已销号' : h.status === 'reviewing' ? '待审核' : '待整改';
    // v43：超期红色横幅 + 送达情况 + 送达登记小表单
    const odBanner = (di && di.overdue && h.status !== 'done')
      ? `<div class="od-banner no-print">⚠ 本通知单已超过整改期限 <b>${di.days}</b> 天（整改期限 ${esc(o.deadline)}），请及时督促整改；逾期未整改的将按规定上报并依法处理。</div>`
      : '';
    const svc = (o.service && o.service.state) ? o.service : null;
    const svcLabel = { signed: '已签收', refused: '拒签', left: '留置送达' };
    const svcLine = svc
      ? `<b>${esc(svc.label || svcLabel[svc.state] || svc.state)}</b>　受送达人：${esc(svc.receiver || '—')}　送达时间：${esc(dateTimeStr(svc.at))}　送达人：${esc(svc.by || '—')}${svc.witness ? '　见证人：' + esc(svc.witness) : ''}${svc.note ? '　说明：' + esc(svc.note) : ''}`
      : '<span class="sign-line"></span>　（尚未登记送达）';
    const svcBox = canEdit ? `
      <div class="svc-box no-print">
        <div class="svc-title">📬 送达登记（所属人 / 管理员可填；保存后写回记录，并打印在通知单「送达情况」一栏）</div>
        <div class="svc-row">
          <label>送达结果<select id="svcState">
            <option value="">未登记</option>
            <option value="signed"${svc && svc.state === 'signed' ? ' selected' : ''}>已签收</option>
            <option value="refused"${svc && svc.state === 'refused' ? ' selected' : ''}>拒签</option>
            <option value="left"${svc && svc.state === 'left' ? ' selected' : ''}>留置送达</option>
          </select></label>
          <label>受送达人<input id="svcReceiver" maxlength="30" placeholder="签收人姓名" value="${esc(svc ? svc.receiver || '' : '')}"></label>
          <label>见证人<input id="svcWitness" maxlength="30" placeholder="留置送达时必填" value="${esc(svc ? svc.witness || '' : '')}"></label>
        </div>
        <label style="display:flex">拒签理由 / 留置送达说明<input id="svcNote" maxlength="200" placeholder="如：负责人拒收并离场" value="${esc(svc ? svc.note || '' : '')}"></label>
        <div class="svc-btns"><button type="button" class="svc-save" id="svcSave">保存送达登记</button>${svc ? '<button type="button" class="svc-clear" id="svcClear">清除送达登记</button>' : ''}</div>
      </div>` : '';

    $('#ordWrap').innerHTML = `
      ${odBanner}
      <div class="doc-head">
        <div class="doc-org">安巡智检 · 隐患排查</div>
        <h1>安全隐患整改通知单</h1>
        <div class="doc-no">通知单编号：${esc(o.no || ((h.code || '—') + '-ZD'))}　·　原记录编号：${esc(h.code || '—')}　·　生成时间：${esc(dateTimeStr(o.issuedAt || new Date().toISOString()))}</div>
      </div>

      <table class="doc-table">
        <tr>
          <th>被检查单位</th>
          <td colspan="3" class="strong">${ed('unit', (h.inspection && h.inspection.unit) || h.unit, '点这里填写被检查单位')}</td>
        </tr>
        <tr>
          <th>检查地点 / 部位</th>
          <td colspan="3">${esc(h.location || '')}</td>
        </tr>
        <tr>
          <th>隐患类型</th>
          <td>${esc(h.type || '—')}</td>
          <th>风险等级</th>
          <td>${esc(h.level || '一般')}</td>
        </tr>
        <tr>
          <th>检查人</th>
          <td>${ed('inspector', (h.inspection && h.inspection.inspectors) || h.inspector || h.reporterName, '点这里填写检查人')}</td>
          <th>检查日期</th>
          <td>${esc(dateStr(h.createdAt))}</td>
        </tr>
        <tr>
          <th>疑似违规</th>
          <td>${esc(violTxt)}</td>
          <th>当前状态</th>
          <td>${esc(statusTxt)}</td>
        </tr>
      </table>

      <h2>一、隐患描述</h2>
      <p class="p-desc">${edBlock('desc', h.desc, '点击填写隐患描述')}</p>

      <h2>二、违反的法律法规及判定依据</h2>
      ${refsHtml}

      <h2>三、「五定」整改要求</h2>
      <table class="order-table">
        <tr>
          <th>定责任人</th>
          <td class="big">${ed('owner', o.owner, '（点这里填写）')}</td>
          <th>定整改期限</th>
          <td class="big">${ed('deadline', o.deadline, 'YYYY-MM-DD')}${dueTag}</td>
        </tr>
        <tr>
          <th>定整改措施</th>
          <td colspan="3" class="big">${edBlock('measure', o.measure, '点击填写整改措施')}</td>
        </tr>
        <tr>
          <th>定整改资金</th>
          <td>${ed('fund', o.fund, '（点这里填写，可写约数）')}</td>
          <th>定应急预案</th>
          <td>${ed('emergency', o.emergency, '（整改期间的安全措施）')}</td>
        </tr>
        <tr>
          <th>定验收人</th>
          <td>${ed('acceptor', o.acceptor, '（点这里填写）')}</td>
          <th>下发人 / 时间</th>
          <td>${esc(o.issuedBy || h.inspector || h.reporterName || '')}　${esc(dateTimeStr(o.issuedAt))}</td>
        </tr>
      </table>

      <h2>四、整改要求</h2>
      <p class="doc-req">请被检查单位按上述「五定」要求组织整改，整改期间落实应急预案，确保不发生事故。整改完成后，在「安巡智检」中提交整改说明与整改后照片，由验收人（${esc(o.acceptor || '检查人')}）复核并确认销号。逾期未整改的，将按规定上报并依法处理。</p>

      <h2>五、隐患现场照片（附件）</h2>
      ${photos}

      <div class="doc-sign">
        ${(() => {
          const signs = h.signs || {};
          const qq = '?t=' + encodeURIComponent(token);
          const sig = (role, label) => {
            const s = signs[role];
            if (!s || !s.file) return `<span class="sign-line"></span><span class="sign-date">日期：<span class="sign-line short"></span></span>`;
            const dt = s.at ? esc(dateTimeStr(s.at).slice(0, 10)) : '—';
            return `<span class="sign-img-wrap"><img class="sign-img" src="/sign/${esc(h.id)}/${role}${qq}" alt="${label}电子签名"></span>${s.name ? `<i class="sign-by">${esc(s.name)}</i>` : ''}<span class="sign-date">日期：${dt}</span>`;
          };
          const done = h.status === 'done' && h.doneAt;
          const doneDate = done ? esc(dateTimeStr(h.doneAt).slice(0, 10)) : '';
          const accepter = o.acceptor || h.doneBy || '';
          const acceptHtml = done
            ? `<b>${esc(accepter || '—')}</b>${h.doneBy && o.acceptor && h.doneBy !== o.acceptor ? `（销号操作：${esc(h.doneBy)}）` : ''}<span class="sign-date">销号日期：${doneDate}</span>`
            : `<span class="sign-line"></span><span class="sign-date">销号日期：<span class="sign-line short"></span></span>`;
          return `
        <div>检查人（签发）：${sig('insp', '检查人')}</div>
        <div>被检查单位负责人（签收）：${sig('legal', '单位负责人')}</div>
        <div>验收人：${acceptHtml}</div>
        <div class="svc-line">送达情况：${svcLine}</div>`;
        })()}
      </div>
      ${svcBox}
      <div class="doc-foot-note">本通知单由「安巡智检」根据现场排查记录生成，引用条文以官方原文为准。</div>
      ${(() => {
        const eds = Array.isArray(h.docEdits) ? h.docEdits : [];
        if (!eds.length) return '';
        const items = eds.slice(-10).reverse().map(e => `<li><b>${esc(dateTimeStr(e.at))}</b>　${esc(e.by || '—')}${Array.isArray(e.changes) && e.changes.length ? '：修改了 ' + e.changes.map(c => esc(c.label || c.field)).join('、') : ''}</li>`).join('');
        return `<div class="doc-edits no-print"><div class="de-title">📝 修改记录（共 ${eds.length} 次，仅屏幕显示，打印不带）</div><ul>${items}</ul></div>`;
      })()}`;
    const svb = $('#svcSave');
    if (svb) svb.onclick = () => saveService();
    const svcClearBtn = $('#svcClear');
    if (svcClearBtn) svcClearBtn.onclick = () => clearService();
  }

  async function load() {
    if (!hid) { $('#ordWrap').innerHTML = '<div class="doc-err">缺少隐患编号</div>'; return; }
    try {
      const r = await fetch(`/api/hazards/${encodeURIComponent(hid)}?t=${encodeURIComponent(token)}`);
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error((d && d.error) || '打不开这条记录');
      const h = d.hazard;
      canEdit = Boolean(d.mine || d.isAdmin);
      lastHazard = h;
      document.title = `安全隐患整改通知单_${h.code || h.id}`;
      render(h);
      const sb = $('#ordSave');
      if (sb) sb.hidden = !(canEdit && h.order);
    } catch (e) {
      $('#ordWrap').innerHTML = `<div class="doc-err">打不开这条记录：${esc(e.message || '请从安巡智检里重新打开')}</div>`;
    }
  }

  function toast(msg, ms = 2600) {
    const el = $('#ordToast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.hidden = true; }, ms);
  }
  /* —— v42：通知单里的修改写回这条记录（所属人 / 管理员） —— */
  async function saveOrder() {
    if (!canEdit || saving || !lastHazard) return;
    const h = lastHazard;
    const f = {};
    document.querySelectorAll('#ordWrap [data-f]').forEach(el => {
      f[el.getAttribute('data-f')] = el.textContent.replace(/\u00a0/g, ' ').trim();
    });
    if (!f.owner) { toast('请填写整改责任人（定责任人）'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.deadline || '')) { toast('整改期限格式应为 YYYY-MM-DD，如 2026-12-23'); return; }
    if (!f.measure) { toast('请填写整改措施（定措施）'); return; }
    const btn = $('#ordSave');
    saving = true;
    if (btn) { btn.disabled = true; btn.textContent = '正在保存…'; }
    try {
      const r1 = await fetch(`/api/hazards/${encodeURIComponent(hid)}?t=${encodeURIComponent(token)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          unit: f.unit, inspector: f.inspector, desc: f.desc,
          inspection: { ...(h.inspection || {}), unit: f.unit, inspectors: f.inspector },
        }),
      });
      const d1 = await r1.json().catch(() => null);
      if (!r1.ok) throw new Error((d1 && d1.error) || '保存失败');
      const r2 = await fetch(`/api/hazards/${encodeURIComponent(hid)}/order?t=${encodeURIComponent(token)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ owner: f.owner, deadline: f.deadline, measure: f.measure, fund: f.fund, emergency: f.emergency, acceptor: f.acceptor }),
      });
      const d2 = await r2.json().catch(() => null);
      if (!r2.ok) throw new Error((d2 && d2.error) || '保存失败');
      toast('通知单修改已保存，已写回这条记录');
      await load();
    } catch (e) {
      toast('保存失败：' + ((e && e.message) || '请稍后重试'));
    } finally {
      saving = false;
      if (btn) { btn.disabled = false; btn.textContent = '💾 保存修改'; }
    }
  }
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && ev.target && ev.target.classList && ev.target.classList.contains('ed') && !ev.target.classList.contains('ed-block')) ev.preventDefault();
  });
  document.addEventListener('paste', ev => {
    const el = ev.target && ev.target.closest ? ev.target.closest('.ed') : null;
    if (!el) return;
    ev.preventDefault();
    const txt = String((ev.clipboardData || window.clipboardData).getData('text') || '');
    document.execCommand('insertText', false, el.classList.contains('ed-block') ? txt.replace(/\r/g, '') : txt.replace(/\s+/g, ' '));
  });
  $('#ordSave').onclick = () => saveOrder();
  $('#ordPrint').onclick = () => window.print();
  $('#ordClose').onclick = () => { try { window.close(); } catch { /* 忽略 */ } };
  $('#ordShare').onclick = async () => {
    const url = location.href;
    const title = document.title || '安全隐患整改通知单';
    if (navigator.share) {
      try { await navigator.share({ title, url }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast('通知单链接已复制！粘贴到微信发给对方，点开就能查看、打印 / 另存为 PDF');
    } catch {
      const inp = document.createElement('input');
      inp.value = url; document.body.appendChild(inp); inp.select();
      try { document.execCommand('copy'); toast('通知单链接已复制！粘贴到微信发给对方即可'); }
      catch { toast('复制失败：长按地址栏手动复制本页链接'); }
      inp.remove();
    }
  };
  /* —— v43：送达登记（已签收 / 拒签 / 留置送达）写回这条记录 —— */
  async function saveService() {
    if (!canEdit || saving || !lastHazard || !lastHazard.order) return;
    const val = id => { const el = document.querySelector(id); return el ? String(el.value || '').trim() : ''; };
    const state = val('#svcState');
    if (!state) { toast('请选择送达结果（已签收 / 拒签 / 留置送达）'); return; }
    const body = { state, receiver: val('#svcReceiver'), witness: val('#svcWitness'), note: val('#svcNote') };
    const btn = $('#svcSave');
    saving = true;
    if (btn) { btn.disabled = true; btn.textContent = '正在保存…'; }
    try {
      const r = await fetch(`/api/hazards/${encodeURIComponent(hid)}/order/service?t=${encodeURIComponent(token)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error((d && d.error) || '保存失败');
      toast('送达登记已保存，已写回这条记录');
      await load();
    } catch (e) {
      toast('保存失败：' + ((e && e.message) || '请稍后重试'));
    } finally {
      saving = false;
      if (btn) { btn.disabled = false; btn.textContent = '保存送达登记'; }
    }
  }
  async function clearService() {
    if (!canEdit || saving || !lastHazard || !lastHazard.order) return;
    if (!confirm('清除这条通知单的送达登记？')) return;
    const btn = $('#svcClear');
    saving = true;
    if (btn) btn.disabled = true;
    try {
      const r = await fetch(`/api/hazards/${encodeURIComponent(hid)}/order/service?t=${encodeURIComponent(token)}`, { method: 'DELETE' });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error((d && d.error) || '清除失败');
      toast('送达登记已清除');
      await load();
    } catch (e) {
      toast('清除失败：' + ((e && e.message) || '请稍后重试'));
    } finally {
      saving = false;
      if (btn) btn.disabled = false;
    }
  }
  load();
  if (new URLSearchParams(location.search).get('print') === '1') setTimeout(() => { try { window.print(); } catch { /* 忽略 */ } }, 900);
})();