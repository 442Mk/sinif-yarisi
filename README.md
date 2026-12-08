# Sınıf Yarışı

Derste kullanmak için canlı bilgi yarışması. Öğretmen soruları tahtaya yansıtır,
öğrenciler oyun koduyla (veya QR kodla) kendi telefonlarından katılıp cevap verir.

- Öğrenci sayfası: `/`
- Öğretmen sayfası: `/host` (yarışma hazırlama + oyunu yönetme)

## Özellikler

- Soru türleri: çoktan seçmeli (2–4 şık), doğru/yanlış, sayısal / kısa cevap (toleranslı)
- Her soruya görsel eklenebilir, süre soru başına ayarlanır
- Hıza göre puan (doğru cevap 500–1000 puan), soru arası sıralama, final tablosu
- Sonuçları Excel'de açılan CSV olarak indirme
- Yarışmalar öğretmenin tarayıcısında saklanır; JSON olarak dışa/içe aktarılır
- Bağlantısı kopan öğrenci aynı telefondan kaldığı yerden devam eder

## Bilgisayarda çalıştırma

Node.js 18+ gerekir.

    npm install
    npm start

Ardından `http://localhost:3000/host` adresini açın.

## İnternete yükleme (Render, ücretsiz)

1. Bu klasörü bir GitHub deposuna yükleyin.
2. render.com'da hesap açın → **New → Web Service** → depoyu seçin.
3. Build Command: `npm install` — Start Command: `npm start` — Instance Type: Free.
4. Verilen adresin (ör. `https://sinif-yarisi.onrender.com`) sonuna `/host` ekleyerek öğretmen sayfasını açın.

### Öğretmen sayfasına şifre koyma

Render'da servisin **Environment** bölümüne `HOST_PASSWORD` adlı bir değişken
ekleyip değer olarak şifrenizi yazın. Şifreyi bilmeyen oyun başlatamaz.
Değişken tanımlı değilse öğretmen sayfası şifresiz açılır.

Not: Ücretsiz planda sunucu bir süre kullanılmayınca uykuya geçer; ilk açılış
yaklaşık bir dakika sürebilir. Dersten birkaç dakika önce `/host` sayfasını açın.
Devam eden oyunlar sunucu belleğinde tutulur; sunucu yeniden başlarsa o oyun
kaybolur (kayıtlı yarışmalarınız etkilenmez).
