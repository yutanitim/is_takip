# Tanıtım İş Takip: kurulum

Yaklaşık 15 dakika sürer ve bir kez yapılır. Veriler Gmail hesabınızdaki bir Google E-Tabloda durur; E-postalar da bu hesaptan gider. Bilgisayardan yapın.
Kişisel bir Gmail hesabı önerilir; kurum hesaplarında yönetici "Herkes" erişimini kapatmış olabilir.
Eski İş Takip tablonuzu kullanmayın, yeni bir E-Tablo açın.

## 1. E-Tabloyu hazırlayın
1. https://sheets.google.com adresinde boş bir e-tablo açın, adını **Tanıtım İş Takip** yapın.
2. **Uzantılar → Apps Script** yolunu izleyin. Açılan koddaki her şeyi silin, `google-sheets/Kod.gs` dosyasının
   tamamını yapıştırın ve kaydedin.
3. E-Tabloyu yenileyin (F5). **İş Takip → 1. Kurulumu yap** menüsüne tıklayın.
4. İzin ekranında **Gelişmiş → projeye git → İzin ver** deyin. Uyarı, kodu kendiniz eklediğiniz için çıkar.
5. **1. Kurulumu yap** menüsüne bir kez daha tıklayın.

## 2. Kişileri ve şifreleri girin
1. **Ekip** sayfasında üç kişinin adını yazın; e-posta isteğe bağlıdır, yazılırsa onunla da giriş yapılabilir. Kod sütununa dokunmayın.
2. **İş Takip → 2. Kişi şifresi belirle** menüsünden her kişiye en az 8 karakterlik bir şifre verin.
   Herkes ilk girişten sonra şifresini sayfadaki **Şifre değiştir** düğmesiyle değiştirebilir.
3. E-posta gitmesini istiyorsanız **Ekip** sayfasına e-postaları yazın ve **İş Takip → 3. E-postaları aç** menüsünü çalıştırıp izin verin.
   Görev açılınca seçilen bütün görevlilere hemen e-posta gider; sonradan eklenen görevliye de gider. E-postası yazılı olmayan kişiye gitmez, sayfa bunu söyler.
   Yeni görevde takvime ekleme kutusu işaretlenirse Google Takvim'den Outlook toplantı daveti gider. Bu izin de aynı menüde istenir; etkinlikler E-Tablo sahibinin Google Takviminde de görünür.
   Hafta içi 08.45'te herkese kendi işlerinin özeti, cuma 17.30'da haftalık rapor gider. Saatler sayfadaki **E-posta** düğmesinden değişir.
   Aynı menüdeki **4. Kullanım kılavuzunu ekibe gönder** ile PDF kılavuz herkese gider. Sayfadaki **Ekibi yönet** penceresinden e-postasıyla eklenen yeni kişiye de kendiliğinden gider.
   Google, seçilen saatten 15 dakika önce ya da sonra gönderebilir.

Kullanmaya başladıktan sonra adları sayfadaki **Ekibi yönet** penceresinden değiştirin; böylece o kişinin görevleri de yeni ada taşınır.

## 3. Web uygulaması olarak dağıtın
1. Apps Script sekmesinde **Dağıt → Yeni dağıtım → Web uygulaması** seçin.
2. **Şu kullanıcı olarak yürüt: Ben**, **Erişimi olanlar: Herkes** yapın ve **Dağıt** deyin.
3. `https://script.google.com/macros/s/…/exec` biçimindeki adresi kopyalayın.
4. Adresi `js/config.js` dosyasındaki `sheetsUrl: ""` satırında tırnakların arasına yazın.

"Herkes" ayarı tabloyu herkese açmaz. Her istek kişisel girişle alınan geçici bir oturum ister.

## Kim ne yapabilir?

Yönetici ayrımı yoktur: herkes görev açar, bütün görevleri görür, ekibi ve iş türlerini yönetir.
Bir görevi yalnızca açan kişi düzenler ve siler.
Bir göreve birden fazla kişi ya da **Ekip** kutusuyla o anki bütün ekip atanabilir; biri tamamlayınca görev herkes için biter. E-Tabloda görevliler aynı hücrede virgülle ayrılır, bu yüzden ad soyadda virgül kullanılmaz. Görevi ve alt işlerini yalnızca görevlendirilenler tamamlar; görevli durumu ve notu da günceller. Yorumu herkes yazabilir. Silinen görevin kaydı **Geçmiş** sayfasında kalır.
İş türleri sayfadaki **İş türleri** penceresinden eklenir ve düzenlenir; adı değişen türdeki görevler yeni ada taşınır. Bir türde **Gelen / Giden ayrımı olsun** işaretlenirse o türün görevlerinde yön seçilir ve listede süzülebilir.
Sayfanın üstündeki **Raporlar** ekranı seçilen tarih aralığının iş, okul ve öğrenci sayılarını verir. Aylık raporun e-postayla gitmesi **E-posta** penceresinden açılır, baştan kapalıdır.
Her değişiklik, yapan kişinin adıyla görevin geçmişine yazılır. Bir kişinin şifresini sayfada yalnızca kendisi değiştirir;
unutulursa E-Tablodaki **2. Kişi şifresi belirle** menüsü kullanılır. Bu menüyü E-Tabloyu düzenleyebilen kişiler kullanabilir.

İrtibat alanına kişi adı ve telefonu yazıyorsanız bunlar kişisel veridir. Kurumunuzun KVKK kurallarına uyun ve işi biten kayıtları temizleyin.

## Kodu güncellerken
Yeni `Kod.gs` dosyasını yapıştırıp kaydedin, E-Tabloyu yenileyin ve **İş Takip → 3. E-postaları aç** ile izin verin. Ardından **Dağıt → Dağıtımları yönet → kalem → Yeni sürüm → Dağıt** yolunu izleyin.
"Yeni dağıtım" adresi değiştirir.
Okul önerileri `veri/liseler.json` dosyasından gelir (kaynak: MEB). Liste `lise-verisi` agent'ı ile yenilenir: `.claude/lise-verisi/README.md`.
