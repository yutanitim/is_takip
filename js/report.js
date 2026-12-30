// Dönem raporunun hesabı. Aynı işlev google-sheets/Kod.gs içinde de vardır (aylık e-posta); ikisi birlikte değiştirilmelidir.
// İş, tarihine (son gün) göre döneme girer. Okul ve öğrenci sayıları yalnızca tamamlanan işlerden hesaplanır.
(function () {
  "use strict";

function periodStats_(tasks, units, from, to, today) {
  const people = (t) => String(t.unit || "").split(",").map((x) => x.trim()).filter(Boolean);
  const isDone = (t) => t.done === true || t.status === "Tamamlandı";
  const dateOf = (t) => t.due || t.doneDate || t.assigned || "";
  const key = (s) => String(s).trim().replace(/\s+/g, " ").toLocaleLowerCase("tr-TR");
  const list = tasks.filter((t) => t.status !== "İptal" && dateOf(t) >= from && dateOf(t) <= to);
  const count = (rows) => {
    const done = rows.filter(isDone), open = rows.filter((t) => !isDone(t));
    return {
      total: rows.length, done: done.length, open: open.length,
      late: open.filter((t) => t.due && t.due < today).length,
      lateDone: done.filter((t) => t.due && t.doneDate > t.due).length,
      schools: new Set(done.map((t) => key(t.school || "")).filter(Boolean)).size,
      students: done.reduce((n, t) => n + (parseInt(t.count, 10) || 0), 0)
    };
  };
  const byType = [];
  list.map((t) => t.type || "").filter((x, i, a) => a.indexOf(x) === i).forEach((type) => {
    const rows = list.filter((t) => (t.type || "") === type), split = rows.some((t) => t.direction);
    (split ? ["Gelen", "Giden", ""] : [""]).forEach((dir) => {
      const part = rows.filter((t) => !split || (t.direction || "") === dir);
      if (part.length) byType.push(Object.assign({ type: type || "Türü yok", direction: split ? dir || "Seçilmemiş" : "", all: rows.length }, count(part)));
    });
  });
  byType.sort((a, b) => b.all - a.all || a.type.localeCompare(b.type, "tr"));
  const names = units.concat(...list.map(people)).filter((x, i, a) => a.indexOf(x) === i);
  return Object.assign(count(list), {
    byType: byType,
    byDir: ["Gelen", "Giden"].map((d) => Object.assign({ direction: d }, count(list.filter((t) => t.direction === d)))).filter((x) => x.total),
    byPerson: names.map((n) => Object.assign({ name: n }, count(list.filter((t) => people(t).indexOf(n) >= 0)))),
    shared: list.some((t) => people(t).length > 1),
    visits: list.filter((t) => isDone(t) && String(t.school || "").trim())
      .map((t) => ({ date: dateOf(t), school: t.school, type: t.type, direction: t.direction || "", count: t.count || "", unit: t.unit }))
      .sort((a, b) => a.date.localeCompare(b.date))
  });
}

  window.IsTakip.periodStats = periodStats_;
})();
