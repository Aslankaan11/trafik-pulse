# Trafik Pulse · Codex aktarım ve kurulum dosyası

Bu belge, projeyi başka bir Codex oturumuna taşımak ve geliştirmeyi mevcut noktadan sürdürmek içindir. Uygulamayı sıfırdan kurma. Önce klasörü ve dosyaları incele, çalışan yapıyı koru ve eksikleri doğrula.

## Proje özeti

Trafik Pulse, koyu lacivert ve siyah arayüzlü Türkçe bir trafik kamerası tahmin oyunudur. Mevcut uygulama Node.js 22.13+ ve Express 5 kullanır. Arayüz ağırlıklı olarak düz HTML, CSS ve JavaScript ile yazılmıştır. Canlı video akışlarını HLS oynatıcıyla gösterir. Bazı resmî trafik kameraları yenilenen görüntü olarak izleme modunda çalışır. Oturum ve üye bilgileri yerel SQLite veritabanında tutulur.

Ana dosyalar `public/oyun.html`, `login.html`, `server.mjs`, `auth.mjs`, `providers.mjs`, `cities.json` ve `Trafik-Pulse-Baslat.cmd` dosyalarıdır. `Trafik-Pulse.html` tek HTML yedeği, `work/traffic-pulse/dist/index.html` ise arayüz kopyasıdır. Ana ürün davranışı önce `public/oyun.html` içinde geliştirilmelidir. Kopyalar değişiklik sonrası güncellenmelidir.

## Tasarım tanımı

- Arka plan siyah ve koyu lacivert tonlarında, arayüz panelleri derin lacivert ve çelik mavi çerçevelidir.
- Tipografi sade, yüksek kontrastlı ve okunaklıdır. Beyaz metin, soluk mavi ikincil metin ve kontrollü mavi vurgu kullanılır.
- Ana ekran önce marka ve kamera oynatıcısını, sonra şehir/kamera seçimini, AI araç sayacını, süre ve yön tercihlerini, tahmin kategorilerini ve sağ taraftan açılan kupon panelini gösterir.
- 15, 30 ve 60 saniye seçenekleri ile yön seçimi aynı görsel dilde küçük, dokunması rahat seçimler olmalıdır.
- Kamera kartında şehir, yol ve ışık bilgisi, yayın durumu ve kaynağa giden küçük bağlantı bulunur.
- Hareket ve parlama sınırlı kullanılmalı. Ana odak kamera ve tahmin seçimleridir.
- Telefon ekranında paneller tek sütuna inmeli, yatay taşma olmamalıdır.

## Şu anki kurulum bilgisi

Yerel başlatıcı `Trafik-Pulse-Baslat.cmd` dosyasıdır. Port 54145, giriş rotası `/giris`, oyun rotası `/oyun.html`, sağlık rotası `/healthz` olarak ayarlıdır. `localhost` bağlantıları yalnızca sunucunun çalıştığı aynı bilgisayarda açılır. Önceki yerel sunucu denemelerinde süreç bu çalışma ortamında başlatılamadı, bu yüzden kullanıcı bilgisayarında açıldığını doğrulamadık.

Projede `data/accounts.sqlite` dosyası bulunur ve yerel hesapları barındırır. Bu dosyayı depoya veya ZIP paketine koyma. Ücretsiz uygulama barındırma servislerinin çoğunda yerel disk kalıcı değildir. Yayın ortamında hesapların silinmesini önlemek için kalıcı disk ya da yönetilen veritabanına geçiş gerekir. Veritabanı çözülmeden herkese açık yayında gerçek kullanıcı hesabı vaadi verme.

## GitHub ve ücretsiz yayınlama durumu

Kullanıcının verdiği depo bağlantısı `https://github.com/Aslankaan11/trafik-pulse.git`. Depo şu an boş ve herkese açık. Codex’e bağlı GitHub hesabı `savasholey-bit`; bu hesapta depoya okuma izni var, yazma izni yok. Dosyaları göndermeden önce depo sahibi bağlı `savasholey-bit` hesabına yazma yetkisi vermeli ya da doğru GitHub hesabı Codex’e bağlanmalıdır. Kullanıcı hesabı ve kişisel profil verileri bulunduğundan depoyu mümkünse private yap.

Vercel hesabında bu proje için bağlı bir proje görünmedi. Uygulama Express sunucusu ve yerel SQLite kullandığından doğrudan statik site yayını yeterli değildir. Önce dağıtım hedefini ve kalıcı veritabanını netleştir. Bağlı veritabanı bilgilerini sohbete yazdırma. Gizli değerleri sağlayıcının Environment Variables alanında ayarla. Yayınlamadan önce kullanıcıya hangi verilerin dış sunucuya taşınacağını açıkla ve gerçek ödeme/kripto işlemlerini test arayüzünden ayrı tut.

## Başka Codex’e verilecek devam talimatı

```text
Bu klasör Trafik Pulse adlı mevcut web projesidir. Sıfırdan yeni bir uygulama oluşturma. Önce CODEX-AKTARIM.md ve README.md dosyalarını oku, sonra dosya ağacını ve git durumunu incele. Kullanıcı projeyi ücretsiz bir bağlantıda açmak ve kalıcı hesap sistemiyle kullanmak istiyor.

Önce sunucu giriş rotasını yerel olarak çalıştırıp sorunu teşhis et. Windows başlatıcı port 54145 kullanıyor. Kullanıcı şifresini isteme. Mevcut SQLite hesap verisini koru ve gizli veriyi GitHub’a yükleme.

Kullanıcı GitHub deposu olarak https://github.com/Aslankaan11/trafik-pulse.git verdi. Mevcut bağlı GitHub hesabı savasholey-bit, depoda yazma izni yok. Yazma yetkisi verilmeden push deneme. Yetki gelince önce deponun public/private durumunu gözden geçir, kaynak dosyalarını yükle ve test et.

Yayınlama için önce kalıcı veritabanı yaklaşımını çöz. Ücretsiz hostingte yerel SQLite’ın yeniden başlatmada silinebileceğini hesaba kat. Proje açıkça izin vermeden üretim verisi taşıma veya gerçek para hareketi başlatma. Hesap oluşturma, giriş, kamera sayfası, seçilen süre/yön, kupon paneli ve telefon düzenini doğrula. Tasarım dili siyah/lacivert, temiz ve tutarlı kalmalı. Mevcut işleyen özellikleri koru.

İş bittiğinde kısa Türkçe rapor ver. Ücretsiz URL yalnızca gerçekten yayınlandı ve dışarıdan açıldığı doğrulandıysa paylaş. Yerel localhost adresini herkese açık link gibi sunma.
```

## Yerel çalıştırma

Windows’ta `Trafik-Pulse-Baslat.cmd` dosyasını çalıştır. Açılan sunucu penceresi açık kalmalı. Sonra `http://127.0.0.1:54145/giris` adresini aç. Node.js 22.13 veya üstü gereklidir.

Komut satırından çalıştırmak için:

```powershell
cd outputs/Dunya-Kameralari
npm ci
npm start
```

## Paket içeriği

Bu klasörde tam kaynak kodu bulunur. Yanındaki `outputs/Dunya-Kameralari.zip` arşivi aynı dosyaları başka Codex’e aktarırken kullanılabilir. `data/accounts.sqlite`, `.env` ve diğer gizli değerler arşive dahil edilmemelidir.
