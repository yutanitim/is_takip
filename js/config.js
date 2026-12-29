// Tanıtım İş Takip: ayarlar
window.APP_CONFIG = {
  // Google E-Tablodaki web uygulamasının adresi (…/exec). Boşsa sayfa örnek verilerle açılır.
  // Adres tek başına veriye erişim sağlamaz; her istek kişisel oturum gerektirir.
  sheetsUrl: "https://script.google.com/macros/s/AKfycbxCU9Kpr5IzhYe4P9VS5z2TjJ79QEMnuCKHkK2ovMOsOFHzesbIMAfOfe3kvU7KkRwD/exec",

  // true: yalnızca önizleme. Tarayıcının indirme ve yazdırma özellikleri gizlenir.
  preview: false,

  statuses: ["Atandı", "Devam Ediyor", "Tamamlandı", "İptal"],
  priorities: ["Yüksek", "Orta", "Düşük"],
  idPrefix: "T-",

  // Başlangıçtaki iş türleri. E-Tablo bağlanınca türler oradan gelir ve sayfadaki "İş türleri" penceresinden düzenlenir.
  types: ["Lise karşılama", "Lise ziyareti", "Kampüs turu", "Fuar ve tanıtım günü",
    "Sosyal medya", "Tasarım ve baskı", "Toplantı", "Diğer"],

  // Bu türlerde okul, yer, öğrenci sayısı ve irtibat alanları açılır.
  visitTypes: ["Lise karşılama", "Lise ziyareti", "Kampüs turu", "Fuar ve tanıtım günü"],

  // Görev penceresindeki "Hazır listeyi ekle" düğmesinin eklediği alt işler.
  checklists: {
    "Lise karşılama": ["Okulla tarih, saat ve öğrenci sayısını teyit et", "Salon ve sunum ekipmanını ayır",
      "Kampüs turu güzergâhını ve rehberi belirle", "Tanıtım materyallerini hazırla",
      "Okulu girişte karşıla", "Teşekkür mesajı gönder ve geri bildirim al"],
    "Lise ziyareti": ["Okuldan randevu al", "Ulaşımı ayarla", "Sunumu ve broşürleri hazırla", "Ziyaret notlarını gir"],
    "Kampüs turu": ["Katılımcı sayısını teyit et", "Güzergâhı ve rehberi belirle", "Bölümlere haber ver"],
    "Fuar ve tanıtım günü": ["Stant yerini ve saatini teyit et", "Stant malzemelerini hazırla",
      "Nöbet sırasını belirle", "Aday öğrenci formlarını topla"]
  }
};
