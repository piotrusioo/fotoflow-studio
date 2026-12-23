/* jeżyk — Moduł Sesje i Finanse (Harmonogram, Albumy, Faktura/Bez faktury, Wpłaty, CSV/ICS, Szablony) */

(function () {
  const crm = {
    tab: 'calendar', // calendar | list | finance | settings
    sessions: [],
    summary: null,
    settings: {},
    calYear: new Date().getFullYear(),
    calMonth: new Date().getMonth(), // 0-indexed
    finMode: 'payment_date',
    finYear: new Date().getFullYear(),
    finPeriodType: 'all', // all | quarter | month
    finPeriodVal: 1,
    privacyHide: false,
    editingId: null,
    editDates: [],
    editFolders: [],
    editChecklist: {},
  };

  const CAT_LABELS = {
    wedding: { label: 'Ślub / Wesele', color: '#c9a66b' },
    christening: { label: 'Chrzest', color: '#7ea8c9' },
    communion: { label: 'Komunia', color: '#9eb88c' },
    family: { label: 'Rodzinna / Plener', color: '#b59bc9' },
    engagement: { label: 'Narzeczeńska', color: '#cf8f7a' },
    newborn: { label: 'Noworodkowa', color: '#d4b896' },
    event: { label: 'Event / 18-stka', color: '#7ec4b6' },
  };

  const STATUS_LABELS = {
    inquiry: 'Zapytanie',
    confirmed: 'Potwierdzona',
    shot: 'Po sesji',
    editing: 'W obróbce',
    teaser_sent: 'Zajawka wysłana',
    gallery_ready: 'Galeria gotowa',
    delivered: 'Oddana i rozliczona',
  };

  const ALBUM_STATUS_LABELS = {
    not_ordered: 'Nie zamówione',
    printing: 'W druku',
    ready: 'Odebrane',
    delivered: 'Przekazane',
  };

  const CHECKLIST_ITEMS = [
    ['contract', 'Umowa podpisana'],
    ['deposit', 'Zadatek wpłacony'],
    ['backup', 'Backup RAW (2 dyski)'],
    ['teaser', 'Zajawka 48h wysłana'],
    ['gallery', 'Galeria gotowa'],
    ['paid', 'Dopłata rozliczona'],
    ['albums', 'Albumy przekazane'],
  ];

  const byId = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fmtMoney = (v) => {
    if (crm.privacyHide) return '••• zł';
    return `${Number(v || 0).toLocaleString('pl-PL', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} zł`;
  };

  async function req(url, opts = {}) {
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || `Błąd (${res.status})`);
    return data;
  }

  function toast(msg) {
    if (typeof window.showToast === 'function') window.showToast(msg);
  }

  function updateTopbarBadge() {
    const dot = byId('crm-alert-dot');
    if (!dot || !crm.summary) return;
    const show = (crm.summary.overdue_count || 0) > 0 || (crm.summary.upcoming_7d || 0) > 0;
    dot.style.display = show ? 'inline-block' : 'none';
    dot.title = show
      ? `Po terminie: ${crm.summary.overdue_count || 0}, w ciągu 7 dni: ${crm.summary.upcoming_7d || 0}`
      : '';
  }

  async function refreshAll() {
    try {
      const params = new URLSearchParams({ mode: crm.finMode, year: String(crm.finYear) });
      if (crm.finPeriodType === 'quarter') params.set('quarter', String(crm.finPeriodVal));
      if (crm.finPeriodType === 'month') params.set('month', String(crm.finPeriodVal));

      const [sesRes, sumRes, setRes] = await Promise.all([
        req('/api/studio/sessions'),
        req(`/api/studio/finance-summary?${params.toString()}`),
        req('/api/studio/settings'),
      ]);
      crm.sessions = sesRes.sessions || [];
      crm.summary = sumRes;
      crm.settings = setRes || {};
      updateTopbarBadge();
      renderActiveTab();
    } catch (err) {
      console.warn('CRM refresh error:', err);
    }
  }

  function switchSubTab(tab) {
    if (!tab) return;
    crm.tab = tab;
    document.querySelectorAll('#view-crm .crm-tab-btn[data-crm-tab]').forEach((b) => b.classList.toggle('active', b.dataset.crmTab === tab));
    ['calendar', 'list', 'finance', 'settings'].forEach((t) => {
      const el = byId(`crm-panel-${t}`);
      if (el) el.style.display = t === tab ? 'block' : 'none';
    });
    renderActiveTab();
  }

  function renderActiveTab() {
    if (crm.tab === 'calendar') renderCalendar();
    else if (crm.tab === 'list') renderList();
    else if (crm.tab === 'finance') renderFinance();
    else if (crm.tab === 'settings') renderSettings();
  }

  function toMinutes(hhmm) {
    if (!hhmm || !hhmm.includes(':')) return null;
    const [h, m] = hhmm.split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
  }

  function detectCollisions(dayEvents) {
    if (dayEvents.length < 2) return false;
    const spans = dayEvents
      .map((e) => ({ s: toMinutes(e.start_time), e: toMinutes(e.end_time) }))
      .filter((x) => x.s !== null && x.e !== null)
      .sort((a, b) => a.s - b.s);
    for (let i = 1; i < spans.length; i++) {
      if (spans[i].s < spans[i - 1].e + 60) return true;
    }
    return false;
  }

  function renderCalendar() {
    const grid = byId('crm-cal-grid');
    const title = byId('crm-cal-title');
    if (!grid || !title) return;
    const months = ['Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec', 'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'];
    title.textContent = `${months[crm.calMonth]} ${crm.calYear}`;

    const byDate = {};
    crm.sessions.forEach((s) => {
      (s.dates || []).forEach((d) => {
        if (!d.event_date) return;
        (byDate[d.event_date] = byDate[d.event_date] || []).push({ ...d, session: s });
      });
    });

    const first = new Date(crm.calYear, crm.calMonth, 1);
    const startOffset = (first.getDay() + 6) % 7; // poniedziałek = 0
    const daysInMonth = new Date(crm.calYear, crm.calMonth + 1, 0).getDate();
    const todayStr = new Date().toISOString().slice(0, 10);

    let html = ['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'Sb', 'Nd'].map((d) => `<div class="cal-dow">${d}</div>`).join('');
    for (let i = 0; i < startOffset; i++) html += '<div class="cal-day empty"></div>';

    for (let day = 1; day <= daysInMonth; day++) {
      const ds = `${crm.calYear}-${String(crm.calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const evs = byDate[ds] || [];
      const hasCol = detectCollisions(evs);
      html += `<div class="cal-day ${ds === todayStr ? 'today' : ''}" data-add-date="${ds}">
        <div class="cal-day-head"><span>${day}</span>${hasCol ? '<span class="cal-warn" title="Kolizja lub krótki bufor (&lt;60 min)">⚠</span>' : ''}</div>
        <div class="cal-events">
          ${evs.map((ev) => {
            const c = (CAT_LABELS[ev.session.category] || CAT_LABELS.wedding).color;
            const alb = ev.session.has_albums ? ` · 📖${ev.session.album_count || 0}` : '';
            return `<button type="button" class="cal-ev" style="border-left-color:${c};" data-open-ses="${esc(ev.session.id)}">
              ${ev.start_time ? `<strong>${esc(ev.start_time)}</strong> ` : ''}${esc(ev.session.client_name || 'Sesja')}${ev.label ? ` <span style="opacity:0.7;">(${esc(ev.label)})</span>` : ''}${alb}
            </button>`;
          }).join('')}
        </div>
      </div>`;
    }
    grid.innerHTML = html;

    grid.querySelectorAll('[data-open-ses]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        openSessionModal(b.dataset.openSes);
      });
    });
    grid.querySelectorAll('[data-add-date]').forEach((cell) => {
      cell.addEventListener('dblclick', () => openSessionModal(null, cell.dataset.addDate));
    });
  }

  function renderList() {
    const wrap = byId('crm-list-body');
    if (!wrap) return;
    if (!crm.sessions.length) {
      wrap.innerHTML = '<div class="info-note">Brak jeszcze żadnych sesji w harmonogramie. Kliknij <strong>+ Nowa sesja</strong>, aby dodać pierwszą.</div>';
      return;
    }
    const todayStr = new Date().toISOString().slice(0, 10);
    wrap.innerHTML = `<table class="crm-table">
      <thead><tr>
        <th>Data</th><th>Klient</th><th>Kategoria</th><th>Status</th><th>Dokument</th>
        <th>Albumy</th><th>Stawka / Wpłacono</th><th>Termin oddania</th><th></th>
      </tr></thead>
      <tbody>
        ${crm.sessions.map((s) => {
          const cat = CAT_LABELS[s.category] || CAT_LABELS.wedding;
          const doc = s.billing_mode === 'invoice'
            ? `<span class="badge-inv">Faktura</span>`
            : `<span class="badge-noinv">Bez faktury</span>`;
          const alb = s.has_albums
            ? `<span class="badge-alb">📖 ${s.album_count} szt. (${esc(ALBUM_STATUS_LABELS[s.album_status] || s.album_status)})</span>`
            : '<span style="color:var(--text-muted);">—</span>';
          const overdue = s.delivery_deadline && s.delivery_deadline < todayStr && s.status !== 'delivered';
          const datesStr = (s.dates || []).map((d) => `${d.event_date}${d.label ? ` (${d.label})` : ''}`).join('<br />') || '—';
          return `<tr>
            <td style="white-space:nowrap;">${datesStr}</td>
            <td><strong>${esc(s.client_name || '(bez nazwy)')}</strong><br /><span style="color:var(--text-muted);font-size:10.5px;">${esc(s.client_phone || s.client_email || '')}</span></td>
            <td><span class="cat-dot" style="background:${cat.color};"></span>${esc(cat.label)}</td>
            <td>${esc(STATUS_LABELS[s.status] || s.status)}</td>
            <td>${doc}</td>
            <td>${alb}</td>
            <td style="white-space:nowrap;">${fmtMoney(s.total_price)}<br /><span style="font-size:10.5px;color:${s.remaining_amount > 0.01 ? 'var(--reject)' : 'var(--pick)'};">Wpł.: ${fmtMoney(s.paid_total)}</span></td>
            <td style="white-space:nowrap;color:${overdue ? 'var(--reject)' : 'inherit'};">${esc(s.delivery_deadline || '—')}${overdue ? ' ⚠' : ''}</td>
            <td style="white-space:nowrap;">
              <button class="btn btn-xs" data-open-studio="${esc(s.id)}" type="button" title="Otwórz foldery RAW w Pracowni">Pracownia</button>
              <button class="btn btn-xs btn-accent" data-edit-ses="${esc(s.id)}" type="button">Edytuj</button>
            </td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>`;

    wrap.querySelectorAll('[data-edit-ses]').forEach((b) => b.addEventListener('click', () => openSessionModal(b.dataset.editSes)));
    wrap.querySelectorAll('[data-open-studio]').forEach((b) => b.addEventListener('click', () => openSessionInStudio(b.dataset.openStudio)));
  }

  function renderFinance() {
    const sum = crm.summary;
    const kpis = byId('crm-fin-kpis');
    if (!sum || !kpis) return;

    if (Array.isArray(renderFinance._rafs)) {
      renderFinance._rafs.forEach((id) => cancelAnimationFrame(id));
    }
    renderFinance._rafs = [];

    const invPct = sum.total_revenue > 0 ? Math.round((sum.invoice_revenue / sum.total_revenue) * 100) : 0;
    const noInvPct = sum.total_revenue > 0 ? 100 - invPct : 0;
    kpis.innerHTML = `
      <div class="kpi-card" style="--stagger-i:0"><span>Przychód (${crm.finMode === 'payment_date' ? 'wpłaty' : 'sesje'})</span><strong data-cu="${Number(sum.total_revenue || 0)}" data-cu-unit="zł">${fmtMoney(sum.total_revenue)}</strong><small>Koszty: ${fmtMoney(sum.total_costs)}</small></div>
      <div class="kpi-card" style="--stagger-i:1"><span>Z fakturą</span><strong data-cu="${Number(sum.invoice_revenue || 0)}" data-cu-unit="zł">${fmtMoney(sum.invoice_revenue)}</strong><small>${invPct}% udziału</small></div>
      <div class="kpi-card" style="--stagger-i:2"><span>Bez faktury</span><strong data-cu="${Number(sum.no_invoice_revenue || 0)}" data-cu-unit="zł">${fmtMoney(sum.no_invoice_revenue)}</strong><small>${noInvPct}% udziału</small></div>
      <div class="kpi-card" style="--stagger-i:3"><span>Zysk na rękę</span><strong data-cu="${Number(sum.net_profit || 0)}" data-cu-unit="zł" style="color:var(--pick);">${fmtMoney(sum.net_profit)}</strong><small>Po kosztach i albumach</small></div>
      <div class="kpi-card" style="--stagger-i:4"><span>Do odebrania</span><strong data-cu="${Number(sum.outstanding_total || 0)}" data-cu-unit="zł" style="color:${sum.outstanding_total > 0 ? 'var(--accent)' : 'inherit'};">${fmtMoney(sum.outstanding_total)}</strong><small>Łączne zaległe salda</small></div>
      <div class="kpi-card" style="--stagger-i:5"><span>Albumy w realizacji</span><strong data-cu="${Number(sum.albums_pending || 0)}" data-cu-unit="szt.">${sum.albums_pending} szt.</strong><small>Łącznie w bazie: ${sum.albums_total_pcs} szt.</small></div>
    `;

    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!crm.privacyHide && !reduceMotion) {
      kpis.querySelectorAll('[data-cu]').forEach((el) => {
        const target = Number(el.dataset.cu || 0);
        if (!Number.isFinite(target) || target === 0) return;
        const unit = el.dataset.cuUnit || 'zł';
        const isMoney = unit === 'zł';
        const t0 = performance.now();
        const dur = 350;
        const tick = (now) => {
          if (crm.privacyHide) {
            el.textContent = isMoney ? '••• zł' : `${target} ${unit}`;
            return;
          }
          const raw = Math.min(1, (now - t0) / dur);
          const eased = 1 - Math.pow(1 - raw, 3);
          const cur = raw < 1 ? target * eased : target;
          if (isMoney) {
            el.textContent = `${Number(cur).toLocaleString('pl-PL', { minimumFractionDigits: 0, maximumFractionDigits: raw < 1 ? 0 : 2 })} zł`;
          } else {
            el.textContent = `${Math.round(cur)} ${unit}`;
          }
          if (raw < 1) {
            renderFinance._rafs.push(requestAnimationFrame(tick));
          }
        };
        renderFinance._rafs.push(requestAnimationFrame(tick));
      });
    }

    const limWrap = byId('crm-limit-wrap');
    if (limWrap) {
      if (sum.limit && sum.limit.enabled && sum.limit.amount > 0) {
        const pct = sum.limit.percent;
        const cls = pct >= 95 ? 'danger' : (pct >= 80 ? 'warn' : '');
        const pLabel = { month: 'miesiąc', quarter: 'kwartał', year: 'rok' }[sum.limit.period] || sum.limit.period;
        limWrap.style.display = 'block';
        limWrap.innerHTML = `
          <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:5px;">
            <span><strong>Limit przychodu (${pLabel}):</strong> ${fmtMoney(sum.limit.used)} / ${fmtMoney(sum.limit.amount)}</span>
            <strong style="color:${pct >= 95 ? 'var(--reject)' : (pct >= 80 ? 'var(--accent)' : 'var(--pick)')};">${pct}%</strong>
          </div>
          <div class="lp-track"><div class="lp-fill ${cls}" style="width:${Math.min(100, pct)}%;background:${pct >= 95 ? 'var(--reject)' : (pct >= 80 ? '#d8a64e' : 'var(--pick)')};"></div></div>
        `;
      } else {
        limWrap.style.display = 'none';
      }
    }

    const chart = byId('crm-monthly-table');
    if (chart) {
      const rows = sum.by_month || [];
      chart.innerHTML = rows.length
        ? `<table class="crm-table"><thead><tr><th>Miesiąc</th><th>Z fakturą</th><th>Bez faktury</th><th>Razem</th></tr></thead><tbody>
            ${rows.map((r) => `<tr><td>${r.month}</td><td>${fmtMoney(r.invoice)}</td><td>${fmtMoney(r.no_invoice)}</td><td><strong>${fmtMoney(r.total)}</strong></td></tr>`).join('')}
          </tbody></table>`
        : '<div class="info-note">Brak wpłat lub sesji w wybranym okresie.</div>';
    }
  }

  function renderSettings() {
    const s = crm.settings || {};
    if (byId('crm-set-limit-en')) byId('crm-set-limit-en').checked = Boolean(s.income_limit_enabled);
    if (byId('crm-set-limit-amt')) byId('crm-set-limit-amt').value = s.income_limit_amount ?? '';
    if (byId('crm-set-limit-per')) byId('crm-set-limit-per').value = s.income_limit_period || 'quarter';
    if (byId('crm-set-bank')) byId('crm-set-bank').value = s.bank_account || '';
    if (byId('crm-set-biz')) byId('crm-set-biz').value = s.business_signature || '';
  }

  function renderEditDates() {
    const wrap = byId('ses-dates-list');
    if (!wrap) return;
    wrap.innerHTML = crm.editDates.map((d, idx) => `
      <div class="ses-date-row">
        <input type="date" data-d-idx="${idx}" data-d-f="event_date" value="${esc(d.event_date || '')}" />
        <input type="time" data-d-idx="${idx}" data-d-f="start_time" value="${esc(d.start_time || '')}" />
        <input type="time" data-d-idx="${idx}" data-d-f="end_time" value="${esc(d.end_time || '')}" />
        <input type="text" data-d-idx="${idx}" data-d-f="label" placeholder="np. Ślub / Plener" value="${esc(d.label || '')}" />
        <input type="text" data-d-idx="${idx}" data-d-f="location" placeholder="Adres / Kościół / Sala" value="${esc(d.location || '')}" />
        ${d.location ? `<a class="btn btn-xs" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(d.location)}" target="_blank" rel="noopener">Mapa</a>` : '<span></span>'}
        <button class="btn btn-xs btn-danger" data-d-del="${idx}" type="button">×</button>
      </div>
    `).join('');
    wrap.querySelectorAll('[data-d-idx]').forEach((inp) => {
      inp.addEventListener('change', (e) => {
        crm.editDates[Number(inp.dataset.dIdx)][inp.dataset.dF] = e.target.value;
      });
    });
    wrap.querySelectorAll('[data-d-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        crm.editDates.splice(Number(btn.dataset.dDel), 1);
        renderEditDates();
      });
    });
  }

  function renderEditFolders() {
    const wrap = byId('ses-folders-list');
    if (!wrap) return;
    wrap.innerHTML = crm.editFolders.map((f, idx) => `
      <div class="ses-folder-row">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(f)}">${esc(f)}</span>
        <button class="btn btn-xs btn-danger" data-f-del="${idx}" type="button">×</button>
      </div>
    `).join('');
    wrap.querySelectorAll('[data-f-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        crm.editFolders.splice(Number(btn.dataset.fDel), 1);
        renderEditFolders();
      });
    });
  }

  function renderEditPayments(sessionObj) {
    const wrap = byId('ses-payments-list');
    if (!wrap) return;
    const pays = (sessionObj && sessionObj.payments) || [];
    if (!pays.length) {
      wrap.innerHTML = '<div style="font-size:11px;color:var(--text-muted);">Brak zapisanych wpłat.</div>';
      return;
    }
    const kindLbl = { deposit: 'Zadatek', installment: 'Zaliczka', final: 'Dopłata', extras: 'Dodatki / albumy' };
    const methLbl = { transfer: 'Przelew', cash: 'Gotówka', blik: 'BLIK' };
    wrap.innerHTML = pays.map((p) => `
      <div class="pay-row">
        <span>${esc(p.paid_date)}</span>
        <strong>${fmtMoney(p.amount)}</strong>
        <span>${kindLbl[p.kind] || p.kind}</span>
        <span>${methLbl[p.method] || p.method}</span>
        <span style="color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p.note || '')}</span>
        <button class="btn btn-xs btn-danger" data-pay-del="${esc(p.id)}" type="button">×</button>
      </div>
    `).join('');
    wrap.querySelectorAll('[data-pay-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const updated = await req(`/api/studio/payments/${btn.dataset.payDel}`, { method: 'DELETE' });
          renderEditPayments(updated);
          updateModalBalance(updated);
          refreshAll();
        } catch (err) {
          toast(err.message);
        }
      });
    });
  }

  function updateModalBalance(s) {
    const el = byId('ses-balance-info');
    if (!el) return;
    const base = Number(byId('ses-base-price').value || 0);
    const ef = Number(byId('ses-extra-fee').value || 0);
    const total = base + ef;
    const paid = s ? Number(s.paid_total || 0) : 0;
    const rem = total - paid;
    const hasAlb = byId('ses-has-albums').checked;
    const albCost = hasAlb ? Number(byId('ses-album-cost').value || 0) : 0;
    const otherCost = Number(byId('ses-other-costs').value || 0);
    const net = total - albCost - otherCost;
    el.innerHTML = `Razem: <strong>${fmtMoney(total)}</strong> · Wpłacono: <strong style="color:var(--pick);">${fmtMoney(paid)}</strong> · Do zapłaty: <strong style="color:${rem > 0.01 ? 'var(--reject)' : 'var(--pick)'};">${fmtMoney(rem)}</strong> · Zysk netto: <strong>${fmtMoney(net)}</strong>`;
  }

  function toggleConditionalSections() {
    const hasAlb = byId('ses-has-albums').checked;
    byId('ses-albums-fields').style.display = hasAlb ? 'grid' : 'none';
    const isInv = byId('ses-billing-mode').value === 'invoice';
    byId('ses-invoice-fields').style.display = isInv ? 'block' : 'none';
    const isB2B = byId('ses-inv-buyer-type').value === 'b2b';
    byId('ses-inv-nip-wrap').style.display = isB2B ? 'block' : 'none';
    updateModalBalance(crm.sessions.find((x) => x.id === crm.editingId));
  }

  function openSessionModal(sessionId = null, prefillDate = '') {
    crm.editingId = sessionId;
    const s = sessionId ? crm.sessions.find((x) => x.id === sessionId) : null;
    byId('ses-modal-title').textContent = s ? `Edytuj sesję: ${s.client_name}` : 'Nowa sesja / zlecenie';
    byId('ses-client-name').value = s?.client_name || '';
    byId('ses-client-phone').value = s?.client_phone || '';
    byId('ses-client-email').value = s?.client_email || '';
    byId('ses-category').value = s?.category || 'wedding';
    byId('ses-status').value = s?.status || 'confirmed';
    byId('ses-delivery-deadline').value = s?.delivery_deadline || '';
    byId('ses-teaser-deadline').value = s?.teaser_deadline || '';
    byId('ses-base-price').value = s?.base_price ?? 0;
    byId('ses-extra-fee').value = s?.extra_fee ?? 0;
    byId('ses-other-costs').value = s?.other_costs ?? 0;
    byId('ses-has-albums').checked = Boolean(s?.has_albums);
    byId('ses-album-count').value = s?.album_count || 1;
    byId('ses-album-note').value = s?.album_note || '';
    byId('ses-album-cost').value = s?.album_cost || 0;
    byId('ses-album-status').value = s?.album_status || 'not_ordered';
    byId('ses-billing-mode').value = s?.billing_mode || 'invoice';
    byId('ses-inv-type').value = s?.invoice_type || 'exempt';
    byId('ses-inv-buyer-type').value = s?.invoice_buyer_type || 'b2c';
    byId('ses-inv-status').value = s?.invoice_status || 'to_issue';
    byId('ses-inv-number').value = s?.invoice_number || '';
    byId('ses-inv-buyer-name').value = s?.invoice_buyer_name || '';
    byId('ses-inv-nip').value = s?.invoice_nip || '';
    byId('ses-inv-address').value = s?.invoice_address || '';
    byId('ses-gal-url').value = s?.gallery_url || '';
    byId('ses-gal-pass').value = s?.gallery_password || '';
    byId('ses-notes').value = s?.notes || '';

    crm.editDates = s?.dates?.length
      ? s.dates.map((d) => ({ ...d }))
      : (prefillDate ? [{ event_date: prefillDate, start_time: '12:00', end_time: '18:00', label: '', location: '' }] : []);
    crm.editFolders = Array.isArray(s?.input_folders) ? [...s.input_folders] : [];
    crm.editChecklist = { ...(s?.checklist || {}) };

    const chkWrap = byId('ses-checklist');
    chkWrap.innerHTML = CHECKLIST_ITEMS.map(([k, lbl]) => `
      <label class="chk-row"><input type="checkbox" data-chk-k="${k}" ${crm.editChecklist[k] ? 'checked' : ''} /><span>${lbl}</span></label>
    `).join('');
    chkWrap.querySelectorAll('[data-chk-k]').forEach((c) => {
      c.addEventListener('change', () => { crm.editChecklist[c.dataset.chkK] = c.checked; });
    });

    byId('btn-ses-delete').style.display = s ? 'inline-flex' : 'none';
    byId('btn-ses-open-studio').style.display = s ? 'inline-flex' : 'none';
    byId('btn-ses-export-ics').style.display = s ? 'inline-flex' : 'none';
    byId('ses-payments-section').style.display = s ? 'block' : 'none';
    if (s) byId('pay-date').value = new Date().toISOString().slice(0, 10);

    renderEditDates();
    renderEditFolders();
    renderEditPayments(s);
    toggleConditionalSections();
    byId('ses-modal-backdrop').style.display = 'flex';
  }

  function closeSessionModal() {
    byId('ses-modal-backdrop').style.display = 'none';
  }

  function collectSessionPayload() {
    return {
      client_name: byId('ses-client-name').value.trim(),
      client_phone: byId('ses-client-phone').value.trim(),
      client_email: byId('ses-client-email').value.trim(),
      category: byId('ses-category').value,
      status: byId('ses-status').value,
      delivery_deadline: byId('ses-delivery-deadline').value,
      teaser_deadline: byId('ses-teaser-deadline').value,
      base_price: Number(byId('ses-base-price').value || 0),
      extra_fee: Number(byId('ses-extra-fee').value || 0),
      other_costs: Number(byId('ses-other-costs').value || 0),
      has_albums: byId('ses-has-albums').checked,
      album_count: Number(byId('ses-album-count').value || 0),
      album_note: byId('ses-album-note').value.trim(),
      album_cost: Number(byId('ses-album-cost').value || 0),
      album_status: byId('ses-album-status').value,
      billing_mode: byId('ses-billing-mode').value,
      invoice_type: byId('ses-inv-type').value,
      invoice_buyer_type: byId('ses-inv-buyer-type').value,
      invoice_status: byId('ses-inv-status').value,
      invoice_number: byId('ses-inv-number').value.trim(),
      invoice_buyer_name: byId('ses-inv-buyer-name').value.trim(),
      invoice_nip: byId('ses-inv-nip').value.trim(),
      invoice_address: byId('ses-inv-address').value.trim(),
      gallery_url: byId('ses-gal-url').value.trim(),
      gallery_password: byId('ses-gal-pass').value.trim(),
      notes: byId('ses-notes').value,
      dates: crm.editDates,
      input_folders: crm.editFolders,
      checklist: crm.editChecklist,
    };
  }

  async function saveSession() {
    const payload = collectSessionPayload();
    if (!payload.client_name) {
      toast('Podaj nazwę klienta / pary.');
      return;
    }
    try {
      const saved = crm.editingId
        ? await req(`/api/studio/sessions/${crm.editingId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
        : await req('/api/studio/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      crm.editingId = saved.id;
      toast('Zapisano kartę sesji!');
      closeSessionModal();
      await refreshAll();
    } catch (err) {
      toast(err.message);
    }
  }

  async function openSessionInStudio(sessionId) {
    const s = crm.sessions.find((x) => x.id === sessionId);
    if (!s) return;
    closeSessionModal();
    if (typeof window.loadStudioFromSession === 'function') {
      await window.loadStudioFromSession(s);
    }
  }

  function copyInvoiceData() {
    const p = collectSessionPayload();
    const lines = [
      `Nabywca: ${p.invoice_buyer_name || p.client_name}`,
      p.invoice_buyer_type === 'b2b' && p.invoice_nip ? `NIP: ${p.invoice_nip}` : '',
      p.invoice_address ? `Adres: ${p.invoice_address}` : '',
      `Usługa fotograficzna (${CAT_LABELS[p.category]?.label || p.category})`,
      `Kwota brutto: ${(p.base_price + p.extra_fee).toFixed(2)} zł`,
      p.invoice_type === 'vat23' ? 'Stawka VAT: 23%' : 'Zwolniona z VAT / bez VAT',
    ].filter(Boolean).join('\n');
    navigator.clipboard?.writeText(lines);
    toast('Skopiowano dane do programu księgowego!');
  }

  function copyTemplate(kind) {
    const p = collectSessionPayload();
    const total = p.base_price + p.extra_fee;
    const firstDate = (p.dates && p.dates[0]?.event_date) || '(data)';
    const bank = crm.settings.bank_account ? `\nNumer konta: ${crm.settings.bank_account}` : '';
    const sig = crm.settings.business_signature ? `\n\n${crm.settings.business_signature}` : '';
    let text = '';
    if (kind === 'deposit') {
      text = `Cześć ${p.client_name}! Super, potwierdzam nasz termin ${firstDate}. Łączna kwota: ${total.toFixed(0)} zł.${bank}${sig}`;
    } else if (kind === 'reminder') {
      text = `Cześć ${p.client_name}! Przypominam o naszej sesji już ${firstDate}. Do zobaczenia!${sig}`;
    } else if (kind === 'teaser') {
      text = `Cześć ${p.client_name}! Przygotowałam dla Was pierwszą zajawkę zdjęć — dajcie znać, jak się podoba!${sig}`;
    } else {
      text = `Cześć ${p.client_name}! Gotowa galeria już na Was czeka!${p.gallery_url ? `\nLink: ${p.gallery_url}` : ''}${p.gallery_password ? `\nHasło: ${p.gallery_password}` : ''}${sig}`;
    }
    navigator.clipboard?.writeText(text);
    toast('Skopiowano gotową wiadomość!');
  }

  function bindEvents() {
    document.querySelectorAll('#view-crm .crm-tab-btn[data-crm-tab]').forEach((b) => {
      b.addEventListener('click', () => switchSubTab(b.dataset.crmTab));
    });
    byId('btn-crm-new')?.addEventListener('click', () => openSessionModal(null));
    byId('btn-crm-privacy')?.addEventListener('click', () => {
      crm.privacyHide = !crm.privacyHide;
      byId('btn-crm-privacy').textContent = crm.privacyHide ? '👁 Pokaż kwoty' : '👁 Ukryj kwoty';
      renderActiveTab();
    });
    byId('crm-cal-prev')?.addEventListener('click', () => {
      crm.calMonth--;
      if (crm.calMonth < 0) { crm.calMonth = 11; crm.calYear--; }
      renderCalendar();
    });
    byId('crm-cal-next')?.addEventListener('click', () => {
      crm.calMonth++;
      if (crm.calMonth > 11) { crm.calMonth = 0; crm.calYear++; }
      renderCalendar();
    });
    byId('crm-fin-mode')?.addEventListener('change', (e) => { crm.finMode = e.target.value; refreshAll(); });
    byId('crm-fin-year')?.addEventListener('change', (e) => { crm.finYear = Number(e.target.value); refreshAll(); });
    byId('crm-fin-period-type')?.addEventListener('change', (e) => { crm.finPeriodType = e.target.value; refreshAll(); });
    byId('crm-fin-period-val')?.addEventListener('change', (e) => { crm.finPeriodVal = Number(e.target.value); refreshAll(); });
    byId('btn-crm-csv')?.addEventListener('click', async () => {
      const f = byId('crm-csv-filter').value;
      try {
        const res = await req('/api/studio/export-csv', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ billing_filter: f }),
        });
        toast(`Zapisano ${res.rows} wierszy do CSV w folderze Pobrane!`);
      } catch (err) { toast(err.message); }
    });
    byId('btn-crm-save-settings')?.addEventListener('click', async () => {
      try {
        await req('/api/studio/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            income_limit_enabled: byId('crm-set-limit-en').checked,
            income_limit_amount: Number(byId('crm-set-limit-amt').value || 0),
            income_limit_period: byId('crm-set-limit-per').value,
            bank_account: byId('crm-set-bank').value.trim(),
            business_signature: byId('crm-set-biz').value.trim(),
          }),
        });
        toast('Zapisano ustawienia rozliczeń!');
        refreshAll();
      } catch (err) { toast(err.message); }
    });

    // Modal
    byId('btn-ses-close')?.addEventListener('click', closeSessionModal);
    byId('btn-ses-save')?.addEventListener('click', saveSession);
    byId('btn-ses-delete')?.addEventListener('click', async () => {
      if (!crm.editingId) return;
      try {
        await req(`/api/studio/sessions/${crm.editingId}`, { method: 'DELETE' });
        closeSessionModal();
        toast('Usunięto sesję.');
        refreshAll();
      } catch (err) { toast(err.message); }
    });
    byId('btn-ses-open-studio')?.addEventListener('click', () => openSessionInStudio(crm.editingId));
    byId('btn-ses-export-ics')?.addEventListener('click', async () => {
      try {
        await req(`/api/studio/sessions/${crm.editingId}/export-ics`, { method: 'POST' });
        toast('Zapisano plik .ics do folderu Pobrane!');
      } catch (err) { toast(err.message); }
    });
    byId('btn-ses-add-date')?.addEventListener('click', () => {
      crm.editDates.push({ event_date: new Date().toISOString().slice(0, 10), start_time: '12:00', end_time: '18:00', label: '', location: '' });
      renderEditDates();
    });
    byId('btn-ses-add-folder')?.addEventListener('click', async () => {
      try {
        const res = await req('/api/pick-folder?title=Wybierz%20folder%20RAW', { method: 'POST' });
        if (res.path && !crm.editFolders.includes(res.path)) {
          crm.editFolders.push(res.path);
          renderEditFolders();
        }
      } catch (err) { toast(err.message); }
    });
    byId('btn-pay-add')?.addEventListener('click', async () => {
      if (!crm.editingId) return;
      try {
        const updated = await req(`/api/studio/sessions/${crm.editingId}/payments`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: Number(byId('pay-amount').value || 0),
            paid_date: byId('pay-date').value || new Date().toISOString().slice(0, 10),
            kind: byId('pay-kind').value,
            method: byId('pay-method').value,
            note: byId('pay-note').value.trim(),
          }),
        });
        byId('pay-amount').value = '';
        byId('pay-note').value = '';
        renderEditPayments(updated);
        updateModalBalance(updated);
        refreshAll();
        toast('Dodano wpłatę!');
      } catch (err) { toast(err.message); }
    });
    byId('btn-copy-inv')?.addEventListener('click', copyInvoiceData);
    document.querySelectorAll('[data-tpl]').forEach((b) => b.addEventListener('click', () => copyTemplate(b.dataset.tpl)));
    ['ses-has-albums', 'ses-billing-mode', 'ses-inv-buyer-type', 'ses-base-price', 'ses-extra-fee', 'ses-album-cost', 'ses-other-costs'].forEach((id) => {
      byId(id)?.addEventListener('change', toggleConditionalSections);
      byId(id)?.addEventListener('input', () => updateModalBalance(crm.sessions.find((x) => x.id === crm.editingId)));
    });
  }

  window.StudioCRM = { refresh: refreshAll, openSessionModal };
  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    refreshAll();
  });
})();
