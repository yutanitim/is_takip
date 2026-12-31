// Veri katmanı: SheetsStore (Google E-Tablolar) ve DemoStore (tarayıcı belleği). İkisi aynı arayüzü sunar.
(function () {
  "use strict";

  const FIELD_LABELS = {
    type: "İş türü", direction: "Gelen / Giden", assigned: "Atama tarihi", unit: "Görevli", title: "Tanım", priority: "Öncelik", due: "Tarih",
    startTime: "Başlangıç saati", endTime: "Bitiş saati", school: "Okul", place: "Yer", count: "Öğrenci sayısı",
    contact: "İrtibat", status: "Durum", doneDate: "Tamamlanma", note: "Not", repeat: "Tekrar", link: "Bağlantı"
  };

  // Görevli alanı bir ya da virgülle ayrılmış birden fazla kişidir
  function people(unit) { return String(unit || "").split(",").map((x) => x.trim()).filter(Boolean); }

  function pad(n) { return String(n).padStart(2, "0"); }
  function isoOf(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function todayIso() { return isoOf(new Date()); }

  function conflictError(by, at) {
    const d = at ? new Date(at) : null;
    const when = d && !isNaN(d) ? ` (${d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })})` : "";
    const e = new Error(`Bu görev siz düzenlerken ${by || "başka biri"} tarafından değiştirildi${when}. Güncel hali yüklendi; değişikliğinizi yeniden yapın.`);
    e.conflict = true;
    return e;
  }

  // Aylık tekrarda ay sonu taşmaz: 31 Ocak + 1 ay = 28/29 Şubat
  function shiftByRepeat(iso, repeat) {
    if (!iso) return "";
    const [y, m, d] = iso.split("-").map(Number);
    if (repeat === "Haftalık") return new Date(Date.UTC(y, m - 1, d + 7)).toISOString().slice(0, 10);
    const n = repeat === "Aylık" ? 1 : repeat === "Yıllık" ? 12 : 0;
    const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
    return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
  }

  // ---- Google E-Tablolar ----------------------------------------------------

  class SheetsStore {
    constructor(url, session) { this.url = url; this.session = session || ""; this.me = null; }

    get features() {
      return { units: true, subtasks: true, history: true, repeat: true, link: true, times: true };
    }

    // text/plain gövde, tarayıcının ön kontrol (CORS preflight) isteği atmasını engeller; Apps Script onu kabul etmez.
    async post(body) {
      let res, data;
      try {
        res = await fetch(this.url, {
          method: "POST", redirect: "follow", headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({ session: this.session, ...body })
        });
      } catch (_) {
        throw new Error("Google'a ulaşılamadı. İnternet bağlantınızı ve dağıtımdaki \"Erişimi olanlar: Herkes\" ayarını kontrol edin.");
      }
      try { data = await res.json(); } catch (_) {
        throw new Error("Google'dan beklenmeyen yanıt geldi. Dağıtımda \"Erişimi olanlar: Herkes\" seçili olmalı ve adres /exec ile bitmeli.");
      }
      if (!data.ok) {
        const msg = String(data.error || "");
        if (msg.startsWith("CONFLICT|")) { const [, by, at] = msg.split("|"); throw conflictError(by, at); }
        if (msg.startsWith("SESSION|")) { const e = new Error(msg.slice(8)); e.session = true; throw e; }
        throw new Error(msg || "Google E-Tablolar isteği başarısız oldu.");
      }
      return data;
    }

    async login(user, password) {
      const d = await this.post({ action: "login", user, password });
      this.session = d.session;
      return d.session;
    }
    async logout() { await this.post({ action: "logout" }); }

    async load() {
      const d = await this.post({ action: "load" });
      this.me = d.me;
      return { me: d.me, tasks: d.tasks, units: d.units, unitInfo: d.unitInfo, subs: d.subs, types: d.types, mail: d.mail, multi: !!d.multi, invite: !!d.invite };
    }

    async changePassword(current, next) { this.session = (await this.post({ action: "password", current, next })).session; return this.session; }
    async addTask(task, calendar) { const d = await this.post({ action: "add", task, calendar }); return { ...d.task, mailed: d.mailed, invited: d.invited }; }
    async updateTask(task, base, calendar) { const d = await this.post({ action: "update", task, base: base || "", calendar }); return { ...d.task, mailed: d.mailed, invited: d.invited }; }
    async deleteTask(id) { await this.post({ action: "delete", id }); }
    async history(id) { return (await this.post({ action: "history", id })).entries || []; }
    async addComment(id, text) { return (await this.post({ action: "comment", id, text })).entry; }
    async saveUnit(oldName, unit) { return this.post({ action: "unitSave", oldName: oldName || "", unit }); }
    async deleteUnit(name) { await this.post({ action: "unitDelete", name }); }
    async saveMail(mail) { return (await this.post({ action: "mailSave", mail })).mail; }
    async testMail(kind) { return (await this.post({ action: "mailTest", kind })).to; }
    async calendarMail(id) { return (await this.post({ action: "calendar", id })).to; }
    async saveType(oldName, type) { return this.post({ action: "typeSave", oldName: oldName || "", type }); }
    async deleteType(name) { await this.post({ action: "typeDelete", name }); }
    async addSub(sub) { return (await this.post({ action: "subAdd", sub })).sub; }
    async updateSub(sub) { await this.post({ action: "subUpdate", sub }); return sub; }
    async deleteSub(id) { await this.post({ action: "subDelete", id }); }
  }

  // ---- Örnek veriler (localStorage) -----------------------------------------

  const DEMO_KEY = "tanitim-demo-v3";

  // n gün sonrası; hafta sonuna denk gelirse geçmişte cumaya, gelecekte pazartesiye kayar
  function workday(n) {
    const d = new Date();
    d.setDate(d.getDate() + n);
    const w = d.getDay();
    if (n && (w === 0 || w === 6)) d.setDate(d.getDate() + (n > 0 ? (w === 6 ? 2 : 1) : (w === 6 ? -1 : -2)));
    return isoOf(d);
  }

  // Ayar dosyasındaki başlangıç türleri
  function defaultTypes(cfg) {
    return cfg.types.map((name) => ({ name, visit: cfg.visitTypes.includes(name), list: [...(cfg.checklists[name] || [])] }));
  }

  function demoSeed(cfg) {
    const A = "Ekip üyesi 1", B = "Ekip üyesi 2", C = "Ekip üyesi 3";
    // görevli, tür, tanım, öncelik, atama, tarih, durum, ek alanlar
    const rows = [
      [A, "Lise karşılama", "Örnek Anadolu Lisesi karşılaması", "Yüksek", -6, 0, "Devam Ediyor",
        { startTime: "10:00", endTime: "12:30", school: "Örnek Anadolu Lisesi", place: "Ana giriş", count: "45" }],
      [B, "Lise karşılama", "Örnek Fen Lisesi karşılaması", "Yüksek", -3, 2, "Atandı",
        { startTime: "13:30", endTime: "15:30", school: "Örnek Fen Lisesi", place: "Konferans salonu", count: "60" }],
      [B, "Sosyal medya", "Tercih dönemi paylaşım takvimi", "Orta", -8, -2, "Devam Ediyor", {}],
      [A, "Lise ziyareti", "Örnek Kolej ziyareti ve sunum", "Orta", -4, 5, "Atandı",
        { startTime: "09:30", endTime: "11:00", school: "Örnek Kolej", place: "Okulun konferans salonu", count: "80" }],
      [B, "Tasarım ve baskı", "Bölüm broşürlerinin baskıya verilmesi", "Yüksek", -10, 1, "Devam Ediyor", {}],
      [`${A}, ${C}`, "Fuar ve tanıtım günü", "Üniversite tanıtım fuarı standı", "Yüksek", -7, 12, "Atandı",
        { startTime: "10:00", endTime: "17:00", place: "Fuar alanı", direction: "Giden" }],
      [A, "Kampüs turu", "Aday öğrenci ve veli kampüs turu", "Orta", -12, -5, "Tamamlandı",
        { startTime: "14:00", endTime: "15:30", place: "Ana giriş", count: "20" }],
      [B, "Lise ziyareti", "Örnek Meslek Lisesi ziyareti", "Orta", -14, -7, "Tamamlandı",
        { school: "Örnek Meslek Lisesi", count: "50" }],
      [C, "Toplantı", "Haftalık tanıtım toplantısı", "Orta", -1, 0, "Atandı", { startTime: "16:00", endTime: "16:45", repeat: "Haftalık" }],
      [B, "Lise karşılama", "Örnek Güzel Sanatlar Lisesi karşılaması", "Orta", -1, 8, "Atandı",
        { startTime: "11:00", endTime: "13:00", school: "Örnek Güzel Sanatlar Lisesi", count: "35" }]
    ];
    const tasks = rows.map(([unit, type, title, priority, a, d, status, extra], i) => ({
      id: cfg.idPrefix + String(i + 1).padStart(4, "0"), type, unit, title, priority, assigned: workday(a), due: workday(d), status,
      done: status === "Tamamlandı", doneDate: status === "Tamamlandı" ? workday(d) : "",
      startTime: "", endTime: "", school: "", place: "", count: "", contact: "", direction: "", note: "", repeat: "", link: "",
      updatedAt: "", updatedBy: "", createdBy: [A, B, C][i % 3], ...extra
    }));
    const subs = [];
    const addList = (id, type, n) => cfg.checklists[type].forEach((title, i) => subs.push({
      id: `${id}.${i + 1}`, taskId: id, title, due: "", done: i < n, doneDate: i < n ? workday(-1) : ""
    }));
    addList("T-0001", "Lise karşılama", 4);
    addList("T-0002", "Lise karşılama", 1);
    addList("T-0006", "Fuar ve tanıtım günü", 1);
    return {
      tasks, subs,
      unitInfo: [A, B, C].map((name) => ({ name, email: "" })),
      types: defaultTypes(cfg).map((t) => ({ ...t, dir: t.name === "Fuar ve tanıtım günü" })),
      history: [{ at: new Date(Date.now() - 86400000).toISOString(), by: A, id: "T-0001", action: "Yorum", detail: "Okul saati teyit etti, salon ayrıldı." }]
    };
  }

  class DemoStore {
    constructor(cfg, userName) { this.cfg = cfg; this.userName = userName || ""; this.me = null; this.data = null; }

    get features() {
      return { units: true, subtasks: true, history: true, repeat: true, link: true, times: true };
    }

    read() {
      if (!this.data) {
        try { this.data = JSON.parse(localStorage.getItem(DEMO_KEY)); } catch (_) {}
        if (!this.data || !this.data.tasks) this.data = demoSeed(this.cfg);
        if (!this.data.types) this.data.types = defaultTypes(this.cfg);
      }
    }
    persist() { try { localStorage.setItem(DEMO_KEY, JSON.stringify(this.data)); } catch (_) {} }
    reset() { try { localStorage.removeItem(DEMO_KEY); } catch (_) {} this.data = null; }

    taskById(taskId) {
      const t = this.data.tasks.find((x) => x.id === taskId);
      if (!t) throw new Error(`${taskId} bulunamadı.`);
      return t;
    }
    // Kod.gs'teki yetki kuralının aynısı: "owner" her şeyi, "work" durum, not ve alt iş işaretini değiştirir
    access(t, level) {
      const c = t.createdBy;
      const a = !c || c === this.me.name || !this.data.unitInfo.some((u) => u.name === c) ? "owner" : people(t.unit).includes(this.me.name) ? "work" : "";
      if (!a || (level === "owner" && a !== "owner")) throw new Error(`Bu görevi yalnızca açan kişi (${c}) düzenleyebilir.`);
      if (level === "done" && !people(t.unit).includes(this.me.name)) throw new Error(`Alt işi yalnızca görevlendirilen kişi (${t.unit}) tamamlayabilir.`);
      return a;
    }
    checkDone(old, next) {
      if (next.done && !(old && old.done) && !people(next.unit).includes(this.me.name)) throw new Error(`Görevi yalnızca görevlendirilen kişi (${next.unit}) tamamlayabilir.`);
    }
    log(id, action, detail) {
      const e = { at: new Date().toISOString(), by: this.me.name, id: id || "", action, detail: detail || "" };
      this.data.history.push(e);
      return e;
    }

    async load() {
      this.read();
      const people = this.data.unitInfo;
      const u = people.find((x) => x.name === this.userName) || people[0];
      this.me = { name: u.name };
      const c = JSON.parse(JSON.stringify(this.data));
      return { multi: true, invite: true, me: this.me, tasks: c.tasks, subs: c.subs, unitInfo: c.unitInfo, types: c.types.map((t) => ({ ...t, dir: !!t.dir })),
        mail: { assign: true, daily: true, dailyTime: "08:45", report: true, reportTime: "17:30", monthly: false, monthlyTime: "09:00", last: {}, ...c.mail }, units: c.unitInfo.map((x) => x.name) };
    }

    async history(id) { return this.data.history.filter((h) => h.id === id || h.id.startsWith(id + ".")).map((h) => ({ ...h })); }

    // Örnek modda ayarlar denenir ama e-posta gönderilmez
    async saveMail(mail) { this.data.mail = { ...mail, last: {} }; this.persist(); return { ...this.data.mail }; }
    async testMail() { throw new Error("Örnek modda e-posta gönderilmez. Canlı sayfada kayıtlı e-postanıza gider."); }
    async calendarMail() { return this.testMail(); }

    async addComment(id, text) { const e = this.log(id, "Yorum", text); this.persist(); return { ...e }; }

    insert(task, creator) {
      // Silinen görevin numarası yeniden kullanılmaz
      const ids = [...this.data.tasks.map((t) => t.id), ...this.data.history.filter((h) => h.action === "Oluşturuldu").map((h) => h.id)];
      const max = ids.reduce((m, id) => Math.max(m, parseInt(id.replace(/\D/g, ""), 10) || 0), 0);
      const saved = { ...task, id: this.cfg.idPrefix + String(max + 1).padStart(4, "0"), updatedAt: new Date().toISOString(), updatedBy: this.me.name, createdBy: creator || this.me.name };
      this.data.tasks.push(saved);
      this.log(saved.id, "Oluşturuldu", `${saved.title} → ${saved.unit}`);
      return saved;
    }

    async addTask(task) {
      this.checkDone(null, task);
      const saved = this.insert(task);
      this.persist();
      return { ...saved };
    }

    async updateTask(task, base) {
      const old = this.taskById(task.id);
      if (String(base || "") !== String(old.updatedAt || "")) throw conflictError(old.updatedBy, old.updatedAt);
      const next = this.access(old) === "owner" ? { ...task } : { ...old, status: task.status, done: task.done, doneDate: task.doneDate, note: task.note };
      this.checkDone(old, next);
      if (old.done && next.done && !people(old.unit).includes(this.me.name)) next.doneDate = old.doneDate;
      next.updatedAt = new Date().toISOString();
      next.updatedBy = this.me.name;
      next.createdBy = old.createdBy;
      this.data.tasks[this.data.tasks.indexOf(old)] = next;
      const changes = Object.keys(FIELD_LABELS).filter((f) => String(old[f] || "") !== String(next[f] || ""))
        .map((f) => `${FIELD_LABELS[f]}: ${old[f] || "—"} → ${next[f] || "—"}`).join("; ");
      if (changes) this.log(next.id, old.done !== next.done ? (next.done ? "Tamamlandı" : "Yeniden açıldı") : "Güncellendi", changes);
      const out = { ...next };
      if (!old.done && next.done && next.repeat) {
        const due = shiftByRepeat(next.due || next.doneDate, next.repeat);
        if (!this.data.tasks.some((x) => x.id !== next.id && x.title === next.title && x.unit === next.unit && x.due === due)) {
          out.spawned = { ...this.insert({ ...next, assigned: todayIso(), due, status: "Atandı", done: false, doneDate: "" }, old.createdBy) };
        }
      }
      this.persist();
      return out;
    }

    async deleteTask(id) {
      const t = this.taskById(id);
      if (t.createdBy !== this.me.name) throw new Error(`Bu görevi yalnızca oluşturan kişi (${t.createdBy}) silebilir.`);
      this.data.tasks = this.data.tasks.filter((x) => x !== t);
      this.data.subs = this.data.subs.filter((x) => x.taskId !== id);
      this.log(id, "Görev silindi", `${t.title} → ${t.unit}`);
      this.persist();
    }

    async saveUnit(oldName, unit) {
      const key = (x) => String(x).toLocaleLowerCase("tr-TR").trim();
      const list = this.data.unitInfo;
      if (list.some((u) => key(u.name) === key(unit.name) && u.name !== oldName)) throw new Error(`"${unit.name}" adında bir kişi zaten var.`);
      const saved = { name: unit.name, email: unit.email || "" };
      let renamed = 0;
      if (oldName) {
        const i = list.findIndex((u) => u.name === oldName);
        list[i] = saved;
        this.data.tasks.forEach((t) => { if (people(t.unit).includes(oldName)) { t.unit = people(t.unit).map((p) => p === oldName ? saved.name : p).join(", "); renamed++; } if (t.createdBy === oldName) t.createdBy = saved.name; });
        if (this.me.name === oldName) { this.me = { name: saved.name }; this.userName = saved.name; }
      } else list.push(saved);
      this.persist();
      return { unit: { ...saved }, renamed };
    }

    async deleteUnit(name) {
      if (name === this.me.name) throw new Error("Kendi kaydınızı silemezsiniz.");
      const n = this.data.tasks.filter((t) => people(t.unit).includes(name)).length;
      if (n) throw new Error(`${name} adına kayıtlı ${n} iş var. Önce bu işleri başka birine atayın.`);
      this.data.unitInfo = this.data.unitInfo.filter((u) => u.name !== name);
      this.persist();
    }

    async saveType(oldName, type) {
      const key = (x) => String(x).toLocaleLowerCase("tr-TR").trim();
      const list = this.data.types;
      if (list.some((t) => key(t.name) === key(type.name) && t.name !== oldName)) throw new Error(`"${type.name}" adında bir iş türü zaten var.`);
      const saved = { name: type.name, visit: !!type.visit, dir: !!type.dir, list: [...type.list] };
      let renamed = 0;
      if (oldName) {
        list[list.findIndex((t) => t.name === oldName)] = saved;
        if (oldName !== saved.name) this.data.tasks.forEach((t) => { if (t.type === oldName) { t.type = saved.name; renamed++; } });
      } else list.push(saved);
      this.persist();
      return { type: { ...saved }, renamed };
    }

    async deleteType(name) {
      const n = this.data.tasks.filter((t) => t.type === name).length;
      if (n) throw new Error(`"${name}" türünde ${n} iş var. Önce bu işlerin türünü değiştirin.`);
      if (this.data.types.length < 2) throw new Error("En az bir iş türü kalmalı.");
      this.data.types = this.data.types.filter((t) => t.name !== name);
      this.persist();
    }

    async addSub(sub) {
      this.access(this.taskById(sub.taskId), "owner");
      const max = this.data.subs.filter((x) => x.taskId === sub.taskId)
        .reduce((m, x) => Math.max(m, parseInt(x.id.split(".").pop(), 10) || 0), 0);
      const saved = { ...sub, id: `${sub.taskId}.${max + 1}` };
      this.data.subs.push(saved);
      this.log(saved.id, "Alt iş eklendi", saved.title);
      this.persist();
      return { ...saved };
    }

    async updateSub(sub) {
      const i = this.data.subs.findIndex((x) => x.id === sub.id);
      if (i < 0) throw new Error(`${sub.id} bulunamadı.`);
      this.access(this.taskById(this.data.subs[i].taskId), "done");
      this.data.subs[i] = { ...sub };
      this.log(sub.id, sub.done ? "Alt iş tamamlandı" : "Alt iş yeniden açıldı", sub.title);
      this.persist();
      return sub;
    }

    async deleteSub(id) {
      const x = this.data.subs.find((y) => y.id === id);
      if (!x) return;
      this.access(this.taskById(x.taskId), "owner");
      this.data.subs = this.data.subs.filter((y) => y.id !== id);
      this.log(id, "Alt iş silindi", x.title);
      this.persist();
    }
  }

  window.IsTakip = { SheetsStore, DemoStore, todayIso, defaultTypes, people };
})();
