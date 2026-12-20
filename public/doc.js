/* 安巡智检 v40 · 检查记录表页：服务端数据 → A4 专业《安全生产执法检查记录表》（打印 / 另存为 PDF）
   内容：被检查单位信息（单位/行业/地址/日期/时间/地点）→ 负责人（法定代表人、现场负责人）→ 检查人员 →
   检查发现的问题 → 现场照片（带问题圈注与问题文字）→ 违反的法律法规条款（条号直达原文、罚则=罚款项标红、来源出处）→ 整改要求 → 签字。 */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const parts = location.pathname.split('/').filter(Boolean);
  const hid = parts[parts.length - 1] || '';
  const token = new URLSearchParams(location.search).get('t') || localStorage.getItem('ax_token') || '';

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
  const dash = v => (v == null || String(v).trim() === '' ? '—' : esc(v));

  let lastHazard = null;   // 最近一次渲染的文书数据，供「复制文字版」使用
  const lawLink = (refId, art) => `/law/${encodeURIComponent(refId)}?art=${encodeURIComponent(art || '')}&t=${encodeURIComponent(token)}`;

  function render(h) {
    lastHazard = h;
    const q = '?t=' + encodeURIComponent(token);
    const insp = h.inspection || {};
    const cites = Array.isArray(h.cites) ? h.cites : [];
    const refs = h.refs || [];

    // —— 四、法律依据：优先用法律库核验过的 cites（条号直达原文 + 罚款项标红）
    let lawHtml = '';
    if (cites.length) {
      lawHtml = cites.map((c, i) => `
        <div class="ref-item">
          <span class="rt">${i + 1}. <a class="law-a" href="${esc(c.url || lawLink(c.refId, c.article))}&t=${encodeURIComponent(token)}" target="_blank" rel="noopener">《${esc(c.law)}》${esc(c.article || '')}</a></span>
          <div class="rc">${esc(c.code || '')}${c.site ? '　来源：' + esc(c.site) : ''}</div>
          <p>${esc(c.text || '').replace(/\n/g, '<br>')}</p>
          ${c.penalty ? `<p class="ref-pen"><b>罚款项（罚则）：</b>${esc(c.penalty).replace(/\n/g, '<br>')}</p>` : ''}
        </div>`).join('');
    } else if (refs.length) {
      lawHtml = refs.map((r, i) => `
        <div class="ref-item">
          <span class="rt">${i + 1}. 《${esc(r.title)}》${r.clause ? '（' + esc(r.clause) + '）' : ''}</span>
          <div class="rc">${esc(r.code || '')}${r.site ? '　来源：' + esc(r.site) : ''}</div>
          <p>${esc(r.text || '').replace(/\n/g, '<br>')}</p>
          ${r.penalty ? `<p class="ref-pen"><b>罚款项（罚则）：</b>${esc(r.penalty).replace(/\n/g, '<br>')}</p>` : ''}
        </div>`).join('');
    } else {
      lawHtml = `<p class="ref-item">${h.basis ? esc(h.basis) : '未匹配到直接条款。'}</p>`;
    }

    // —— 三、现场照片（叠加 AI 标注的红框 + 具体问题文字）
    const marks = Array.isArray(h.marks) ? h.marks : [];
    const photos = (h.images || []).length
      ? `<div class="doc-photos">${h.images.map((im, i) => {
          const ks = (im.idx != null ? im.idx : i);
          const mk = marks.filter(p => (p.img || 0) === ks && p.box && p.box.length === 4)
            .map(p => `<i class="dh-mk" style="left:${p.box[0] / 10}%;top:${p.box[1] / 10}%;width:${(p.box[2] - p.box[0]) / 10}%;height:${(p.box[3] - p.box[1]) / 10}%"><span>${esc(p.name)}</span></i>`).join('');
          return `<div class="doc-photo"><div class="ph-wrap"><img src="/img/${h.id}/${ks}${q}" alt="取证照片${i + 1}">${mk}</div><span>附图 ${i + 1}　拍摄时间：${esc(dateTimeStr(im.at || h.createdAt))}</span></div>`;
        }).join('')}</div>`
      : '<p>（无照片附件）</p>';

    // —— 二、检查发现的问题
    const probs = [];
    if (Array.isArray(h.problems) && h.problems.length) h.problems.forEach(p => { if (p && p.name) probs.push(p.name); });
    else if (marks.length) marks.forEach(p => { if (p && p.name) probs.push(p.name); });
    else if (h.desc) probs.push(h.desc);
    const probsHtml = probs.length
      ? `<ol class="prob-ol">${probs.map(p => `<li>${esc(p)}</li>`).join('')}</ol>`
      : '<p>（本次检查未记录具体问题）</p>';

    // —— 整改要求（有整改期限时一并写上）
    let req = h.advice || '请按上述隐患描述及法律法规要求，立即组织整改；整改完成后提交整改说明和整改后照片。';
    if (h.order && h.order.deadline) req += `整改期限：${h.order.deadline}${h.order.owner ? '；整改责任人：' + h.order.owner : ''}。`;

    // —— 整改情况（如果企业已提交整改）
    let rectify = '';
    if (h.rectify) {
      const r = h.rectify;
      const ph = (r.photos || []).map(p => `<div class="doc-photo"><img src="/img/${h.id}/r/${p.idx}${q}" alt="整改后照片"><span>整改后照片</span></div>`).join('');
      if (r.mode === 'progress') {
        let dueTxt = '';
        const dueMs = r.dueAt ? new Date(r.dueAt).getTime() : (r.at ? new Date(r.at).getTime() + (Number(r.days) || 0) * 86400000 : NaN);
        if (isFinite(dueMs)) {
          const diff = Date.now() - dueMs;
          dueTxt = `（截止 ${esc(dateTimeStr(new Date(dueMs).toISOString()).slice(0, 10))}` + (diff > 0 ? `，已逾期 ${Math.ceil(diff / 86400000)} 天` : '') + '）';
        }
        rectify = `<h2>八、整改情况</h2><p class="doc-rectify">整改中：${esc(r.byName || '')} 表示还需 ${esc(String(r.days || '?'))} 天完成${dueTxt}。${esc(r.note || '')}</p>`;
      } else {
        const ar = r.adminReview || null;
        const st = ar
          ? (ar.status === 'approved' ? '管理员已审核通过，确认销号' : ar.status === 'rejected' ? '管理员已退回整改' : '待管理员审核')
          : (r.manual ? '已人工确认销号' : '已提交，待审核');
        rectify = `<h2>八、整改情况</h2>
          <p class="doc-rectify">整改人：${esc(r.byName || '')}　提交时间：${esc(dateTimeStr(r.at))}　整改说明：${esc(r.note || '—')}</p>
          <p class="doc-rectify">审核状态：${esc(st)}${ar && ar.comment ? '　审核意见：' + esc(ar.comment) : ''}</p>
          ${r.comment ? `<p class="doc-rectify">AI 复核意见：${esc(r.comment)}</p>` : ''}
          ${ph ? `<div class="doc-photos" style="margin-top:3mm">${ph}</div>` : ''}`;
      }
    }

    const clItems = Array.isArray(insp.checklist) ? insp.checklist.filter(x => x && x.t) : [];
    const clHtml = clItems.length ? `<h2>三、一业一单对照检查情况（${esc(insp.industry || h.industry || '—')}，共 ${clItems.length} 项，已查 ${clItems.filter(x => x.done).length} 项）</h2>
      <table class="doc-table doc-cl">
        <tr><th>序号</th><th>行业检查表 · 对照检查事项</th><th>检查结果</th><th>对应法条</th></tr>
        ${clItems.map((it, i) => `<tr><td>${i + 1}</td><td>${esc(it.t)}</td><td class="strong">${it.done ? '已核查' : '未核查'}</td><td>${it.ref ? `<a class="law-a" href="${esc(lawLink(it.ref, it.art))}" target="_blank" rel="noopener">${it.art ? esc(it.art) : '查看条文'} ›</a>` : '—'}</td></tr>`).join('')}
      </table>` : '';

    const checkDate = insp.checkDate || dateStr(h.createdAt);
    const checkTime = insp.checkTime || dateTimeStr(h.createdAt).slice(-5);
    const violTxt = h.violation
      ? (h.violation.verdict === 'confirmed' ? '已确认违规（人工确认）' : h.violation.verdict === 'cleared' ? '已排除（人工确认不构成违规）' : '待人工确认') + (h.violation.note ? '　AI 初判理由：' + h.violation.note : '')
      : '';

    $('#docWrap').innerHTML = `
      <div class="doc-head">
        <div class="doc-org">安全生产行政执法 · 现场检查记录</div>
        <h1>安全生产执法检查记录表</h1>
        <div class="doc-no">编号：${esc(h.code || '—')}　·　隐患等级：${esc(h.level || '一般')}　·　隐患类型：${esc(h.type || '—')}</div>
      </div>

      <h2>一、被检查单位基本情况</h2>
      <table class="doc-table">
        <tr><th>被检查单位名称</th><td colspan="3" class="strong">${dash(insp.unit || h.unit)}</td></tr>
        <tr><th>行业 / 领域</th><td>${dash(insp.industry || h.industry)}</td><th>检查日期 / 时间</th><td>${dash(checkDate)}　${dash(checkTime)}</td></tr>
        <tr><th>企业地址</th><td colspan="3">${dash(insp.address)}</td></tr>
        <tr><th>检查地点 / 场所</th><td colspan="3">${dash(insp.place || h.location)}</td></tr>
      </table>

      <h2>二、单位负责人 / 现场负责人 / 检查人员</h2>
      <table class="doc-table">
        <tr><th>法定代表人</th><th>职务</th><th colspan="2">联系电话</th></tr>
        <tr><td class="strong">${dash(insp.legalName)}</td><td>${dash(insp.legalJob)}</td><td colspan="2">${dash(insp.legalPhone)}</td></tr>
        <tr><th>现场负责人</th><th>职务</th><th colspan="2">联系电话</th></tr>
        <tr><td class="strong">${dash(insp.siteName)}</td><td>${dash(insp.siteJob)}</td><td colspan="2">${dash(insp.sitePhone)}</td></tr>
        <tr><th>检查人员</th><td colspan="3" class="strong">${dash(insp.inspectors || h.inspector || h.reporterName)}</td></tr>
      </table>

      ${clHtml}
      <h2>四、检查发现的问题</h2>
      <p class="p-desc">${esc(h.desc || '—')}</p>
      ${probsHtml}
      ${violTxt ? `<p class="doc-rectify">违法情形认定：${esc(violTxt)}</p>` : ''}

      <h2>五、现场取证照片（${(h.images || []).length} 张）</h2>
      ${photos}

      <h2>六、违反的法律法规及处理依据</h2>
      ${lawHtml}
      <p class="doc-note">以上条文均取自安巡智检法律库并经条号核验，点条号可在手机上直接打开原文；最终以官方发布文本为准。</p>

      <h2>${rectify ? '整改要求' : '七、整改要求'}</h2>
      <p class="p-desc">${esc(req)}</p>

      ${rectify}

      ${(() => {
        const signs = h.signs || {};
        const sig = (role, label) => {
          const s = signs[role];
          if (!s || !s.file) return `<span class="sign-line"></span><span class="sign-inline">日期：<span class="sign-line short"></span></span>`;
          const dt = s.at ? esc(dateTimeStr(s.at).slice(0, 10)) : '—';
          const by = s.name ? `<i class="sign-by">${esc(s.name)}</i>` : '';
          return `<span class="sign-img-wrap"><img class="sign-img" src="/sign/${h.id}/${role}${q}" alt="${label}电子签名"></span>${by}<span class="sign-inline">日期：${dt}</span>`;
        };
        return `
      <div class="doc-sign">
        <div>检查人员（签字）：${sig('insp', '检查人员')}</div>
        <div>被检查单位现场负责人（签字）：${sig('site', '现场负责人')}</div>
        <div>被检查单位负责人（签字）：${sig('legal', '单位负责人')}</div>
      </div>`;
      })()}
      <div class="doc-foot-note">本记录表由「安巡智检」根据现场执法检查记录生成 · 编号 ${esc(h.code || '—')}</div>`;
  }

  async function load() {
    if (!hid) { $('#docWrap').innerHTML = '<div class="doc-err">缺少记录编号</div>'; return; }
    try {
      const r = await fetch(`/api/hazards/${encodeURIComponent(hid)}?t=${encodeURIComponent(token)}`);
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error((d && d.error) || '打不开这条记录');
      const h = d.hazard;
      document.title = `安全生产执法检查记录表_${h.code || h.id}`;
      render(h);
    } catch (e) {
      $('#docWrap').innerHTML = `<div class="doc-err">打不开这条记录：${esc(e.message || '请从安巡智检里重新打开')}</div>`;
    }
  }

  function toast(msg, ms = 2600) {
    const el = $('#docToast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.hidden = true; }, ms);
  }
  /* 把当前检查记录表转成纯文字，直接粘贴到微信 */
  function docPlainText() {
    const h = lastHazard || {};
    const insp = h.inspection || {};
    const cites = Array.isArray(h.cites) ? h.cites : [];
    const refs = h.refs || [];
    const L = [];
    L.push('安全生产执法检查记录表');
    L.push('编号：' + (h.code || '—'));
    L.push('被检查单位：' + (insp.unit || h.unit || '—'));
    L.push('行业/领域：' + (insp.industry || '—'));
    L.push('企业地址：' + (insp.address || '—'));
    L.push('检查日期/时间：' + (insp.checkDate || '—') + ' ' + (insp.checkTime || ''));
    L.push('检查地点/场所：' + (insp.place || h.location || '—'));
    L.push('法定代表人：' + (insp.legalName || '—') + '　职务：' + (insp.legalJob || '—') + '　电话：' + (insp.legalPhone || '—'));
    L.push('现场负责人：' + (insp.siteName || '—') + '　职务：' + (insp.siteJob || '—') + '　电话：' + (insp.sitePhone || '—'));
    L.push('检查人员：' + (insp.inspectors || h.inspector || '—'));
    L.push('隐患类型：' + (h.type || '—') + '　隐患等级：' + (h.level || '一般'));
    const cl = Array.isArray(insp.checklist) ? insp.checklist.filter(x => x && x.t) : [];
    if (cl.length) {
      L.push('');
      L.push(`三、一业一单对照检查（${insp.industry || '—'}，共 ${cl.length} 项，已查 ${cl.filter(x => x.done).length} 项）`);
      cl.forEach((it, i) => L.push(`${i + 1}. [${it.done ? '已核查' : '未核查'}] ${it.t}${it.art ? '（' + it.art + '）' : ''}`));
    }
    L.push('');
    L.push('四、检查发现的问题');
    const ps = (h.problems || []).map(p => p.name).filter(Boolean);
    if (ps.length) ps.forEach((p, i) => L.push(`${i + 1}. ${p}`)); else L.push(h.desc || '—');
    L.push('');
    L.push('六、违反的法律法规及处理依据');
    if (cites.length) {
      cites.forEach((c, i) => {
        L.push(`${i + 1}. 《${c.law}》${c.article}（${c.code || ''}）`);
        if (c.text) L.push(c.text);
        if (c.penalty) L.push('罚款项（罚则）：' + c.penalty);
      });
    } else if (refs.length) {
      refs.forEach((r, i) => {
        L.push(`${i + 1}. 《${r.title}》${r.clause ? '（' + r.clause + '）' : ''}${r.code ? ' ' + r.code : ''}`);
        if (r.text) L.push(r.text);
        if (r.penalty) L.push('罚款项（罚则）：' + r.penalty);
      });
    } else L.push(h.basis || '未匹配到直接条款。');
    L.push('');
    L.push('七、整改要求');
    L.push(h.advice || '请按上述隐患描述及法律法规要求，立即组织整改；整改完成后提交整改说明和整改后照片。');
    L.push('');
    L.push(`五、现场取证照片：共 ${(h.images || []).length} 张（照片见原文页面，可点「打印 / 另存为 PDF」导出带图版本）`);
    if (h.rectify) {
      const r = h.rectify;
      L.push('');
      L.push('八、整改情况');
      if (r.mode === 'progress') L.push(`整改中：${r.byName || ''} 表示还需 ${r.days || '?'} 天完成。${r.note || ''}`);
      else L.push(`整改人：${r.byName || ''}　提交时间：${dateTimeStr(r.at)}　整改说明：${r.note || '—'}`);
    }
    L.push('');
    L.push('签字确认：');
    [['insp', '检查人员'], ['site', '被检查单位现场负责人'], ['legal', '被检查单位负责人']].forEach(([k, label]) => {
      const s = (h.signs || {})[k];
      L.push(`${label}：${s && s.file ? '已电子签字' + (s.at ? '（' + dateTimeStr(s.at) + '）' : '') : '未签字'}`);
    });
    return L.join('\n');
  }
  $('#docCopy').onclick = async () => {
    if (!lastHazard) { toast('文书还没生成好，稍等一下再点'); return; }
    const txt = docPlainText();
    let ok = false;
    try { await navigator.clipboard.writeText(txt); ok = true; } catch { ok = false; }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        ok = document.execCommand('copy') === true;
        ta.remove();
      } catch { ok = false; }
    }
    const b = $('#docCopy');
    if (ok) {
      toast('已复制记录表文字版，可直接粘贴到微信');
      if (b) { b.textContent = '✓ 已复制'; clearTimeout(b._t); b._t = setTimeout(() => { b.textContent = '📋 复制文字版'; }, 1800); }
    } else {
      toast('复制失败：请长按页面手动选中内容复制');
    }
  };
  $('#docPrint').onclick = () => window.print();
  $('#docClose').onclick = () => { try { window.close(); } catch { /* 忽略 */ } };
  $('#docShare').onclick = async () => {
    const url = location.href;
    const title = document.title || '安全生产执法检查记录表';
    if (navigator.share) {
      try { await navigator.share({ title, url }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast('记录表链接已复制！粘贴到微信发给对方，点开就能查看、打印 / 另存为 PDF');
    } catch {
      const inp = document.createElement('input');
      inp.value = url; document.body.appendChild(inp); inp.select();
      try { document.execCommand('copy'); toast('记录表链接已复制！粘贴到微信发给对方即可'); }
      catch { toast('复制失败：长按地址栏手动复制本页链接'); }
      inp.remove();
    }
  };
  load();
  if (new URLSearchParams(location.search).get('print') === '1') setTimeout(() => { try { window.print(); } catch { /* 忽略 */ } }, 900);
})();