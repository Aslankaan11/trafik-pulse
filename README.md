# Canlı Dünya Kameraları

Mevcut Trafik Pulse web oyunu için Node.js 22+ / Express 5 ve JavaScript kamera modülü. Ülke → şehir → kamera seçimini yapar. Kamera listesi Windy, seçili YouTube yayıncıları ve isteğe bağlı Caltrans üzerinden gelir.

## Klasör yapısı

```text
Dunya-Kameralari/
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
├── server.mjs
├── providers.mjs
├── providers.test.mjs
├── cities.json
├── README.md
└── public/
    ├── index.html
    ├── camera-panel.js
    └── offline.svg
```

## Kurulum

ZIP'i aç. Terminalde `Dunya-Kameralari` klasörüne gir. Node.js 22 veya üstü ve npm kurulu olmalı.

```powershell
npm ci
Copy-Item .env.example .env
npm test
npm start
```

macOS/Linux için kopyalama komutu `cp .env.example .env`. Ardından tarayıcıda `http://localhost:3000` adresini aç. `file://` üzerinden açılan HTML API'ye bağlanamaz ve YouTube gerekli HTTP referer bilgisini alamayabilir. Anahtarlar boşken ülke ve şehir menüsü ile yedek ekran çalışır. Canlı kaynaklar için aşağıdaki ayarları girip sunucuyu yeniden başlat.

## API anahtarları ve şehir ekleme

### Windy Webcams v3

1. [Windy anahtar yöneticisinde](https://api.windy.com/keys) oturum aç.
2. Webcams API ürününü seç ve bir anahtar oluştur.
3. Anahtarı yerel `.env` dosyasındaki `WINDY_API_KEY` değerine yaz.
4. `/cams?country=TR&city=Istanbul` çağrısını tarayıcıda aç. Windy'nin v3 uç noktası ülke kodunu ve şehrin koordinatları çevresindeki yarıçapı filtreler. Sonuçlar seçili şehir çevresine aittir.
5. Yeni şehir eklemek için `cities.json` içine ISO ülke kodu, şehir adı, benzersiz şehir kimliği, koordinatlar, kilometre cinsinden yarıçap ve `youtube` dizisini ekle. Başlangıç kataloğu 9 ülke ve 15 şehir içerir. Ülkeler bu dosyadan türetilir.

Windy'nin `player.live` alanı varsa resmî iframe kullanılır. Diğer kameralar güncellenen kare olarak gösterilir. Kareler iki dakikada bir yeniden sorgulanır. Ücretsiz katmandaki imzalı görsel adresleri yaklaşık on dakikada sona erer. Görseli Windy kamera sayfasına bağla, ekrandaki Windy atfını koru ve dağıtımdan önce planın ile kamera sahibinin kullanım koşullarını kontrol et. [Windy v3 dokümantasyonu](https://api.windy.com/webcams/docs) · [Windy koşulları](https://api.windy.com/webcams/terms)

### YouTube Data API

1. [Google Cloud Console](https://console.cloud.google.com/) içinde proje oluştur veya mevcut projeyi seç.
2. **APIs & Services → Library** altında **YouTube Data API v3** için **Enable** seç.
3. **Credentials → Create credentials → API key** ile anahtar oluştur. API kısıtlamasında yalnızca **YouTube Data API v3** seç.
4. `.env` içine `YOUTUBE_API_KEY` değerini ekle.
5. Şehir kaydının `youtube` dizisine, resmî internet sitesi veya yayıncı hesabından kimliğini doğruladığın kanalı ekle. Her şehirde yalnızca o şehri kapsayan kaynakları kaydet. Örnek biçim aşağıda. `query` isteğe bağlı bir daraltmadır.

```json
"youtube": [
  { "channelId": "YAYINCININ_DOGRULANMIS_KANAL_KIMLIGI", "query": "traffic camera" }
]
```

Sunucu yalnızca bu listeye eklenen kanalların o sırada canlı ve gömülebilir videolarını arar. Yayıncının gömme izni sonradan değişebilir. YouTube oynatıcısını, kaynak bağlantısını, reklamları ve markalamayı koru. Videoyu indirip yeniden dağıtma. Ticari uygulamada kaynak ve kullanım biçimini YouTube politikalarıyla karşılaştır, politika ve gizlilik metinlerini uygulamana ekle. [Anahtar alma](https://developers.google.com/youtube/data/guides/authentication) · [Oynatıcı kuralları](https://developers.google.com/youtube/terms/required-minimum-functionality) · [Geliştirici politikaları](https://developers.google.com/youtube/terms/developer-policies)

### İsteğe bağlı Caltrans

Kullanım koşullarını kontrol ettikten sonra `ENABLE_CALTRANS=true` ayarıyla Los Angeles için resmî katalogda listelenen iki HLS trafik kaynağını açabilirsin. Uygulama akışları doğrudan kaynak alan adından oynatır. Kaynak CORS erişimi vermiyorsa tarayıcı hata gösterebilir. Kaynakta aç bağlantısına Caltrans QuickMap eklenmiştir. Kaynakların erişilebilirliği ve satış demosunda kullanım hakkı ayrıca doğrulanmalıdır. [Caltrans QuickMap](https://quickmap.dot.ca.gov/) · [Caltrans D7 katalog verisi](https://cwwp2.dot.ca.gov/data/d7/cctv/cctvStatusD07.json)

## API sözleşmesi

| Uç nokta | Başarılı yanıt |
|---|---|
| GET /countries | `[{ "code": "TR", "name": "Türkiye" }]` |
| GET /cities?country=TR | `[{ "id": "Istanbul", "name": "İstanbul" }, ...]` |
| GET /cams?country=TR&city=Istanbul | `{ "cameras": [...], "sources": [...] }` |
| GET /healthz | `{ "ok": true }` |

Her kamera `id`, `title`, `city`, `country`, `type` (image/stream), `url`, `thumbnail`, `source`, `lastUpdated` alanlarını taşır. `playback`, `watchUrl` ve `offline` oynatıcıya yardımcı olur. `lastUpdated` sağlayıcı görüntü zamanı vermezse `null` döner. Kaynak durumu `ok`, `unconfigured`, `unavailable` veya `listed` olur. Eksik/geçersiz sorgu 400, katalogda bulunmayan seçim 404 döner. Bir sağlayıcı hata verirse diğer sağlayıcının sonuçları yine döner.

Windy sonuçları iki, YouTube sonuçları 15 dakika bellekte kalır. Eşzamanlı aynı istekler birleştirilir ve sağlayıcı hataları bir dakikalığına önbelleğe alınır. YouTube araması süreç başına Pasifik takvim günü için 80 çağrıda durur. Bu sayaç yeniden başlatmada sıfırlanır ve birden fazla sunucu arasında paylaşılmaz. Birden fazla örneğe çıkarsan ortak önbellek ve kalıcı kota sayacı ekle. [YouTube arama kotası](https://developers.google.com/youtube/data/getting-started)

## Oyun arayüzüne ekleme

Mevcut grafiklerindeki kapsayıcıya `data-country`, `data-city` ve `data-camera` özellikli üç `select` ekle. Oyun içi TV alanına `data-screen`, durum metnine `data-status`, kaynak bağlantısına `data-watch` ver. Windy atfını taşı. `public/index.html` tam çalışan örnek işaretlemeyi içerir.

```js
import { mountCameraPanel } from '/camera-panel.js';
const unmount = mountCameraPanel(document.querySelector('#world-cameras'));
// Oyun ekranını kapatırken unmount() çağır.
```

Paneli oyunla aynı origin'den servis et. Mevcut HTML oyunu için oyun dosyasını `public/trafik-pulse.html` adıyla koyup paneli oyun ekranına ekleyebilirsin. Görüntü için DOM ekranı yenilenir. WebGL doku yükleme için sağlayıcının CORS izni gerekir. YouTube ve Windy iframe'leri oyun sahnesi üzerine yerleştirilebilir. Sistem görüntü oynatır ve kamera seçer. Araç tespiti ve tur sonuçlandırma ayrı bir entegrasyondur.

## GitHub'a yükleme

1. GitHub'da **New repository** seç. Boş bir depo oluştur.
2. Proje klasöründe aşağıdaki komutları çalıştır. Uzak adresi kendi depo adresinle değiştir.
3. GitHub'da dosyaları kontrol et. `.env.example` görünmeli ve gerçek `.env` yerel makinede kalmalı.

```bash
git init -b main
git add .
git status --short
git commit -m "Canli dunya kameralari"
git remote add origin https://github.com/KULLANICI/DEPO.git
git push -u origin main
```

## Render'a yükleme

1. Render'da **New → Web Service** seç ve GitHub deponu bağla.
2. Runtime **Node**, dağıtım dalı **main**, Build Command `npm ci`, Start Command `npm start` olsun.
3. Health Check Path olarak `/healthz` ekle.
4. **Environment** bölümüne `WINDY_API_KEY`, `YOUTUBE_API_KEY` ve gerekiyorsa `ENABLE_CALTRANS` değerini ekle. Render'ın sağladığı `PORT` kullanılır.
5. Ücretsiz örnek türünü seçip dağıt. Açılış adresinde ülke ve şehir menülerini dene.

Render ücretsiz web hizmeti 15 dakika boşta kalınca uyuyabilir. Sürekli açık backend için uyumayan bir örnek kullan. Kamera oynatma, kaynak sağlayıcının yayın durumuna da bağlıdır. [Render web hizmetleri](https://render.com/docs/web-services) · [Ücretsiz plan sınırları](https://render.com/docs/free)

## Test kontrol listesi

- [ ] `npm test` başarıyla tamamlanıyor.
- [ ] `/healthz` başarılı ve `/countries` ülke listesi döndürüyor.
- [ ] `/cities?country=TR` İstanbul, Ankara ve İzmir'i gösteriyor.
- [ ] `/cams?country=TR&city=Istanbul` ve `city=İstanbul` aynı şehri buluyor.
- [ ] Doğru Windy anahtarıyla kameralar listeleniyor. Bir kare seçince görüntü, sağlayıcı zamanı ve kaynak bağlantısı görünüyor.
- [ ] Gömülebilir canlı yayını olan izinli YouTube kanalı sonuç veriyor ve iframe çalışıyor.
- [ ] Çevrimdışı veya başarısız görsel/HLS kaynağında yedek görsel açılıyor. YouTube veya Windy iframe içindeki sağlayıcı hatasında kaynak bağlantısı kullanılabiliyor.
- [ ] Şehir hızla değiştirilince eski sorgu yeni seçimi ezmiyor.
- [ ] Yanıt gövdeleri, tarayıcı kodu ve GitHub deposu gizli API anahtarlarını içermiyor.
- [ ] Yerel testten sonra Render URL'sinde aynı kontroller tamamlanıyor.


## Bu teslimde doğrulananlar

Sunucu HTTP testleri ve sağlayıcıların örnek API yanıtlarıyla yapılan testler geçti. Caltrans I-110 kameralarının HLS ana listeleri HTTP 200 ve tarayıcıya açık CORS başlığı döndürdü. Century Blvd kaynağından bir video segmenti de HTTP 200 ile indirildi. Tarayıcıda oynatma ve Windy / YouTube gerçek anahtarlarla doğrulama, test listesindeki ayrı adımlardır.
`/cams` kameraları tahmini gün ışığına göre sıralar; `daylight` alanı day/twilight/night veya null döner. Bu etiket güneş konumunu gösterir. Kamera açısı, gölge, hava ve görüntü kalitesi ayrıca değerlendirilmelidir.

## Trafik Pulse üyelik sistemi

Windows yerel önizleme için Trafik-Pulse-Baslat.cmd dosyasını çalıştır ve http://127.0.0.1:54145/giris adresini aç. Kullanıcı kaydı ve oturumlar varsayılan olarak data/accounts.sqlite dosyasında tutulur. Dosya Git ve ZIP dışında kalır. Sunucunun çalışma dizini değişecekse AUTH_DB_PATH ile kalıcı bir yol belirle. Node.js 22.13 veya üstü gerekir.

Dağıtımda HTTPS ile NODE_ENV=production kullan. Hesapların dağıtımdan sonra korunması için AUTH_DB_PATH değerini kalıcı disk üzerinde bir dosyaya ayarla. Geçici dosya sistemi olan ücretsiz sunucuya güvenerek gerçek üyelik açma. Oyun puanı ve geçmişi aynı tarayıcıda hesap başına saklanır; cihazlar arası eşitleme bu sürümde yoktur.
