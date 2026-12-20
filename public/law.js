/* 安巡智检 v37 · 法律法规原文页：/law/<refId>?art=条号&t=token
   直接打开就是这部法规的原文条文，带 art 参数时自动高亮并滚动到指定条文（点击判定依据里的超链接直达原文，不用再检索）。 */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const parts = location.pathname.split('/').filter(Boolean);
  const refId = parts[parts.length - 1] || '';
  const qs = new URLSearchParams(location.search);
  const art = qs.get('art') || '';
  const token = qs.get('t') || localStorage.getItem('ax_token') || '';

  const simp = v => String(v == null ? '' : v).replace(/[\s第条项（）()]/g, '').toLowerCase();
  const artHit = (no, want) => {
    const a = simp(no), b = simp(want);
    return Boolean(a && b) && (a === b || a.startsWith(b) || b.startsWith(a));
  };

  function render(ref) {
    document.title = `《${ref.title}》${art ? ' ' + art : ''} · 安巡智检`;
    $('#lawTopTitle').textContent = `《${ref.title}》`;
    const off = $('#lawOfficial');
    if (ref.url) off.onclick = () => window.open(ref.url, '_blank'); else off.hidden = true;

    const arts = Array.isArray(ref.articles) ? ref.articles : [];
    let hitIdx = -1;
    if (art) hitIdx = arts.findIndex(a => artHit(a.no, art));

    const artsHtml = arts.length ? arts.map((a, i) => `
        <div class="art${i === hitIdx ? ' hl' : ''}" id="art-${i}" data-no="${esc(a.no)}">
          <div><span class="no">${esc(a.no)}</span>${i === hitIdx ? '<span class="now">你要找的条文</span>' : ''}</div>
          <p>${esc(a.text || '').replace(/\n/g, '<br>')}</p>
          ${a.pen ? `<div class="pen"><b>⚠ 罚款项（罚则）</b><br>${esc(a.pen).replace(/\n/g, '<br>')}</div>` : ''}
        </div>`).join('')
      : `<div class="art"><div class="none">这部法规的条文摘要：</div><p>${esc(ref.text || '暂未收录条文摘录，请点右上角「官方原文 ↗」查看。').replace(/\n/g, '<br>')}</p></div>`;

    const penHtml = (ref.penalty && !(arts.some(a => a.pen && artHit(a.no, art))))
      ? `<div class="pen" style="margin:12px 0"><b>⚠ 罚款项（罚则）</b><br>${esc(ref.penalty).replace(/\n/g, '<br>')}</div>` : '';

    $('#lawWrap').innerHTML = `
      <div class="card">
        <span class="cat">${esc(ref.cat || '综合管理')}</span>
        <h1>《${esc(ref.title)}》</h1>
        <p class="meta">${esc(ref.code || '')}${ref.clause ? ' · ' + esc(ref.clause) : ''}</p>
        ${penHtml}
        <p class="src">来源：${esc(ref.site || '官方发布')}　<a href="${esc(ref.url || '#')}" target="_blank" rel="noopener">打开官方原文 ↗</a></p>
      </div>
      <div class="card" id="lawArts">
        <div class="meta" style="margin-bottom:2px">条文原文（共 ${arts.length || 1} 条摘录${art && hitIdx >= 0 ? '，已定位到 ' + esc(art) : ''}）</div>
        ${artsHtml}
      </div>
      <p class="src" style="text-align:center;padding:0 8px">条文以官方发布为准；本页条文摘录来自安巡智检法律库。</p>`;

    if (hitIdx >= 0) {
      const el = document.getElementById('art-' + hitIdx);
      if (el) setTimeout(() => { try { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { el.scrollIntoView(); } }, 120);
      const j = document.createElement('div');
      j.className = 'jump';
      j.innerHTML = `已定位到 ${esc(art)}<button type="button" id="jumpNow">回到条文</button>`;
      document.body.appendChild(j);
      $('#jumpNow').onclick = () => { const e2 = document.getElementById('art-' + hitIdx); if (e2) e2.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
      setTimeout(() => { try { j.remove(); } catch { /* 忽略 */ } }, 12000);
    } else if (art) {
      const tip = document.createElement('div');
      tip.className = 'jump';
      tip.textContent = `这部法规的摘录里没有「${art}」，可点右上角「官方原文 ↗」核对全文`;
      document.body.appendChild(tip);
      setTimeout(() => { try { tip.remove(); } catch { /* 忽略 */ } }, 5000);
    }
  }

  async function load() {
    if (!refId) { $('#lawWrap').innerHTML = '<div class="card"><div class="err">缺少法规编号</div></div>'; return; }
    try {
      const r = await fetch('/api/refs?t=' + encodeURIComponent(token));
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error((d && d.error) || '打不开法规库');
      const ref = (d.refs || []).find(x => x.id === refId);
      if (!ref) throw new Error('法规库里没有这部法规');
      render(ref);
    } catch (e) {
      $('#lawWrap').innerHTML = `<div class="card"><div class="err">打不开：${esc(e.message || '请稍后再试')}<br><br>请从安巡智检里重新点进来。</div></div>`;
    }
  }
  $('#lawBack').onclick = () => { try { if (history.length > 1) history.back(); else window.close(); } catch { window.close(); } };
  load();
})();