# lise-verisi agent'ı

Türkiye'deki resmî ve özel liseleri MEB sitelerinden çeker ve projeye ekler. Bir Claude Code agent'ı ile onun kullandığı Python aracından oluşur. Python 3.8 veya üstü yeterlidir, paket kurulmaz.

## Başka projeye kurma

Zip'in içindeki `.claude` klasörünü projenin kök klasörüne kopyalayın (varsa mevcut `.claude` ile birleştirin):

```
proje/
  .claude/agents/lise-verisi.md
  .claude/lise-verisi/lise_verisi.py
  .claude/lise-verisi/meb_cek.py
```

Bilgisayarınızdaki bütün projelerde kullanmak için aynı iki klasörü `~/.claude/` altına (Windows: `C:\Users\<ad>\.claude\`) kopyalayın. Bulut oturumları (claude.ai/code) yalnız depodaki dosyaları görür; orada kullanmak için projenin deposuna ekleyin.

Sonra Claude Code'da yazın:

> lise-verisi agent'ını kullan, liseleri çek ve bu projeye ekle

Bulut oturumunda ağ izinlerine `www.meb.gov.tr` ve `ookgm.meb.gov.tr` eklenmelidir.

## Elle kullanma

```
python3 .claude/lise-verisi/lise_verisi.py cek ham.json
python3 .claude/lise-verisi/lise_verisi.py hazirla ham.json liseler.json
python3 .claude/lise-verisi/lise_verisi.py dogrula liseler.json
python3 .claude/lise-verisi/lise_verisi.py karsilastir eski.json liseler.json
python3 .claude/lise-verisi/lise_verisi.py aktar liseler.json liseler.sql --bicim mssql --tablo liseler
```

- Windows'ta `python3` yerine `py` yazın.
- Biçimler: `csv` (Excel), `json`, `mysql`, `mssql`.
- Tek il denemek için: `cek ham.json --il İzmir`.
- Tam çekim uzun sürer. Yarıda kesilirse aynı gün aynı komutla kaldığı yerden devam eder.
- Üretilen SQL tekrar çalıştırılabilir: yeni okulu ekler, var olanı günceller, hiçbir okulu silmez.

## Veri

`liseler.json`: `{ kaynak, tarih, iller, turler, okullar: [[kod, ad, il sırası, ilçe, tür sırası], ...] }`

Resmî okulun kodu MEB kurum kodudur. MEB özel okullar için kod yayımlamadığından onlara il, ilçe, ad ve türden türetilen sabit bir kod verilir (`OZ` + 8 hane). Özel okulun adı değişirse kodu da değişir.
