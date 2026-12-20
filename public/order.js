/* 安巡智检 · 五定整改通知单页 v23：服务端数据 → A4 可打印整改通知单（定责任人/定期限/定措施/定资金/定预案/定验收人） */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const parts = location.pathname.split('/').filter(Boolean);
  const hid = parts[parts.length - 1] || '';
  const token = new URLSearchParams(location.search).get('t') || '';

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
    const q = '?t=' + encodeURIComponent(token);
    const o = h.order;
    if (!o) {
      $('#ordWrap').innerHTML = '<div class="doc-err">这条记录还没有下发「五定整改通知单」。<br>请回到安巡智检 → 打开这条隐患 → 点「📋 五定整改通知单」填写生成。</div>';
      return;
    }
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

    $('#ordWrap').innerHTML = `
      <div class="doc-head">
        <div class="doc-org">安巡智检 · 隐患排查</div>
        <h1>安全隐患整改通知单</h1>
        <div class="doc-no">通知单编号：${esc(h.code || '—')}-ZD　·　原记录编号：${esc(h.code || '—')}　·　生成时间：${esc(dateTimeStr(o.issuedAt || new Date().toISOString()))}</div>
      </div>

      <table class="doc-table">
        <tr>
          <th>被检查单位</th>
          <td colspan="3"><span class="ed" contenteditable="true" data-ph="（点这里填写被检查单位）">${esc(h.unit || '')}</span></td>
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
          <td><span class="ed" contenteditable="true">${esc(h.inspector || h.reporterName || '')}</span></td>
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
      <p class="p-desc">${esc(h.desc || '—')}</p>

      <h2>二、违反的法律法规及判定依据</h2>
      ${refsHtml}

      <h2>三、「五定」整改要求</h2>
      <table class="order-table">
        <tr>
          <th>定责任人</th>
          <td class="big"><span class="ed" contenteditable="true" data-ph="（点这里填写）">${esc(o.owner || '')}</span></td>
          <th>定整改期限</th>
          <td class="big"><span class="ed" contenteditable="true" data-ph="YYYY-MM-DD">${esc(o.deadline || '')}</span>${dueTag}</td>
        </tr>
        <tr>
          <th>定整改措施</th>
          <td colspan="3" class="big">${esc(o.measure || '—')}</td>
        </tr>
        <tr>
          <th>定整改资金</th>
          <td><span class="ed" contenteditable="true" data-ph="（点这里填写，可写约数）">${esc(o.fund || '')}</span></td>
          <th>定应急预案</th>
          <td><span class="ed" contenteditable="true" data-ph="（整改期间的安全措施）">${esc(o.emergency || '')}</span></td>
        </tr>
        <tr>
          <th>定验收人</th>
          <td><span class="ed" contenteditable="true" data-ph="（点这里填写）">${esc(o.acceptor || '')}</span></td>
          <th>下发人 / 时间</th>
          <td>${esc(o.issuedBy || h.inspector || h.reporterName || '')}　${esc(dateTimeStr(o.issuedAt))}</td>
        </tr>
      </table>

      <h2>四、整改要求</h2>
      <p class="doc-req">请被检查单位按上述「五定」要求组织整改，整改期间落实应急预案，确保不发生事故。整改完成后，在「安巡智检」中提交整改说明与整改后照片，由验收人（${esc(o.acceptor || '检查人')}）复核并确认销号。逾期未整改的，将按规定上报并依法处理。</p>

      <h2>五、隐患现场照片（附件）</h2>
      ${photos}

      <div class="doc-sign">
        <div>检查人（签发）：<span class="sign-line"></span>　　日期：<span class="sign-line short"></span></div>
        <div>被检查单位负责人（签收）：<span class="sign-line"></span>　　日期：<span class="sign-line short"></span></div>
        <div>验收人：<span class="sign-line"></span>　　销号日期：<span class="sign-line short"></span></div>
      </div>
      <div class="doc-foot-note">本通知单由「安巡智检」根据现场排查记录生成，引用条文以官方原文为准。</div>`;
  }

  async function load() {
    if (!hid) { $('#ordWrap').innerHTML = '<div class="doc-err">缺少隐患编号</div>'; return; }
    try {
      const r = await fetch(`/api/hazards/${encodeURIComponent(hid)}?t=${encodeURIComponent(token)}`);
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error((d && d.error) || '打不开这条记录');
      const h = d.hazard;
      document.title = `安全隐患整改通知单_${h.code || h.id}`;
      render(h);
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
  load();
  if (new URLSearchParams(location.search).get('print') === '1') setTimeout(() => { try { window.print(); } catch { /* 忽略 */ } }, 900);
})();