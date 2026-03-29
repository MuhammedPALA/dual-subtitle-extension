# 🎬 Video Subtitle Extension (Dual Language)

Bu tarayıcı eklentisi, herhangi bir web sayfasındaki HTML5 videoları için otomatik olarak altyazı dosyalarını yakalar ve aynı anda iki farklı dilde (Dual Subtitle) altyazı gösterilmesine olanak tanır. Özellikle dil öğrenenler ve yabancı içerik tüketenler için tasarlanmıştır.

## ✨ Özellikler

- **Otomatik Altyazı Yakalama:** Ağ trafiğini izleyerek `.srt` ve `.vtt` dosyalarını otomatik olarak tespit eder.
- **Çift Dil Desteği:** Videonun altına aynı anda iki farklı dilde altyazı ekler (Örn: Üstte İngilizce, altta Türkçe).
- **Gelişmiş Dil Tespiti:** 
  - URL parametreleri ve dosya isimlerinden dil tahmini.
  - Dosya içeriğinden (Karakter ve kelime analizi) otomatik dil tespiti (20+ dil desteği).
- **Dinamik Enjeksiyon:** `MutationObserver` kullanarak YouTube, Netflix gibi dinamik yüklenen sitelerde bile videoları anında bulur.
- **Şık Arayüz:** Modern CSS ve kullanıcı dostu bir popup paneli ile kolay yönetim.
- **Manifest V3:** En güncel Chrome eklenti standartlarına uygun mimari.

## 🛠 Kullanılan Teknolojiler

- **Core:** JavaScript (Vanilla JS), HTML5, CSS3
- **APIs:** Chrome Extension API (Manifest V3)
  - `webRequest`: Altyazı dosyalarını yakalamak için.
  - `scripting`: Sayfaya altyazı renderer enjekte etmek için.
  - `storage.session`: Oturum bazlı veri yönetimi için.
- **Algoritmalar:** RegEx tabanlı parserlar ve basit seviye NLP (Doğal Dil İşleme) ile dil tespiti.

## 🚀 Kurulum

1. Bu depoyu (repo) bilgisayarınıza indirin.
2. Chrome'da `chrome://extensions/` adresine gidin.
3. Sağ üstteki **Geliştirici Modu**'nu açın.
4. **Paketlenmemiş öğe yükle** butonuna tıklayın ve bu klasörü seçin.
5. Herhangi bir video sitesine gidin, videoyu başlatın ve eklenti ikonuna tıklayarak dilleri seçin!

## 📖 Çalışma Mantığı

Eklenti arka planda (`background.js`) ağ trafiğini dinler. Bir altyazı dosyası indirildiğinde onu yakalar, içeriğini analiz ederek hangi dilde olduğunu anlar. `content.js` ise video oynatılırken geçerli zamana (`currentTime`) uygun altyazıları videonun üzerine şık bir şekilde render eder.

---
*Geliştiren: [Muhammed Pala]*
