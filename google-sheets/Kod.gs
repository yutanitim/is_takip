/**
 * Tanıtım İş Takip: Google E-Tablolar köprüsü
 *
 * Bu kod Google E-Tablonuzu İş Takip web sayfasına bağlar.
 * Kurulum: E-Tablo > Uzantılar > Apps Script > bu kodun tamamını yapıştırın > Kaydet.
 * Ardından E-Tabloyu yenileyin ve "İş Takip" menüsünden "1. Kurulumu yap"ı çalıştırın.
 */

const SHEET_TASKS = "Görevler";
const SHEET_UNITS = "Ekip";
const SHEET_SUBS = "Altİşler";
const SHEET_LOG = "Geçmiş";
const SHEET_TYPES = "İşTürleri";

const TZ = "Europe/Istanbul";

// Kişisel şifre: art arda hatalı denemelerde o kişi için geçici kilit
const PW_MIN = 8;
const PW_MAX_FAILS = 10;
const PW_LOCK_SECONDS = 15 * 60;
const SESSION_SECONDS = 6 * 60 * 60; // Google'ın izin verdiği en uzun süre

// Alan adı -> E-Tablodaki başlık. Sütun sırası önemli değil, başlık adına göre eşleştirilir.
const COLUMNS = {
  id: "GörevNo",
  assigned: "AtamaTarihi",
  unit: "Görevli",
  type: "İşTürü",
  title: "GörevTanımı",
  priority: "Öncelik",
  due: "Tarih",
  status: "Durum",
  done: "TamamlandıMı",
  doneDate: "TamamlanmaTarihi",
  note: "Not",
  repeat: "Tekrar",
  link: "Bağlantı",
  updatedAt: "SonGüncelleme",
  updatedBy: "Güncelleyen",
  createdBy: "Oluşturan",
  startTime: "BaşlangıçSaati",
  endTime: "BitişSaati",
  school: "Okul",
  place: "Yer",
  count: "ÖğrenciSayısı",
  contact: "İrtibat"
};
// Sonradan eklenen sütunlar: eski tablolarda yoksa ilk kullanımda otomatik olarak sona eklenir.
const OPTIONAL_COLUMNS = ["repeat", "link", "updatedAt", "updatedBy", "startTime", "endTime", "type", "school", "place", "count", "contact", "createdBy"];
const TIME_FIELDS = ["startTime", "endTime"];
const LOG_COLUMNS = ["Tarih", "Kişi", "GörevNo", "İşlem", "Ayrıntı"];
const FIELD_LABELS = {
  assigned: "Atama tarihi", type: "İş türü", unit: "Görevli", title: "Tanım", priority: "Öncelik", due: "Tarih",
  school: "Okul", place: "Yer", count: "Öğrenci sayısı", contact: "İrtibat",
  status: "Durum", doneDate: "Tamamlanma", note: "Not", repeat: "Tekrar", link: "Bağlantı",
  startTime: "Başlangıç saati", endTime: "Bitiş saati"
};
const UNIT_COLUMNS = { code: "Kod", name: "AdSoyad", email: "E-posta" };
const SUB_COLUMNS = {
  id: "AltNo",
  taskId: "GörevNo",
  title: "Tanım",
  due: "Tarih",
  done: "TamamlandıMı",
  doneDate: "TamamlanmaTarihi"
};
const DATE_FIELDS = ["assigned", "due", "doneDate"];
const STATUSES = ["Atandı", "Devam Ediyor", "Tamamlandı", "İptal"];
const PRIORITIES = ["Yüksek", "Orta", "Düşük"];
const REPEATS = ["Haftalık", "Aylık", "Yıllık"];
// İş türleri İşTürleri sayfasında durur ve siteden düzenlenir. Bu liste yalnızca ilk kurulumda yazılır.
const TYPE_COLUMNS = { name: "Tür", visit: "OkulAlanları", list: "HazırListe" };
const DEFAULT_TYPES = [
  { name: "Lise karşılama", visit: true, list: ["Okulla tarih, saat ve öğrenci sayısını teyit et", "Salon ve sunum ekipmanını ayır",
    "Kampüs turu güzergâhını ve rehberi belirle", "Tanıtım materyallerini hazırla",
    "Okulu girişte karşıla", "Teşekkür mesajı gönder ve geri bildirim al"] },
  { name: "Lise ziyareti", visit: true, list: ["Okuldan randevu al", "Ulaşımı ayarla", "Sunumu ve broşürleri hazırla", "Ziyaret notlarını gir"] },
  { name: "Kampüs turu", visit: true, list: ["Katılımcı sayısını teyit et", "Güzergâhı ve rehberi belirle", "Bölümlere haber ver"] },
  { name: "Fuar ve tanıtım günü", visit: true, list: ["Stant yerini ve saatini teyit et", "Stant malzemelerini hazırla",
    "Nöbet sırasını belirle", "Aday öğrenci formlarını topla"] },
  { name: "Sosyal medya", visit: false, list: [] },
  { name: "Tasarım ve baskı", visit: false, list: [] },
  { name: "Toplantı", visit: false, list: [] },
  { name: "Diğer", visit: false, list: [] }
];
const ID_PREFIX = "T-";
const MAX_ROWS = 1000;

// ---- Menü ve kurulum --------------------------------------------------------

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("İş Takip")
    .addItem("1. Kurulumu yap", "kurulum")
    .addItem("2. Kişi şifresi belirle", "sifreBelirle")
    .addToUi();
}

function kurulum() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const headers = Object.values(COLUMNS);

  // Ekip: üç kişi, hepsi aynı yetkide. Adları burada ya da sayfadaki "Ekibi yönet" penceresinde değiştirin.
  const units = ensureSheet_(SHEET_UNITS, Object.values(UNIT_COLUMNS));
  if (units.getLastRow() < 2) {
    units.getRange(2, 1, 3, 2).setValues([["K01", "Ekip üyesi 1"], ["K02", "Ekip üyesi 2"], ["K03", "Ekip üyesi 3"]]);
  }
  units.setColumnWidths(1, 3, 180);

  // Alt işler
  const subs = subsSheet_();
  const sm = subMap_(subs);
  subs.getRange(2, sm.done + 1, MAX_ROWS - 1, 1).insertCheckboxes();
  [sm.due, sm.doneDate].forEach((c) => subs.getRange(2, c + 1, MAX_ROWS - 1, 1).setNumberFormat("dd.mm.yyyy"));
  subs.setColumnWidth(sm.title + 1, 360);

  // Görevler
  let tasks = ss.getSheetByName(SHEET_TASKS);
  if (!tasks) tasks = ss.insertSheet(SHEET_TASKS, 0);
  if (!tasks.getRange(1, 1).getValue()) {
    tasks.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  ensureColumns_(tasks, OPTIONAL_COLUMNS.map((f) => COLUMNS[f]));
  const map = headerMap_(tasks);
  tasks.getRange(1, 1, 1, tasks.getLastColumn()).setFontWeight("bold").setBackground("#0e2a3f").setFontColor("#ffffff");
  tasks.setFrozenRows(1);

  const col = (field) => map[field] + 1;
  const rows = MAX_ROWS - 1;
  DATE_FIELDS.forEach((f) => tasks.getRange(2, col(f), rows, 1).setNumberFormat("dd.mm.yyyy"));
  tasks.getRange(2, col("done"), rows, 1).insertCheckboxes();
  tasks.getRange(2, col("status"), rows, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(STATUSES, true).setAllowInvalid(false).build());
  tasks.getRange(2, col("priority"), rows, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(PRIORITIES, true).setAllowInvalid(false).build());
  tasks.getRange(2, col("unit"), rows, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInRange(units.getRange("B2:B200"), true).setAllowInvalid(true).build());
  typesSheet_();
  tasks.setColumnWidth(col("title"), 360);
  tasks.setColumnWidth(col("note"), 240);
  tasks.getRange(2, col("repeat"), rows, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(REPEATS, true).setAllowInvalid(false).build());
  tasks.getRange(2, col("updatedAt"), rows, 1).setNumberFormat("@");

  // Geçmiş: her değişiklik bir satır
  const log = logSheet_();
  log.setColumnWidth(5, 420);

  // Renklendirme: tamamlananlar yeşil, gecikenler kırmızı
  const letter = (field) => columnLetter_(col(field));
  const all = tasks.getRange(2, 1, rows, tasks.getLastColumn());
  tasks.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied(`=$${letter("done")}2=TRUE`)
      .setBackground("#e5f5e5").setFontColor("#5d6b7e").setRanges([all]).build(),
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied(`=AND($${letter("done")}2<>TRUE,$${letter("due")}2<>"",$${letter("due")}2<TODAY(),$${letter("status")}2<>"İptal")`)
      .setBackground("#fcebeb").setFontColor("#b42323").setRanges([all]).build()
  ]);

  // Boş varsayılan sayfayı kaldır
  ["Sayfa1", "Sheet1"].forEach((name) => {
    const s = ss.getSheetByName(name);
    if (s && s.getLastRow() === 0 && ss.getSheets().length > 2) ss.deleteSheet(s);
  });

  SpreadsheetApp.getUi().alert(
    "Kurulum tamamlandı",
    "Görevler, Ekip, Altİşler, İşTürleri ve Geçmiş sayfaları hazır.\n\n" +
    "Sonraki adım: Ekip sayfasına üç kişinin adını yazın (e-posta isteğe bağlı), ardından " +
    "İş Takip > 2. Kişi şifresi belirle menüsünden herkese bir şifre belirleyin.",
    SpreadsheetApp.getUi().ButtonSet.OK);
}

// ---- Kişisel şifreler ve oturum ---------------------------------------------------
// Şifreler düz metin olarak değil, rastgele tuz ile SHA-256 özeti olarak Script Properties'te durur.

function sifreBelirle() {
  const people = readUnits_();
  if (!people.length) throw new Error("Önce 1. Kurulumu yap menüsünü çalıştırın.");
  const html = HtmlService.createHtmlOutput(
    '<style>body{font-family:Arial,sans-serif;font-size:14px;margin:0;padding:4px 2px}' +
    'label{display:block;margin:10px 0 4px;font-weight:bold}input,select{width:100%;box-sizing:border-box;padding:8px;font-size:14px}' +
    'button{margin-top:14px;padding:8px 16px;font-size:14px;background:#1a73e8;color:#fff;border:0;border-radius:4px;cursor:pointer}' +
    '#m{margin-top:10px;color:#c5221f}</style>' +
    '<label>Kişi</label><select id="p">' + people.map((u) =>
      '<option value="' + escHtml_(u.code) + '">' + escHtml_(u.name) + "</option>").join("") + "</select>" +
    '<label>Yeni şifre (en az ' + PW_MIN + ' karakter)</label><input id="a" type="password">' +
    '<label>Yeni şifre (tekrar)</label><input id="b" type="password">' +
    '<button id="k">Kaydet</button><div id="m"></div>' +
    '<script>' +
    'document.getElementById("k").onclick=function(){' +
    'var k=this,a=document.getElementById("a"),b=document.getElementById("b"),m=document.getElementById("m");m.style.color="#c5221f";' +
    'if(a.value!==b.value){m.textContent="Şifreler aynı değil.";return;}' +
    'k.disabled=true;m.style.color="#555";m.textContent="Kaydediliyor…";' +
    'google.script.run.withSuccessHandler(function(n){k.disabled=false;a.value=b.value="";m.style.color="#188038";m.textContent=n+" için şifre kaydedildi.";})' +
    '.withFailureHandler(function(e){k.disabled=false;m.style.color="#c5221f";m.textContent=e.message;})' +
    '.sifreKaydet(document.getElementById("p").value,a.value);};' +
    '</script>'
  ).setWidth(380).setHeight(340);
  SpreadsheetApp.getUi().showModalDialog(html, "Kişi şifresi belirle");
}

// Yalnızca E-Tablodaki pencereden çağrılır
function sifreKaydet(code, password) {
  const u = readUnits_().find((x) => x.code === code);
  if (!u) throw new Error("Kişi bulunamadı. Ekip sayfasındaki Kod sütununu kontrol edin.");
  setPassword_(u.code, password);
  return u.name;
}

function hashPassword_(salt, password) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ":" + password, Utilities.Charset.UTF_8);
  return bytes.map((b) => ("0" + (b & 0xff).toString(16)).slice(-2)).join("");
}

function setPassword_(code, password) {
  password = String(password || "");
  if (!code) throw new Error("Bu kişinin Kod sütunu boş.");
  if (password.length < PW_MIN) throw new Error("Şifre en az " + PW_MIN + " karakter olmalı.");
  const salt = Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperty("PW_" + code, salt + ":" + hashPassword_(salt, password));
}

function passwordOk_(code, password) {
  const saved = PropertiesService.getScriptProperties().getProperty("PW_" + code);
  if (!saved) return false;
  const i = saved.indexOf(":");
  return hashPassword_(saved.slice(0, i), String(password || "")) === saved.slice(i + 1);
}

function login_(user, password) {
  const key = String(user || "").trim();
  if (!key || !password) throw new Error("Adınızı ve şifrenizi girin.");
  const cache = CacheService.getScriptCache();
  const matches = readUnits_().filter((x) => normalize_(x.name) === normalize_(key) ||
    (x.email && x.email.trim().toLowerCase() === key.toLowerCase()));
  // Aynı kişi ad ve e-posta ile ayrı ayrı deneme hakkı kazanmasın diye sayaç kişiye bağlıdır
  const failKey = "f_" + hashPassword_("fail", matches.length === 1 ? matches[0].code : normalize_(key)).slice(0, 32);
  const fails = Number(cache.get(failKey) || 0);
  if (fails >= PW_MAX_FAILS) throw new Error("Çok fazla hatalı deneme yapıldı. " + Math.round(PW_LOCK_SECONDS / 60) + " dakika sonra tekrar deneyin.");
  if (matches.length !== 1 || !matches[0].code || !passwordOk_(matches[0].code, password)) {
    cache.put(failKey, String(fails + 1), PW_LOCK_SECONDS);
    throw new Error("Ad ya da şifre hatalı.");
  }
  cache.remove(failKey);
  return newSession_(matches[0].code);
}

// Oturum, şifre özetinin bir parçasına bağlıdır: şifre değişince eski oturumlar geçersiz olur.
function sessionStamp_(code) {
  return String(PropertiesService.getScriptProperties().getProperty("PW_" + code) || "").slice(-16);
}

function newSession_(code) {
  const id = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "");
  CacheService.getScriptCache().put("s_" + id, code + "|" + sessionStamp_(code), SESSION_SECONDS);
  return id;
}

function checkSession_(id) {
  const v = /^[0-9a-f]{64}$/.test(String(id || "")) ? CacheService.getScriptCache().get("s_" + id) : null;
  const code = v ? v.split("|")[0] : "";
  const stamp = code ? sessionStamp_(code) : "";
  const u = stamp && v === code + "|" + stamp ? readUnits_().find((x) => x.code === code) : null;
  if (!u) throw new Error("SESSION|Oturumunuz sona erdi. Yeniden giriş yapın.");
  return u;
}

function changePassword_(me, current, next) {
  const cache = CacheService.getScriptCache(), key = "c_" + me.code, fails = Number(cache.get(key) || 0);
  if (fails >= PW_MAX_FAILS) throw new Error("Çok fazla hatalı deneme yapıldı. Daha sonra tekrar deneyin.");
  if (!passwordOk_(me.code, current)) {
    cache.put(key, String(fails + 1), PW_LOCK_SECONDS);
    throw new Error("Mevcut şifre hatalı.");
  }
  setPassword_(me.code, next);
  return newSession_(me.code);
}

// ---- Web uygulaması uç noktaları ---------------------------------------------

function doGet() {
  return respond_(() => ({ ok: true, app: "Tanıtım İş Takip" }));
}

function doPost(e) {
  return respond_(() => {
    const body = JSON.parse(e.postData.contents);
    if (body.action === "login") {
      // Girişler sırayla işlenir; aynı anda gönderilen denemeler hatalı deneme sınırını aşamaz
      const loginLock = LockService.getScriptLock();
      loginLock.waitLock(20000);
      try {
        return { ok: true, session: login_(body.user, body.password) };
      } finally {
        loginLock.releaseLock();
      }
    }
    if (body.action === "logout") {
      CacheService.getScriptCache().remove("s_" + String(body.session || "").slice(0, 64));
      return { ok: true };
    }
    const me = checkSession_(body.session);
    const actor = me.name;
    if (body.action === "load") {
      return Object.assign({ ok: true, me: { name: me.name } }, readAll_());
    }
    if (body.action === "history") return { ok: true, entries: readLog_(body.id) };

    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      switch (body.action) {
        case "password": return { ok: true, session: changePassword_(me, body.current, body.next) };
        case "update": return { ok: true, task: updateTask_(body.task, body.base, actor) };
        case "comment": return { ok: true, entry: addComment_(body.id, body.text, actor) };
        case "subAdd": return { ok: true, sub: addSub_(body.sub, actor) };
        case "subUpdate": return { ok: true, sub: updateSub_(body.sub, actor) };
        case "subDelete": return { ok: true, deleted: deleteSub_(body.id, actor) };
        case "add": return { ok: true, task: addTask_(body.task, actor) };
        case "delete": return { ok: true, deleted: deleteTask_(body.id, actor) };
        case "unitSave": return Object.assign({ ok: true }, saveUnit_(body.oldName, body.unit, actor));
        case "unitDelete":
          if (body.name === me.name) throw new Error("Kendi kaydınızı silemezsiniz.");
          return { ok: true, deleted: deleteUnit_(body.name, actor) };
        case "typeSave": return Object.assign({ ok: true }, saveType_(body.oldName, body.type, actor));
        case "typeDelete": return { ok: true, deleted: deleteType_(body.name, actor) };
        default: throw new Error("Bilinmeyen işlem: " + body.action);
      }
    } finally {
      lock.releaseLock();
    }
  });
}

// ---- Yardımcılar -----------------------------------------------------------

function respond_(fn) {
  let out;
  try {
    out = fn();
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function normalize_(s) {
  return String(s || "").toLocaleLowerCase("tr-TR").replace(/[\s_.-]/g, "");
}

function columnsMap_(sheet, columns, required) {
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(normalize_);
  const map = {};
  Object.keys(columns).forEach((field) => {
    const i = headers.indexOf(normalize_(columns[field]));
    if (i >= 0) map[field] = i;
  });
  const missing = required.filter((f) => !(f in map));
  if (missing.length) {
    throw new Error(sheet.getName() + " sayfasında eksik sütun: " + missing.map((f) => columns[f]).join(", "));
  }
  return map;
}

function headerMap_(sheet) { return columnsMap_(sheet, COLUMNS, ["id", "unit", "title", "done"]); }
function unitMap_(sheet) { return columnsMap_(sheet, UNIT_COLUMNS, ["name"]); }
function subMap_(sheet) { return columnsMap_(sheet, SUB_COLUMNS, ["id", "taskId", "title", "done"]); }

// Sayfa yoksa oluşturur, başlık satırı boşsa başlıkları yazar.
function ensureSheet_(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (!sheet.getRange(1, 1).getValue()) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight("bold").setBackground("#0e2a3f").setFontColor("#ffffff");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// Başlık satırında olmayan sütunları sona ekler (eski tablolar için).
function ensureColumns_(sheet, headers) {
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const have = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(normalize_);
  const missing = headers.filter((h) => have.indexOf(normalize_(h)) < 0);
  if (missing.length) sheet.getRange(1, lastCol + 1, 1, missing.length).setValues([missing]);
}

function logSheet_() { return ensureSheet_(SHEET_LOG, LOG_COLUMNS); }

function log_(actor, id, action, detail) {
  const sheet = logSheet_();
  const entry = [new Date().toISOString(), actor || "", id || "", action, detail || ""];
  sheet.getRange(sheet.getLastRow() + 1, 1, 1, entry.length).setValues([entry.map(safeText_)]);
  return { at: entry[0], by: entry[1], id: entry[2], action: entry[3], detail: entry[4] };
}

function readLog_(id) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_LOG);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const key = String(id || "");
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues()
    .filter((r) => String(r[2]) === key || String(r[2]).indexOf(key + ".") === 0)
    .map((r) => ({ at: r[0] instanceof Date ? r[0].toISOString() : String(r[0]), by: String(r[1]), id: String(r[2]), action: String(r[3]), detail: String(r[4]) }))
    .slice(-200);
}

function addComment_(id, text, actor) {
  text = String(text || "").trim().slice(0, 2000);
  if (!text) throw new Error("Yorum boş olamaz.");
  return log_(actor, id, "Yorum", text);
}

function unitsSheet_() { return ensureSheet_(SHEET_UNITS, Object.values(UNIT_COLUMNS)); }
function subsSheet_() { return ensureSheet_(SHEET_SUBS, Object.values(SUB_COLUMNS)); }

// Dolu son satırın numarası (onay kutusu gibi boş görünen satırlar sayılmaz).
function lastUsedRow_(values, isEmpty) {
  let last = 1;
  values.forEach((r, i) => { if (i > 0 && !isEmpty(r)) last = i + 1; });
  return last;
}

function writeFields_(sheet, row, map, obj, skip) {
  Object.keys(map).forEach((f) => {
    if (skip && skip.indexOf(f) >= 0) return;
    sheet.getRange(row, map[f] + 1).setValue(toCell_(f, obj[f]));
  });
}

function tasksSheet_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_TASKS);
  if (!sheet) throw new Error("\"" + SHEET_TASKS + "\" sayfası bulunamadı. İş Takip > 1. Kurulumu yap menüsünü çalıştırın.");
  // Yeni sürümle gelen sütunları (ör. saatler) eski tablolara kendiliğinden ekle
  if (!tasksSheet_.ensured) {
    const hadCreator = "createdBy" in columnsMap_(sheet, COLUMNS, []);
    ensureColumns_(sheet, OPTIONAL_COLUMNS.map((f) => COLUMNS[f]));
    if (!hadCreator) fillCreators_(sheet);
    tasksSheet_.ensured = true;
  }
  return sheet;
}

// Geçmiş sayfası sırayla okunur: görev numarası -> oluşturan kişi (sonradan değişen adlar da izlenir)
function creatorsFromLog_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_LOG);
  const by = {};
  if (!sheet || sheet.getLastRow() < 2) return by;
  sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues().forEach((r) => {
    const detail = String(r[4]);
    if (r[3] === "Oluşturuldu") by[r[2]] = String(r[1]);
    else if (r[3] === "Kişi güncellendi" && detail.indexOf(" → ") > 0) {
      const p = detail.split(" → ");
      Object.keys(by).forEach((id) => { if (by[id] === p[0]) by[id] = p[1]; });
    }
  });
  return by;
}

// Oluşturan sütunu yeni eklendiyse önceki görevler Geçmiş sayfasından doldurulur
function fillCreators_(sheet) {
  const by = creatorsFromLog_(), map = headerMap_(sheet);
  sheet.getDataRange().getValues().forEach((r, i) => {
    const name = by[r[map.id]];
    if (i > 0 && name) sheet.getRange(i + 1, map.createdBy + 1).setValue(safeText_(name));
  });
}

// Kullanıcı metni hücrede formül, sayı ya da tarihe dönüşmesin ("=...", "+90...", "0532...", "12.05")
function safeText_(v) {
  v = v === null || v === undefined ? "" : String(v);
  return /^[=+\-@'\d]/.test(v) ? "'" + v : v;
}

function columnLetter_(n) {
  let s = "";
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function fromCell_(field, v, tz) {
  if (DATE_FIELDS.indexOf(field) >= 0) {
    if (v instanceof Date) return Utilities.formatDate(v, tz, "yyyy-MM-dd");
    return "";
  }
  if (field === "done") return v === true || String(v).toUpperCase() === "TRUE";
  if (field === "updatedAt" && v instanceof Date) return v.toISOString();
  if (TIME_FIELDS.indexOf(field) >= 0) return normalizeTime_(v, tz);
  return v === null || v === undefined ? "" : String(v);
}

function toCell_(field, v) {
  if (DATE_FIELDS.indexOf(field) >= 0) {
    if (!v) return "";
    const p = String(v).split("-").map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  }
  if (field === "done") return !!v;
  // Baştaki kesme işareti E-Tablonun zaman damgasını ve saati tarihe/saate çevirmesini engeller
  if (field === "updatedAt") return v ? "'" + String(v) : "";
  if (TIME_FIELDS.indexOf(field) >= 0) { const t = normalizeTime_(v); return t ? "'" + t : ""; }
  return safeText_(v);
}

// "9:5", "09.30", saat hücresi (Date) -> "HH:mm"; geçersizse ""
function normalizeTime_(v, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz || TZ, "HH:mm");
  const m = String(v == null ? "" : v).trim().match(/^(\d{1,2})[:.](\d{1,2})/);
  if (!m) return "";
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return "";
  return ("0" + h).slice(-2) + ":" + ("0" + mi).slice(-2);
}

function isEmptyRow_(row, map) {
  return !String(row[map.id] || "").trim() && !String(row[map.title] || "").trim();
}

function readAll_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const sheet = tasksSheet_();
  const map = headerMap_(sheet);
  const values = sheet.getDataRange().getValues().slice(1);
  const tasks = values.filter((r) => !isEmptyRow_(r, map)).map((r) => {
    const t = {};
    Object.keys(COLUMNS).forEach((f) => { t[f] = f in map ? fromCell_(f, r[map[f]], tz) : ""; });
    return t;
  });

  const unitInfo = readUnits_();
  const units = unitInfo.map((u) => u.name);

  let subs = [];
  const ssh = ss.getSheetByName(SHEET_SUBS);
  if (ssh && ssh.getLastRow() > 1) {
    const sm = subMap_(ssh);
    subs = ssh.getDataRange().getValues().slice(1)
      .filter((r) => String(r[sm.id] || "").trim() && String(r[sm.taskId] || "").trim())
      .map((r) => {
        const o = {};
        Object.keys(SUB_COLUMNS).forEach((f) => { o[f] = f in sm ? fromCell_(f, r[sm[f]], tz) : ""; });
        return o;
      });
  }
  return { tasks: tasks, units: units, unitInfo: unitInfo.map((u) => ({ name: u.name, email: u.email })), subs: subs, types: readTypes_() };
}

// ---- Ekip ----------------------------------------------------------------

function readUnits_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_UNITS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const map = unitMap_(sheet);
  return sheet.getDataRange().getValues().slice(1)
    .map((r) => ({
      code: "code" in map ? String(r[map.code] || "").trim() : "",
      name: String(r[map.name] || "").trim(),
      email: "email" in map ? String(r[map.email] || "") : ""
    }))
    .filter((u) => u.name);
}

function findUnitRow_(sheet, map, name) {
  const values = sheet.getDataRange().getValues();
  const key = normalize_(name);
  const i = values.findIndex((r, idx) => idx > 0 && normalize_(r[map.name]) === key);
  return i < 0 ? -1 : i + 1;
}

function countTasksOfUnit_(name) {
  const sheet = tasksSheet_();
  const map = headerMap_(sheet);
  return sheet.getDataRange().getValues().slice(1)
    .filter((r) => !isEmptyRow_(r, map) && String(r[map.unit]) === name).length;
}

function saveUnit_(oldName, unit, actor) {
  const name = String((unit && unit.name) || "").trim();
  if (!name) throw new Error("Ad soyad boş olamaz.");
  const sheet = unitsSheet_();
  const map = unitMap_(sheet);

  const clash = findUnitRow_(sheet, map, name);
  const own = oldName ? findUnitRow_(sheet, map, oldName) : -1;
  if (clash > 0 && clash !== own) throw new Error("\"" + name + "\" adında bir kişi zaten var.");

  const saved = { code: "", name: name, email: String(unit.email || "").trim() };
  if (saved.email && !validEmail_(saved.email)) throw new Error("Geçersiz e-posta adresi: " + saved.email);
  if (saved.email && readUnits_().some((u) => u.name !== oldName && u.email.trim().toLowerCase() === saved.email.toLowerCase())) {
    throw new Error("Bu e-posta başka bir kişide kayıtlı.");
  }
  const password = String(unit.password || "");
  if (oldName && password) throw new Error("Var olan bir şifreyi yalnızca sahibi değiştirebilir.");
  if (!oldName && password.length < PW_MIN) throw new Error("Şifre en az " + PW_MIN + " karakter olmalı.");
  let renamed = 0;

  if (oldName) {
    if (own < 0) throw new Error("\"" + oldName + "\" bulunamadı.");
    if ("code" in map) saved.code = String(sheet.getRange(own, map.code + 1).getValue() || "");
    writeFields_(sheet, own, map, saved, ["code"]);
    if (oldName !== name) {
      // Bu kişiye atanmış işlerdeki adı da güncelle
      const ts = tasksSheet_();
      const tm = headerMap_(ts);
      const tv = ts.getDataRange().getValues();
      tv.forEach((r, i) => {
        if (i > 0 && String(r[tm.unit]) === oldName) { ts.getRange(i + 1, tm.unit + 1).setValue(name); renamed++; }
        if (i > 0 && String(r[tm.createdBy]) === oldName) ts.getRange(i + 1, tm.createdBy + 1).setValue(name);
      });
    }
  } else {
    const values = sheet.getDataRange().getValues();
    let max = 0;
    if ("code" in map) values.slice(1).forEach((r) => {
      const n = parseInt(String(r[map.code]).replace(/\D/g, ""), 10);
      if (!isNaN(n) && n > max) max = n;
    });
    saved.code = "K" + ("0" + (max + 1)).slice(-2);
    const row = lastUsedRow_(values, (r) => !String(r[map.name] || "").trim()) + 1;
    writeFields_(sheet, row, map, saved);
  }
  if (password) setPassword_(saved.code, password);
  delete saved.code;
  log_(actor, "", oldName ? "Kişi güncellendi" : "Kişi eklendi", oldName && oldName !== name ? oldName + " → " + name : name);
  return { unit: saved, renamed: renamed };
}

function deleteUnit_(name, actor) {
  const n = countTasksOfUnit_(name);
  if (n > 0) throw new Error(name + " adına kayıtlı " + n + " iş var. Önce bu işleri başka birine atayın.");
  const sheet = unitsSheet_();
  const map = unitMap_(sheet);
  const row = findUnitRow_(sheet, map, name);
  if (row < 0) throw new Error("\"" + name + "\" bulunamadı.");
  if ("code" in map) PropertiesService.getScriptProperties().deleteProperty("PW_" + String(sheet.getRange(row, map.code + 1).getValue()).trim());
  sheet.deleteRow(row);
  log_(actor, "", "Kişi silindi", name);
  return name;
}

// ---- Alt işler ------------------------------------------------------------

function findSubRow_(sheet, map, id) {
  const ids = sheet.getRange(1, map.id + 1, Math.max(sheet.getLastRow(), 1), 1).getValues();
  const i = ids.findIndex((r, idx) => idx > 0 && String(r[0]) === String(id));
  return i < 0 ? -1 : i + 1;
}

function addSub_(sub, actor) {
  const title = String((sub && sub.title) || "").trim();
  if (!title) throw new Error("Alt iş tanımı boş olamaz.");
  needTask_(sub.taskId, actor, "owner");
  if (sub.done) needTask_(sub.taskId, actor, "done");

  const sheet = subsSheet_();
  const map = subMap_(sheet);
  const values = sheet.getDataRange().getValues();
  let max = 0;
  values.slice(1).forEach((r) => {
    if (String(r[map.taskId]) !== String(sub.taskId)) return;
    const n = parseInt(String(r[map.id]).split(".").pop(), 10);
    if (!isNaN(n) && n > max) max = n;
  });
  const saved = Object.assign({}, sub, { title: title, id: sub.taskId + "." + (max + 1) });
  const row = lastUsedRow_(values, (r) => !String(r[map.id] || "").trim()) + 1;
  writeFields_(sheet, row, map, saved);
  log_(actor, saved.id, "Alt iş eklendi", title);
  return saved;
}

function updateSub_(sub, actor) {
  const sheet = subsSheet_();
  const map = subMap_(sheet);
  const row = findSubRow_(sheet, map, sub.id);
  if (row < 0) throw new Error(sub.id + " numaralı alt iş bulunamadı.");
  const access = needTask_(sheet.getRange(row, map.taskId + 1).getValue(), actor, "done");
  const wasDone = sheet.getRange(row, map.done + 1).getValue() === true;
  writeFields_(sheet, row, map, sub, access === "owner" ? ["id", "taskId"] : ["id", "taskId", "title", "due"]);
  if (wasDone !== !!sub.done) log_(actor, sub.id, sub.done ? "Alt iş tamamlandı" : "Alt iş yeniden açıldı", sub.title);
  return sub;
}

function deleteSub_(id, actor) {
  const sheet = subsSheet_();
  const map = subMap_(sheet);
  const row = findSubRow_(sheet, map, id);
  if (row < 0) throw new Error(id + " numaralı alt iş bulunamadı.");
  needTask_(sheet.getRange(row, map.taskId + 1).getValue(), actor, "owner");
  const title = sheet.getRange(row, map.title + 1).getValue();
  sheet.deleteRow(row);
  log_(actor, id, "Alt iş silindi", title);
  return id;
}

function addTask_(task, actor, creator) {
  checkDone_(null, task, actor);
  const sheet = tasksSheet_();
  const map = headerMap_(sheet);
  const values = sheet.getDataRange().getValues();

  let max = 0, lastUsed = 1;
  values.forEach((r, i) => {
    if (i === 0) return;
    if (!isEmptyRow_(r, map)) lastUsed = i + 1;
    const n = parseInt(String(r[map.id]).replace(/\D/g, ""), 10);
    if (!isNaN(n) && n > max) max = n;
  });
  // Silinen görevin numarası yeniden kullanılmaz; yoksa yeni görev eskisinin geçmişini gösterir
  Object.keys(creatorsFromLog_()).forEach((id) => { max = Math.max(max, parseInt(id.replace(/\D/g, ""), 10) || 0); });

  const saved = Object.assign({}, task, {
    id: ID_PREFIX + ("000" + (max + 1)).slice(-4), updatedAt: new Date().toISOString(), updatedBy: actor,
    createdBy: creator || actor
  });
  writeFields_(sheet, lastUsed + 1, map, saved);
  log_(actor, saved.id, "Oluşturuldu", saved.title + " → " + saved.unit);
  return saved;
}

// base: sayfanın görevi yüklediği andaki SonGüncelleme değeri. Arada başkası kaydettiyse
// değişiklik yazılmaz ve "CONFLICT|" ile başlayan bir hata döner.
function updateTask_(task, base, actor) {
  const sheet = tasksSheet_();
  const map = headerMap_(sheet);
  const tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
  const ids = sheet.getRange(1, map.id + 1, sheet.getLastRow(), 1).getValues();
  const idx = ids.findIndex((r, i) => i > 0 && String(r[0]) === String(task.id));
  if (idx < 0) throw new Error(task.id + " numaralı görev tabloda bulunamadı.");
  const row = sheet.getRange(idx + 1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const old = {};
  Object.keys(map).forEach((f) => { old[f] = fromCell_(f, row[map[f]], tz); });

  if ("updatedAt" in map && base !== undefined && String(base || "") !== String(old.updatedAt || "")) {
    throw new Error("CONFLICT|" + (old.updatedBy || "Başka biri") + "|" + (old.updatedAt || ""));
  }

  const access = taskAccess_(old.createdBy, old.unit, actor);
  if (!access) throw new Error(accessText_(old.createdBy));
  const stamp = { id: old.id, updatedAt: new Date().toISOString(), updatedBy: actor, createdBy: old.createdBy || "" };
  let saved, skip = ["id", "createdBy"];
  if (access === "owner") saved = Object.assign({}, task, stamp);
  else {
    saved = Object.assign({}, old);
    WORK_FIELDS.forEach((f) => { if (f in task) saved[f] = task[f]; });
    Object.assign(saved, stamp);
    skip = Object.keys(map).filter((f) => WORK_FIELDS.concat("updatedAt", "updatedBy").indexOf(f) < 0);
  }
  checkDone_(old, saved, actor);
  if (isDone_(old) && isDone_(saved) && String(old.unit).trim() !== actor) saved.doneDate = old.doneDate;
  // Yalnızca uygulamanın yönettiği sütunlara yazılır; diğer sütunlar (ör. formüller) korunur.
  writeFields_(sheet, idx + 1, map, saved, skip);

  const changes = Object.keys(FIELD_LABELS)
    .filter((f) => f in map && String(old[f] || "") !== String(saved[f] || ""))
    .map((f) => FIELD_LABELS[f] + ": " + (old[f] || "—") + " → " + (saved[f] || "—"));
  if (changes.length) log_(actor, task.id, old.done !== saved.done ? (saved.done ? "Tamamlandı" : "Yeniden açıldı") : "Güncellendi", changes.join("; "));

  // Tekrar eden görev bitince sonraki dönemin görevi açılır
  if (!old.done && saved.done && saved.repeat) {
    const due = shiftByRepeat_(saved.due || saved.doneDate, saved.repeat);
    const exists = readAll_().tasks.some((t) => t.id !== saved.id && t.title === saved.title && t.unit === saved.unit && t.due === due);
    if (!exists) {
      saved.spawned = addTask_(Object.assign({}, saved, {
        assigned: Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd"), due: due, status: STATUSES[0], done: false, doneDate: ""
      }), actor, saved.createdBy);
    }
  }
  return saved;
}

// Yetki: görevi açan her şeyi değiştirir ("owner"), ama tamamlamayı ve alt iş işaretlemeyi yalnızca görevli yapar.
// Görevli yalnızca WORK_FIELDS alanlarını ve alt işlerin
// tamamlanmasını değiştirir ("work"). Diğerleri görür ve yorum yazar (""). Açanı kayıtlı olmayan ya da ekipten
// ayrılmış görevler sahipsizdir ve kilitli kalmasın diye herkes düzenleyebilir.
const WORK_FIELDS = ["status", "done", "doneDate", "note"];

function taskAccess_(creator, unit, actor) {
  creator = String(creator || "").trim();
  if (creator === actor || !creator || !readUnits_().some((u) => u.name === creator)) return "owner";
  return String(unit).trim() === actor ? "work" : "";
}

function isDone_(t) { return t.done === true || t.status === "Tamamlandı"; }

// old boşsa yeni görevdir. Açan kişi tamamlanmış görevi yeniden açabilir.
function checkDone_(old, next, actor) {
  if (isDone_(next) && !(old && isDone_(old)) && String(next.unit).trim() !== actor) {
    throw new Error("Görevi yalnızca görevlendirilen kişi (" + next.unit + ") tamamlayabilir.");
  }
}

function needTask_(taskId, actor, level) {
  const sheet = tasksSheet_();
  const map = headerMap_(sheet);
  const r = sheet.getDataRange().getValues().find((x, i) => i > 0 && String(x[map.id]) === String(taskId));
  if (!r) throw new Error(taskId + " numaralı görev bulunamadı.");
  const access = taskAccess_(r[map.createdBy], r[map.unit], actor);
  if (level === "done" && String(r[map.unit]).trim() !== actor) throw new Error("Alt işi yalnızca görevlendirilen kişi (" + r[map.unit] + ") tamamlayabilir.");
  if (!access || (level === "owner" && access !== "owner")) throw new Error(accessText_(r[map.createdBy]));
  return access;
}

function accessText_(creator) { return "Bu görevi yalnızca açan kişi (" + creator + ") düzenleyebilir."; }

// Görevi yalnızca oluşturan silebilir. Alt işleri de silinir, Geçmiş kayıtları kalır.
function deleteTask_(id, actor) {
  const sheet = tasksSheet_();
  const map = headerMap_(sheet);
  const values = sheet.getDataRange().getValues();
  const idx = values.findIndex((r, i) => i > 0 && String(r[map.id]) === String(id));
  if (idx < 0) throw new Error(id + " numaralı görev bulunamadı. Daha önce silinmiş olabilir, sayfayı yenileyin.");
  const creator = String(values[idx][map.createdBy] || "").trim();
  if (creator !== actor) throw new Error(creator ? "Bu görevi yalnızca oluşturan kişi (" + creator + ") silebilir." : "Bu görevi kimin oluşturduğu kayıtlı değil, silinemez. Durumunu İptal yapabilirsiniz.");

  const subs = subsSheet_();
  const sm = subMap_(subs);
  const rows = subs.getDataRange().getValues();
  for (let i = rows.length - 1; i > 0; i--) if (String(rows[i][sm.taskId]) === String(id)) subs.deleteRow(i + 1);
  sheet.deleteRow(idx + 1);
  log_(actor, id, "Görev silindi", values[idx][map.title] + " → " + values[idx][map.unit]);
  return id;
}

// Ay sonu taşmaz: 31 Ocak + 1 ay = 28/29 Şubat
function shiftByRepeat_(iso, repeat) {
  if (!iso) return "";
  const p = String(iso).split("-").map(Number);
  const out = (d) => d.toISOString().slice(0, 10);
  if (repeat === "Haftalık") return out(new Date(Date.UTC(p[0], p[1] - 1, p[2] + 7)));
  const n = repeat === "Aylık" ? 1 : repeat === "Yıllık" ? 12 : 0;
  const last = new Date(Date.UTC(p[0], p[1] + n, 0)).getUTCDate();
  return out(new Date(Date.UTC(p[0], p[1] - 1 + n, Math.min(p[2], last))));
}

// ---- İş türleri ------------------------------------------------------------------

// Sayfa yoksa oluşturup varsayılan türleri yazar; Görevler sayfasındaki açılır liste buradan beslenir.
function typesSheet_() {
  const headers = Object.values(TYPE_COLUMNS);
  const sheet = ensureSheet_(SHEET_TYPES, headers);
  if (sheet.getLastRow() < 2) {
    sheet.getRange(2, 1, DEFAULT_TYPES.length, headers.length).setValues(DEFAULT_TYPES.map(typeCells_));
    sheet.setColumnWidth(1, 200);
    sheet.setColumnWidth(3, 420);
    const tasks = tasksSheet_();
    tasks.getRange(2, headerMap_(tasks).type + 1, MAX_ROWS - 1, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInRange(sheet.getRange("A2:A200"), true).setAllowInvalid(true).build());
  }
  return sheet;
}

function typeMap_(sheet) { return columnsMap_(sheet, TYPE_COLUMNS, ["name", "visit", "list"]); }
function typeCells_(t) { return [safeText_(t.name), t.visit ? "Evet" : "", safeText_(t.list.join("\n"))]; }

function readTypes_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_TYPES);
  if (!sheet || sheet.getLastRow() < 2) return DEFAULT_TYPES;
  const map = typeMap_(sheet);
  return sheet.getDataRange().getValues().slice(1)
    .map((r) => ({
      name: String(r[map.name]).trim(),
      visit: r[map.visit] === true || normalize_(r[map.visit]) === "evet",
      list: String(r[map.list]).split("\n").map((x) => x.trim()).filter(Boolean)
    }))
    .filter((t) => t.name);
}

function saveType_(oldName, type, actor) {
  type = type || {};
  const saved = {
    name: String(type.name || "").trim().slice(0, 60),
    visit: type.visit === true,
    list: (Array.isArray(type.list) ? type.list : []).map((x) => String(x).trim().slice(0, 300)).filter(Boolean).slice(0, 50)
  };
  if (!saved.name) throw new Error("İş türünün adı boş olamaz.");
  const sheet = typesSheet_();
  const map = typeMap_(sheet);
  const own = oldName ? findUnitRow_(sheet, map, oldName) : -1;
  if (oldName && own < 0) throw new Error("\"" + oldName + "\" bulunamadı. Başka biri değiştirmiş olabilir, sayfayı yenileyin.");
  const clash = findUnitRow_(sheet, map, saved.name);
  if (clash > 0 && clash !== own) throw new Error("\"" + saved.name + "\" adında bir iş türü zaten var.");

  const row = own > 0 ? own : lastUsedRow_(sheet.getDataRange().getValues(), (r) => !String(r[map.name] || "").trim()) + 1;
  const cells = typeCells_(saved);
  Object.keys(TYPE_COLUMNS).forEach((f, i) => sheet.getRange(row, map[f] + 1).setValue(cells[i]));

  // Ad değiştiyse bu türdeki görevler de yeni ada taşınır
  let renamed = 0;
  if (oldName && oldName !== saved.name) {
    const ts = tasksSheet_();
    const tm = headerMap_(ts);
    ts.getDataRange().getValues().forEach((r, i) => {
      if (i > 0 && String(r[tm.type]) === oldName) { ts.getRange(i + 1, tm.type + 1).setValue(safeText_(saved.name)); renamed++; }
    });
  }
  log_(actor, "", oldName ? "İş türü güncellendi" : "İş türü eklendi", oldName && oldName !== saved.name ? oldName + " → " + saved.name : saved.name);
  return { type: saved, renamed: renamed };
}

function deleteType_(name, actor) {
  const ts = tasksSheet_();
  const tm = headerMap_(ts);
  const n = ts.getDataRange().getValues().slice(1).filter((r) => !isEmptyRow_(r, tm) && String(r[tm.type]) === name).length;
  if (n > 0) throw new Error("\"" + name + "\" türünde " + n + " iş var. Önce bu işlerin türünü değiştirin.");
  const sheet = typesSheet_();
  const row = findUnitRow_(sheet, typeMap_(sheet), name);
  if (row < 0) throw new Error("\"" + name + "\" bulunamadı.");
  if (readTypes_().length < 2) throw new Error("En az bir iş türü kalmalı.");
  sheet.deleteRow(row);
  log_(actor, "", "İş türü silindi", name);
  return name;
}

// ---- Küçük yardımcılar -----------------------------------------------------------

function validEmail_(x) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x); }

function escHtml_(s) {
  return String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}
