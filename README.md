# Sınıf Oyunları

Bu depoda aynı sunucuda çalışan iki oyun var:

- **💣 Saatli Bomba** — öğrenciler kendi telefonundan QR okutarak girer (aşağıda).
- **🎡 Kelime Çarkı** — grup bilgisayarlarıyla oynanan kelime bulma oyunu.

Kurulum ikisi için de aynıdır (Render ya da `node server.js`, aşağıya bakın).

---

# Saatli Bomba 💣

Bomba rastgele bir öğrencinin telefonuna düşer. Doğru cevaplayan bombayı istediği arkadaşına atar,
yanlış cevaplayana yeni soru gelir. Fitilin ne zaman biteceği gizlidir — bomba kimin elinde patlarsa **−30 puan**!

1. Öğretmen projeksiyondaki bilgisayarda **`https://...onrender.com/bomba/ekran`** adresini açar.
2. Sınıf listesini yapıştırır (her satıra bir isim — liste bilgisayarda hatırlanır), soru kategorilerini seçer,
   **Kaydet ve öğrencileri al**'a basar.
3. Ekranda büyük bir **QR kod**, kısa adres ve 4 haneli **oda kodu** çıkar.
   - Telefonlar QR kodu okutur.
   - Bilgisayarlar ekrandaki adresi (`...onrender.com/bomba`) yazıp oda kodunu girer.
4. Öğrenci listeden **kendi adına** dokunur (bir isim iki kez seçilemez; yanlış seçilirse öğretmen
   ekrandaki isme tıklayıp serbest bırakır). Sayfa yenilense de öğrenci aynı isimle devam eder.
5. Öğretmen **Oyunu başlat**'a basar.

**Puanlar:** bomba sendeyken doğru cevap **+10** · bekleyenlerin bonus sorusu **+5** (yanlışta 5 sn bekleme) ·
bomba elinde patlarsa **−30**. Bombayı son atana geri atamazsın; 10 sn içinde seçmezsen rastgele birine gider.

**Öğretmen düğmeleri:** Duraklat / Devam · Soruyu gizle/göster (projeksiyonda) · Oyunu bitir · Ses.
Oyun sonunda kürsü ve tam sıralama gösterilir; **Aynı listeyle yeni oyun** ile tekrar oynanır.

**Sorular:** `public/bomba-sorular.js` içinde 15 yaş seviyesinde 113 hazır soru vardır
(Donanım, Yazılım, İnternet, Siber Güvenlik, Kodlama, Yapay Zekâ). Öğretmen ayar ekranında kendi sorularını da
`Soru | Doğru cevap | Yanlış | Yanlış | Yanlış` biçiminde ekleyebilir.

Okul ağında (`node server.js`) çalışırken `http://localhost:3000/bomba/ekran` açılır; QR kod otomatik olarak
bilgisayarın ağ adresini gösterir.

---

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
