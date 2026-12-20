/* 安巡智检 v42 · 检查记录表页：服务端数据 → A4 专业《安全生产执法检查记录表》（打印 / 另存为 PDF）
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
  let canEdit = false;     // v41：记录所属人 / 管理员 → 文书里带虚线的字段可直接点着改并保存回记录
  let saving = false;
  const lawLink = (refId, art) => `/law/${encodeURIComponent(refId)}?art=${encodeURIComponent(art || '')}&t=${encodeURIComponent(token)}`;

  function render(h) {
    lastHazard = h;
    const q = '?t=' + encodeURIComponent(token);
    const insp = h.inspection || {};
    const cites = Array.isArray(h.cites) ? h.cites : [];
    const refs = h.refs || [];
    // v41：可编辑字段（只读用户打开时退化为纯文本）
    const ed = (f, v, ph = '点击填写') => canEdit
      ? `<span class="ed" contenteditable="true" data-f="${f}" data-ph="${esc(ph)}" spellcheck="false">${esc(v == null ? '' : v)}</span>`
      : (v == null || String(v).trim() === '' ? '—' : esc(v));
    const edBlock = (f, v, ph = '点击填写') => canEdit
      ? `<span class="ed ed-block" contenteditable="true" data-f="${f}" data-ph="${esc(ph)}" spellcheck="false">${esc(v == null ? '' : v)}</span>`
      : (v == null || String(v).trim() === '' ? '—' : esc(v));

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
      ? `<ol class="prob-ol">${probs.map((p, i) => `<li>${canEdit ? `<span class="ed" contenteditable="true" data-prob="${i}" data-ph="点击填写问题点" spellcheck="false">${esc(p)}</span>` : esc(p)}</li>`).join('')}</ol>`
        + (canEdit ? `<p class="no-print" style="margin:2mm 0 0"><button type="button" class="doc-mini" id="probAdd">＋ 添加一条问题</button></p>` : '')
      : '<p>（本次检查未记录具体问题）</p>';

    // —— 整改要求（有整改期限时一并写上；可编辑时默认句填进输入框，期限后缀只读）
    const adviceBase = h.advice || '请按上述隐患描述及法律法规要求，立即组织整改；整改完成后提交整改说明和整改后照片。';
    const orderSuffix = (h.order && h.order.deadline) ? `整改期限：${h.order.deadline}${h.order.owner ? '；整改责任人：' + h.order.owner : ''}。` : '';
    let req = adviceBase + orderSuffix;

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
      </table>` : `<h2>三、一业一单对照检查情况（${esc(insp.industry || h.industry || '—')}）</h2>
      <p class="doc-note">本条记录未使用行业检查表（一业一单）逐项对照，检查事项见第四部分「检查发现的问题」。</p>`;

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
        <tr><th>被检查单位名称</th><td colspan="3" class="strong">${ed('unit', insp.unit || h.unit, '点击填写被检查单位名称')}</td></tr>
        <tr><th>行业 / 领域</th><td>${ed('industry', insp.industry || h.industry, '点击填写行业')}</td><th>检查日期 / 时间</th><td>${ed('checkDate', insp.checkDate || (h.createdAt ? dateTimeStr(h.createdAt).slice(0, 10) : ''), '日期 如 2026-12-20')}　${ed('checkTime', insp.checkTime || (h.createdAt ? dateTimeStr(h.createdAt).slice(-5) : ''), '时间 如 10:05')}</td></tr>
        <tr><th>企业地址</th><td colspan="3">${ed('address', insp.address, '点击填写企业地址')}</td></tr>
        <tr><th>检查地点 / 场所</th><td colspan="3">${ed('place', insp.place || h.location, '点击填写检查地点')}</td></tr>
      </table>

      <h2>二、单位负责人 / 现场负责人 / 检查人员</h2>
      <table class="doc-table">
        <tr><th>法定代表人</th><th>职务</th><th colspan="2">联系电话</th></tr>
        <tr><td class="strong">${ed('legalName', insp.legalName, '点击填写姓名')}</td><td>${ed('legalJob', insp.legalJob, '职务')}</td><td colspan="2">${ed('legalPhone', insp.legalPhone, '联系电话')}</td></tr>
        <tr><th>现场负责人</th><th>职务</th><th colspan="2">联系电话</th></tr>
        <tr><td class="strong">${ed('siteName', insp.siteName, '点击填写姓名')}</td><td>${ed('siteJob', insp.siteJob, '职务')}</td><td colspan="2">${ed('sitePhone', insp.sitePhone, '联系电话')}</td></tr>
        <tr><th>检查人员</th><td colspan="3" class="strong">${ed('inspectors', insp.inspectors || h.inspector || h.reporterName, '点击填写检查人员')}</td></tr>
      </table>

      ${clHtml}
      <h2>四、检查发现的问题</h2>
      <p class="p-desc">${edBlock('desc', h.desc, '点击填写隐患描述')}</p>
      ${probsHtml}
      ${violTxt ? `<p class="doc-rectify">违法情形认定：${esc(violTxt)}</p>` : ''}

      <h2>五、现场取证照片（${(h.images || []).length} 张）</h2>
      ${photos}

      <h2>六、违反的法律法规及处理依据</h2>
      ${lawHtml}
      <p class="doc-note">以上条文均取自安巡智检法律库并经条号核验，点条号可在手机上直接打开原文；最终以官方发布文本为准。</p>

      <h2>七、整改要求</h2>
      <p class="p-desc">${canEdit ? (edBlock('advice', adviceBase, '点击填写整改要求') + (orderSuffix ? `<span class="doc-note">　${esc(orderSuffix)}</span>` : '')) : esc(req)}</p>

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
      <div class="doc-foot-note">本记录表由「安巡智检」根据现场执法检查记录生成 · 编号 ${esc(h.code || '—')}</div>
      ${(() => {
        const eds = Array.isArray(h.docEdits) ? h.docEdits : [];
        if (!eds.length) return '';
        const items = eds.slice(-10).reverse().map(e => `<li><b>${esc(dateTimeStr(e.at))}</b>　${esc(e.by || '—')}${Array.isArray(e.changes) && e.changes.length ? '：修改了 ' + e.changes.map(c => esc(c.label || c.field)).join('、') : ''}</li>`).join('');
        return `<div class="doc-edits no-print"><div class="de-title">📝 文书修改记录（共 ${eds.length} 次，仅屏幕显示，打印不带）</div><ul>${items}</ul></div>`;
      })()}`;

    const probAdd = $('#probAdd');
    if (probAdd) probAdd.onclick = () => {
      const ol = $('#docWrap .prob-ol');
      if (!ol) return;
      const li = document.createElement('li');
      const sp = document.createElement('span');
      sp.className = 'ed'; sp.contentEditable = 'true'; sp.setAttribute('data-prob', 'new');
      sp.setAttribute('data-ph', '点击填写问题点'); sp.spellcheck = false;
      li.appendChild(sp); ol.appendChild(li); sp.focus();
    };
  }

  async function load() {
    if (!hid) { $('#docWrap').innerHTML = '<div class="doc-err">缺少记录编号</div>'; return; }
    try {
      const r = await fetch(`/api/hazards/${encodeURIComponent(hid)}?t=${encodeURIComponent(token)}`);
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error((d && d.error) || '打不开这条记录');
      const h = d.hazard;
      canEdit = Boolean(d.mine || d.isAdmin);
      document.title = `安全生产执法检查记录表_${h.code || h.id}`;
      render(h);
      const sb = $('#docSave');
      if (sb) sb.hidden = !canEdit;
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
    L.push('');
    if (cl.length) {
      L.push(`三、一业一单对照检查（${insp.industry || '—'}，共 ${cl.length} 项，已查 ${cl.filter(x => x.done).length} 项）`);
      cl.forEach((it, i) => L.push(`${i + 1}. [${it.done ? '已核查' : '未核查'}] ${it.t}${it.art ? '（' + it.art + '）' : ''}`));
    } else {
      L.push('三、一业一单对照检查：本条记录未使用行业检查表（一业一单）逐项对照');
    }
    L.push('');
    L.push('四、检查发现的问题');
    const ps = (h.problems || []).map(p => p.name).filter(Boolean);
    if (ps.length) ps.forEach((p, i) => L.push(`${i + 1}. ${p}`)); else L.push(h.desc || '—');
    L.push('');
    L.push(`五、现场取证照片：共 ${(h.images || []).length} 张（照片见原文页面，可点「打印 / 另存为 PDF」导出带图版本）`);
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
  /* —— v41：把文书里的修改写回这条检查记录（只有记录所属人 / 管理员能用） —— */
  async function saveDocEdits() {
    if (!canEdit || saving || !lastHazard) return;
    const h = lastHazard;
    const insp0 = h.inspection || {};
    const fields = {};
    document.querySelectorAll('#docWrap [data-f]').forEach(el => {
      fields[el.getAttribute('data-f')] = el.textContent.replace(/\u00a0/g, ' ').trim();
    });
    const probEls = Array.from(document.querySelectorAll('#docWrap [data-prob]'));
    const shownProbs = probEls.map(el => el.textContent.replace(/\u00a0/g, ' ').trim()).filter(Boolean);
    const baseProbs = Array.isArray(h.problems) ? h.problems : [];
    const origProbNames = baseProbs.length ? baseProbs.map(p => p.name)
      : (Array.isArray(h.marks) && h.marks.length ? h.marks.map(p => p.name) : (h.desc ? [h.desc] : []));
    const body = {
      desc: fields.desc,
      advice: fields.advice,
      inspection: {
        ...insp0,
        unit: fields.unit, industry: fields.industry, address: fields.address,
        checkDate: fields.checkDate, checkTime: fields.checkTime, place: fields.place,
        legalName: fields.legalName, legalJob: fields.legalJob, legalPhone: fields.legalPhone,
        siteName: fields.siteName, siteJob: fields.siteJob, sitePhone: fields.sitePhone,
        inspectors: fields.inspectors,
      },
    };
    if (baseProbs.length || shownProbs.join('\n') !== origProbNames.join('\n')) {
      body.problems = probEls.map(el => {
        const name = el.textContent.replace(/\u00a0/g, ' ').trim();
        const i = Number(el.getAttribute('data-prob'));
        const orig = Number.isInteger(i) && baseProbs[i] ? baseProbs[i] : null;
        return { name, manual: orig ? Boolean(orig.manual) : true };
      }).filter(p => p.name);
    }
    const btn = $('#docSave');
    saving = true;
    if (btn) { btn.disabled = true; btn.textContent = '正在保存…'; }
    try {
      const r = await fetch(`/api/hazards/${encodeURIComponent(hid)}?t=${encodeURIComponent(token)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error((d && d.error) || '保存失败');
      toast('修改已保存，已写回这条检查记录');
      await load();
    } catch (e) {
      toast('保存失败：' + ((e && e.message) || '请稍后重试'));
    } finally {
      saving = false;
      if (btn) { btn.disabled = false; btn.textContent = '💾 保存修改'; }
    }
  }
  // 单行字段禁止回车换行；粘贴只保留纯文本，避免把网页格式带进文书
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && ev.target && ev.target.classList && ev.target.classList.contains('ed') && !ev.target.classList.contains('ed-block')) {
      ev.preventDefault();
    }
  });
  document.addEventListener('paste', ev => {
    const el = ev.target && ev.target.closest ? ev.target.closest('.ed') : null;
    if (!el) return;
    ev.preventDefault();
    const txt = String((ev.clipboardData || window.clipboardData).getData('text') || '');
    document.execCommand('insertText', false, el.classList.contains('ed-block') ? txt.replace(/\r/g, '') : txt.replace(/\s+/g, ' '));
  });
  $('#docSave').onclick = () => saveDocEdits();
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