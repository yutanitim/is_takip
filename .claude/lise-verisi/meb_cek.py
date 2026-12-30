"""
MEB sitelerinden lise listesini çeker (lise_verisi.py cek komutu bunu çağırır).

Resmî okullar: www.meb.gov.tr/baglantilar/okullar  -> sayfanın tablosunu dolduran okullar_ajax.php (JSON, 100'er satır)
Özel okullar:  ookgm.meb.gov.tr/kurumlar.php       -> HTML tablo, 250 satırlık sayfalar

Site yapısı değişirse yalnız bu dosya düzeltilir. Beklenmeyen her durumda durur; eksik liste üretmez.
"""
import collections
import datetime
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

from lise_verisi import Hata, duzgun_yaz, fold, oku, yaz

RESMI = 'https://www.meb.gov.tr/baglantilar/okullar/'
OZEL = 'https://ookgm.meb.gov.tr/kurumlar.php'
TANITIM = 'lise-verisi/1.0 (okul listesi araci; Python urllib)'
SAYFA = 100  # sitedeki tablonun izin verdiği en büyük sayfa

# Sıra liseler.json'daki il sırasıdır; sayı plaka kodudur (resmî sitedeki il numarası)
ILLER = [('Adana', 1), ('Adıyaman', 2), ('Afyonkarahisar', 3), ('Ağrı', 4), ('Aksaray', 68), ('Amasya', 5), ('Ankara', 6),
         ('Antalya', 7), ('Ardahan', 75), ('Artvin', 8), ('Aydın', 9), ('Balıkesir', 10), ('Bartın', 74), ('Batman', 72),
         ('Bayburt', 69), ('Bilecik', 11), ('Bingöl', 12), ('Bitlis', 13), ('Bolu', 14), ('Burdur', 15), ('Bursa', 16),
         ('Çanakkale', 17), ('Çankırı', 18), ('Çorum', 19), ('Denizli', 20), ('Diyarbakır', 21), ('Düzce', 81), ('Edirne', 22),
         ('Elazığ', 23), ('Erzincan', 24), ('Erzurum', 25), ('Eskişehir', 26), ('Gaziantep', 27), ('Giresun', 28),
         ('Gümüşhane', 29), ('Hakkari', 30), ('Hatay', 31), ('Iğdır', 76), ('Isparta', 32), ('İstanbul', 34), ('İzmir', 35),
         ('Kahramanmaraş', 46), ('Karabük', 78), ('Karaman', 70), ('Kars', 36), ('Kastamonu', 37), ('Kayseri', 38),
         ('Kırıkkale', 71), ('Kırklareli', 39), ('Kırşehir', 40), ('Kilis', 79), ('Kocaeli', 41), ('Konya', 42), ('Kütahya', 43),
         ('Malatya', 44), ('Manisa', 45), ('Mardin', 47), ('Mersin', 33), ('Muğla', 48), ('Muş', 49), ('Nevşehir', 50),
         ('Niğde', 51), ('Ordu', 52), ('Osmaniye', 80), ('Rize', 53), ('Sakarya', 54), ('Samsun', 55), ('Siirt', 56),
         ('Sinop', 57), ('Sivas', 58), ('Şanlıurfa', 63), ('Şırnak', 73), ('Tekirdağ', 59), ('Tokat', 60), ('Trabzon', 61),
         ('Tunceli', 62), ('Uşak', 64), ('Van', 65), ('Yalova', 77), ('Yozgat', 66), ('Zonguldak', 67)]

# Resmî sitede okul türü ayrı verilmez, addan bulunur. İlk eşleşen geçerlidir.
TUR_KURALI = [('cok programli', 'Çok Programlı Anadolu Lisesi'), ('mesleki ve teknik', 'Mesleki ve Teknik Anadolu Lisesi'),
              ('meslek lisesi', 'Mesleki ve Teknik Anadolu Lisesi'), ('imam hatip', 'Anadolu İmam Hatip Lisesi'),
              ('guzel sanatlar', 'Güzel Sanatlar Lisesi'), ('sosyal bilimler', 'Sosyal Bilimler Lisesi'),
              ('spor lisesi', 'Spor Lisesi'), ('fen lisesi', 'Fen Lisesi'), ('anadolu lisesi', 'Anadolu Lisesi'),
              ('uygulama merkezi', 'Özel Eğitim Lisesi')]


def tr_upper(s):
    return s.replace('i', 'İ').replace('ı', 'I').upper()


def lise_mi(ad):
    """'Halise', 'Gelişen', 'Yalışehir' gibi içinde lise geçen sözcükler sayılmaz"""
    return bool(re.search(r'\blise(si\w*)?\b', fold(ad)))


def ilceleri_duzelt(okullar):
    """MEB aynı ilçeyi farklı yazabiliyor (Bağcılar / Bagcılar); il içinde en çok kullanılan yazım seçilir"""
    yazim = collections.defaultdict(collections.Counter)
    for o in okullar:
        yazim[fold(o['ilce'])][o['ilce']] += 1
    for o in okullar:
        aday = yazim[fold(o['ilce'])]
        o['ilce'] = max(aday, key=lambda y: (aday[y], sum(ord(c) > 127 for c in y), y))


def resmi_tur(ad):
    f = fold(ad)
    return next((t for k, t in TUR_KURALI if k in f), 'Lise (genel)')


class Istemci:
    def __init__(self, bekleme):
        self.bekleme, self.son = max(0.5, bekleme), 0.0

    def al(self, url, veri=None, baslik=None):
        govde = urllib.parse.urlencode(veri).encode() if veri is not None else None
        for deneme in range(4):
            time.sleep(max(0.0, self.son + self.bekleme * (1 if deneme == 0 else 5 * deneme) - time.monotonic()))
            try:
                istek = urllib.request.Request(url, govde, dict({'User-Agent': TANITIM}, **(baslik or {})))
                with urllib.request.urlopen(istek, timeout=60) as y:
                    return y.read().decode('utf-8')
            except urllib.error.HTTPError as e:
                if e.code < 500 and e.code != 429:
                    raise Hata('%s isteği reddetti (HTTP %d)' % (url, e.code))
                hata = e
            except (OSError, ValueError) as e:  # kopan bağlantı, zaman aşımı, yarım gövde
                hata = e
            finally:
                self.son = time.monotonic()
        raise Hata('%s adresine 4 denemede ulaşılamadı: %s' % (url, hata))


def resmi_cek(ist, il, plaka):
    # Sitenin arama kutusu (search[value]) sunucuda 500 hatası veriyor; bu yüzden bütün kurumlar alınıp burada süzülür.
    okullar, gorulen, bas = [], set(), 0
    while True:
        metin = ist.al(RESMI + 'okullar_ajax.php',
                       {'draw': 1, 'columns[0][data]': 'OKUL_ADI', 'columns[0][searchable]': 'true',
                        'columns[0][orderable]': 'true', 'order[0][column]': 0, 'order[0][dir]': 'asc',
                        'start': bas, 'length': SAYFA, 'search[value]': '', 'il': plaka, 'ilce': 0},
                       {'X-Requested-With': 'XMLHttpRequest', 'Referer': RESMI + 'index.php?ILKODU=%d' % plaka})
        try:
            d = json.loads(metin)
            satir, toplam = d['data'], int(d['recordsFiltered'])
        except (ValueError, KeyError, TypeError):
            raise Hata('%s resmî listesi okunamadı, site yapısı değişmiş olabilir: %s' % (il, metin[:120]))
        for s in satir:
            parca = html.unescape(s['OKUL_ADI']).split(' - ', 2)
            kod = s['YOL'].rsplit('/', 1)[-1]
            gorulen.add(kod)
            if len(parca) != 3 or not kod.isdigit():
                raise Hata('%s: beklenmeyen satır: %s' % (il, s))
            # İl adı kısaltılmış (AFYON), bağlantı da eski ilin plakasıyla kalmış (Batman'da 21) olabiliyor; biri tutmalı
            if s['YOL'].split('/')[0].lstrip('0') != str(plaka) and fold(parca[0]) != fold(il):
                raise Hata('%s istendi, %s geldi' % (il, parca[0]))
            ad = ' '.join(parca[2].split())
            if lise_mi(ad):
                okullar.append({'kurum_kodu': kod, 'okul_adi': ad, 'ilce': duzgun_yaz(parca[1].strip()), 'okul_turu': resmi_tur(ad)})
        bas += SAYFA
        if bas >= toplam:
            break
    if len(gorulen) != toplam:
        raise Hata('%s resmî listesi eksik: %d / %d' % (il, len(gorulen), toplam))
    if not okullar:
        raise Hata('%s için hiç resmî lise gelmedi' % il)
    return okullar


def ozel_lise_turu(ad, tur):
    """Özel okulun lise türü; lise değilse None"""
    f = fold(tur)
    if 'lise' in f or 'ortaogretim' in f:
        return tur
    if 'milletlerarasi' in f and lise_mi(ad):
        return 'Özel Milletlerarası Lise'  # sitede ilkokul, ortaokul ve lise aynı türde
    return None


def ozel_ayikla(il, metin, onceki=0):
    """Bir sayfadaki liseler, sayfadaki son satır numarası ve sitenin bildirdiği toplam kurum sayısı"""
    kutu = re.search(r'<select name="il".*?</select>', metin, re.S)
    iller = dict((ad, 'selected' in on) for on, ad in re.findall(r'<option([^>]*?)value="([^"]+)"', kutu.group(0))) if kutu else {}
    if len(iller) > 50 and tr_upper(il) not in iller:
        return [], 0, 0  # özel okulu olmayan il kutuda yer almaz; site o zaman Adana'yı gösterir
    toplam = re.search(r'([\d.]+) adet kurum bulundu', metin)
    if not iller.get(tr_upper(il)) or not toplam:
        raise Hata('%s özel okul sayfası beklenen biçimde değil, site yapısı değişmiş olabilir' % il)
    okullar, sira = [], onceki
    for tr in re.findall(r'<tr[^>]*>(.*?)</tr>', metin, re.S):
        td = [' '.join(html.unescape(re.sub(r'<[^>]+>', ' ', x)).split()) for x in re.findall(r'<td[^>]*>(.*?)</td>', tr, re.S)]
        if len(td) < 4 or not td[0].isdigit():
            continue
        sira += 1
        if int(td[0]) != sira:
            raise Hata('%s özel listesinde satır atlandı (%s, beklenen %d)' % (il, td[0], sira))
        tur = ozel_lise_turu(td[2], td[3])
        if tur:
            okullar.append({'kurum_kodu': '', 'okul_adi': td[2], 'ilce': duzgun_yaz(td[1]), 'okul_turu': tur})
    return okullar, sira, int(toplam.group(1).replace('.', ''))


def ozel_cek(ist, il):
    okullar, sira, sayfa = [], 0, 1
    while True:
        metin = ist.al(OZEL + '?' + urllib.parse.urlencode({'sayfa': sayfa, 'tur': 'okul', 'il': tr_upper(il), 'tur2': 0}))
        yeni, son, toplam = ozel_ayikla(il, metin, sira)
        okullar += yeni
        if son == toplam:
            return okullar
        if son <= sira or son > toplam:
            raise Hata('%s özel listesi eksik: %d / %d' % (il, son, toplam))
        sira, sayfa = son, sayfa + 1


def cek(iller=None, bekleme=1.0, ara_dosya=None):
    """ara_dosya: her il bitince yazılır; aynı gün yeniden çalıştırılırsa biten iller atlanır."""
    secilen = ILLER
    if iller:
        istenen = {fold(i) for i in iller}
        secilen = [x for x in ILLER if fold(x[0]) in istenen]
        yok = istenen - {fold(x[0]) for x in secilen}
        if yok:
            raise Hata('il bulunamadı: ' + ', '.join(sorted(yok)))
    ist, out, bugun = Istemci(bekleme), {}, datetime.date.today().isoformat()
    if ara_dosya and os.path.exists(ara_dosya):
        ara = oku(ara_dosya)
        if ara.get('tarih') == bugun:
            out = ara['iller']
    for i, (il, plaka) in enumerate(secilen, 1):
        if il in out:
            continue
        resmi = resmi_cek(ist, il, plaka)
        ozel = ozel_cek(ist, il)
        out[il] = {'liseler': resmi + ozel}
        if ara_dosya:
            yaz(ara_dosya, json.dumps({'tarih': bugun, 'iller': out}, ensure_ascii=False))
        print('[%d/%d] %s: resmî %d, özel %d' % (i, len(secilen), il, len(resmi), len(ozel)), file=sys.stderr, flush=True)
    for il, _ in secilen:
        ilceleri_duzelt(out[il]['liseler'])
    return {'kaynaklar': {'resmi': RESMI + 'index.php', 'ozel': OZEL},
            'cekim_tarihi': bugun, 'iller': {il: out[il] for il, _ in secilen}}
