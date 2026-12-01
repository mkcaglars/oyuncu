# Kelime Çarkı 🎡

Sınıfta gruplar halinde oynanan kelime bulma oyunu.

- **Ana bilgisayar** (öğretmen / projeksiyon): oyunu gösterir ve yönetir. Kelime sadece burada görünür.
- **Grup bilgisayarları**: sadece çarkı çevirmek ve harf seçmek için kullanılır.

## Kurulum

Ana bilgisayarda [Node.js](https://nodejs.org) (18 veya üstü) kurulu olmalı. Başka bir şey gerekmez.

```bash
node server.js
```

1. Ana bilgisayarda tarayıcıda **http://localhost:3000** adresini açın (projeksiyona yansıtın).
2. Ekranda yazan adresi (ör. `http://192.168.1.20:3000`) grup bilgisayarlarında açın.
   Tüm bilgisayarlar aynı ağda (aynı Wi‑Fi / okul ağı) olmalı.
3. Her grup bilgisayarında grubunu seçer.
4. Öğretmen grupları ve kelimeleri girip **Oyunu Başlat**'a basar.

> Windows güvenlik duvarı ilk çalıştırmada izin isterse "İzin ver" deyin, yoksa grup bilgisayarları bağlanamaz.

## Kurallar

1. Sırası gelen grup kendi bilgisayarından **çarkı çevirir**.
2. Çark **puana** gelirse grup bir **harf seçer**:
   - Harf kelimede varsa: *puan × bulunan harf sayısı* kazanılır ve grup **tekrar çevirir**.
   - Harf yoksa (veya daha önce söylenmişse) sıra **sonraki gruba** geçer.
3. **PAS**: sıra sonraki gruba geçer.
4. **İFLAS**: grubun puanı sıfırlanır ve sıra geçer.
   (Kurulumda bu ayar kapatılırsa sadece o kelimede kazanılan puan silinir.)
5. Kelime tamamlanınca öğretmen **Sonraki Kelime**'ye basar. Kelimeler bitince sıralama gösterilir.

## Kelime listesi

Her satıra bir kelime veya söz öbeği yazılır. `|` işaretinden sonra ipucu eklenebilir:

```
FOTOSENTEZ | Bitkiler bunu yapar
ÜÇGENİN İÇ AÇILARI | Matematik
```

## Öğretmen kontrolleri

- **Grup adına çevir / harfe tıklama**: bir grubun bilgisayarı çalışmazsa öğretmen onun yerine oynayabilir.
- **Sırayı Geç**, **Kelimeyi Aç** (puansız), **±100** puan düzeltme, **Oyunu Bitir**, ses aç/kapat.
- Skor tablosundaki yeşil nokta, o grubun bilgisayarının bağlı olduğunu gösterir.

## Notlar

- Ana ekran sadece sunucunun çalıştığı bilgisayardan açılabilir; öğrenciler oyunu yönetemez veya kelimeyi göremez.
- Farklı port için: `PORT=8080 node server.js`
