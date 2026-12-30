// Okul alanı: yazmaya başlayınca Türkiye'deki liseleri il ve ilçesiyle önerir. Listede olmayan okul elle yazılabilir.
// Liste (veri/liseler.json) büyük olduğu için sayfa açılırken değil, okul alanına ilk gelindiğinde yüklenir.
// Biçim: { iller: [..], turler: [..], okullar: [[kod, ad, il sırası, ilçe, tür sırası], ..] }
(function () {
  "use strict";

  const FILE = "veri/liseler.json", NEAR = "İzmir", LIMIT = 30;
  let loading = null, list = null, nameOf = new Map();

  function fold(s) {
    return String(s).toLocaleLowerCase("tr-TR").replace(/ı/g, "i").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  }

  // Aynı adlı okullar karışmasın diye göreve il ve ilçesiyle yazılır
  function prepare(d) {
    const seen = new Map();
    const rows = d.okullar.map(([, name, il, ilce, tur]) => {
      const base = `${name} (${d.iller[il]}, ${ilce})`;
      seen.set(base, (seen.get(base) || 0) + 1);
      return { name, il: d.iller[il], ilce, type: d.turler[tur] || "", value: base };
    });
    rows.forEach((r) => {
      if (seen.get(r.value) > 1 && r.type) r.value = `${r.name}, ${r.type} (${r.il}, ${r.ilce})`;
      r.n = " " + fold(r.name);
      r.place = `${fold(r.il)} ${fold(r.ilce)}`;
      r.all = `${r.n} ${r.place}`;
      nameOf.set(r.value, r.name);
    });
    return rows;
  }

  function load() {
    if (!loading) {
      loading = fetch(FILE).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then((d) => { list = prepare(d); }).catch((e) => { loading = null; throw e; });
    }
    return loading;
  }

  // Yazılan her parça bir sözcüğün başında ya da il, ilçe adının içinde (Şanlıurfa için "urfa") geçmeli. Önce adı böyle başlayanlar, eşitlikte İzmir'dekiler ve kısa adlar gelir.
  function search(text) {
    const q = fold(text), words = q.split(" ").filter(Boolean);
    if (!list || q.length < 2) return { total: 0, rows: [] };
    const out = [];
    for (const r of list) {
      if (!words.every((w) => r.all.includes(" " + w) || (w.length > 2 && r.place.includes(w)))) continue;
      const own = words.filter((w) => !r.place.includes(w)).join(" "); // il ve ilçe dışında yazılanlar
      const starts = r.n.startsWith(" " + q) || (own && r.n.startsWith(" " + own));
      const score = (starts ? 0 : 2) + (r.il === NEAR ? 0 : 1);
      out.push([score, r]);
    }
    out.sort((a, b) => a[0] - b[0] || a[1].name.length - b[1].name.length || a[1].name.localeCompare(b[1].name, "tr"));
    return { total: out.length, rows: out.slice(0, LIMIT).map((x) => x[1]) };
  }

  function attach(input, box, onPick) {
    let rows = [], at = -1;
    const close = () => { box.hidden = true; at = -1; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); };
    const mark = (i) => {
      at = i;
      [...box.querySelectorAll("[role=option]")].forEach((el, k) => {
        el.setAttribute("aria-selected", String(k === i));
        if (k === i) { el.scrollIntoView({ block: "nearest" }); input.setAttribute("aria-activedescendant", el.id); }
      });
      if (i < 0) input.removeAttribute("aria-activedescendant");
    };
    const line = (cls, text) => { const el = document.createElement("div"); el.className = cls; el.textContent = text; return el; };
    const draw = () => {
      const text = input.value.trim();
      at = -1;
      input.removeAttribute("aria-activedescendant");
      if (document.activeElement !== input || input.disabled || fold(text).length < 2 || nameOf.has(text)) return close();
      if (!list) { box.replaceChildren(line("combo-note", "Okul listesi yükleniyor…")); box.hidden = false; return; }
      const found = search(text);
      rows = found.rows;
      box.replaceChildren(...rows.map((r, i) => {
        const el = line("combo-item", "");
        el.id = "school-" + i;
        el.setAttribute("role", "option");
        el.setAttribute("aria-selected", "false");
        el.append(line("combo-name", r.name), line("combo-place", `${r.il}, ${r.ilce}`));
        return el;
      }), line("combo-note", !rows.length ? "Listede yok. Yazdığınız ad olduğu gibi kaydedilir."
        : found.total > rows.length ? `${found.total} okul bulundu. İl ya da ilçe ekleyerek daraltın.` : "Listede yoksa adını elle yazabilirsiniz."));
      box.hidden = false;
      box.scrollTop = 0;
      input.setAttribute("aria-expanded", "true");
    };
    const pick = (i) => { input.value = rows[i].value; close(); onPick(); };
    const start = () => load().then(draw, close); // liste alınamazsa alan düz metin olarak çalışır

    input.addEventListener("focus", start);
    input.addEventListener("input", () => { draw(); if (!list) start(); });
    input.addEventListener("blur", close);
    input.addEventListener("keydown", (e) => {
      if (box.hidden || !list) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
      if (!rows.length) return;
      if (e.key === "ArrowDown") { e.preventDefault(); mark((at + 1) % rows.length); }
      if (e.key === "ArrowUp") { e.preventDefault(); mark(at <= 0 ? rows.length - 1 : at - 1); }
      if (e.key === "Enter" && at >= 0) { e.preventDefault(); pick(at); }
    });
    box.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse") e.preventDefault(); }); // odak alanda kalsın
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.addEventListener("click", (e) => {
      const el = e.target.closest("[role=option]");
      if (el) pick([...box.children].indexOf(el));
    });
  }

  // "Örnek Lisesi (İzmir, Konak)" → "Örnek Lisesi"
  function shortName(value) { return nameOf.get(value) || value; }

  window.IsTakip.schools = { attach, shortName, search, load };
})();
