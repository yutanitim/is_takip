(function () {
  "use strict";

  const cfg = window.APP_CONFIG;
  const { SheetsStore, DemoStore, todayIso, defaultTypes, people, periodStats, schools } = window.IsTakip;
  const $ = (sel) => document.querySelector(sel);

  const state = {
    store: null,
    me: { name: "" },
    tasks: [],
    units: [],
    types: [],
    sort: { key: "due", desc: false },
    view: "list",
    editingId: null,
    subs: [],
    unitInfo: [],
    features: {},
    expanded: new Set(),
    pendingSubs: [],
    unitEdit: null,
    dialogBase: null,
    loadedAt: 0,
    loading: false,
    ganttZoom: "week",
    urlFilters: null
  };

  const REFRESH_MS = 5 * 60 * 1000;
  const GANTT_ZOOM = { day: 32, week: 14, month: 5 };

  const MONTHS = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"];

  // Durum dağılımı grafiğindeki dilimler. Sıra renk körlüğüne göre seçildi: yeşil ile kırmızı yan yana gelmez.
  const BUCKETS = [
    { key: "done", label: "Tamamlandı", color: "var(--good)" },
    { key: "prog", label: "Devam ediyor", color: "var(--progress)" },
    { key: "late", label: "Gecikmiş", color: "var(--critical)" },
    { key: "todo", label: "Başlanmadı", color: "var(--neutral)" }
  ];

  const ICONS = {
    total: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
    done: '<path d="M20 6 9 17l-5-5"/>',
    open: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    late: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>'
  };

  // ---- Yardımcılar ----------------------------------------------------------

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function icon(name, size = 22) {
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  }

  function fmtDate(iso) {
    if (!iso) return "";
    const [y, m, d] = iso.split("-");
    return `${d}.${m}.${y}`;
  }

  function daysBetween(a, b) {
    return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
  }

  // ---- Saat yardımcıları (saatlik takip) ----------------------------------------
  function pad2(n) { return String(n).padStart(2, "0"); }
  function nowHm() { const d = new Date(); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }
  function timeRange(t) { return [t.startTime, t.endTime].filter(Boolean).join("–"); }
  // Saatli bir işin son anı: bitiş saati, yoksa başlangıç saati
  function deadlineTime(t) { return t.endTime || t.startTime || ""; }
  function minutesBetween(a, b) {
    const [h1, m1] = a.split(":").map(Number), [h2, m2] = b.split(":").map(Number);
    return h2 * 60 + m2 - (h1 * 60 + m1);
  }
  function fmtMinutes(n) {
    if (n < 60) return `${n} dk`;
    return `${Math.floor(n / 60)} sa${n % 60 ? ` ${n % 60} dk` : ""}`;
  }
  function byDueTime(a, b) {
    const ka = (a.due || "9999") + (a.startTime || a.endTime || "~");
    const kb = (b.due || "9999") + (b.startTime || b.endTime || "~");
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  }

  // Termin günü geçtiyse ya da bugünse ve saati geçtiyse gecikmiştir
  function isLate(t) {
    if (t.done || t.status === "İptal" || !t.due) return false;
    const today = todayIso();
    if (t.due < today) return true;
    const dl = deadlineTime(t);
    return t.due === today && !!dl && dl < nowHm();
  }

  function typeInfo(name) { return state.types.find((x) => x.name === name); }
  function typeNames() { return state.types.map((x) => x.name); }
  function hasDir(type) { return !!(typeInfo(type) || {}).dir; }
  function dirHtml(t) {
    if (!t.direction || !hasDir(t.type)) return "";
    return `<span class="dir ${t.direction === "Gelen" ? "dir-in" : "dir-out"}">${t.direction === "Gelen" ? "↓" : "↑"} ${esc(t.direction)}</span>`;
  }
  function isVisit(type) { return !!(typeInfo(type) || {}).visit; }

  // Okul, yer ve öğrenci sayısı tek satırda
  function visitHtml(t) {
    const parts = [t.type, t.school && !t.title.includes(t.school) ? t.school : "", t.place, t.count ? `${t.count} öğrenci` : ""].filter(Boolean);
    const dir = dirHtml(t);
    return parts.length || dir ? `<div class="t-note">${dir}${esc(parts.join(" · "))}</div>` : "";
  }

  function isActive(t) { return t.status !== "İptal"; }

  function addDays(iso, n) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  }

  function safeLink(url) {
    return /^https?:\/\/[^\s"'<>]+$/i.test(String(url || "").trim()) ? String(url).trim() : "";
  }

  function linkHtml(t) {
    const url = safeLink(t.link);
    return url ? `<a class="t-link" href="${esc(url)}" target="_blank" rel="noopener" title="Bağlantıyı aç" aria-label="Bağlantıyı aç"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></a>` : "";
  }

  function repeatHtml(t) {
    return t.repeat ? `<span class="t-repeat" title="${esc(t.repeat)} tekrar eder"><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>${esc(t.repeat)}</span>` : "";
  }

  // Zamanında bitirme oranı ve ortalama gecikme (biten geç işler + hâlâ geciken işler)
  function metrics(list) {
    const today = todayIso();
    const finished = list.filter((t) => t.done && t.due && t.doneDate);
    const onTime = finished.filter((t) => t.doneDate <= t.due).length;
    const delays = [
      ...finished.filter((t) => t.doneDate > t.due).map((t) => daysBetween(t.due, t.doneDate)),
      ...list.filter(isLate).map((t) => daysBetween(t.due, today))
    ];
    return {
      onTimePct: finished.length ? pct(onTime, finished.length) : null,
      finished: finished.length,
      avgDelay: delays.length ? Math.round((delays.reduce((a, b) => a + b, 0) / delays.length) * 10) / 10 : 0,
      delayed: delays.length
    };
  }

  function bucketOf(t) {
    if (t.done) return "done";
    if (isLate(t)) return "late";
    if (t.status === "Devam Ediyor") return "prog";
    return "todo";
  }

  function pct(n, total) { return total ? Math.round((n / total) * 100) : 0; }

  function unitColor(unit) {
    const i = state.units.indexOf(unit);
    return i >= 0 && i < 8 ? `var(--c${i + 1})` : "var(--neutral)";
  }

  function initials(name) {
    return String(name || "?").split(/\s+/).filter(Boolean).slice(0, 2)
      .map((w) => w[0].toLocaleUpperCase("tr-TR")).join("");
  }

  function avatar(unit, small) {
    return `<span class="avatar${small ? " sm" : ""}" style="--u:${unitColor(unit)}" aria-hidden="true">${esc(initials(unit))}</span>`;
  }

  function dueInfo(t) {
    if (t.done) return { cls: "done", text: t.doneDate ? `${fmtDate(t.doneDate)} bitti` : "Bitti" };
    if (!t.due) return null;
    const diff = daysBetween(todayIso(), t.due);
    if (t.status === "İptal") return null;
    if (diff < 0) return { cls: "late", text: `${-diff} gün gecikti` };
    if (diff === 0) {
      const dl = deadlineTime(t);
      if (!dl) return { cls: "soon", text: "Bugün" };
      const left = minutesBetween(nowHm(), dl);
      if (left < 0) return { cls: "late", text: `${fmtMinutes(-left)} gecikti` };
      return { cls: "soon", text: left <= 120 ? `${fmtMinutes(left)} kaldı` : `Bugün ${timeRange(t)}` };
    }
    if (diff === 1) return { cls: "soon", text: timeRange(t) ? `Yarın ${timeRange(t)}` : "Yarın" };
    return { cls: diff <= 7 ? "soon" : "ok", text: `${diff} gün kaldı` };
  }

  function dueHtml(t) {
    const info = dueInfo(t);
    const tr = timeRange(t);
    return `<div class="due"><span>${fmtDate(t.due) || "—"}${tr ? ` <span class="t-time">${esc(tr)}</span>` : ""}</span>${info ? `<span class="due-rel ${info.cls}">${info.text}</span>` : ""}</div>`;
  }

  function prioHtml(p) {
    return `<span class="prio p-${esc(p)}"><i aria-hidden="true"><b></b><b></b><b></b></i>${esc(p)}</span>`;
  }

  function statusHtml(s) {
    return `<span class="pill st-${esc(String(s).replace(/\s/g, ""))}">${esc(s)}</span>`;
  }

  // ---- Yetki: görevi açan düzenler, görevli tamamlar, diğerleri görür (Kod.gs aynı kuralı uygular) ----

  function isMine(t) { return people(t.unit).includes(state.me.name); }

  // Görevlilerin simgeleri ve adları
  function avatars(t) { const list = people(t.unit); return list.length > 1 ? `<span class="avs">${list.map((u) => avatar(u, true)).join("")}</span>` : avatar(t.unit, true); }
  function isWholeTeam(unit) { const list = people(unit); return state.units.length > 1 && state.units.every((u) => list.includes(u)); }
  function whoHtml(t) {
    const names = isWholeTeam(t.unit) ? "Tüm ekip" : people(t.unit).map((u) => `<span>${esc(u)}</span>`).join(", ");
    return `<span class="unit-cell" title="${esc(t.unit)}">${avatars(t)}<span class="who-names">${names}</span></span>`;
  }

  function canEdit(t) { return !t.createdBy || t.createdBy === state.me.name || !state.units.includes(t.createdBy); }
  function canWork(t) { return canEdit(t) || isMine(t); }
  function canDone(t) { return isMine(t); }
  // Tamamlamayı yalnızca görevli yapar; açan kişi tamamlanmış görevi yeniden açabilir
  function tickAttr(t) { return `${t.done ? "checked" : ""}${canDone(t) || (t.done && canEdit(t)) ? "" : ` disabled title="Yalnızca görevlendirilen kişi tamamlayabilir"`}`; }
  function openLabel(t) { return canWork(t) ? "Düzenle" : "Görüntüle"; }

  // ---- Alt iş yardımcıları --------------------------------------------------

  function subNum(x) { return parseInt(String(x.id).split(".").pop(), 10) || 0; }

  function subsOf(taskId) {
    return state.subs.filter((x) => x.taskId === taskId).sort((a, b) => subNum(a) - subNum(b));
  }

  function subDueCls(x) {
    if (x.done) return "done";
    const diff = daysBetween(todayIso(), x.due);
    return diff < 0 ? "late" : diff <= 7 ? "soon" : "ok";
  }

  function subProgressHtml(t, asButton) {
    const list = subsOf(t.id);
    if (!state.features.subtasks || !list.length) return "";
    const d = list.filter((x) => x.done).length;
    const open = state.expanded.has(t.id);
    const inner = `${asButton ? '<span class="chev" aria-hidden="true">▸</span>' : ""}${d}/${list.length} alt iş<span class="mini"><i style="width:${pct(d, list.length)}%"></i></span>`;
    return asButton
      ? `<button type="button" class="sub-progress ${open ? "open" : ""}" data-action="expand" aria-expanded="${open}">${inner}</button>`
      : `<span class="sub-progress">${inner}</span>`;
  }

  function subItemHtml(x, opts) {
    opts = opts || {};
    return `<li class="${x.done ? "done" : ""}" data-sub="${esc(x.id || "")}"${opts.pending != null ? ` data-pending="${opts.pending}"` : ""}>
      <input class="tick" type="checkbox" data-action="sub-toggle" ${x.done ? "checked" : ""}${opts.locked ? " disabled" : ""} aria-label="Alt iş tamamlandı">
      <span class="sub-title">${esc(x.title)}</span>
      ${x.due ? `<span class="due-rel ${subDueCls(x)}">${fmtDate(x.due)}</span>` : "<span></span>"}
      ${opts.deletable ? '<button type="button" class="sub-del" data-action="sub-delete" title="Alt işi sil" aria-label="Alt işi sil">×</button>' : "<span></span>"}
    </li>`;
  }

  let toastTimer;
  function toast(msg, isError) {
    const el = $("#toast");
    el.textContent = msg;
    el.className = "toast show" + (isError ? " error" : "");
    // Popover olarak gösterilince açık bir pencerenin (dialog) da üstünde görünür.
    if (el.showPopover) { try { el.hidePopover(); } catch (_) {} try { el.showPopover(); } catch (_) {} }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.className = "toast";
      if (el.hidePopover) { try { el.hidePopover(); } catch (_) {} }
    }, isError ? 6000 : 2500);
  }

  function show(id) {
    for (const s of ["#lockView", "#appView", "#loading"]) $(s).hidden = s !== id;
    $("#mainNav").hidden = id !== "#appView";
    $("#heroBody").hidden = id !== "#appView" || state.page === "report";
  }

  function fillSelect(sel, items, allLabel) {
    const current = sel.value;
    sel.innerHTML = (allLabel ? `<option value="">${esc(allLabel)}</option>` : "") +
      items.map((i) => `<option>${esc(i)}</option>`).join("");
    if ([...sel.options].some((o) => o.value === current)) sel.value = current;
  }

  function setFilters({ unit = "", status = "", overdue = false, hideDone = true } = {}) {
    $("#unitFilter").value = unit;
    $("#statusFilter").value = status;
    $("#typeFilter").value = "";
    $("#dirFilter").value = "";
    $("#overdueOnly").checked = overdue;
    $("#hideDone").checked = hideDone;
    $("#search").value = "";
    renderFiltered();
  }

  // ---- Görünüm: üst bant ----------------------------------------------------

  function renderHero() {
    const now = new Date();
    const h = now.getHours();
    const greet = h < 5 ? "İyi geceler" : h < 12 ? "Günaydın" : h < 18 ? "İyi günler" : h < 22 ? "İyi akşamlar" : "İyi geceler";
    $("#heroDate").textContent = now.toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric", weekday: "long" });
    $("#heroGreeting").textContent = `${greet}, ${state.me.name}`;

    const active = state.tasks.filter(isActive);
    const open = active.filter((t) => !t.done);
    const late = open.filter(isLate).length;
    const week = open.filter((t) => t.due && !isLate(t) && daysBetween(todayIso(), t.due) <= 7).length;
    let s = `Ekipte <b>${open.length} açık iş</b> var. `;
    s += late ? `<b class="late">${late} iş gecikmiş</b>` : "Geciken iş yok";
    s += week ? `, ${week} iş önümüzdeki 7 günde.` : ".";
    $("#heroSummary").innerHTML = s;

    const done = active.length - open.length;
    const p = pct(done, active.length);
    const m = metrics(active);
    const r = 52, c = 2 * Math.PI * r;
    $("#heroRing").innerHTML = `
      <svg width="132" height="132" viewBox="0 0 132 132" role="img" aria-label="Tamamlanma oranı yüzde ${p}">
        <circle class="ring-track" cx="66" cy="66" r="${r}" fill="none" stroke-width="12"/>
        <circle class="ring-value" cx="66" cy="66" r="${r}" fill="none" stroke-width="12" stroke-linecap="round"
          stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - p / 100)}" transform="rotate(-90 66 66)"/>
        <text class="ring-num" x="66" y="68" text-anchor="middle">%${p}</text>
        <text class="ring-cap" x="66" y="86" text-anchor="middle">TAMAMLANDI</text>
      </svg>
      <div class="ring-legend">
        <span><b>${done}</b> / ${active.length} iş bitti</span>
        ${m.onTimePct !== null ? `<span title="Tarihi olan ve biten ${m.finished} işten zamanında bitenlerin oranı">Zamanında bitirme <b>%${m.onTimePct}</b></span>` : ""}
        ${m.delayed ? `<span title="Geç biten ve hâlâ geciken ${m.delayed} işin ortalaması">Ort. gecikme <b>${String(m.avgDelay).replace(".", ",")} gün</b></span>` : ""}
      </div>`;
  }

  // ---- Görünüm: kartlar ve içgörüler ------------------------------------------

  function renderStats() {
    const active = state.tasks.filter(isActive);
    const done = active.filter((t) => t.done).length;
    const open = active.filter((t) => !t.done);
    const lateList = open.filter(isLate);
    const today = todayIso();
    const maxLate = lateList.reduce((m, t) => Math.max(m, daysBetween(t.due, today)), 0);
    const soon = open.filter((t) => t.due && !isLate(t) && daysBetween(today, t.due) <= 7).length;
    const high = open.filter((t) => t.priority === "Yüksek").length;

    const f = { status: $("#statusFilter").value, overdue: $("#overdueOnly").checked };
    const cards = [
      { k: "total", cls: "s-total", label: "Toplam iş", value: active.length,
        hint: `${state.units.length} kişiye dağıtıldı`, active: false },
      { k: "done", cls: "s-done", label: "Tamamlanan", value: done,
        hint: `Tamamlanma oranı %${pct(done, active.length)}`, active: f.status === "Tamamlandı" },
      { k: "open", cls: "s-open", label: "Açık", value: open.length,
        hint: high ? `${high} tanesi yüksek öncelikli` : `${soon} tanesi 7 gün içinde`, active: false },
      { k: "late", cls: "s-late", label: "Geciken", value: lateList.length,
        hint: lateList.length ? `En uzun gecikme ${maxLate} gün` : "Günü geçen iş yok", active: f.overdue }
    ];
    $("#stats").innerHTML = cards.map((c) => `
      <button class="stat ${c.cls} ${c.active ? "active" : ""}" data-stat="${c.k}" title="Listeyi süz">
        <span class="stat-icon">${icon(c.k)}</span>
        <span class="label">${c.label}</span>
        <span class="value">${c.value}</span>
        <span class="hint">${c.hint}</span>
      </button>`).join("");
  }

  function renderUnitProgress() {
    const unitFilter = $("#unitFilter").value;
    const units = [...new Set([...state.units, ...state.tasks.flatMap((t) => people(t.unit))])];
    const rows = units.map((u) => {
      const list = state.tasks.filter((t) => people(t.unit).includes(u) && isActive(t));
      const n = { done: 0, prog: 0, late: 0, todo: 0 };
      list.forEach((t) => n[bucketOf(t)]++);
      const w = (x) => (list.length ? (x / list.length) * 100 : 0);
      const um = metrics(list);
      const tip = `<b>${esc(u)}</b><br>${n.done} tamamlandı · ${n.prog} devam ediyor<br>${n.late} gecikmiş · ${n.todo} başlanmadı` +
        (um.onTimePct !== null ? `<br>Zamanında bitirme %${um.onTimePct}` : "") +
        (um.delayed ? ` · ort. gecikme ${String(um.avgDelay).replace(".", ",")} gün` : "");
      return `<button class="unit-row ${unitFilter === u ? "active" : ""}" data-unit="${esc(u)}" data-tip="${esc(tip)}">
        ${avatar(u)}
        <span class="unit-name">${esc(u)}</span>
        <span class="unit-pct">%${pct(n.done, list.length)}</span>
        <span class="unit-meta">
          <span class="bar">
            ${n.done ? `<span class="done" style="width:${w(n.done)}%"></span>` : ""}
            ${n.prog ? `<span class="prog" style="width:${w(n.prog)}%"></span>` : ""}
            ${n.late ? `<span class="late" style="width:${w(n.late)}%"></span>` : ""}
          </span>
          <span class="unit-nums">${n.done}/${list.length}${n.late ? ` · <span class="late-n">${n.late} gecikmiş</span>` : ""}</span>
        </span>
      </button>`;
    });
    $("#unitProgress").innerHTML = rows.join("") || `<p class="no-rows">Henüz kimse yok.</p>`;
  }

  function renderStatusChart() {
    const active = state.tasks.filter(isActive);
    const counts = Object.fromEntries(BUCKETS.map((b) => [b.key, 0]));
    active.forEach((t) => counts[bucketOf(t)]++);
    const total = active.length;
    const r = 58, c = 2 * Math.PI * r, gap = total > 1 ? 3 : 0;
    let offset = 0;
    const segs = BUCKETS.filter((b) => counts[b.key]).map((b) => {
      const len = (counts[b.key] / total) * c;
      const dash = Math.max(len - gap, 0.5);
      const tip = `<b>${b.label}</b><br>${counts[b.key]} iş · %${pct(counts[b.key], total)}`;
      const s = `<circle class="seg" data-bucket="${b.key}" data-tip="${esc(tip)}" cx="80" cy="80" r="${r}" fill="none"
        stroke="${b.color}" stroke-width="18" stroke-dasharray="${dash} ${c - dash}" stroke-dashoffset="${-offset}"
        transform="rotate(-90 80 80)"/>`;
      offset += len;
      return s;
    }).join("");
    $("#statusChart").innerHTML = `
      <svg class="donut" width="160" height="160" viewBox="0 0 160 160" role="img" aria-label="Durum dağılımı">
        <circle cx="80" cy="80" r="${r}" fill="none" stroke="var(--surface-2)" stroke-width="18"/>
        ${segs}
        <text class="donut-num" x="80" y="84" text-anchor="middle">${total}</text>
        <text class="donut-cap" x="80" y="102" text-anchor="middle">iş</text>
      </svg>
      <ul class="legend">
        ${BUCKETS.map((b) => `<li data-bucket="${b.key}" title="Listeyi süz">
          <span class="sw" style="background:${b.color}"></span><span>${b.label}</span>
          <span class="n">${counts[b.key]}</span><span class="p">%${pct(counts[b.key], total)}</span></li>`).join("")}
      </ul>`;
  }

  function renderUpcoming() {
    const today = todayIso();
    const list = state.tasks
      .filter((t) => !t.done && isActive(t) && t.due && daysBetween(today, t.due) <= 7)
      .sort((a, b) => (a.due < b.due ? -1 : 1));
    $("#upcoming").innerHTML = list.map((t) => {
      const [, m, d] = t.due.split("-");
      const info = dueInfo(t);
      const calCls = isLate(t) ? "late" : t.due === today ? "today" : "";
      return `<li data-id="${esc(t.id)}" title="Açmak için tıklayın">
        <div class="cal ${calCls}"><div class="m">${MONTHS[+m - 1]}</div><div class="d">${+d}</div></div>
        <div style="min-width:0">
          <div class="up-title">${esc(t.title)}</div>
          <div class="up-meta">${avatars(t)}<span>${isWholeTeam(t.unit) ? "Tüm ekip" : esc(t.unit)}</span>
            <span class="due-rel ${info.cls}">${info.text}</span></div>
        </div>
      </li>`;
    }).join("") || `<li class="up-empty">Önümüzdeki 7 günde iş yok.</li>`;
  }

  // ---- Görünüm: görev listesi ve pano -----------------------------------------

  function filteredTasks() {
    const q = $("#search").value.trim().toLocaleLowerCase("tr-TR");
    const unit = $("#unitFilter").value;
    const status = $("#statusFilter").value;
    const type = $("#typeFilter").value;
    const dir = $("#dirFilter").value;
    const overdueOnly = $("#overdueOnly").checked;
    const hideDone = $("#hideDone").checked;
    const { key, desc } = state.sort;
    const prioRank = (p) => { const i = cfg.priorities.indexOf(p); return i < 0 ? 99 : i; };

    return state.tasks
      .filter((t) => !unit || people(t.unit).includes(unit))
      .filter((t) => !status || t.status === status)
      .filter((t) => !type || t.type === type)
      .filter((t) => !dir || (t.direction === dir && hasDir(t.type)))
      .filter((t) => !overdueOnly || isLate(t))
      .filter((t) => !hideDone || !t.done || status === "Tamamlandı") // durum açıkça seçildiyse tamamlananlar görünür
      .filter((t) => !q || [t.id, t.title, t.note, t.unit, t.type, hasDir(t.type) ? t.direction : "", t.school, t.place, t.contact].join(" ").toLocaleLowerCase("tr-TR").includes(q))
      .sort((a, b) => {
        let va = a[key] ?? "", vb = b[key] ?? "";
        if (key === "priority") { va = prioRank(va); vb = prioRank(vb); }
        if (key === "due") { const r = byDueTime(a, b); return desc ? -r : r; }
        const r = va < vb ? -1 : va > vb ? 1 : 0;
        return desc ? -r : r;
      });
  }

  function renderTable(rows) {
    $("#taskBody").innerHTML = rows.map((t) => {
      const open = state.features.subtasks && state.expanded.has(t.id) && subsOf(t.id).length;
      return `
      <tr class="${t.done ? "is-done" : ""} ${isLate(t) ? "is-late" : ""}" data-id="${esc(t.id)}">
        <td class="c-done"><input class="tick" type="checkbox" data-action="toggle" ${tickAttr(t)} aria-label="${esc(t.id)} tamamlandı"></td>
        <td class="t-id">${esc(t.id)}</td>
        <td class="c-title"><div class="t-title">${esc(t.title)}${linkHtml(t)}${repeatHtml(t)}</div>${visitHtml(t)}${t.note ? `<div class="t-note">${esc(t.note)}</div>` : ""}${subProgressHtml(t, true)}</td>
        <td>${whoHtml(t)}</td>
        <td>${prioHtml(t.priority)}</td>
        <td>${dueHtml(t)}</td>
        <td>${statusHtml(t.status)}</td>
        <td class="c-act"><button class="btn small ghost" data-action="edit">${openLabel(t)}</button></td>
      </tr>${open ? `
      <tr class="sub-row" data-parent="${esc(t.id)}">
        <td class="c-done"></td>
        <td colspan="7">
          <ul class="sub-list">${subsOf(t.id).map((x) => subItemHtml(x, { locked: !canDone(t) })).join("")}</ul>
          <form class="sub-inline" data-task="${esc(t.id)}"${canEdit(t) ? "" : " hidden"}>
            <input name="title" type="text" placeholder="Yeni alt iş ekle…" aria-label="Yeni alt iş">
            <button type="submit" class="btn small">Ekle</button>
          </form>
        </td>
      </tr>` : ""}`;
    }).join("");

    document.querySelectorAll(".tasks th[data-sort]").forEach((th) => {
      th.classList.toggle("sorted", th.dataset.sort === state.sort.key);
      th.classList.toggle("desc", th.dataset.sort === state.sort.key && state.sort.desc);
    });
  }

  function renderBoard(rows) {
    const cols = cfg.statuses.filter((s) => s !== "İptal" || rows.some((t) => t.status === "İptal"));
    $("#boardView").innerHTML = cols.map((s) => {
      const items = rows.filter((t) => t.status === s);
      return `<section class="col" data-status="${esc(s)}">
        <div class="col-head">${statusHtml(s)}<span class="n">${items.length}</span></div>
        ${items.map((t) => {
          const info = dueInfo(t);
          return `<article class="card ${t.done ? "is-done" : ""} ${isLate(t) ? "is-late" : ""}" draggable="${canWork(t)}" data-id="${esc(t.id)}">
            <div class="card-top">
              <input class="tick" type="checkbox" data-action="toggle" ${tickAttr(t)} aria-label="${esc(t.id)} tamamlandı">
              <div class="card-title">${esc(t.title)}${linkHtml(t)}${repeatHtml(t)}${subProgressHtml(t, false) ? `<div>${subProgressHtml(t, false)}</div>` : ""}</div>
            </div>
            ${visitHtml(t)}
            <div class="card-foot">
              ${whoHtml(t)}
              ${prioHtml(t.priority)}
            </div>
            <div class="card-foot">
              <span>${esc(t.id)}</span>
              ${info ? `<span class="due-rel ${info.cls}">${info.text}</span>` : ""}
            </div>
            <label class="card-move">Taşı:
              <select data-action="move"${canWork(t) ? "" : " disabled"} aria-label="${esc(t.id)} durumunu değiştir">
                ${cfg.statuses.map((x) => `<option${x === t.status ? " selected" : ""}${x === "Tamamlandı" && !t.done && !canDone(t) ? " disabled" : ""}>${esc(x)}</option>`).join("")}
              </select>
            </label>
          </article>`;
        }).join("") || `<div class="col-empty">${s === "Tamamlandı" && $("#hideDone").checked ? "Tamamlananlar gizli" : "Buraya sürükleyin"}</div>`}
      </section>`;
    }).join("");
  }

  // ---- Görünüm: zaman çizelgesi (Gantt) ------------------------------------------
  // Çubuk: atama tarihinden termine planlanan süre, rengi duruma göre. Kırmızı uzantı: termini aşan kısım
  // (biten işte tamamlanma tarihine, açık işte bugüne kadar). Elmas: alt iş terminleri.

  function ganttItems(rows) {
    const today = todayIso();
    return rows.filter((t) => t.assigned || t.due).map((t) => {
      let start = t.assigned || t.due, end = t.due || t.assigned;
      if (end < start) [start, end] = [end, start];
      let over = "";
      if (t.done && t.doneDate && t.due && t.doneDate > t.due) over = t.doneDate;
      else if (isLate(t)) over = today;
      return { t, start, end, over };
    }).sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : 1));
  }

  function renderGantt(rows) {
    const el = $("#ganttView");
    const items = ganttItems(rows);
    const zoom = state.ganttZoom;
    const controls = `<div class="g-tools">
        <div class="seg" role="group" aria-label="Ölçek">
          ${[["day", "Gün"], ["week", "Hafta"], ["month", "Ay"]].map(([k, l]) =>
            `<button type="button" class="seg-btn ${zoom === k ? "active" : ""}" data-zoom="${k}">${l}</button>`).join("")}
        </div>
        <button type="button" class="btn small" data-gantt="today">Bugüne git</button>
        <ul class="g-legend" aria-label="Açıklama">
          <li><i class="g-sw done"></i>Tamamlandı</li><li><i class="g-sw prog"></i>Devam ediyor</li>
          <li><i class="g-sw todo"></i>Başlanmadı</li><li><i class="g-sw over"></i>Gecikme</li>
          <li><i class="g-sw sub"></i>Alt iş</li>
        </ul>
      </div>`;
    if (!items.length) {
      el.innerHTML = controls + `<p class="no-rows">Tarihi olan görev yok.</p>`;
      return;
    }
    const today = todayIso();
    let min = items.reduce((m, i) => (i.start < m ? i.start : m), today);
    let max = items.reduce((m, i) => [i.end, i.over || i.end].reduce((a, b) => (b > a ? b : a), m), today);
    min = addDays(min, -3);
    const dow = (new Date(min + "T00:00:00Z").getUTCDay() + 6) % 7; // 0 = Pazartesi
    min = addDays(min, -dow);
    max = addDays(max, 10);
    const day = GANTT_ZOOM[zoom];
    const days = daysBetween(min, max) + 1;
    const width = days * day;
    const x = (iso) => daysBetween(min, iso) * day;

    // Üst ölçek: aylar ve günler / haftalar
    let months = "", ticks = "";
    for (let d = min; d <= max; ) {
      const [y, m] = d.split("-").map(Number);
      const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
      const end = next > max ? addDays(max, 1) : next;
      const w = daysBetween(d, end) * day;
      months += `<span class="g-month" style="left:${x(d)}px;width:${w}px">${w > 44 ? `${MONTHS[m - 1]} ${y}` : ""}</span>`;
      d = next;
    }
    for (let d = min, i = 0; d <= max; d = addDays(d, 1), i++) {
      const wd = i % 7;
      if (zoom === "day") ticks += `<span class="g-tick${wd > 4 ? " we" : ""}${d === today ? " now" : ""}" style="left:${x(d)}px;width:${day}px">${+d.slice(8)}</span>`;
      else if (wd === 0) ticks += `<span class="g-tick" style="left:${x(d)}px;width:${day * 7}px">${zoom === "week" ? `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1]}` : +d.slice(8)}</span>`;
    }

    const body = items.map(({ t, start, end, over }) => {
      const b = bucketOf(t) === "late" ? (t.status === "Devam Ediyor" ? "prog" : "todo") : bucketOf(t);
      const left = x(start), w = Math.max((daysBetween(start, end) + 1) * day, 6);
      const tip = `<b>${esc(t.id)} · ${esc(t.title)}</b><br>${esc(t.unit)}<br>${fmtDate(start)} → ${fmtDate(end)}` +
        (t.done ? `<br>Bitti: ${fmtDate(t.doneDate) || "—"}` : "") + (dueInfo(t) ? `<br>${dueInfo(t).text}` : "");
      const overHtml = over ? `<span class="g-over" style="left:${left + w + 2}px;width:${Math.max(daysBetween(end, over) * day - 2, 3)}px"></span>` : "";
      const subs = state.features.subtasks ? subsOf(t.id).filter((s) => s.due && s.due >= min && s.due <= max) : [];
      const subHtml = subs.map((s) => `<span class="g-sub${s.done ? " done" : ""}" style="left:${x(s.due) + day / 2 - 5}px" data-tip="${esc(`<b>${esc(s.id)}</b> ${esc(s.title)}<br>${fmtDate(s.due)}${s.done ? " · bitti" : ""}`)}"></span>`).join("");
      return `<div class="g-row${t.done ? " is-done" : ""}" data-id="${esc(t.id)}">
        <div class="g-label">${avatars(t)}<span class="g-title">${esc(t.title)}</span></div>
        <div class="g-track"><span class="g-bar ${b}" style="left:${left}px;width:${w}px" data-tip="${esc(tip)}"></span>${overHtml}${subHtml}</div>
      </div>`;
    }).join("");

    const prevScroll = el.querySelector(".g-scroll");
    const keep = prevScroll && prevScroll.dataset.scale === zoom ? prevScroll.scrollLeft : null;
    el.innerHTML = controls + `<div class="g-scroll" data-scale="${zoom}" style="--day:${day}px;--w:${width}px">
      <div class="g-inner">
        <div class="g-head"><div class="g-corner">Görev</div><div class="g-scale"><div class="g-months">${months}</div><div class="g-ticks">${ticks}</div></div></div>
        <div class="g-body">${body}<span class="g-today" style="left:calc(var(--label) + ${x(today) + day / 2}px)" title="Bugün"></span></div>
      </div>
    </div>`;
    const sc = el.querySelector(".g-scroll");
    sc.dataset.todayX = x(today);
    sc.scrollLeft = keep !== null ? keep : Math.max(x(today) - sc.clientWidth / 3, 0);
  }

  // ---- Görünüm: gün (saatlik çizelge) ------------------------------------------------

  function agendaItemHtml(t) {
    const info = dueInfo(t);
    const tr = timeRange(t);
    return `<div class="ag-item ${t.done ? "is-done" : ""} ${isLate(t) ? "is-late" : ""}" data-id="${esc(t.id)}">
      <input class="tick" type="checkbox" data-action="toggle" ${tickAttr(t)} aria-label="${esc(t.title)} tamamlandı">
      <div class="ag-main">
        <div class="ag-title">${esc(t.title)}${linkHtml(t)}</div>
        <div class="ag-meta">
          ${tr ? `<span class="t-time">${esc(tr)}</span>` : ""}
          ${whoHtml(t)}
          ${dirHtml(t)}${t.place ? `<span>${esc(t.place)}</span>` : ""}${t.count ? `<span>${esc(t.count)} öğrenci</span>` : ""}
          ${info ? `<span class="due-rel ${info.cls}">${info.text}</span>` : ""}
        </div>
      </div>
      <button type="button" class="btn small ghost" data-action="edit">${openLabel(t)}</button>
    </div>`;
  }

  function agendaSubHtml(x) {
    const parent = state.tasks.find((t) => t.id === x.taskId);
    return `<ul class="sub-list ag-subs">${subItemHtml(x, { locked: !!parent && !canDone(parent) }).replace("</li>", `<span class="ag-parent">${esc(parent ? parent.title : x.taskId)}</span></li>`)}</ul>`;
  }

  function dayLabel(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric", weekday: "long" });
  }

  function renderDay(rows) {
    const today = todayIso();
    const day = state.dayDate || today;
    const isToday = day === today;
    const onDay = rows.filter((t) => t.due === day && isActive(t));
    const timed = onDay.filter((t) => t.startTime || t.endTime).sort(byDueTime);
    const untimed = onDay.filter((t) => !t.startTime && !t.endTime);
    const late = isToday ? rows.filter((t) => isLate(t) && t.due < today).sort(byDueTime) : [];
    const subs = state.features.subtasks ? state.subs.filter((x) => x.due === day && rows.some((t) => t.id === x.taskId)) : [];

    // Çizelge saat aralığı: 08–18, saatli işler dışarı taşıyorsa genişler
    let from = 8, to = 18;
    timed.forEach((t) => {
      const s = parseInt(t.startTime || t.endTime, 10), e = parseInt(t.endTime || t.startTime, 10);
      from = Math.min(from, s);
      to = Math.max(to, e);
    });
    const nowH = new Date().getHours();
    const hours = [];
    for (let h = from; h <= to; h++) {
      const items = timed.filter((t) => parseInt(t.startTime || t.endTime, 10) === h);
      const cls = isToday && h === nowH ? "now" : isToday && h < nowH ? "past" : "";
      hours.push(`<div class="hour-row ${cls}">
        <div class="hour-label">${pad2(h)}:00${cls === "now" ? '<span class="now-tag">şimdi</span>' : ""}</div>
        <div class="hour-slot">${items.map(agendaItemHtml).join("")}</div>
      </div>`);
    }

    const section = (title, cls, body) => `<section class="day-sec ${cls}"><h3>${title}</h3>${body}</section>`;
    const done = onDay.filter((t) => t.done).length;
    $("#dayView").innerHTML = `
      <div class="day-nav">
        <button type="button" class="btn small" data-day="-1" aria-label="Önceki gün">‹</button>
        <div class="day-title"><b>${esc(dayLabel(day))}</b>${isToday ? '<span class="pill st-DevamEdiyor">Bugün</span>' : ""}</div>
        <button type="button" class="btn small" data-day="1" aria-label="Sonraki gün">›</button>
        ${isToday ? "" : '<button type="button" class="btn small" data-day="today">Bugüne dön</button>'}
        <span class="day-sum">${onDay.length ? `${done}/${onDay.length} tamamlandı` : ""}</span>
      </div>
      ${late.length ? section(`Gecikenler (${late.length})`, "late", late.map(agendaItemHtml).join("")) : ""}
      ${untimed.length ? section(`Gün içinde, saati belirtilmemiş (${untimed.length})`, "", untimed.map(agendaItemHtml).join("")) : ""}
      ${subs.length ? section(`Bu günün alt işleri (${subs.length})`, "", subs.map(agendaSubHtml).join("")) : ""}
      ${section("Saat çizelgesi", "hours", hours.join(""))}
      ${!onDay.length && !late.length ? '<p class="no-rows">Bu gün için planlanmış iş yok. </p>' : ""}`;
    if (isToday) {
      const nowRow = $("#dayView .hour-row.now");
      if (nowRow && !state.dayScrolled) { state.dayScrolled = true; nowRow.scrollIntoView({ block: "nearest" }); }
    }
  }

  // ---- Görünüm: aylık takvim -----------------------------------------------------------

  function renderMonth(rows) {
    const today = todayIso();
    const month = state.month || today.slice(0, 7);
    const [y, m] = month.split("-").map(Number);
    const first = `${month}-01`;
    const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
    const cells = Math.ceil((lead + count) / 7) * 7;
    let html = "", total = 0;
    for (let i = 0; i < cells; i++) {
      const day = addDays(first, i - lead);
      const items = rows.filter((t) => t.due === day && isActive(t)).sort(byDueTime);
      const inMonth = day.startsWith(month);
      if (inMonth) total += items.length;
      html += `<div class="m-day${inMonth ? "" : " out"}${day === today ? " now" : ""}${items.length ? "" : " empty"}" data-date="${day}">
        <div class="m-num"><span>${+day.slice(8)}</span><span class="m-long">${esc(dayLabel(day))}</span>
          <button type="button" class="m-add" data-add="${day}" aria-label="${esc(dayLabel(day))} gününe görev ekle">+</button></div>
        ${items.map((t) => `<button type="button" class="m-item${t.done ? " is-done" : ""}${isLate(t) ? " is-late" : ""}" style="--u:${unitColor(people(t.unit)[0])}" data-id="${esc(t.id)}"
          title="${esc([timeRange(t), t.title, t.unit].filter(Boolean).join(" · "))}">
          <span class="m-title">${t.startTime ? `<b>${esc(t.startTime)}</b> ` : ""}${esc(t.title)}</span><span class="m-who">${esc(t.unit)}</span></button>`).join("")}
      </div>`;
    }
    $("#monthView").innerHTML = `
      <div class="day-nav">
        <button type="button" class="btn small" data-month="-1" aria-label="Önceki ay">‹</button>
        <div class="day-title"><b>${new Date(y, m - 1, 1).toLocaleDateString("tr-TR", { month: "long", year: "numeric" })}</b></div>
        <button type="button" class="btn small" data-month="1" aria-label="Sonraki ay">›</button>
        ${month === today.slice(0, 7) ? "" : '<button type="button" class="btn small" data-month="0">Bu ay</button>'}
        <span class="day-sum">${total} iş</span>
      </div>
      <div class="m-grid"><div class="m-head">${["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"].map((d) => `<span>${d}</span>`).join("")}</div>${html}</div>
      ${total ? "" : '<p class="no-rows m-none">Bu ay için planlanmış iş yok.</p>'}`;
  }

  // ---- Günün açılış penceresi: gecikenler + bugün yapılacaklar --------------------------

  const TODAY_MUTE_KEY = "tanitim-bugun-gizle";

  function todayLists() {
    const today = todayIso();
    const late = state.tasks.filter((t) => isLate(t) && t.due < today).sort(byDueTime);
    const todayList = state.tasks.filter((t) => t.due === today && isActive(t)).sort(byDueTime);
    const activeIds = new Set(state.tasks.filter((t) => isActive(t)).map((t) => t.id));
    const subs = state.features.subtasks
      ? state.subs.filter((x) => x.due && x.due <= today && activeIds.has(x.taskId) && (!x.done || x.doneDate === today))
      : [];
    return { late, todayList, subs };
  }

  function renderToday() {
    if (!$("#todayDialog").open) return;
    const { late, todayList, subs } = todayLists();
    const openToday = todayList.filter((t) => !t.done).length;
    $("#todayDate").textContent = dayLabel(todayIso());
    const parts = [];
    if (late.length) parts.push(`<b class="late">${late.length} geciken</b>`);
    parts.push(openToday ? `<b>${openToday} iş</b> bugün bekliyor` : "Bugün için bekleyen iş kalmadı");
    if (todayList.length - openToday) parts.push(`${todayList.length - openToday} tanesi bitti`);
    $("#todaySummary").innerHTML = parts.join(" · ");
    const section = (title, cls, body) => `<section class="day-sec ${cls}"><h3>${title}</h3>${body}</section>`;
    $("#todayBody").innerHTML =
      (late.length ? section(`Süresi geçenler (${late.length})`, "late", late.map(agendaItemHtml).join("")) : "") +
      (todayList.length ? section(`Bugün (${todayList.length})`, "", todayList.map(agendaItemHtml).join("")) : "") +
      (subs.length ? section(`Alt işler (${subs.length})`, "", subs.map(agendaSubHtml).join("")) : "") ||
      '<p class="no-rows">Bugün için geciken ya da yapılacak iş yok.</p>';
  }

  function openToday() {
    try { $("#todayMute").checked = localStorage.getItem(TODAY_MUTE_KEY) === todayIso(); } catch (_) {}
    if (!$("#todayDialog").open) $("#todayDialog").showModal();
    renderToday();
  }

  // Her girişte (sekme açılışı ya da kilit açma) bir kez, "bugün bir daha gösterme" seçilmediyse
  function maybeShowToday() {
    if (state.todayShown) return;
    state.todayShown = true;
    try { if (localStorage.getItem(TODAY_MUTE_KEY) === todayIso()) return; } catch (_) {}
    const { late, todayList, subs } = todayLists();
    if (!late.length && !todayList.some((t) => !t.done) && !subs.some((x) => !x.done)) return;
    openToday();
  }

  // ---- Adres çubuğundaki filtreler: görünüm bağlantı olarak paylaşılabilir --------------

  function readUrlFilters() {
    const p = new URLSearchParams(location.search);
    return {
      unit: p.get("kisi") || "", status: p.get("durum") || "", q: p.get("ara") || "", type: p.get("tur") || "", dir: p.get("yon") || "",
      overdue: p.get("geciken") === "1", hideDone: p.get("gizle") !== "0", view: p.get("gorunum") || ""
    };
  }

  function syncUrl() {
    const p = new URLSearchParams();
    const set = (k, v) => { if (v) p.set(k, v); };
    set("kisi", $("#unitFilter").value);
    set("tur", $("#typeFilter").value);
    set("yon", $("#dirFilter").value);
    set("durum", $("#statusFilter").value);
    set("ara", $("#search").value.trim());
    set("geciken", $("#overdueOnly").checked ? "1" : "");
    set("gizle", $("#hideDone").checked ? "" : "0"); // tamamlananlar baştan gizlidir
    set("gorunum", state.page === "report" ? "rapor" : state.view !== "list" ? { board: "pano", gantt: "zaman", day: "gun", month: "takvim" }[state.view] : "");
    const qs = p.toString();
    const url = location.pathname + (qs ? "?" + qs : "") + location.hash;
    if (url !== location.pathname + location.search + location.hash) {
      try { history.replaceState(null, "", url); } catch (_) {}
    }
  }

  function setView(view) {
    state.view = ["list", "month", "day", "board", "gantt"].includes(view) ? view : "list";
    document.querySelectorAll(".toolbar .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === state.view));
  }

  function renderFiltered() {
    const rows = filteredTasks();
    const hidden = $("#hideDone").checked && $("#statusFilter").value !== "Tamamlandı" ? state.tasks.filter((t) => t.done).length : 0;
    $("#resultCount").textContent = `${rows.length} / ${state.tasks.length} görev` + (hidden ? ` · ${hidden} tamamlanan gizli` : "");
    $("#listView").hidden = state.view !== "list";
    $("#boardView").hidden = state.view !== "board";
    $("#ganttView").hidden = state.view !== "gantt";
    $("#dayView").hidden = state.view !== "day";
    $("#monthView").hidden = state.view !== "month";
    if (state.view === "list") renderTable(rows);
    else if (state.view === "board") renderBoard(rows);
    else if (state.view === "day") renderDay(rows);
    else if (state.view === "month") renderMonth(rows);
    else renderGantt(rows);
    $("#noRows").hidden = rows.length > 0 || state.view !== "list";
    renderToday();
    renderStats();
    renderUnitProgress();
    syncUrl();
  }

  function render() {
    fillSelect($("#unitFilter"), state.units, "Tüm ekip");
    fillSelect($("#statusFilter"), cfg.statuses, "Tüm durumlar");
    fillSelect($("#typeFilter"), typeNames(), "Tüm iş türleri");
    $("#dirFilter").hidden = !state.types.some((x) => x.dir);
    if ($("#dirFilter").hidden) $("#dirFilter").value = "";
    if (!state.filtersReady) { state.filtersReady = true; $("#unitFilter").value = ""; }
    if (state.urlFilters) {
      const f = state.urlFilters;
      state.urlFilters = null;
      if (state.units.includes(f.unit)) $("#unitFilter").value = f.unit;
      if (cfg.statuses.includes(f.status)) $("#statusFilter").value = f.status;
      if (typeInfo(f.type)) $("#typeFilter").value = f.type;
      if (!$("#dirFilter").hidden && ["Gelen", "Giden"].includes(f.dir)) $("#dirFilter").value = f.dir;
      $("#search").value = f.q;
      $("#overdueOnly").checked = f.overdue;
      $("#hideDone").checked = f.hideDone;
    }
    renderHero();
    renderStatusChart();
    renderUpcoming();
    renderFiltered();
    if (state.page === "report") renderPeriod();
  }

  // ---- Veri işlemleri ---------------------------------------------------------

  // quiet: arka planda yenile (yükleniyor ekranı gösterme, hata olursa sessiz kal)
  async function load(quiet) {
    if (!state.store || state.loading) return;
    state.loading = true;
    if (!quiet) show("#loading");
    try {
      const data = await state.store.load();
      state.loadedAt = Date.now();
      state.tasks = data.tasks;
      state.units = data.units;
      state.mail = data.mail || null;
      state.invite = !!data.invite; // Kaydederken takvim daveti
      state.multi = !!data.multi; // E-Tablodaki kod eski sürümse göreve tek kişi atanır
      $("#mailBtn").hidden = !state.mail; // E-Tablodaki kod eski sürümse e-posta yoktur
      state.types = data.types || defaultTypes(cfg);
      state.unitInfo = data.unitInfo;
      state.me = data.me;
      state.subs = data.subs || [];
      state.features = state.store.features || {};
      $("#unitsBtn").hidden = !state.features.units;
      $("#typesBtn").hidden = !data.types; // E-Tablodaki kod eski sürümse düzenleme kapalıdır
      document.querySelectorAll("[data-feature]").forEach((el) => { el.hidden = !state.features[el.dataset.feature]; });
      $("#userName").textContent = state.me.name;
      renderDemoUsers();
      render();
      show("#appView");
      $("#todayBtn").hidden = false;
      if (!quiet) maybeShowToday();
    } catch (e) {
      console.error(e);
      if (sessionEnded(e)) return;
      if (!quiet) { show("#appView"); toast(e.message || String(e), true); }
    } finally {
      state.loading = false;
    }
  }

  // Sekmeye dönünce ve açıkken 5 dakikada bir başkalarının değişikliklerini getir
  function startAutoRefresh() {
    const due = () => document.visibilityState === "visible" && state.store && !$("#appView").hidden &&
      !document.querySelector("dialog[open]") && Date.now() - state.loadedAt > 60000;
    document.addEventListener("visibilitychange", () => { if (due()) load(true); });
    setInterval(() => { if (due() && Date.now() - state.loadedAt > REFRESH_MS) load(true); }, 30000);
  }

  // base: görevin düzenlemeye başlandığı andaki hali (aynı anda düzenleme kontrolü için)
  async function saveTask(task, isNew, base, calendar) {
    try {
      let saved = task;
      if (isNew) {
        saved = await state.store.addTask(task, calendar);
        const note = mailedNote(saved);
        state.tasks.push(saved);
        toast(`${saved.id} eklendi${note.text}`, note.bad);
      } else {
        const i = state.tasks.findIndex((t) => t.id === task.id);
        const prev = base || state.tasks[i];
        saved = { ...task, ...(await state.store.updateTask(task, prev.updatedAt || "", calendar)) };
        const note = mailedNote(saved);
        state.tasks[i] = saved;
        const next = saved.spawned;
        delete saved.spawned;
        if (next) state.tasks.push(next);
        toast(next ? `${task.id} tamamlandı. Tekrar eden görev ${fmtDate(next.due)} için yeniden açıldı.` : `${task.id} kaydedildi${note.text}`, note.bad);
      }
      render();
      return saved;
    } catch (e) {
      console.error(e);
      if (sessionEnded(e)) return null;
      toast(e.message || String(e), true);
      if (e.conflict) {
        await load(true);
        if ($("#taskDialog").open) $("#taskDialog").close();
      } else {
        render();
      }
      return null;
    }
  }

  function withStatus(t, status) {
    const u = { ...t, status, done: status === "Tamamlandı" };
    if (u.done && !u.doneDate) u.doneDate = todayIso();
    if (!u.done) u.doneDate = "";
    return u;
  }

  async function toggleDone(id, checkbox) {
    const t = state.tasks.find((x) => x.id === id);
    if (!t) return;
    checkbox.disabled = true;
    const status = checkbox.checked ? "Tamamlandı" : (t.status === "Tamamlandı" ? "Devam Ediyor" : t.status);
    await saveTask(withStatus({ ...t, doneDate: checkbox.checked ? todayIso() : "" }, status), false);
  }

  async function moveTo(id, status) {
    const t = state.tasks.find((x) => x.id === id);
    if (!t || t.status === status || !canWork(t)) return;
    if (status === "Tamamlandı" && !canDone(t)) { toast(`Görevi yalnızca görevlendirilen kişi (${t.unit}) tamamlayabilir.`, true); return; }
    await saveTask(withStatus(t, status), false);
  }

  // ---- Alt iş işlemleri --------------------------------------------------------

  async function addSubFor(taskId, sub) {
    const title = String(sub.title || "").trim();
    if (!title) return null;
    try {
      const saved = await state.store.addSub({ taskId, title, due: sub.due || "", done: !!sub.done, doneDate: sub.done ? todayIso() : "" });
      state.subs.push(saved);
      return saved;
    } catch (e) {
      console.error(e);
      toast(e.message || String(e), true);
      return null;
    }
  }

  async function toggleSub(id, checkbox) {
    const x = state.subs.find((y) => y.id === id);
    if (!x) return;
    checkbox.disabled = true;
    const updated = { ...x, done: checkbox.checked, doneDate: checkbox.checked ? todayIso() : "" };
    try {
      await state.store.updateSub(updated);
      Object.assign(x, updated);
      const parent = state.tasks.find((t) => t.id === x.taskId);
      if (updated.done && parent && !parent.done && subsOf(x.taskId).every((y) => y.done)) {
        toast(`Tüm alt işler bitti. ${parent.id} numaralı görevi de tamamlandı olarak işaretleyebilirsiniz.`);
      }
    } catch (e) {
      console.error(e);
      toast(e.message || String(e), true);
    }
    renderFiltered();
    renderDialogSubs();
  }

  async function deleteSub(id) {
    try {
      await state.store.deleteSub(id);
      state.subs = state.subs.filter((x) => x.id !== id);
    } catch (e) {
      console.error(e);
      toast(e.message || String(e), true);
    }
    renderFiltered();
    renderDialogSubs();
  }

  function renderDialogSubs() {
    const sec = $("#subsSection");
    sec.hidden = !state.features.subtasks;
    if (sec.hidden || !$("#taskDialog").open) return;
    const list = state.editingId ? subsOf(state.editingId) : state.pendingSubs;
    const base = state.editingId ? state.dialogBase : null, own = !base || canEdit(base);
    const preset = own ? presetItems() : [];
    sec.querySelector(".sub-add-row").hidden = !own;
    $("#presetBtn").hidden = !preset.length;
    $("#subsList").innerHTML = list.map((x, i) =>
      subItemHtml(x, { deletable: own, locked: base ? !canDone(base) : !isMine({ unit: $("#taskForm").unit.value }), pending: state.editingId ? null : i })).join("") ||
      `<li class="sub-empty">Henüz alt iş yok.</li>`;
    const d = list.filter((x) => x.done).length;
    $("#subsCount").textContent = list.length ? `${d}/${list.length} tamamlandı` : "";
  }

  // Seçili iş türünün hazır listesinden henüz eklenmemiş olanlar
  function presetItems() {
    const have = (state.editingId ? subsOf(state.editingId) : state.pendingSubs).map((x) => x.title);
    return ((typeInfo($("#taskForm").type.value) || {}).list || []).filter((title) => !have.includes(title));
  }

  async function addPreset() {
    const items = presetItems();
    if (state.editingId) {
      $("#presetBtn").disabled = true;
      for (const title of items) if (!(await addSubFor(state.editingId, { title }))) break;
      $("#presetBtn").disabled = false;
      renderFiltered();
    } else {
      items.forEach((title) => state.pendingSubs.push({ title, due: "", done: false }));
    }
    renderDialogSubs();
  }

  async function addSubFromDialog() {
    const titleEl = $("#subTitle");
    const title = titleEl.value.trim();
    if (!title) { titleEl.focus(); return; }
    const sub = { title, due: $("#subDue").value, done: false };
    if (state.editingId) {
      const btn = $("#subAddBtn");
      btn.disabled = true;
      const saved = await addSubFor(state.editingId, sub);
      btn.disabled = false;
      if (!saved) return;
      renderFiltered();
    } else {
      state.pendingSubs.push(sub);
    }
    titleEl.value = "";
    $("#subDue").value = "";
    renderDialogSubs();
    titleEl.focus();
  }

  async function onDialogSubsClick(e) {
    const li = e.target.closest("li[data-sub]");
    const action = e.target.dataset.action;
    if (!li || !action) return;
    if (li.dataset.pending !== undefined) {
      const i = Number(li.dataset.pending);
      if (action === "sub-toggle") state.pendingSubs[i].done = e.target.checked;
      if (action === "sub-delete") state.pendingSubs.splice(i, 1);
      renderDialogSubs();
      return;
    }
    if (action === "sub-toggle") return toggleSub(li.dataset.sub, e.target);
    if (action === "sub-delete") {
      // İki adımlı silme: ilk tıklama onay ister
      if (!e.target.classList.contains("confirm")) {
        e.target.classList.add("confirm");
        e.target.textContent = "Sil?";
        e.target.title = "Silmek için tekrar tıklayın";
        return;
      }
      await deleteSub(li.dataset.sub);
    }
  }

  // ---- Ekip yönetimi ----------------------------------------------------------

  function unitsError(msg) {
    const el = $("#unitsError");
    el.textContent = msg || "";
    el.hidden = !msg;
  }

  function renderUnits() {
    $("#unitsBody").innerHTML = state.unitInfo.map((u) => {
      const n = state.tasks.filter((t) => people(t.unit).includes(u.name)).length;
      return `<tr class="${state.unitEdit === u.name ? "editing" : ""}" data-unit="${esc(u.name)}">
        <td><span class="unit-cell">${avatar(u.name, true)}${esc(u.name)}</span></td>
        <td>${u.email ? esc(u.email) : '<span class="muted">—</span>'}</td>
        <td class="num">${n}</td>
        <td class="acts">
          <button type="button" class="btn small ghost" data-action="unit-edit">Düzenle</button>
          <button type="button" class="btn small ghost danger" data-action="unit-delete"${n ? ` disabled title="Bu kişiye atanmış ${n} iş var"` : ""}>Sil</button>
        </td>
      </tr>`;
    }).join("") || `<tr><td colspan="4" class="muted">Henüz kimse yok.</td></tr>`;
  }

  function resetUnitForm() {
    state.unitEdit = null;
    $("#unitName").value = "";
    $("#unitEmail").value = "";
    $("#unitPw").value = "";
    $("#unitPwRow").hidden = !(state.store instanceof SheetsStore);
    $("#unitFormTitle").textContent = "Yeni kişi ekle";
    $("#unitSubmit").textContent = "Kişiyi ekle";
    $("#unitCancelEdit").hidden = true;
    unitsError("");
  }

  function editUnit(name) {
    const u = state.unitInfo.find((x) => x.name === name);
    if (!u) return;
    state.unitEdit = name;
    $("#unitName").value = u.name;
    $("#unitPw").value = "";
    $("#unitPwRow").hidden = true; // var olan şifreyi yalnızca sahibi değiştirir
    $("#unitEmail").value = u.email || "";
    $("#unitFormTitle").textContent = `${u.name} kaydını düzenle`;
    $("#unitSubmit").textContent = "Değişiklikleri kaydet";
    $("#unitCancelEdit").hidden = false;
    unitsError("");
    renderUnits();
    $("#unitName").focus();
  }

  function openUnits() {
    resetUnitForm();
    renderUnits();
    $("#unitsDialog").showModal();
  }

  async function submitUnit(ev) {
    ev.preventDefault();
    unitsError("");
    const unit = { name: $("#unitName").value.trim(), email: $("#unitEmail").value.trim() };
    if (!unit.name) { unitsError("Ad soyad girin."); return; }
    if (unit.name.includes(",")) { unitsError("Ad soyadda virgül kullanılamaz."); return; }
    const oldName = state.unitEdit;
    if (!oldName && state.store instanceof SheetsStore) {
      unit.password = $("#unitPw").value;
      if (!unit.password) { unitsError("Bu kişinin giriş yapabilmesi için bir şifre belirleyin."); return; }
      if (unit.password.length < 8) { unitsError("Şifre en az 8 karakter olmalı."); return; }
    }
    const btn = $("#unitSubmit");
    btn.disabled = true;
    try {
      const r = await state.store.saveUnit(oldName, unit);
      if (oldName) {
        const i = state.unitInfo.findIndex((u) => u.name === oldName);
        state.unitInfo[i] = r.unit;
        if (oldName !== r.unit.name) state.tasks.forEach((t) => { if (people(t.unit).includes(oldName)) t.unit = people(t.unit).map((p) => p === oldName ? r.unit.name : p).join(", "); if (t.createdBy === oldName) t.createdBy = r.unit.name; });
      } else {
        state.unitInfo.push(r.unit);
      }
      state.units = state.unitInfo.map((u) => u.name);
      toast(oldName
        ? (r.renamed ? `Kayıt güncellendi, ${r.renamed} iş yeni ada taşındı` : "Kayıt güncellendi")
        : `"${r.unit.name}" eklendi` + (r.welcome === "sent" ? `, kılavuz ${r.unit.email} adresine gönderildi. Şifresini siz iletin.` : r.welcome === "failed" ? ", ama karşılama e-postası gönderilemedi" : ""), r.welcome === "failed");
      if (oldName && oldName === state.me.name) await load(true);
      resetUnitForm();
      renderUnits();
      render();
    } catch (e) {
      unitsError(e.message || String(e));
    } finally {
      btn.disabled = false;
    }
  }

  async function onUnitsClick(e) {
    const btn = e.target.closest("button[data-action]");
    const row = e.target.closest("tr[data-unit]");
    if (!btn || !row) return;
    const name = row.dataset.unit;
    if (btn.dataset.action === "unit-edit") return editUnit(name);
    if (btn.dataset.action === "unit-delete") {
      if (!btn.classList.contains("confirm")) {
        btn.classList.add("confirm");
        btn.textContent = "Emin misiniz?";
        return;
      }
      btn.disabled = true;
      try {
        await state.store.deleteUnit(name);
        state.unitInfo = state.unitInfo.filter((u) => u.name !== name);
        state.units = state.unitInfo.map((u) => u.name);
        if (state.unitEdit === name) resetUnitForm();
        toast(`"${name}" silindi`);
        render();
      } catch (err) {
        unitsError(err.message || String(err));
      }
      renderUnits();
    }
  }

  // ---- İş türleri ---------------------------------------------------------------

  function typesError(msg) {
    $("#typesError").textContent = msg || "";
    $("#typesError").hidden = !msg;
  }

  function renderTypes() {
    $("#typesBody").innerHTML = state.types.map((x) => {
      const n = state.tasks.filter((t) => t.type === x.name).length;
      return `<tr class="${state.typeEdit === x.name ? "editing" : ""}" data-type="${esc(x.name)}">
        <td>${esc(x.name)}</td>
        <td>${[x.visit ? "Okul alanları" : "", x.dir ? "Gelen / Giden" : "", x.list.length ? `${x.list.length} hazır alt iş` : ""].filter(Boolean).join(" · ") || '<span class="muted">—</span>'}</td>
        <td class="num">${n}</td>
        <td class="acts">
          <button type="button" class="btn small ghost" data-action="type-edit">Düzenle</button>
          <button type="button" class="btn small ghost danger" data-action="type-delete"${n ? ` disabled title="Bu türde ${n} iş var"` : ""}>Sil</button>
        </td>
      </tr>`;
    }).join("");
  }

  // name boşsa form yeni tür içindir
  function fillTypeForm(name) {
    const x = name ? typeInfo(name) : null;
    state.typeEdit = x ? x.name : null;
    $("#typeName").value = x ? x.name : "";
    $("#typeVisit").checked = !!x && x.visit;
    $("#typeDir").checked = !!x && !!x.dir;
    $("#typeDirRow").hidden = !state.types.some((y) => "dir" in y); // E-Tablodaki kod eski sürümse gelmez
    $("#typeList").value = x ? x.list.join("\n") : "";
    $("#typeFormTitle").textContent = x ? `"${x.name}" türünü düzenle` : "Yeni iş türü ekle";
    $("#typeSubmit").textContent = x ? "Değişiklikleri kaydet" : "Türü ekle";
    $("#typeCancelEdit").hidden = !x;
    typesError("");
    renderTypes();
  }

  async function submitType(ev) {
    ev.preventDefault();
    typesError("");
    const type = {
      name: $("#typeName").value.trim(), visit: $("#typeVisit").checked, dir: $("#typeDir").checked,
      list: $("#typeList").value.split("\n").map((x) => x.trim()).filter(Boolean)
    };
    if (!type.name) { typesError("İş türünün adını yazın."); return; }
    const oldName = state.typeEdit;
    const btn = $("#typeSubmit");
    btn.disabled = true;
    try {
      const r = await state.store.saveType(oldName, type);
      if (oldName) {
        state.types[state.types.findIndex((x) => x.name === oldName)] = r.type;
        const filtered = $("#typeFilter").value === oldName;
        state.tasks.forEach((t) => { if (t.type === oldName) t.type = r.type.name; });
        fillSelect($("#typeFilter"), typeNames(), "Tüm iş türleri");
        if (filtered) $("#typeFilter").value = r.type.name;
      } else state.types.push(r.type);
      toast(oldName
        ? (r.renamed ? `İş türü güncellendi, ${r.renamed} iş yeni ada taşındı` : "İş türü güncellendi")
        : `"${r.type.name}" eklendi`);
      fillTypeForm("");
      render();
    } catch (e) {
      if (!sessionEnded(e)) typesError(e.message || String(e));
    } finally {
      btn.disabled = false;
    }
  }

  async function onTypesClick(e) {
    const btn = e.target.closest("button[data-action]");
    const row = e.target.closest("tr[data-type]");
    if (!btn || !row) return;
    const name = row.dataset.type;
    if (btn.dataset.action === "type-edit") { fillTypeForm(name); $("#typeName").focus(); return; }
    if (!btn.classList.contains("confirm")) {
      btn.classList.add("confirm");
      btn.textContent = "Emin misiniz?";
      return;
    }
    btn.disabled = true;
    try {
      await state.store.deleteType(name);
      state.types = state.types.filter((x) => x.name !== name);
      toast(`"${name}" silindi`);
      if (state.typeEdit === name) fillTypeForm(""); else renderTypes();
      render();
    } catch (err) {
      if (sessionEnded(err)) return;
      renderTypes();
      typesError(err.message || String(err));
    }
  }

  // ---- Form -------------------------------------------------------------------

  const FORM_FIELDS = ["type", "direction", "school", "place", "count", "contact", "title", "unit", "priority", "assigned", "due", "startTime", "endTime", "status", "doneDate", "note", "repeat", "link"];

  function updateVisitFields() {
    const form = $("#taskForm"), on = isVisit(form.type.value);
    document.querySelectorAll("#taskForm [data-visit]").forEach((el) => { el.hidden = !on; });
    // Yeni görevde seçim zorunludur; ayrım açılmadan önceki görevler seçimsiz de kaydedilebilir
    const dir = hasDir(form.type.value);
    document.querySelector("#taskForm [data-dir]").hidden = !dir;
    form.direction.required = dir && !state.editingId;
    if (!dir) form.direction.value = "";
  }

  // Yeni karşılamada okul adı girilince tanım kendiliğinden yazılır; elle yazılana dokunulmaz
  function suggestTitle() {
    const form = $("#taskForm"), school = form.school.value.trim();
    if (state.editingId || (form.title.value.trim() && form.title.value !== state.autoTitle)) return;
    const suffix = { "Lise karşılama": "karşılaması", "Lise ziyareti": "ziyareti", "Kampüs turu": "kampüs turu" }[form.type.value];
    state.autoTitle = school && suffix ? `${schools.shortName(school)} ${suffix}` : "";
    form.title.value = state.autoTitle;
  }

  function openDialog(task, due) {
    const form = $("#taskForm");
    state.editingId = task ? task.id : null;
    $("#dialogTitle").textContent = task ? `${task.id} numaralı görev` : "Yeni görev";
    state.autoTitle = "";
    // Listede olmayan bir tür (ör. E-Tabloda elle yazılmış) kaydederken kaybolmasın
    fillSelect(form.type, task && task.type && !typeInfo(task.type) ? [...typeNames(), task.type] : typeNames());
    fillSelect(form.priority, cfg.priorities);
    fillSelect(form.status, cfg.statuses);
    const t = task || {
      title: "", type: $("#typeFilter").value || typeNames()[0],
      unit: $("#unitFilter").value || state.me.name, priority: "Orta",
      assigned: todayIso(), due: due || "", status: cfg.statuses[0], doneDate: "", note: "", repeat: "", link: ""
    };
    for (const f of FORM_FIELDS) form[f].value = t[f] || "";
    updateVisitFields();
    state.dialogBase = task ? { ...task } : null;
    state.pendingSubs = [];
    $("#subTitle").value = "";
    $("#subDue").value = "";
    // Görevi yalnızca oluşturan silebilir (sunucu da denetler). E-Tablodaki kod eski sürümse createdBy gelmez.
    const mine = !!t.createdBy && t.createdBy === state.me.name;
    const edit = !task || canEdit(task), work = !task || canWork(task);
    for (const f of FORM_FIELDS) form[f].disabled = !(edit || (work && ["status", "doneDate", "note"].includes(f)));
    renderWho();
    updateDoneControls();
    form.querySelector("[type=submit]").hidden = !work;
    form.querySelector("[data-action=cancel]").textContent = work ? "Vazgeç" : "Kapat";
    // Tarihli kayıtlı görevde düğme, yeni ya da tarihsiz görevde "kaydedince ekle" kutusu
    const calNow = !!(task && task.due), oldServer = cfg.sheetsUrl && !state.mail;
    $("#calRow").hidden = !oldServer && (!state.mail || (!calNow && !work));
    $("#calBtn").hidden = !!oldServer || !calNow;
    $("#calLater").hidden = !!oldServer || calNow;
    $("#calAllRow").hidden = !!oldServer || calNow || !state.invite;
    $("#calCheck").checked = $("#calAll").checked = false;
    $("#calHint").textContent = oldServer ? "Outlook takvimine ekleme kapalı: E-Tablodaki Kod.gs eski sürüm." : calNow || !state.invite ? "Kayıtlı e-postanıza takvim dosyası gönderilir." : "Kaydedince Outlook toplantı daveti gönderilir.";
    resetDeleteBtn();
    $("#deleteTaskBtn").hidden = !task || !mine;
    $("#creatorNote").hidden = !t.createdBy;
    $("#creatorNote").textContent = mine ? "Bu görevi siz açtınız." + (canDone(t) ? "" : (people(t.unit).length > 1 ? ` Tamamlamayı görevlilerden biri (${t.unit}) yapar.` : ` Tamamlamayı görevli (${t.unit}) yapar.`))
      : edit ? `Açan: ${t.createdBy} (artık ekipte değil). Görevi herkes düzenleyebilir.`
      : `Açan: ${t.createdBy}. ` + (work ? "Size atandığı için durumu ve notu güncelleyebilir, görevi tamamlayabilirsiniz." : "Yalnızca açan kişi düzenleyebilir, siz yorum yazabilirsiniz.");
    $("#taskDialog").showModal();
    renderDialogSubs();
    loadHistory();
    (!work ? $("#commentInput") : task ? form.status : form.type).focus();
  }

  // Görevli seçimi: ekipteki herkes bir kutu, seçilenler gizli "unit" alanında tutulur
  function renderWho() {
    const input = $("#taskForm").unit, chosen = people(input.value);
    const names = [...state.units, ...chosen.filter((u) => !state.units.includes(u))];
    const all = state.multi && state.units.length > 1
      ? `<label class="chip-toggle"><input id="whoAll" type="checkbox"${isWholeTeam(input.value) ? " checked" : ""}${input.disabled ? " disabled" : ""}><b>Ekip (herkes)</b></label>` : "";
    $("#whoList").innerHTML = all + names.map((u) => `<label class="chip-toggle"><input type="checkbox" value="${esc(u)}"${chosen.includes(u) ? " checked" : ""}${input.disabled ? " disabled" : ""}>${avatar(u, true)}${esc(u)}</label>`).join("");
    renderWhoHint();
  }

  function renderWhoHint() {
    const input = $("#taskForm").unit;
    const noMail = cfg.sheetsUrl && state.mail && state.mail.assign
      ? people(input.value).filter((u) => state.unitInfo.some((x) => x.name === u && !x.email)) : [];
    $("#whoHint").textContent = input.disabled ? "" : [
      state.multi ? "Birden fazla kişi seçebilirsiniz. Biri tamamlayınca görev herkes için biter." : "",
      noMail.length ? `Kayıtlı e-postası olmadığı için haber gitmez: ${noMail.join(", ")}.` : ""
    ].filter(Boolean).join(" ");
  }

  // Atama e-postasının sonucu: kime gitti, kime gidemedi
  function mailedNote(saved) {
    const m = saved.mailed, v = saved.invited;
    delete saved.mailed;
    delete saved.invited;
    const inv = !v ? "" : [v.sent.length ? `. Takvim daveti gitti: ${v.sent.join(", ")}` : "",
      v.filed.length ? `. Takvim daveti gönderilemedi, takvim dosyası e-postayla gitti: ${v.filed.join(", ")} (${v.error})` : "",
      v.failed.length ? `. Takvime eklenemedi: ${v.failed.join(", ")} (${v.error})` : "",
      v.missing.length ? `. E-postası olmadığı için takvime eklenemeyen: ${v.missing.join(", ")}` : ""].join("");
    const a = assignNote(m);
    return { text: a.text + inv, bad: a.bad || !!(v && (v.filed.length || v.failed.length || v.missing.length)) };
  }

  function assignNote(m) {
    state.mailedMe = !!m && m.sent.includes(state.me.name);
    if (!m) return { text: "", bad: false };
    if (m.closed) return { text: ". Görev kapalı olduğu için e-posta gitmedi", bad: false };
    return {
      bad: !!(m.missing.length || m.failed.length),
      text: [m.sent.length ? `. E-posta gitti: ${m.sent.join(", ")}` : "",
        m.missing.length ? `. E-postası kayıtlı olmayan: ${m.missing.join(", ")}` : "",
        m.failed.length ? `. E-posta gönderilemedi: ${m.failed.join(", ")} (${m.error})` : ""].join("")
    };
  }

  function onWhoChange(e) {
    const all = $("#whoAll"), boxes = [...$("#whoList").querySelectorAll("input:not(#whoAll)")];
    if (all && e.target === all) boxes.forEach((b) => { if (state.units.includes(b.value)) b.checked = all.checked; });
    if (!state.multi) boxes.forEach((b) => { b.checked = b === e.target; });
    $("#taskForm").unit.value = boxes.filter((b) => b.checked).map((b) => b.value).join(", ");
    if (all) all.checked = isWholeTeam($("#taskForm").unit.value);
    renderWhoHint();
    updateDoneControls();
    renderDialogSubs();
  }

  // "Tamamlandı" yalnızca görev size atanmışsa seçilebilir
  function updateDoneControls() {
    const form = $("#taskForm"), base = state.dialogBase, mine = isMine({ unit: form.unit.value }), was = !!base && base.done;
    [...form.status.options].forEach((o) => { if (o.value === "Tamamlandı") o.disabled = !mine && !was; });
    if (!mine && !was && form.status.value === "Tamamlandı") form.status.value = base ? base.status : cfg.statuses[0];
    form.doneDate.disabled = !mine;
  }

  function resetDeleteBtn() {
    const btn = $("#deleteTaskBtn");
    btn.disabled = false;
    btn.classList.remove("confirm");
    btn.textContent = "Görevi sil";
  }

  // İki adımlı silme: ilk tıklama onay ister
  async function deleteTask() {
    const btn = $("#deleteTaskBtn"), id = state.editingId;
    if (!btn.classList.contains("confirm")) {
      btn.classList.add("confirm");
      btn.textContent = "Kalıcı olarak silinsin mi?";
      return;
    }
    btn.disabled = true;
    try {
      await state.store.deleteTask(id);
      state.tasks = state.tasks.filter((t) => t.id !== id);
      state.subs = state.subs.filter((x) => x.taskId !== id);
      if (state.editingId === id) $("#taskDialog").close();
      render();
      toast(`${id} silindi`);
    } catch (e) {
      if (sessionEnded(e)) return;
      resetDeleteBtn();
      toast(e.message || String(e), true);
    }
  }

  // ---- Yorumlar ve geçmiş -----------------------------------------------------------

  function fmtStamp(at) {
    const d = new Date(at);
    return isNaN(d) ? "" : d.toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  }

  function renderHistory(entries) {
    $("#histCount").textContent = entries.length ? `${entries.filter((h) => h.action === "Yorum").length} yorum · ${entries.length} kayıt` : "";
    $("#histList").innerHTML = entries.slice().reverse().map((h) => `
      <li class="${h.action === "Yorum" ? "is-comment" : ""}">
        <div class="hist-meta"><b>${esc(h.by || "Bilinmeyen")}</b> · ${esc(h.action)}${h.id && h.id !== state.editingId ? ` · ${esc(h.id)}` : ""}<span>${fmtStamp(h.at)}</span></div>
        ${h.detail ? `<div class="hist-detail">${esc(h.detail)}</div>` : ""}
      </li>`).join("") || `<li class="sub-empty">Henüz kayıt yok.</li>`;
  }

  async function loadHistory() {
    const sec = $("#histSection");
    sec.hidden = !state.features.history || !state.editingId;
    if (sec.hidden) return;
    const id = state.editingId;
    $("#histList").innerHTML = `<li class="sub-empty">Yükleniyor…</li>`;
    $("#commentInput").value = "";
    try {
      const entries = await state.store.history(id);
      if (state.editingId === id) { state.history = entries; renderHistory(entries); }
    } catch (e) {
      $("#histList").innerHTML = `<li class="sub-empty">Geçmiş yüklenemedi: ${esc(e.message || e)}</li>`;
    }
  }

  async function addComment() {
    const input = $("#commentInput");
    const text = input.value.trim();
    if (!text || !state.editingId) { input.focus(); return; }
    const btn = $("#commentBtn");
    btn.disabled = true;
    try {
      const entry = await state.store.addComment(state.editingId, text);
      state.history = [...(state.history || []), entry];
      renderHistory(state.history);
      input.value = "";
    } catch (e) {
      toast(e.message || String(e), true);
    } finally {
      btn.disabled = false;
      input.focus();
    }
  }

  // ---- Rapor: yazdır, CSV, bağlantı ----------------------------------------------------

  function exportCsv() {
    const rows = filteredTasks();
    const cols = [["id", "GörevNo"], ["assigned", "AtamaTarihi"], ["unit", "Görevli"], ["type", "İşTürü"], ["direction", "GelenGiden"], ["school", "Okul"], ["place", "Yer"], ["count", "ÖğrenciSayısı"], ["contact", "İrtibat"], ["title", "GörevTanımı"],
      ["priority", "Öncelik"], ["due", "Tarih"], ["status", "Durum"], ["doneDate", "TamamlanmaTarihi"],
      ["late", "GecikmeGün"], ["subs", "AltİşDurumu"], ["repeat", "Tekrar"], ["note", "Not"], ["link", "Bağlantı"]];
    const today = todayIso();
    const value = (t, k) => {
      if (k === "assigned" || k === "due" || k === "doneDate") return fmtDate(t[k]);
      if (k === "late") return isLate(t) ? daysBetween(t.due, today) : t.done && t.due && t.doneDate > t.due ? daysBetween(t.due, t.doneDate) : "";
      if (k === "subs") { const l = subsOf(t.id); return l.length ? `${l.filter((x) => x.done).length}/${l.length}` : ""; }
      return t[k];
    };
    downloadCsv(`tanitim-is-takibi-${today}.csv`, [cols.map((c) => c[1]), ...rows.map((t) => cols.map(([k]) => value(t, k)))]);
    toast(`${rows.length} görev CSV olarak indirildi`);
  }

  // Türkçe Excel ; ayırıcı ve BOM ile UTF-8'i doğru açar
  function downloadCsv(name, rows) {
    const cell = (v) => {
      const s = String(v ?? "");
      return /[;"\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : "") + s.replace(/"/g, '""')}"` : s;
    };
    const csv = "\ufeff" + rows.map((r) => r.map(cell).join(";")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---- Dönem raporu -----------------------------------------------------------------

  function presetRange(kind) {
    const [y, m] = todayIso().split("-").map(Number);
    const iso = (yy, mm, d) => new Date(Date.UTC(yy, mm - 1, d)).toISOString().slice(0, 10); // d = 0: önceki ayın son günü
    if (kind === "last") return [iso(y, m - 1, 1), iso(y, m, 0)];
    if (kind === "three") return [iso(y, m - 2, 1), iso(y, m + 1, 0)];
    if (kind === "school") { const s = m >= 9 ? y : y - 1; return [`${s}-09-01`, `${s + 1}-08-31`]; }
    if (kind === "year") return [`${y}-01-01`, `${y}-12-31`];
    return [iso(y, m, 1), iso(y, m + 1, 0)];
  }

  function periodData() {
    const from = $("#repFrom").value, to = $("#repTo").value;
    if (!from || !to || from > to) return null;
    const tasks = state.tasks.map((t) => ({ ...t, direction: hasDir(t.type) ? t.direction : "" }));
    const s = periodStats(tasks, state.units, from, to, todayIso());
    const tables = [];
    if (s.byDir.length) tables.push(["Gelen / Giden", ["Yön", "Toplam iş", "Tamamlanan", "Açık", "Geciken", "Okul", "Öğrenci"],
      s.byDir.map((x) => [x.direction, x.total, x.done, x.open, x.late, x.schools, x.students])]);
    tables.push(["İş türüne göre", ["İş türü", "Toplam iş", "Tamamlanan", "Açık", "Geciken", "Okul", "Öğrenci"],
      s.byType.map((x) => [x.type + (x.direction ? ` · ${x.direction}` : ""), x.total, x.done, x.open, x.late, x.schools, x.students])]);
    tables.push(["Kişiye göre", ["Kişi", "Toplam iş", "Tamamlanan", "Geç biten", "Açık", "Geciken"],
      s.byPerson.map((x) => [x.name, x.total, x.done, x.lateDone, x.open, x.late]), s.shared ? "Birden fazla görevlisi olan iş, her görevlinin satırında sayılır." : ""]);
    if (s.visits.length) tables.push(["Okullar", ["Tarih", "Okul", "İş türü", "Görevli", "Öğrenci"],
      s.visits.map((v) => [fmtDate(v.date), v.school, [v.type, v.direction].filter(Boolean).join(" · "), v.unit, v.count])]);
    const buckets = periodBuckets(from, to).map((b) => ({ ...b, s: periodStats(tasks, state.units, b.from, b.to, todayIso()) }));
    const days = daysBetween(from, to), bucketName = days <= 62 ? "Haftalara" : days <= 731 ? "Aylara" : "Yıllara";
    return { from, to, s, tables, buckets, bucketName, range: `${fmtDate(from)} – ${fmtDate(to)}` };
  }

  const REP_NOTE = "İşler tarihine (son gün) göre döneme girer, iptal edilenler sayılmaz. Okul ve öğrenci sayıları tamamlanan işlerdendir; aynı okul bir kez, öğrenciler her iş için sayılır.";

  function periodHtml(d) {
    const s = d.s;
    const num = (l, v) => `<div><span>${l}</span><b>${v}</b></div>`;
    const table = ([title, heads, rows, note]) => `<h3>${esc(title)}</h3><div class="rep-wrap"><table class="rep-table"><thead><tr>${heads.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td${typeof c === "number" ? ' class="num"' : ""}>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>${note ? `<p class="form-help">${esc(note)}</p>` : ""}`;
    return `<div class="rep-sum">${num("Toplam iş", s.total)}${num("Tamamlanan", s.done)}${num("Açık", s.open)}${num("Geciken", s.late)}${num("Okul", s.schools)}${num("Öğrenci", s.students)}</div>
      ${s.total ? periodCharts(d) + d.tables.map(table).join("") : `<p class="no-rows">Bu dönemde kayıtlı iş yok.</p>`}
      <p class="form-help">${REP_NOTE}</p>`;
  }

  function renderPeriod() {
    const d = periodData();
    $("#repBody").innerHTML = d ? periodHtml(d) : `<p class="no-rows">Geçerli bir başlangıç ve bitiş tarihi seçin.</p>`;
    $("#repCsv").disabled = $("#repPrintBtn").disabled = !d;
  }

  // Sayfa bölümleri: "home" görevler, "report" raporlar
  function setPage(page) {
    state.page = page === "report" ? "report" : "home";
    const report = state.page === "report";
    document.body.classList.toggle("is-report", report);
    $("#reportView").hidden = !report;
    $("#heroBody").hidden = report || $("#appView").hidden;
    document.querySelectorAll("#mainNav [data-page]").forEach((b) => {
      if (b.dataset.page === state.page) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    if (report && !$("#repFrom").value) { $("#repPreset").value = "school"; [$("#repFrom").value, $("#repTo").value] = presetRange("school"); }
    if (report) renderPeriod();
  }

  // Kısa aralıkta hafta hafta, uzun aralıkta ay ay (iki yılı aşarsa yıl yıl) böler
  function periodBuckets(from, to) {
    const out = [], days = daysBetween(from, to);
    const add = (a, b, label) => out.push({ from: a < from ? from : a, to: b > to ? to : b, label });
    if (days <= 62) {
      let a = addDays(from, -((new Date(from + "T00:00:00Z").getUTCDay() + 6) % 7));
      for (; a <= to; a = addDays(a, 7)) { const s = a < from ? from : a; add(a, addDays(a, 6), `${+s.slice(8)} ${MONTHS[+s.slice(5, 7) - 1]}`); }
    } else if (days <= 731) {
      let [y, m] = from.split("-").map(Number);
      for (;;) {
        const a = `${y}-${String(m).padStart(2, "0")}-01`;
        if (a > to) break;
        add(a, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), MONTHS[m - 1] + (m === 1 || !out.length ? ` ${y}` : ""));
        if (++m > 12) { m = 1; y++; }
      }
    } else for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) add(`${y}-01-01`, `${y}-12-31`, String(y));
    return out;
  }

  const REP_PARTS = [["done", "Tamamlanan"], ["wait", "Açık (gecikmemiş)"], ["late", "Geciken"]];

  function periodCharts(d) {
    const parts = (x) => ({ done: x.done, wait: x.open - x.late, late: x.late });
    const tip = (name, x) => esc(`<b>${esc(name)}</b><br>` + REP_PARTS.map(([k, l]) => `${l}: ${parts(x)[k]}`).join("<br>"));
    const legend = `<div class="rep-legend">${REP_PARTS.map(([k, l]) => `<span><i class="p-${k}"></i>${l}</span>`).join("")}</div>`;
    const segs = (x) => REP_PARTS.filter(([k]) => parts(x)[k]).map(([k]) => `<i class="p-${k}" style="flex:${parts(x)[k]}"></i>`).join("");
    const buckets = d.buckets, unit = d.bucketName;
    const cols = (max, value, inner, tipOf) => `<div class="rep-cols" style="--n:${buckets.length}">${buckets.map((b) => {
      const v = value(b.s);
      return `<div class="rep-col" data-tip="${tipOf(b)}"><div class="rep-plot"><b>${v || ""}</b><div class="rep-stack" style="height:${v ? Math.max(3, (v / max) * 82) : 0}%">${inner(b.s)}</div></div><span>${esc(b.label)}</span></div>`;
    }).join("")}</div>`;
    const bars = (rows) => {
      const max = Math.max(1, ...rows.map((r) => r.x.total));
      return `<div class="rep-bars">${rows.map((r) => `<div class="rep-bar" data-tip="${tip(r.name, r.x)}"><span>${esc(r.name)}</span><div><div class="rep-line" style="width:${(r.x.total / max) * 100}%">${segs(r.x)}</div><b>${r.x.total}</b></div></div>`).join("")}</div>`;
    };
    const fig = (title, body, wide) => `<figure class="rep-fig${wide ? " wide" : ""}"><figcaption>${title}</figcaption>${body}</figure>`;
    const maxT = Math.max(1, ...buckets.map((b) => b.s.total)), maxS = Math.max(1, ...buckets.map((b) => b.s.students));
    return `<div class="rep-charts">
      ${fig(`${unit} göre işler`, legend + `<div class="rep-scroll">${cols(maxT, (s) => s.total, segs, (b) => tip(b.label, b.s))}</div>`, true)}
      ${fig("İş türüne göre işler", legend + bars(d.s.byType.map((x) => ({ name: x.type + (x.direction ? ` · ${x.direction}` : ""), x }))))}
      ${fig("Kişiye göre işler", legend + bars(d.s.byPerson.map((x) => ({ name: x.name, x }))))}
      ${d.s.students ? fig(`${unit} göre öğrenci sayısı`, `<div class="rep-scroll">${cols(maxS, (s) => s.students, () => '<i class="p-students" style="flex:1"></i>',
        (b) => esc(`<b>${esc(b.label)}</b><br>${b.s.students} öğrenci, ${b.s.schools} okul`))}</div>`, true) : ""}
    </div>`;
  }

  function printPeriod() {
    const d = periodData();
    $("#repPrint").innerHTML = `<header><img src="icons/amblem.png" alt="" width="52" height="52"><div><h1>Dönem raporu: ${esc(d.range)}</h1><p>Yaşar Üniversitesi Tanıtım Pazarlama Birimi · ${fmtDate(todayIso())}</p></div></header>${periodHtml(d)}`;
    document.body.classList.add("printing-period");
    window.print();
  }

  function csvPeriod() {
    const d = periodData(), s = d.s;
    const rows = [["Dönem raporu", d.range], [], ["Toplam iş", s.total], ["Tamamlanan", s.done], ["Açık", s.open], ["Geciken", s.late], ["Okul", s.schools], ["Öğrenci", s.students]];
    d.tables.forEach(([title, heads, body]) => rows.push([], [title], heads, ...body));
    downloadCsv(`donem-raporu-${d.from}-${d.to}.csv`, rows);
    toast("Dönem raporu indirildi");
  }

  function printReport() {
    // Yazdırmada her zaman liste görünümü kullanılır
    renderTable(filteredTasks());
    document.body.classList.add("printing");
    $("#printDate").textContent = new Date().toLocaleString("tr-TR", { dateStyle: "long", timeStyle: "short" });
    window.print();
  }

  async function copyViewLink() {
    syncUrl();
    try {
      await navigator.clipboard.writeText(location.href);
      toast("Bu görünümün bağlantısı kopyalandı");
    } catch (_) {
      window.prompt("Bağlantıyı kopyalayın:", location.href);
    }
  }

  async function submitDialog(ev) {
    ev.preventDefault();
    const form = $("#taskForm");
    const base = state.editingId ? state.tasks.find((t) => t.id === state.editingId) : {};
    const task = { ...base };
    for (const f of FORM_FIELDS) task[f] = form[f].value.trim();
    if (!task.unit) { toast("En az bir görevli seçin.", true); $("#whoList input:not(#whoAll)").focus(); return; }
    if (task.link && !safeLink(task.link)) { toast("Bağlantı http:// ya da https:// ile başlamalı.", true); form.link.focus(); return; }
    if (task.startTime && task.endTime && task.endTime < task.startTime) {
      toast("Bitiş saati başlangıç saatinden önce olamaz.", true); form.endTime.focus(); return;
    }
    const calendar = { me: $("#calCheck").checked, all: $("#calAll").checked }, toCalendar = calendar.me || calendar.all;
    if (toCalendar && !task.due && !task.startTime && !task.endTime) { toast("Outlook takvimine eklemek için tarih girin.", true); form.due.focus(); return; }
    // Saat girilip tarih boş bırakıldıysa iş bugüne planlanmış sayılır
    if ((task.startTime || task.endTime) && !task.due) task.due = todayIso();
    const final = withStatus(task, task.status);

    const btn = form.querySelector("[type=submit]");
    btn.disabled = true;
    const isNew = !state.editingId;
    const saved = await saveTask(final, isNew, state.dialogBase, state.invite && toCalendar ? calendar : undefined);
    if (saved && isNew && state.pendingSubs.length) {
      for (const sub of state.pendingSubs) await addSubFor(saved.id, canDone(saved) ? sub : { ...sub, done: false });
      state.expanded.add(saved.id);
      renderFiltered();
    }
    // Atama e-postası bana da gittiyse takvim dosyası zaten ekindedir
    if (saved && toCalendar && (!state.invite || !cfg.sheetsUrl) && !state.mailedMe) {
      const note = $("#toast").textContent;
      try { toast(`${note}. Takvim e-postası gönderildi: ${await state.store.calendarMail(saved.id)}`); }
      catch (e) { if (!sessionEnded(e)) toast(`${note}. Takvime eklenemedi: ${e.message || e}`, true); }
    }
    btn.disabled = false;
    if (saved) $("#taskDialog").close();
  }

  // ---- Olaylar ----------------------------------------------------------------

  // İpucunda yalnızca <b>, <span> ve <br> kalır; öznitelikler ve diğer etiketler atılır, betik çalışmaz
  function setTip(tip, html) {
    const copy = (from, to) => from.childNodes.forEach((n) => {
      if (n.nodeType === 3) to.append(n.data);
      else if (["B", "SPAN", "BR"].includes(n.nodeName)) { const c = document.createElement(n.nodeName); copy(n, c); to.append(c); }
      else if (n.nodeType === 1) copy(n, to);
    });
    tip.textContent = "";
    copy(new DOMParser().parseFromString(html, "text/html").body, tip);
  }

  function bindTooltip() {
    const tip = $("#tooltip");
    document.addEventListener("mouseover", (e) => {
      const el = e.target.closest("[data-tip]");
      if (!el) { tip.hidden = true; return; }
      setTip(tip, el.dataset.tip);
      tip.hidden = false;
    });
    document.addEventListener("mousemove", (e) => {
      if (tip.hidden) return;
      const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
      const y = Math.min(e.clientY + 16, window.innerHeight - tip.offsetHeight - 8);
      tip.style.left = x + "px";
      tip.style.top = y + "px";
    });
  }

  function bindBoardDnD() {
    const board = $("#boardView");
    board.addEventListener("dragstart", (e) => {
      const card = e.target.closest(".card");
      if (!card) return;
      card.classList.add("dragging");
      e.dataTransfer.setData("text/plain", card.dataset.id);
      e.dataTransfer.effectAllowed = "move";
    });
    board.addEventListener("dragend", (e) => {
      const card = e.target.closest(".card");
      if (card) card.classList.remove("dragging");
      board.querySelectorAll(".col.drop").forEach((c) => c.classList.remove("drop"));
    });
    board.addEventListener("dragover", (e) => {
      const col = e.target.closest(".col");
      if (!col) return;
      e.preventDefault();
      board.querySelectorAll(".col.drop").forEach((c) => c !== col && c.classList.remove("drop"));
      col.classList.add("drop");
    });
    board.addEventListener("drop", (e) => {
      const col = e.target.closest(".col");
      if (!col) return;
      e.preventDefault();
      col.classList.remove("drop");
      moveTo(e.dataTransfer.getData("text/plain"), col.dataset.status);
    });
  }

  function bucketFilter(key) {
    if (key === "done") setFilters({ status: "Tamamlandı" });
    if (key === "prog") setFilters({ status: "Devam Ediyor" });
    if (key === "late") setFilters({ overdue: true });
    if (key === "todo") setFilters({ status: "Atandı" });
  }

  function bindEvents() {
    for (const id of ["#search", "#typeFilter", "#dirFilter", "#unitFilter", "#statusFilter", "#overdueOnly", "#hideDone"]) {
      $(id).addEventListener("input", renderFiltered);
    }

    $("#stats").addEventListener("click", (e) => {
      const card = e.target.closest("[data-stat]");
      if (!card) return;
      const k = card.dataset.stat;
      if (k === "total") return setFilters({ hideDone: false });
      if (card.classList.contains("active")) return setFilters();
      if (k === "done") setFilters({ status: "Tamamlandı" });
      if (k === "open") setFilters();
      if (k === "late") setFilters({ overdue: true });
    });

    $("#unitProgress").addEventListener("click", (e) => {
      const row = e.target.closest(".unit-row");
      if (!row) return;
      const sel = $("#unitFilter");
      sel.value = sel.value === row.dataset.unit ? "" : row.dataset.unit;
      renderFiltered();
    });

    $("#statusChart").addEventListener("click", (e) => {
      const el = e.target.closest("[data-bucket]");
      if (el) bucketFilter(el.dataset.bucket);
    });

    $("#upcoming").addEventListener("click", (e) => {
      const li = e.target.closest("li[data-id]");
      if (li) openDialog(state.tasks.find((t) => t.id === li.dataset.id));
    });

    document.querySelector(".tasks thead").addEventListener("click", (e) => {
      const th = e.target.closest("th[data-sort]");
      if (!th) return;
      const key = th.dataset.sort;
      state.sort = { key, desc: state.sort.key === key ? !state.sort.desc : false };
      renderFiltered();
    });

    $("#taskBody").addEventListener("click", (e) => {
      const subLi = e.target.closest("li[data-sub]");
      if (subLi && e.target.dataset.action === "sub-toggle") toggleSub(subLi.dataset.sub, e.target);
      const exp = e.target.closest("[data-action=expand]");
      const row = e.target.closest("tr[data-id]");
      if (exp && row) {
        const id = row.dataset.id;
        if (state.expanded.has(id)) state.expanded.delete(id); else state.expanded.add(id);
        renderFiltered();
      }
    });
    $("#taskBody").addEventListener("submit", async (e) => {
      const form = e.target.closest("form.sub-inline");
      if (!form) return;
      e.preventDefault();
      const input = form.querySelector("input");
      if (!input.value.trim()) return;
      input.disabled = true;
      const saved = await addSubFor(form.dataset.task, { title: input.value });
      input.disabled = false;
      if (saved) {
        renderFiltered();
        const again = document.querySelector(`form.sub-inline[data-task="${CSS.escape(form.dataset.task)}"] input`);
        if (again) again.focus();
      }
    });

    $("#monthView").addEventListener("click", (e) => {
      const nav = e.target.closest("[data-month]");
      if (nav) {
        const v = Number(nav.dataset.month);
        const [y, m] = (state.month || todayIso().slice(0, 7)).split("-").map(Number);
        state.month = v ? new Date(Date.UTC(y, m - 1 + v, 1)).toISOString().slice(0, 7) : todayIso().slice(0, 7);
        return renderFiltered();
      }
      const add = e.target.closest("[data-add]");
      if (add) return openDialog(null, add.dataset.add);
      const item = e.target.closest("[data-id]");
      if (item) openDialog(state.tasks.find((t) => t.id === item.dataset.id));
    });

    for (const id of ["#dayView", "#todayBody"]) {
      $(id).addEventListener("click", (e) => {
        const nav = e.target.closest("[data-day]");
        if (nav) {
          const v = nav.dataset.day;
          state.dayDate = v === "today" ? todayIso() : addDays(state.dayDate || todayIso(), Number(v));
          return renderFiltered();
        }
        const subLi = e.target.closest("li[data-sub]");
        if (subLi && e.target.dataset.action === "sub-toggle") return toggleSub(subLi.dataset.sub, e.target);
        const item = e.target.closest("[data-id]");
        if (!item) return;
        if (e.target.dataset.action === "toggle") return toggleDone(item.dataset.id, e.target);
        if (e.target.closest("a")) return;
        if (e.target.dataset.action === "edit") {
          if (id === "#todayBody") $("#todayDialog").close();
          openDialog(state.tasks.find((t) => t.id === item.dataset.id));
        }
      });
    }
    document.querySelectorAll("[data-action=close-today]").forEach((b) => b.addEventListener("click", () => $("#todayDialog").close()));
    document.querySelector("[data-action=today-day]").addEventListener("click", () => {
      $("#todayDialog").close();
      state.dayDate = todayIso();
      setView("day");
      renderFiltered();
      $("#dayView").scrollIntoView({ behavior: "smooth", block: "start" });
    });
    $("#todayMute").addEventListener("change", (e) => {
      try {
        if (e.target.checked) localStorage.setItem(TODAY_MUTE_KEY, todayIso());
        else localStorage.removeItem(TODAY_MUTE_KEY);
      } catch (_) {}
    });
    $("#todayBtn").addEventListener("click", openToday);


    for (const id of ["#taskBody", "#boardView"]) {
      $(id).addEventListener("click", (e) => {
        const item = e.target.closest("[data-id]");
        if (!item) return;
        const action = e.target.dataset.action;
        if (action === "toggle") return toggleDone(item.dataset.id, e.target);
        if (e.target.closest("a, select, .card-move")) return;
        if (action === "edit" || (id === "#boardView" && !e.target.closest("input"))) {
          openDialog(state.tasks.find((t) => t.id === item.dataset.id));
        }
      });
    }

    $("#boardView").addEventListener("change", (e) => {
      if (e.target.dataset.action !== "move") return;
      const card = e.target.closest("[data-id]");
      e.target.disabled = true;
      moveTo(card.dataset.id, e.target.value);
    });

    document.querySelector(".toolbar .seg").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-view]");
      if (!btn) return;
      setView(btn.dataset.view);
      try { localStorage.setItem("tanitim-view", state.view); } catch (_) {}
      renderFiltered();
    });

    $("#ganttView").addEventListener("click", (e) => {
      const z = e.target.closest("[data-zoom]");
      if (z) {
        state.ganttZoom = z.dataset.zoom;
        try { localStorage.setItem("tanitim-gantt", state.ganttZoom); } catch (_) {}
        return renderFiltered();
      }
      if (e.target.closest("[data-gantt=today]")) {
        const sc = $("#ganttView .g-scroll");
        if (sc) sc.scrollTo({ left: Math.max(Number(sc.dataset.todayX) - sc.clientWidth / 3, 0), behavior: "smooth" });
        return;
      }
      const row = e.target.closest(".g-row[data-id]");
      if (row) openDialog(state.tasks.find((t) => t.id === row.dataset.id));
    });

    $("#exportMenu").addEventListener("click", (e) => {
      const b = e.target.closest("[data-export]");
      if (!b) return;
      $("#exportMenu").open = false;
      if (b.dataset.export === "csv") exportCsv();
      if (b.dataset.export === "print") printReport();
      if (b.dataset.export === "link") copyViewLink();
    });
    document.addEventListener("click", (e) => {
      if (!e.target.closest("#exportMenu")) $("#exportMenu").open = false;
    });
    window.addEventListener("afterprint", () => { document.body.classList.remove("printing", "printing-period"); $("#repPrint").innerHTML = ""; renderFiltered(); });
    $("#repPreset").addEventListener("change", (e) => { if (e.target.value !== "custom") [$("#repFrom").value, $("#repTo").value] = presetRange(e.target.value); renderPeriod(); });
    for (const id of ["#repFrom", "#repTo"]) $(id).addEventListener("input", () => { $("#repPreset").value = "custom"; renderPeriod(); });
    $("#mainNav").addEventListener("click", (e) => { const b = e.target.closest("[data-page]"); if (b) { setPage(b.dataset.page); syncUrl(); } });
    $("#repCsv").addEventListener("click", csvPeriod);
    $("#repPrintBtn").addEventListener("click", printPeriod);

    $("#commentBtn").addEventListener("click", addComment);
    $("#commentInput").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addComment(); } });
    $("#newBtn").addEventListener("click", () => openDialog(null));
    $("#whoList").addEventListener("change", onWhoChange);
    $("#taskForm").type.addEventListener("change", () => { updateVisitFields(); suggestTitle(); renderDialogSubs(); });
    $("#taskForm").school.addEventListener("input", suggestTitle);
    schools.attach($("#schoolInput"), $("#schoolList"), suggestTitle);
    $("#presetBtn").addEventListener("click", addPreset);
    $("#subAddBtn").addEventListener("click", addSubFromDialog);
    $("#subTitle").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addSubFromDialog(); } });
    $("#subsList").addEventListener("click", onDialogSubsClick);
    $("#unitsBtn").addEventListener("click", openUnits);
    $("#typesBtn").addEventListener("click", () => { fillTypeForm(""); $("#typesDialog").showModal(); });
    $("#typesBody").addEventListener("click", onTypesClick);
    $("#typeForm").addEventListener("submit", submitType);
    $("#typeCancelEdit").addEventListener("click", () => fillTypeForm(""));
    $("#typesDialog [data-action=close-types]").addEventListener("click", () => $("#typesDialog").close());
    $("#unitsBody").addEventListener("click", onUnitsClick);
    $("#unitForm").addEventListener("submit", submitUnit);
    $("#unitCancelEdit").addEventListener("click", () => { resetUnitForm(); renderUnits(); });
    $("#unitsDialog [data-action=close-units]").addEventListener("click", () => $("#unitsDialog").close());
    $("#taskForm").addEventListener("submit", submitDialog);
    $("#taskForm [data-action=cancel]").addEventListener("click", () => $("#taskDialog").close());
    $("#deleteTaskBtn").addEventListener("click", deleteTask);
    $("#refreshBtn").addEventListener("click", () => load());
    bindTooltip();
    bindBoardDnD();
  }

  // ---- Oturum ---------------------------------------------------------------------
  // Şifre tarayıcıda saklanmaz. Google'ın verdiği geçici oturum anahtarı yalnızca bu sekmede tutulur;
  // sekme kapanınca ya da 30 dakika işlem yapılmayınca silinir.

  const SESSION_KEY = "tanitim-oturum";
  const IDLE_MS = 30 * 60 * 1000;

  function readSession() {
    try {
      const s = JSON.parse(sessionStorage.getItem(SESSION_KEY));
      if (s && s.session && s.url === cfg.sheetsUrl && Date.now() - s.at < IDLE_MS) return s.session;
    } catch (_) {}
    return "";
  }

  function writeSession(session) {
    try {
      if (session) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ session, url: cfg.sheetsUrl, at: Date.now() }));
      else sessionStorage.removeItem(SESSION_KEY);
    } catch (_) {}
  }

  function setBadge(text, cls) {
    $("#modeBadge").textContent = text;
    $("#modeBadge").className = "badge " + cls;
  }

  function formError(sel, msg) {
    $(sel).textContent = msg || "";
    $(sel).hidden = !msg;
  }

  // Giriş ekranına dönerken önceki verilerin hiçbiri sayfada kalmaz
  function showLock(message) {
    writeSession("");
    Object.assign(state, {
      store: null, tasks: [], subs: [], units: [], types: [], unitInfo: [], history: [], me: { name: "" },
      todayShown: false, filtersReady: false, dialogBase: null, editingId: null, pendingSubs: [], expanded: new Set()
    });
    document.querySelectorAll("dialog[open]").forEach((d) => d.close());
    for (const id of ["#taskBody", "#boardView", "#upcoming", "#unitProgress", "#stats", "#statusChart", "#heroGreeting", "#heroSummary",
      "#heroRing", "#unitsBody", "#typesBody", "#subsList", "#histList", "#whoList", "#repBody", "#repPrint", "#dayView", "#monthView", "#todayBody", "#ganttView", "#userName"]) $(id).innerHTML = "";
    $("#taskForm").reset();
    $("#search").value = "";
    $("#dirFilter").value = "";
    $("#hideDone").checked = true;
    for (const id of ["#todayBtn", "#refreshBtn", "#lockBtn", "#pwBtn", "#mailBtn"]) $(id).hidden = true;
    $("#lockPw").value = "";
    setPage("home");
    $("#repFrom").value = $("#repTo").value = "";
    formError("#lockError", message);
    setBadge("Giriş gerekli", "demo");
    show("#lockView");
    ($("#lockUser").value ? $("#lockPw") : $("#lockUser")).focus();
  }

  function sessionEnded(e) {
    if (!e.session) return false;
    showLock(e.message);
    return true;
  }

  async function connect(session) {
    state.store = new SheetsStore(cfg.sheetsUrl, session);
    setBadge("Google E-Tablolar'a bağlı", "live");
    for (const id of ["#refreshBtn", "#lockBtn", "#pwBtn"]) $(id).hidden = false;
    await load();
  }

  async function submitLogin(ev) {
    ev.preventDefault();
    formError("#lockError", "");
    const btn = $("#lockSubmit");
    btn.disabled = true;
    btn.textContent = "Giriş yapılıyor…";
    try {
      const session = await new SheetsStore(cfg.sheetsUrl).login($("#lockUser").value.trim(), $("#lockPw").value);
      $("#lockPw").value = "";
      writeSession(session);
      await connect(session);
    } catch (e) {
      formError("#lockError", e.message || String(e));
      $("#lockPw").select();
    } finally {
      btn.disabled = false;
      btn.textContent = "Giriş yap";
    }
  }

  function logout() {
    if (state.store && state.store.logout) state.store.logout().catch(() => {});
    showLock("");
  }

  async function submitPassword(ev) {
    ev.preventDefault();
    if ($("#pwNew").value !== $("#pwNew2").value) { formError("#pwError", "Yeni şifreler birbiriyle aynı değil."); return; }
    const btn = $("#pwForm [type=submit]");
    btn.disabled = true;
    try {
      writeSession(await state.store.changePassword($("#pwCur").value, $("#pwNew").value));
      $("#pwDialog").close();
      toast("Şifreniz değiştirildi");
    } catch (e) {
      if (!sessionEnded(e)) formError("#pwError", e.message || String(e));
    } finally {
      btn.disabled = false;
    }
  }

  // ---- E-posta ayarları -----------------------------------------------------------

  function openMail() {
    const m = state.mail, last = m.last || {};
    $("#mailAssign").checked = !!m.assign;
    $("#mailAssignRow").hidden = !("assign" in m); // E-Tablodaki kod eski sürümse yoktur
    $("#mailDaily").checked = m.daily;
    $("#mailDailyTime").value = m.dailyTime;
    $("#mailReport").checked = m.report;
    $("#mailReportTime").value = m.reportTime;
    $("#mailMonthly").checked = !!m.monthly;
    $("#mailMonthlyTime").value = m.monthlyTime || "";
    document.querySelectorAll("[data-monthly]").forEach((el) => { el.hidden = !("monthly" in m); }); // E-Tablodaki kod eski sürümse yoktur
    const missing = state.unitInfo.filter((u) => !u.email).map((u) => u.name);
    $("#mailNote").textContent = [
      "assign" in m ? "" : "Görev atanınca e-posta gitmez: E-Tablodaki Kod.gs eski sürüm. Yeni kodu yapıştırıp Dağıtımları yönet penceresinden Yeni sürüm olarak dağıtın.",
      missing.length ? `E-postası olmayanlara gönderilmez: ${missing.join(", ")}. "Ekibi yönet" penceresinden ekleyebilirsiniz.` : "",
      last.at ? `Son gönderim: ${fmtStamp(last.at)}, ${{ report: "haftalık rapor", monthly: "aylık rapor" }[last.kind] || "günlük özet"}, ${last.sent.length} kişi.` : "",
      last.failed && last.failed.length ? `Gönderilemedi: ${last.failed.join("; ")}` : ""
    ].filter(Boolean).join(" ");
    formError("#mailError", "");
    if (!$("#mailDialog").open) $("#mailDialog").showModal();
  }

  async function mailAction(btn, fn) {
    formError("#mailError", "");
    btn.disabled = true;
    try {
      toast(await fn());
    } catch (e) {
      if (!sessionEnded(e)) formError("#mailError", e.message || String(e));
    } finally {
      btn.disabled = false;
    }
  }

  function submitMail(ev) {
    ev.preventDefault();
    mailAction($("#mailForm [type=submit]"), async () => {
      state.mail = await state.store.saveMail({
        daily: $("#mailDaily").checked, dailyTime: $("#mailDailyTime").value,
        report: $("#mailReport").checked, reportTime: $("#mailReportTime").value,
        ...("assign" in state.mail ? { assign: $("#mailAssign").checked } : {}),
        ...("monthly" in state.mail ? { monthly: $("#mailMonthly").checked, monthlyTime: $("#mailMonthlyTime").value } : {})
      });
      $("#mailDialog").close();
      return "E-posta ayarları kaydedildi";
    });
  }

  async function sendCalendar() {
    const btn = $("#calBtn");
    btn.disabled = true;
    try {
      toast(`Takvim e-postası gönderildi: ${await state.store.calendarMail(state.editingId)}`);
    } catch (e) {
      if (!sessionEnded(e)) toast(e.message || String(e), true);
    } finally {
      btn.disabled = false;
    }
  }

  let lastTouch = 0;
  function startIdleWatch() {
    const touch = () => {
      if (Date.now() - lastTouch < 30000) return;
      lastTouch = Date.now();
      const s = readSession();
      if (s) writeSession(s);
    };
    for (const ev of ["pointerdown", "keydown", "scroll"]) document.addEventListener(ev, touch, { passive: true, capture: true });
    setInterval(() => {
      if (state.store instanceof SheetsStore && !readSession()) showLock("30 dakika işlem yapılmadığı için oturum kapandı.");
    }, 60000);
  }

  // ---- Örnek veri modu ------------------------------------------------------------

  async function startDemo(userName) {
    Object.assign(state, { store: new DemoStore(cfg, userName), filtersReady: false, todayShown: !!userName });
    setBadge("Örnek veriler", "demo");
    $("#demoBanner").hidden = false;
    $("#refreshBtn").hidden = true;
    const fromLink = !!state.urlFilters; // bağlantıyla gelen süzgeçler korunur
    await load();
    if (!fromLink) setFilters();
  }

  function renderDemoUsers() {
    if (!(state.store instanceof DemoStore)) return;
    $("#demoUser").innerHTML = state.unitInfo.map((u) =>
      `<option value="${esc(u.name)}"${u.name === state.me.name ? " selected" : ""}>${esc(u.name)}</option>`).join("");
  }

  // ---- Başlangıç --------------------------------------------------------------

  function init() {
    bindEvents();
    $("#lockForm").addEventListener("submit", submitLogin);
    $("#lockBtn").addEventListener("click", logout);
    $("#pwBtn").addEventListener("click", () => { $("#pwForm").reset(); formError("#pwError", ""); $("#pwDialog").showModal(); });
    $("#mailBtn").addEventListener("click", openMail);
    $("#mailCancel").addEventListener("click", () => $("#mailDialog").close());
    $("#mailForm").addEventListener("submit", submitMail);
    document.querySelectorAll("#mailForm [data-test]").forEach((b) => b.addEventListener("click", () =>
      mailAction(b, async () => `Gönderildi: ${await state.store.testMail(b.dataset.test)}`)));
    $("#calBtn").addEventListener("click", sendCalendar);
    $("#pwCancel").addEventListener("click", () => $("#pwDialog").close());
    $("#pwForm").addEventListener("submit", submitPassword);
    $("#demoUser").addEventListener("change", (e) => startDemo(e.target.value));
    $("#demoReset").addEventListener("click", () => { state.store.reset(); startDemo(); toast("Örnek veriler sıfırlandı"); });
    if (cfg.preview) document.querySelectorAll("[data-export=print], [data-export=csv], [data-export=link], #repCsv, #repPrintBtn").forEach((el) => { el.hidden = true; });
    startIdleWatch();
    startAutoRefresh();
    try {
      const z = localStorage.getItem("tanitim-gantt");
      if (GANTT_ZOOM[z]) state.ganttZoom = z;
      setView(localStorage.getItem("tanitim-view") || "list");
    } catch (_) {}
    // Bağlantıyla gelen filtreler kayıtlı görünümün önüne geçer
    state.urlFilters = readUrlFilters();
    const fromUrl = { pano: "board", zaman: "gantt", gun: "day", takvim: "month" }[state.urlFilters.view];
    if (fromUrl) setView(fromUrl);
    setPage(state.urlFilters.view === "rapor" ? "report" : "home");
    if (!cfg.sheetsUrl) { startDemo(); return; }
    const session = readSession();
    if (session) connect(session); else showLock("");
  }

  init();
})();
