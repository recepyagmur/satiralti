# Satıraltı

İngilizce sayfalardaki asıl yazıları Türkçeye çeviren ve çeviriyi orijinalin hemen altına yazan Chrome/Edge eklentisi. Paragraf, başlık ve listeleri çevirir; menü, buton, form ve kod bloklarına dokunmaz.

![Örnek bir sayfada orijinal yazılar ve altlarında Türkçe çevirileri](gorsel/sayfa.png)

- **Kendi API anahtarınla çalışır.** DeepSeek, Gemini, Groq, OpenRouter, Claude ve ChatGPT desteklenir. Biri hata verirse sıradakine geçer.
- **Okudukça çevirir.** Yalnızca ekrandaki ve hemen altındaki yazı istenir, yukarıdan aşağıya gelir.
- **Aynı yazıya iki kez ödetmez.** Çeviriler tarayıcıda saklanır.
- **Harcamayı sınırlar.** Ücretli servislerin günlük toplamı 0,50 $'a ulaşınca yalnızca ücretsizler kullanılır; sınır ayarlardan değişir.

## İçindekiler

[Kurulum](#kurulum) · [Kullanım](#kullanım) · [Nasıl çalışır](#nasıl-çalışır) · [Servisler](#servisler) · [Gizlilik](#gizlilik) · [Geliştirme](#geliştirme)

## Kurulum

1. Bu depoyu indir ve kalıcı bir klasöre koy. Klasörü sonradan taşırsan eklentiyi yeniden yüklemen gerekir, ayarların da sıfırlanır.
2. `chrome://extensions` (Edge'de `edge://extensions`) sayfasını aç ve **Geliştirici modu**nu aç.
3. **Paketlenmemiş öğe yükle** deyip içindeki `eklenti` klasörünü seç.
4. Araç çubuğundaki Satıraltı simgesi → **Ayarlar** → en az bir servisin API anahtarını gir → **Dene**.

Hangi servisle başlayacağını bilmiyorsan Gemini kart istemez, anahtarı ücretsizdir.

<img src="gorsel/ayarlar.png" width="620" alt="Ayarlar sayfasında sırayla dizilmiş çeviri servisleri">

**Güncellemek için** dosyaları aynı klasörün üstüne kopyala, `chrome://extensions` sayfasında Satıraltı'nın yenile simgesine bas. Anahtarların ve kayıtlı çevirilerin kalır.

## Kullanım

<img src="gorsel/pencere.png" width="310" align="right" alt="Eklentinin küçük penceresi: aç/kapat düğmesi, otomatik çeviri kutusu ve harcama">

- **Tek sayfa:** `Alt+T` çeviriyi açar ve kapatır. Kısayolu `chrome://extensions/shortcuts` sayfasından değiştirebilirsin.
- **Hep aynı site:** O sitedeyken simgeye tıkla ve **Bu sitede hep otomatik çevir**'i işaretle.
- **Harcama:** Bugünün ve bu ayın tahmini tutarı aynı pencerede yazar.

<br clear="right">

### Sağ tık menüsü

| Seçenek | Ne yapar |
|---|---|
| **Yeniden çevir** | Beğenmediğin yazıyı sıradaki başka bir modele baştan çevirtir. **Öncekine dön** eskisini geri getirir. |
| **Basitçe açıkla** | Paragrafın veya seçtiğin yazının ne demek istediğini sade Türkçeyle anlatır. |
| **Seçileni çevir** | Yalnızca seçtiğin yazıyı çevirir. Sayfanın çevirisi kapalıyken de çalışır. |
| **Terim ekle** | Seçtiğin sözcüğün hep nasıl çevrileceğini belirler. Yalnızca o terimi içeren yazılar yeniden çevrilir. |
| **Kelime defterine ekle** | Sözcüğü cümlesi ve o cümledeki anlamıyla saklar. |
| **Bu alanı çevirme** / **Bu alanı da çevir** | Yanlış seçilen veya atlanan bölümü o site için düzeltir. |

**Basitçe açıkla**

![Seçilen cümlenin sade Türkçe açıklaması sağ altta bir kutuda](gorsel/aciklama.png)

**Terim ekle**

![backup sözcüğünün karşılığını soran kutu](gorsel/terim.png)

### Kelime defteri

Eklenti simgesi → **Kelime defteri**. Bildiğin sözcük giderek daha seyrek sorulur: 1, 3, 7, 14, 30, 60 ve 120 gün sonra. Listeyi Excel veya Anki için CSV olarak indirebilirsin.

<img src="gorsel/defter.png" width="620" alt="Kelime defterinde bir tekrar kartı">

> Görüntüler örnek bir sayfadan alındı. İçlerindeki çeviriler, açıklama ve tutarlar da örnektir; bir servisin çeviri kalitesini göstermez.

## Nasıl çalışır

```mermaid
flowchart TD
    A[Sayfa açılır] --> B[Okunacak yazılar seçilir]
    B --> C[Ekrana yaklaşan yazı sıraya girer]
    C --> D{Daha önce çevrildi mi?}
    D -- Evet --> H[Çeviri orijinalin altına yazılır]
    D -- Hayır --> E[Bağlam ve terimlerle sıradaki servise gönderilir]
    E --> F{Yanıt eksiksiz mi?}
    F -- Evet --> G[Tarayıcıya kaydedilir]
    G --> H
    F -- "Hayır, hata veya limit" --> E
```

1. **Yazıyı seçme.** Sayfadaki her metin parçası etiketine, uzunluğuna, bağlantı oranına ve çevresine göre elenir. Menü, altbilgi, buton, form, çerez kutusu, kaynakça ve kod blokları atlanır; zaten Türkçe olan yazıya dokunulmaz. Bu aşamada yapay zekâ kullanılmaz, yani ücreti yoktur.
2. **Sıraya alma.** Ekrandaki yazı ve yaklaşık bir ekran altı çevrilir. Aynı anda en çok iki istek gider. Hızlı kaydırıp geçtiğin yerler istenmez, durduğun yer öne alınır.
3. **Biçimi koruma.** Kalın yazı, bağlantı ve satır içi kod numaralı etiketlere dönüşür, örneğin `<x1>--delete</x1>`. Model etiketleri cümlede doğru yere taşır, eklenti de asıl öğeleri yerlerine koyar. Etiketi eksik gelen yazı bir kez daha istenir. Modelin yanıtı sayfaya HTML olarak basılmaz.
4. **Bağlam ekleme.** Her isteğe sayfa başlıkları, bulunulan bölüm ve önceki iki yazı kısaltılarak eklenir. Bunlar çevrilmez; "it" gibi sözcüklerin neyi anlattığını ve hangi terimin kullanıldığını gösterir.
5. **Terimleri uygulama.** Ayarlardaki listede yalnız yazılan terim İngilizce kalır, `open source = açık kaynak` gibi yazılan hep o karşılıkla çevrilir.
6. **Gösterme.** Yanıt geldikçe parça parça ve yukarıdan aşağıya yazılır.
7. **Saklama.** Son 30.000 çeviri tarayıcının IndexedDB alanında durur. Aynı yazı başka sayfada çıksa da kayıttan gelir. Terim eklemek yalnızca o terimi içeren kayıtları yeniler.

## Servisler

Ayarlardaki sırayla denenir. Anahtarı boş olan atlanır; hata veren, limiti dolan veya yanıt vermeyen servis bir süre bekletilip sıradakine geçilir.

| Servis | Varsayılan model | Ücret | Not |
|---|---|---|---|
| [DeepSeek](https://platform.deepseek.com/api_keys) | `deepseek-flash` | Ücretli | Uzun bir sayfa yaklaşık 0,5-1 sent |
| [Gemini](https://aistudio.google.com/apikey) | `gemini-3.1-flash-lite` | Ücretsiz | Günde 500 istek. Dolunca `gemini-3.6-flash` (20) ve `gemini-3.5-flash-lite` (500) |
| [Groq](https://console.groq.com/keys) | `openai/gpt-oss-120b` | Ücretsiz | Dakikalık sınırı düşük, yedek olarak iyi |
| [OpenRouter](https://openrouter.ai/settings/keys) | `google/gemma-4-31b-it:free` | Ücretsiz | Günde 50 istek; hesaba toplam 10 $ yüklenmişse 1.000 |
| [Claude](https://platform.claude.com/keys/api-keys) | `claude-haiku-5-5` | Ücretli | Daha güçlüsü `claude-sonnet-5-6`, yaklaşık 20 kat pahalı |
| [ChatGPT](https://platform.openai.com/settings/organization/api-keys) | `gpt-6-luna` | Ücretli | Daha güçlüsü `gpt-6.2-sol`, yaklaşık 20 kat pahalı |

- Gemini'nin ücretsiz kalması için anahtarı faturalandırma bağlı olmayan bir projeden al.
- Claude ve ChatGPT kullanımı API hesabının bakiyesinden düşer. Claude anahtarını oluştururken kapsam (Scope) olarak tek bir workspace seç.
- Tutarlar yayımlanan fiyatlardan hesaplanan tahmindir. Limitler ve fiyatlar değişebilir, kesin rakam için servisin kendi sayfasına bak.

## Gizlilik

- API anahtarların, terimlerin, kelime defterin ve çeviriler yalnızca kendi tarayıcında durur. Eklentinin kendi sunucusu yoktur.
- Çevrilen yazı ve bağlamı seçtiğin servise gider. **Özel yazışma, banka ve hesap sayfalarında çeviriyi açma.** Ücretsiz servisler gönderilen yazıyı ürünlerini geliştirmek için kullanabilir.
- Eklenti yalnızca izin verdiğin sitelerde kendiliğinden çalışır. Diğerlerinde `Alt+T`'ye veya simgeye basman gerekir.
- **Ayarlar → Yedek**, anahtarlarını ve ayarlarını parolayla şifreleyip tek dosyaya indirir (PBKDF2 + AES-GCM). Başka bilgisayarda aynı parolayla yüklersin; parolayı unutursan dosya açılamaz.
- Çeviri hata yapabilir. Önemli komut, sayı ve koşullarda orijinaline bak.

## Geliştirme

Eklenti düz JavaScript'tir (Manifest V3); derleme adımı ve bağımlılığı yoktur. Denemeler için Node.js, Chrome ve `openssl` gerekir. Chrome başka yerdeyse yolunu `CHROME` ortam değişkeniyle ver.

```
node test/deneme.mjs                          uçtan uca deneme, sahte API ile (yaklaşık 75 saniye)
node test/goruntu.mjs                         bu sayfadaki ekran görüntülerini yeniden üretir
node test/canli.mjs <çıktı-klasörü> <url>     gerçek bir sitede neyin seçildiğini listeler, çeviri sahtedir
node test/make-icons.mjs                      simgeleri yeniden çizer
```

| Dosya | Görevi |
|---|---|
| `eklenti/content.js` | Neyin çevrileceğine karar verir, çeviriyi sayfaya yerleştirir |
| `eklenti/background.js` | Kısayol, sağ tık menüsü ve site izinleri |
| `eklenti/translate.js` | Servis sırası, yedek servise geçiş, harcama sınırı |
| `eklenti/providers.js` | Servisler, fiyatlar, çeviri talimatı |
| `eklenti/cache.js` | Kayıtlı çeviriler |
| `eklenti/terimler.js` | Terim listesi ve hangi yazıyı etkilediği |
| `eklenti/defter.js` | Kelime defteri ve tekrar aralıkları |
| `eklenti/yedek.js` | Parolalı ayar yedeği |
| `eklenti/settings.js` | Varsayılan ayarlar ve eski sürümlerden geçiş |

`paylas/Satiralti/KURULUM.txt`, eklentiyi zip olarak alanlar için kısa kurulum notudur.
