# Kelime Çarkı 🎡

Sınıfta gruplar halinde oynanan kelime bulma oyunu.

- **Ana bilgisayar** (öğretmen / projeksiyon): oyunu gösterir ve yönetir. Kelime sadece burada görünür.
- **Grup bilgisayarları**: sadece çarkı çevirmek ve harf seçmek için kullanılır.

## 1. Seçenek: İnternette (Render) — kurulum gerektirmez

1. Bu depoyu GitHub'da tutun (zaten orada).
2. [render.com](https://render.com)'da hesap açın → **New + → Blueprint** → bu depoyu seçin.
   Depodaki `render.yaml` her şeyi ayarlar. (Ya da **New + → Web Service**:
   Build Command boş / `true`, Start Command `node server.js`.)
3. Size `https://kelime-carki-xxxx.onrender.com` gibi bir adres verilir.

Derste:

- Öğretmen projeksiyondaki bilgisayarda **`https://...onrender.com/ekran`** adresini açar.
  Ekranda 4 haneli bir **oda kodu** çıkar.
- Gruplar kendi bilgisayarlarında **`https://...onrender.com`** adresini açıp oda kodunu girer
  (veya ekranda yazan `?oda=1234` ile biten adresi doğrudan açar) ve gruplarını seçer.
- Her öğretmen kendi odasını açtığı için aynı anda birden çok sınıf oynayabilir.

**Ücretsiz plan hakkında:** Render'ın ücretsiz sunucusu 15 dakika kullanılmazsa uyur.
İlk açılış 30–60 saniye sürebilir — dersten birkaç dakika önce `/ekran` sayfasını açın.
Sunucu yeniden başlarsa (uyku, güncelleme) açık oyun silinir ve yeni oda kodu verilir.
Ders sırasında bunun yaşanmasını istemezseniz ücretli "Starter" planı kullanın.

## 2. Seçenek: Okul ağında (kendi bilgisayarınızda)

Ana bilgisayarda [Node.js](https://nodejs.org) (18 veya üstü) kurulu olmalı. Başka bir şey gerekmez.

```bash
node server.js
```

1. Ana bilgisayarda **http://localhost:3000/ekran** adresini açın (projeksiyona yansıtın).
2. Ekranda yazan adresi (ör. `http://192.168.1.20:3000/?oda=1234`) grup bilgisayarlarında açın.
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

### Hazır kelime setleri

Kurulum ekranındaki **Hazır set** menüsünden tek tıkla seçilir:

- Genel (örnek) — 8 kelime
- Bilişim ve Donanım — 50 kelime
- Bilişim ve Donanım (Zor) — 50 kelime, ipuçları daha dolaylı

Yeni set eklemek için `public/kelime-setleri.js` dosyasına aynı biçimde bir blok ekleyin.

## Öğretmen kontrolleri

- **Grup adına çevir / harfe tıklama**: bir grubun bilgisayarı çalışmazsa öğretmen onun yerine oynayabilir.
- **Sırayı Geç**, **Kelimeyi Aç** (puansız), **±100** puan düzeltme, **Oyunu Bitir**, ses aç/kapat.
- Skor tablosundaki yeşil nokta, o grubun bilgisayarının bağlı olduğunu gösterir.

## Notlar

- Oyunu sadece odayı açan ana ekran yönetebilir (tarayıcıda gizli bir anahtar saklanır).
  Öğrenciler oda koduyla sadece kendi sıralarında çevirip harf seçebilir; kelimeyi göremezler.
- Ana ekran sayfası yenilense de aynı oda devam eder.
- Farklı port için: `PORT=8080 node server.js`
