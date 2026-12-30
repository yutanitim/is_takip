#!/usr/bin/env python3
"""
Türkiye lise listesi aracı. Yalnız Python 3.8+ standart kitaplığı kullanır; hiçbir projeye bağlı değildir.

  cek          MEB sitelerinden listeyi çeker             -> ham JSON (il bazında)
  hazirla      ham JSON'u sade biçime çevirir             -> liseler.json
  dogrula      liseler.json'u denetler (sorun varsa çıkış kodu 1)
  karsilastir  eski ve yeni liseler.json farkını yazar
  aktar        liseler.json -> csv | json | mysql | mssql

liseler.json: { kaynak, tarih, iller:[..], turler:[..], okullar:[[kod, ad, il_index, ilce, tur_index], ..] }
Kod: resmî okulda MEB kurum kodu; özel okulda il|ilçe|ad|türden türetilen sabit "OZ"+8 hane (FNV-1a).
Kod kuralı değişirse bu kodları saklayan bütün projelerde eşleşmeler bozulur; duzgun_yaz ve fold dahil değiştirmeyin.
"""
import argparse
import collections
import csv
import json
import os
import re
import sys

KISALTMALAR = {'TED', 'MEV', 'MBA', 'ODTÜ', 'TOBB', 'TEV', 'TEGV', 'İTÜ', 'YTÜ', 'DEÜ', 'KTÜ', 'IB', 'TÜBİTAK', 'OSB', 'İAOSB',
               'AOSB', 'MTAL', 'AİHL', 'ABD', 'KOSBİ', 'TSO', 'İSO', 'İTO', 'ESO', 'BTSO', 'ASO', 'OSTİM', 'ATSO', 'İZTO', 'ESİAD',
               'TÜRGEV', 'İHH', 'TÜGVA', 'İMKB', 'TEB', 'TSK', 'SEV', 'ENKA', 'FMV', 'BJK', 'GS', 'FB', 'TC', 'TRT'}
KUCUK = {'VE', 'İLE', 'DE', 'DA'}
OZEL_KOD = re.compile(r'OZ[0-9A-F]{8}')
ALANLAR = ['kurum_kodu', 'okul_adi', 'il', 'ilce', 'okul_turu', 'ozel']


class Hata(Exception):
    """Kullanıcıya düz metin olarak gösterilecek hata"""


def tr_lower(s):
    return s.replace('I', 'ı').replace('İ', 'i').lower()


def tr_cap(w):
    if not w:
        return w
    return {'i': 'İ', 'ı': 'I'}.get(w[0], w[0].upper()) + w[1:]


def duzgun_yaz(name):
    """'ÖZEL SPİL ANADOLU LİSESİ' -> 'Özel Spil Anadolu Lisesi'. İçinde küçük harf olan adlara dokunmaz."""
    if re.search(r'[a-zçğıöşü]', name):
        return name
    out = []
    for i, tok in enumerate(name.split()):
        core = tok.strip('()".,-')
        if core in KISALTMALAR:
            out.append(tok)
        elif i > 0 and core in KUCUK:
            out.append(tr_lower(tok))
        else:
            out.append(''.join(p if p == '-' or p.strip('()".,') in KISALTMALAR else tr_cap(tr_lower(p))
                               for p in re.split(r'(-)', tok)))
    return ' '.join(out)


def fold(s):
    s = tr_lower(s)
    for a, b in zip('çğıöşüâîû', 'cgiosuaiu'):
        s = s.replace(a, b)
    return re.sub(r'[^a-z0-9]+', ' ', s).strip()


def fnv1a(text):
    h = 0x811c9dc5
    for b in text.encode('utf-8'):
        h = ((h ^ b) * 0x01000193) & 0xffffffff
    return '%08X' % h


def oku(yol):
    try:
        with open(yol, encoding='utf-8-sig') as f:
            return json.load(f)
    except (OSError, ValueError) as e:
        raise Hata('%s okunamadı: %s' % (yol, e))


def yaz(yol, metin, **secenek):
    """Önce yanına yazar, sonra yerine koyar: yarıda kesilirse eski dosya bozulmaz."""
    klasor = os.path.dirname(yol)
    if klasor:
        os.makedirs(klasor, exist_ok=True)
    gecici = yol + '.tmp'
    with open(gecici, 'w', **dict({'encoding': 'utf-8', 'newline': '\n'}, **secenek)) as f:
        f.write(metin)
    os.replace(gecici, yol)


# ---------------------------------------------------------------- hazirla

def hazirla(ham):
    iller = list(ham['iller'])
    rows = [(il, s) for il, v in ham['iller'].items() for s in v['liseler']]
    turler = sorted({s['okul_turu'] for _, s in rows})
    okullar, kodlar, ozel_anahtar = [], {}, set()
    for il, s in rows:
        ad = duzgun_yaz(' '.join(s['okul_adi'].split()))
        ilce = ' '.join(s['ilce'].split())
        kod = str(s.get('kurum_kodu') or '').strip()
        if not kod:
            anahtar = '|'.join([fold(il), fold(ilce), fold(ad), fold(s['okul_turu'])])
            if anahtar in ozel_anahtar:
                continue  # listede iki kez geçen aynı özel okul
            ozel_anahtar.add(anahtar)
            kod = 'OZ' + fnv1a(anahtar)
        if kod in kodlar:
            raise Hata('kod tekil değil: %s (%s / %s)' % (kod, kodlar[kod], ad))
        kodlar[kod] = ad
        okullar.append([kod, ad, iller.index(il), ilce, turler.index(s['okul_turu'])])
    return {'kaynak': ham.get('kaynaklar') or ham.get('kaynak', ''), 'tarih': ham.get('cekim_tarihi', ''),
            'iller': iller, 'turler': turler, 'okullar': okullar}


def liste_metni(d):
    return json.dumps(d, ensure_ascii=False, separators=(',', ':'))


def ozel_mi(o):
    return bool(OZEL_KOD.fullmatch(o[0]))


# ---------------------------------------------------------------- dogrula / karsilastir

def sorunlar(d):
    s = []
    ok = d['okullar']
    if len(d['iller']) != 81:
        s.append('il sayısı 81 değil: %d' % len(d['iller']))
    cift = [k for k, n in collections.Counter(o[0] for o in ok).items() if n > 1]
    if cift:
        s.append('tekrarlanan kod: ' + ', '.join(cift[:5]))
    bozuk = [o[0] for o in ok if not (re.fullmatch(r'\d{5,8}', o[0]) or ozel_mi(o))]
    if bozuk:
        s.append('beklenmeyen kod biçimi: ' + ', '.join(bozuk[:5]))
    for alan, i in (('ad', 1), ('ilçe', 3)):
        n = sum(1 for o in ok if not o[i].strip())
        if n:
            s.append('%s boş olan okul: %d' % (alan, n))
    # Yanlış karakter kodlamasının izi. Ã gibi harfler Türkçe okul adında geçmez.
    harf = [o[1] for o in ok if re.search('[\ufffdÃÅÄÐÞÝðþý]|&#?\\w+;', o[1] + o[3])]
    if harf:
        s.append('Türkçe harfleri bozuk ad: ' + ', '.join(harf[:3]))
    for baslik, sec in (('resmî', lambda o: not ozel_mi(o)), ('özel', ozel_mi)):
        var = {o[2] for o in ok if sec(o)}
        yok = [il for i, il in enumerate(d['iller']) if i not in var]
        # Birkaç küçük ilde özel lise bulunmayabilir; resmî lise her ilde vardır
        if yok and (baslik == 'resmî' or len(yok) > 10):
            s.append('%s okulu hiç gelmeyen il: %s' % (baslik, ', '.join(yok[:10])))
    return s


def sozluk(d):
    return {o[0]: {'ad': o[1], 'il': d['iller'][o[2]], 'ilçe': o[3], 'tür': d['turler'][o[4]]} for o in d['okullar']}


def fark(eski, yeni):
    a, b = sozluk(eski), sozluk(yeni)
    return ([(k, b[k]) for k in b if k not in a], [(k, a[k]) for k in a if k not in b],
            [(k, a[k], b[k]) for k in b if k in a and a[k] != b[k]])


def sayim(d):
    oz = sum(map(ozel_mi, d['okullar']))
    return '%d okul (resmî %d, özel %d)' % (len(d['okullar']), len(d['okullar']) - oz, oz)


# ---------------------------------------------------------------- aktar

def satirlar(d):
    for o in d['okullar']:
        yield [o[0], o[1], d['iller'][o[2]], o[3], d['turler'][o[4]], int(ozel_mi(o))]


def aktar(d, bicim, tablo='liseler'):
    if not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]{0,59}', tablo):
        raise Hata('tablo adı yalnız harf, rakam ve _ içerebilir: ' + tablo)
    if bicim == 'json':
        return json.dumps([dict(zip(ALANLAR, r)) for r in satirlar(d)], ensure_ascii=False, indent=0)
    if bicim == 'csv':
        import io
        f = io.StringIO()
        w = csv.writer(f, delimiter=';', lineterminator='\r\n')
        w.writerow(ALANLAR)
        w.writerows(satirlar(d))
        return '\ufeff' + f.getvalue()  # BOM: Excel Türkçe harfleri doğru açsın
    ms = bicim == 'mssql'

    def q(v):
        if isinstance(v, int):
            return str(v)
        v = v.replace("'", "''") if ms else v.replace('\\', '\\\\').replace("'", "''")
        return ("N'%s'" if ms else "'%s'") % v
    # Tabloyu silmez: olan okulu günceller, yeni okulu ekler. Kapanan okullar durur, çünkü kayıtlar onlara bağlı olabilir.
    if ms:
        out = ["\ufeffIF OBJECT_ID(N'%s', N'U') IS NULL\nCREATE TABLE %s (\n  kurum_kodu VARCHAR(12) NOT NULL PRIMARY KEY,\n"
               "  okul_adi NVARCHAR(200) NOT NULL,\n  il NVARCHAR(40) NOT NULL,\n  ilce NVARCHAR(60) NOT NULL,\n"
               "  okul_turu NVARCHAR(80) NOT NULL,\n  ozel BIT NOT NULL\n);\nGO" % (tablo, tablo)]
    else:
        out = ["SET NAMES utf8mb4;\nCREATE TABLE IF NOT EXISTS %s (\n  kurum_kodu VARCHAR(12) NOT NULL PRIMARY KEY,\n"
               "  okul_adi VARCHAR(200) NOT NULL,\n  il VARCHAR(40) NOT NULL,\n  ilce VARCHAR(60) NOT NULL,\n"
               "  okul_turu VARCHAR(80) NOT NULL,\n  ozel TINYINT(1) NOT NULL,\n  KEY (il, ilce)\n"
               ") DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;" % tablo]
    rows = ['(' + ', '.join(map(q, r)) + ')' for r in satirlar(d)]
    kolon = ', '.join(ALANLAR)
    for i in range(0, len(rows), 500):
        v = ',\n'.join(rows[i:i + 500])
        if ms:
            out.append('MERGE %s AS h\nUSING (VALUES\n%s\n) AS k (%s)\nON h.kurum_kodu = k.kurum_kodu\n'
                       'WHEN MATCHED THEN UPDATE SET %s\nWHEN NOT MATCHED THEN INSERT (%s) VALUES (%s);\nGO'
                       % (tablo, v, kolon, ', '.join('%s = k.%s' % (a, a) for a in ALANLAR[1:]), kolon,
                          ', '.join('k.' + a for a in ALANLAR)))
        else:
            out.append('INSERT INTO %s (%s) VALUES\n%s\nON DUPLICATE KEY UPDATE %s;'
                       % (tablo, kolon, v, ', '.join('%s = VALUES(%s)' % (a, a) for a in ALANLAR[1:])))
    return '\n'.join(out) + '\n'


# ---------------------------------------------------------------- komutlar

def main(argv=None):
    p = argparse.ArgumentParser(description='Türkiye lise listesi aracı')
    k = p.add_subparsers(dest='komut', required=True)
    c = k.add_parser('cek', help='MEB sitelerinden ham listeyi çek')
    c.add_argument('cikti')
    c.add_argument('--il', action='append', help='yalnız bu il (deneme için; birden çok verilebilir)')
    c.add_argument('--bekleme', type=float, default=1.0, help='istekler arası saniye (varsayılan 1)')
    h = k.add_parser('hazirla', help='ham JSON -> liseler.json')
    h.add_argument('ham')
    h.add_argument('cikti')
    v = k.add_parser('dogrula', help='liseler.json denetimi')
    v.add_argument('liste')
    f = k.add_parser('karsilastir', help='eski ve yeni listenin farkı')
    f.add_argument('eski')
    f.add_argument('yeni')
    f.add_argument('--ornek', type=int, default=15)
    a = k.add_parser('aktar', help='başka biçime çevir')
    a.add_argument('liste')
    a.add_argument('cikti')
    a.add_argument('--bicim', choices=['csv', 'json', 'mysql', 'mssql'], required=True)
    a.add_argument('--tablo', default='liseler')
    n = p.parse_args(argv)

    if n.komut == 'cek':
        sys.modules.setdefault('lise_verisi', sys.modules[__name__])  # Hata sınıfı iki kez yüklenmesin
        from meb_cek import cek
        ara = n.cikti + '.ara'
        ham = cek(n.il, n.bekleme, ara)
        yaz(n.cikti, json.dumps(ham, ensure_ascii=False, indent=1))
        os.remove(ara)
        print(sum(len(x['liseler']) for x in ham['iller'].values()), 'okul çekildi ->', n.cikti)
    elif n.komut == 'hazirla':
        d = hazirla(oku(n.ham))
        yaz(n.cikti, liste_metni(d))
        print(sayim(d), '->', n.cikti)
    elif n.komut == 'dogrula':
        d = oku(n.liste)
        print(sayim(d) + ', tarih:', d.get('tarih') or '?')
        s = sorunlar(d)
        for x in s:
            print('SORUN:', x)
        if s:
            return 1
        print('Denetim temiz.')
    elif n.komut == 'karsilastir':
        e, y = oku(n.eski), oku(n.yeni)
        yeni, giden, degisen = fark(e, y)
        print('Eski: %s\nYeni: %s' % (sayim(e), sayim(y)))
        for baslik, l in (('Yeni gelen', yeni), ('Listeden çıkan', giden), ('Bilgisi değişen', degisen)):
            print('\n%s: %d' % (baslik, len(l)))
            for x in l[:n.ornek]:
                if len(x) == 3:
                    print('  %s  %s: %s' % (x[0], x[2]['ad'], '; '.join('%s %s -> %s' % (z, x[1][z], x[2][z])
                                                                        for z in x[2] if x[1][z] != x[2][z])))
                else:
                    print('  %s  %s (%s / %s)' % (x[0], x[1]['ad'], x[1]['il'], x[1]['ilçe']))
        if len(giden) > max(50, len(e['okullar']) * 0.03):
            print('\nSORUN: okulların %3\'ten fazlası listeden çıkmış; çekim eksik olabilir, eski listeyi değiştirmeyin.')
            return 1
    else:
        yaz(n.cikti, aktar(oku(n.liste), n.bicim, n.tablo), newline='')
        print('yazıldı ->', n.cikti)
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Hata as e:
        sys.exit('HATA: %s' % e)
