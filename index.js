import http from 'http';
import fs from 'fs';
import crypto from 'crypto';
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  delay,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  Browsers
} from '@whiskeysockets/baileys';

// --- HATA KALKANI ---
process.on('uncaughtException', (err) => {
  if (err?.message?.includes('Invalid buffer')) return;
  console.error('[Hata Yakalandı - Uncaught]:', err?.message || err);
});

process.on('unhandledRejection', (reason) => {
  if (reason?.message?.includes('Invalid buffer')) return;
  console.error('[Hata Yakalandı - Rejection]:', reason?.message || reason);
});

// --- AYARLAR ---
const TELEFON_NUMARANIZ = '905468429287';
const HEDEF_GRUP_ADI = "Güvenlik Bildirim Takip";
const KAYNAK_GRUPLAR = [
  "AYEDAŞ BÖLGE GÜVENLİK",
  "AYEDAŞ GM GÜVENLİK"
];
const AUTH_KLASORU = 'auth_session';
const GRUP_ONBELLEK = 'gruplar.json';

// Fotoğraflar açıklamadan önce gelirse ne kadar süre saklansın (10 dk)
const MEDYA_BEKLEME_MS = 10 * 60 * 1000;
// Bir kişiden en fazla kaç bekleyen medya saklansın
const MAX_MEDYA = 30;
// Son mesajdan sonra bildirimi göndermeden önce ne kadar beklensin (15 sn)
const PAKET_BEKLEME_MS = 15000;

// --- 1. Port Dinleyici + Kendi Kendini Uyandırma ---
const PORT = process.env.PORT || 3000;
let sonBaglantiDurumu = 'baslatiliyor';

// QR sayfası: sadece QR=1 ile çalışırken, tahmin edilemez bir adreste açılır
let sonQr = null;
const QR_YOLU = '/qr-' + crypto.randomBytes(3).toString('hex');

http.createServer(async (req, res) => {
  if (process.env.QR === '1' && req.url === QR_YOLU) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (sonBaglantiDurumu === 'bagli') {
      return res.end('<h1 style="font-family:sans-serif;color:green">✅ Bağlandı! Konsola dönüp Ctrl + C yapabilirsiniz.</h1>');
    }
    if (!sonQr) {
      return res.end('<meta http-equiv="refresh" content="3"><p style="font-family:sans-serif">QR bekleniyor...</p>');
    }
    try {
      const QRCode = (await import('qrcode')).default;
      const resim = await QRCode.toDataURL(sonQr, { width: 400, margin: 2 });
      return res.end(`<meta http-equiv="refresh" content="5">
<div style="font-family:sans-serif;text-align:center;padding:20px">
<h2>WhatsApp &gt; Bağlı cihazlar &gt; Cihaz bağla</h2>
<img src="${resim}" alt="QR"><p>Sayfa 5 saniyede bir kendini yeniler.</p></div>`);
    } catch (e) {
      return res.end('QR oluşturulamadı. Sunucuda "npm install qrcode" çalıştırın.');
    }
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(`Guvenlik Botu Aktif. WhatsApp durumu: ${sonBaglantiDurumu}`);
}).listen(PORT, () => {
  console.log(`Web portu dinleniyor: ${PORT}`);
  if (process.env.QR === '1') {
    console.log('\n========================================');
    console.log('QR SAYFASI: http://SUNUCU_IP:' + PORT + QR_YOLU);
    console.log('========================================\n');
  }
});

// Render bu değişkeni otomatik verir (https://xxx.onrender.com).
// Kendi adresine 10 dakikada bir istek atarak 15 dk'lık uyku sayacını sıfırlar.
const DIS_URL = process.env.RENDER_EXTERNAL_URL;
if (DIS_URL) {
  setInterval(() => {
    fetch(DIS_URL).catch(() => {});
  }, 10 * 60 * 1000);
  console.log(`[BİLGİ] Uyanık tutma aktif: ${DIS_URL}`);
}

// --- 2. KAPSAMLI FİLTRE LİSTESİ ---
const TEMEL_KOKLER = [
  'arız', 'ariz', 'bozuk', 'bozul', 'çalışm', 'calism', 'açılmıy', 'acilmiy', 'kapanmıy', 'kapanmiy', 'tutmuy', 'tutmiy', 'devre dışı', 'devre disi', 'kesinti',
  'alınamıy', 'alinamiy', 'alınmamak', 'alinmamak', 'görüntü', 'goruntu', 'tutanak',

  'bariyer', 'turnike', 'asansör', 'asansor', 'klima', 'jeneratör', 'jenerator', 'lamba', 'aydınlatm', 'aydinlatm', 'projektör', 'projektor',
  'kamera', 'dvr', 'nvr', 'xray', 'x-ray', 'detektör', 'detektor', 'telsiz', 'plaka tanı', 'plaka tani', 'manyetik',
  'kart okuyuc', 'buton', 'moba', 'telefon', 'santral', 'kalorifer', 'ısıtma', 'isitma', 'kazan',

  'elektrik kesint', 'elektrik yok', 'elektrik gitti', 'elektrik arız', 'elektrik ariz',
  'sigorta', 'kaçak', 'kacak', 'su basm', 'boru patla', 'vana', 'iski',
  'tıkan', 'tikan',
  'taşma', 'tasma', 'taştı', 'tasti', 'taşıyor', 'tasiyor', 'su taş', 'su tas',
  'su ak', 'akıt', 'akit', 'akıntı', 'akinti',
  'damla', 'damlat',
  'sızıntı', 'sizinti', 'onarım', 'onarim',

  'kırık', 'kirik', 'kırıl', 'kiril', 'hasar', 'çarpma', 'carpma', 'çarpt', 'carpt', 'zorlanm', 'delinm', 'kesilm', 'tel çit', 'tel cit',
  'koptu', 'kopma', 'kopan', 'kopmuş',
  'devril', 'devrildi', 'devrilme',
  'sarktı', 'sarkma', 'sarkıyor',
  'yıkıl', 'yikil', 'yıkıldı',
  'yerinden çık', 'yerinden cik', 'tutacak', 'tutacag', 'cam tut',

  'yangın', 'yangin', 'duman', 'alarm çal', 'alarm cal', 'sabotaj'
];

// --- GİRİŞ/ÇIKIŞ KAYITLARI İÇİN GÜÇLÜ ARIZA KELİMELERİ ---
// Mesaj bir giriş/çıkış kaydıysa ("... giriş yaptı", "... çıkış yapmıştır"), sadece filtre
// kelimesi geçmesi yetmez; ayrıca aşağıdaki gerçek arıza ifadelerinden biri de geçmelidir.
// Böylece "Aydınlatma Müdürü giriş yaptı" ya da "ITM çalışması için giriş yaptı" iletilmez,
// ama "Araç giriş bariyeri bozuk" iletilir. (Türkçe karaktersiz yazılır; metin de sadeleştirilir.)
const GUCLU_ARIZA_KOKLERI = [
  'ariz', 'bozuk', 'bozul', 'calismiy', 'calismam', 'calismaz', 'acilmiy', 'acilmam',
  'kapanmiy', 'kapanmam', 'tutmuy', 'yanmiy', 'yanmam', 'okumuy', 'vermiy', 'kilitlen',
  'devre disi', 'kesinti', 'elektrik yok', 'elektrik gitti', 'alinamiy',
  'kirik', 'kiril', 'kirar', 'hasar', 'carp', 'kopt', 'kopmus', 'devril', 'sarkt', 'yikil',
  'yerinden cik', 'sizinti', 'su bas', 'tasma', 'tasti', 'tasiyor', 'tikan', 'akinti',
  'damla', 'patla', 'yangin', 'duman', 'alarm cal', 'sabotaj', 'kaza', 'kacak',
  'alinmamak', 'zorlanm', 'delinm', 'kesilm', 'akit', 'tutanak', 'onarim'
];
const TEMEL_KOK_KUMESI = new Set(TEMEL_KOKLER);

// Bir metnin giriş/çıkış kaydı olup olmadığı: "giriş yaptı", "çıkış yapmıştır", "giriş.",
// "giriş, Samandıra", satır sonunda "giriş", ya da "Yaya giriş / Araç çıkış" ile başlayan satırlar.
// "Giriş kapısı açılmıyor" ya da "G-2 giriş noktasında..." kayıt sayılmaz.
function girisCikisKaydiMi(sadeMetin) {
  return /(giris|cikis)\s*(yap|et)/.test(sadeMetin) ||
         /(giris|cikis)\s*[.,;!]/.test(sadeMetin) ||
         /(giris|cikis)\s*$/m.test(sadeMetin) ||
         /^\s*(yaya|arac)\s*(giris|cikis)/m.test(sadeMetin);
}

// --- Genel durum (yeniden bağlanmalarda korunur) ---
let globalSock = null;
let zamanlayicilar = [];
let yenidenBaglanmaZamanlayici = null;
let sonGrupCekimi = 0;
let iletilenBildirimSayisi = 0; // günlük rapor için

// --- KESİNTİ TAKİBİ ---
// Bot en son ne zaman sağlıklı bağlıydı? Kesintiden sonra kaçan mesajları
// telafi etmek ve gruba uyarı göndermek için diske kaydedilir.
const DURUM_DOSYASI = 'durum.json';
let durum = { sonCanli: 0, islenenIdler: [] };
try { durum = { ...durum, ...JSON.parse(fs.readFileSync(DURUM_DOSYASI, 'utf-8')) }; } catch {}
const islenenMesajlar = new Set(durum.islenenIdler || []);
let ardisikHata = 0;          // art arda başarısız bağlantı denemesi sayısı
const okunamayanUyarilar = new Set();
// Sessizlik alarmı: gruplardan en son ne zaman mesaj geldi?
let sonGelenZaman = Date.now();
let alinanMesajSayisi = 0;
let sessizlikAlarmiGonderildi = false;
let sessizlikReferans = Date.now(); // gece saatleri sayılmaz, sabah 08:00'de sıfırlanır
function mesajGeldiIsaretle() {
  sonGelenZaman = Date.now();
  sessizlikReferans = Date.now();
  alinanMesajSayisi++;
  sessizlikAlarmiGonderildi = false;
}

function durumuKaydet() {
  try {
    durum.islenenIdler = [...islenenMesajlar].slice(-3000);
    fs.writeFileSync(DURUM_DOSYASI, JSON.stringify(durum));
  } catch {}
}
function canliIsaretle() {
  durum.sonCanli = Date.now();
  durumuKaydet();
}
// WhatsApp zaman damgası sayı ya da Long nesnesi olabilir; her durumda milisaniyeye çevir
function zamanMs(ts) {
  if (!ts) return 0;
  const n = typeof ts === 'object' ? Number(ts.toString()) : Number(ts);
  return Number.isFinite(n) ? n * 1000 : 0;
}
function saatYaz(ms) {
  return new Date(ms).toLocaleString('tr-TR', {
    timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
  });
}

// --- FİLTRE YÖNETİMİ (WhatsApp komutlarıyla güncellenebilir) ---
const FILTRE_DOSYASI = 'filtreler.json';
const islenenKomutlar = new Set(); // aynı komut iki kez gelirse tekrar işlenmesin

function sadelestir(metin) {
  return metin.toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u')
    .replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c');
}

// --- ORTAK ŞABLON (GÜVENLİK OLAY / VUKUAT BİLDİRİMİ) ---
// Alan adları biraz farklı yazılsa da tanınır. Değer aynı satırda ya da bir alt satırda olabilir.
const SABLON_ALANLARI = [
  ['nokta',    /^(proje\s*\/?\s*nokta\s*adi|proje\s*adi|nokta\s*adi|olay\s*yeri)\b/],
  ['tarihSaat',/^tarih\s*\/\s*saat\b/],
  ['tarih',    /^(olay\s*)?tarihi?\b/],
  ['saat',     /^(olay\s*)?saati?\b/],
  ['tur',      /^(olay\s*turu|konu)\b/],
  ['personel', /^(bildirimi\s*yapan\s*personel|bildiren\s*personel|bildiren|guvenlik\s*gorevlisi)\b/],
  ['ozet',     /^(olayin\s*ozeti|olay\s*ozeti|ozet|aciklama)\b/]
];

function sablonuAyristir(metin) {
  if (!metin) return null;
  const alanlar = {};   // alan adı → satır dizisi
  const ek = [];        // alana ait olmayan serbest metin (özet yoksa özet olur)
  let aktif = null;
  let bulunan = 0;

  for (const hamSatir of metin.split('\n')) {
    // Emoji, yıldız ve baştaki işaretleri at
    const satir = hamSatir.replace(/[*_~]/g, '').replace(/^[^\p{L}\p{N}(]+/u, '').trim();
    if (!satir) {
      if (aktif === 'ozet') alanlar.ozet.push('');
      else if (ek.length) ek.push('');
      continue;
    }
    // Tamamı parantez içindeki yönerge satırlarını atla: "(Ne oldu, nerede...)"
    if (/^\(.*\)$/.test(satir)) continue;

    const sade = sadelestir(satir);
    const eslesen = SABLON_ALANLARI.find(([, re]) => re.test(sade));
    const ikiNokta = satir.indexOf(':');

    if (eslesen && (ikiNokta !== -1 || sade.length < 30)) {
      aktif = eslesen[0];
      bulunan++;
      const deger = ikiNokta !== -1 ? satir.slice(ikiNokta + 1).trim() : '';
      alanlar[aktif] = deger ? [deger] : [];
    } else if (aktif === 'ozet') {
      alanlar.ozet.push(satir);
    } else if (aktif && alanlar[aktif].length === 0) {
      // Değer bir alt satıra yazılmış: "Tarih / Saat" → "02.12.2026 05.20"
      alanlar[aktif].push(satir);
    } else if (aktif) {
      ek.push(satir);   // ilk alandan önceki başlık satırları atlanır
    }
  }

  // En az 3 alan tanındıysa şablon kabul et
  if (bulunan < 3) return null;

  const birlestir = (dizi) => (dizi || []).join('\n')
    .replace(/\(\s*örn[^)]*\)/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const sonuc = {};
  for (const [k, v] of Object.entries(alanlar)) sonuc[k] = birlestir(v);
  const ekMetin = birlestir(ek);
  if (ekMetin) sonuc.ozet = sonuc.ozet ? `${sonuc.ozet}\n\n${ekMetin}` : ekMetin;
  if (!sonuc.tarihSaat && (sonuc.tarih || sonuc.saat)) {
    sonuc.tarihSaat = [sonuc.tarih, sonuc.saat].filter(Boolean).join(' – ');
  }
  return sonuc;
}

let aktifKokler = (() => {
  try {
    const liste = JSON.parse(fs.readFileSync(FILTRE_DOSYASI, 'utf-8'));
    if (Array.isArray(liste) && liste.length) {
      console.log(`📂 Filtre listesi dosyadan yüklendi (${liste.length} kelime).`);
      return liste;
    }
  } catch {}
  return [...TEMEL_KOKLER];
})();

function filtreleriKaydet() {
  try {
    fs.writeFileSync(FILTRE_DOSYASI, JSON.stringify(aktifKokler, null, 2));
  } catch (e) {
    console.error('Filtre dosyası kaydedilemedi:', e?.message || e);
  }
}

// Komut metnini işler, gruba gönderilecek cevabı döndürür
function filtreKomutu(metin) {
  const bosluk = metin.indexOf(' ');
  const komut = sadelestir(bosluk === -1 ? metin : metin.slice(0, bosluk)).trim();
  const kelimeler = (bosluk === -1 ? '' : metin.slice(bosluk + 1))
    .split(',')
    .map(k => k.toLocaleLowerCase('tr-TR').trim())
    .filter(Boolean);

  if (komut === '!liste') {
    const gorunen = [...new Set(aktifKokler.map(sadelestir))].sort();
    return `📋 *Filtre listesi (${gorunen.length} kelime):*\n${gorunen.join(', ')}`;
  }

  if (komut === '!ekle') {
    if (!kelimeler.length) return '⚠️ Kullanım: !ekle kelime1, kelime2';
    const eklenen = [];
    for (const k of kelimeler) {
      // Hem Türkçe hem sadeleştirilmiş hali eklenir: "kapı" ve "kapi"
      for (const bicim of new Set([k, sadelestir(k)])) {
        if (!aktifKokler.includes(bicim)) { aktifKokler.push(bicim); eklenen.push(bicim); }
      }
    }
    filtreleriKaydet();
    return eklenen.length
      ? `✅ Eklendi: ${[...new Set(eklenen.map(sadelestir))].join(', ')}`
      : 'ℹ️ Bu kelimeler zaten listede.';
  }

  if (komut === '!sil') {
    if (!kelimeler.length) return '⚠️ Kullanım: !sil kelime1, kelime2';
    const silinecek = new Set(kelimeler.map(sadelestir));
    const once = aktifKokler.length;
    aktifKokler = aktifKokler.filter(k => !silinecek.has(sadelestir(k)));
    filtreleriKaydet();
    return once !== aktifKokler.length
      ? `🗑️ Silindi: ${[...silinecek].join(', ')}`
      : 'ℹ️ Bu kelimeler listede bulunamadı.';
  }

  if (komut === '!sifirla') {
    aktifKokler = [...TEMEL_KOKLER];
    filtreleriKaydet();
    return `♻️ Filtre listesi varsayılana döndü (${aktifKokler.length} kelime).`;
  }

  if (komut === '!yardim') {
    return '🤖 *Filtre komutları*\n' +
      '!liste → filtre kelimelerini gösterir\n' +
      '!ekle kelime1, kelime2 → kelime ekler\n' +
      '!sil kelime1, kelime2 → kelime siler\n' +
      '!sifirla → listeyi varsayılana döndürür';
  }

  return null;
}

const medyaKuyrugu = new Map();
const sonGelenMedyalar = new Map();

// Bellek temizliği: 2 dakikadan eski bekleyen medyaları her dakika sil
setInterval(() => {
  const simdi = Date.now();
  for (const [anahtar, liste] of sonGelenMedyalar) {
    const kalan = liste.filter(item => simdi - item.zaman < MEDYA_BEKLEME_MS);
    if (kalan.length === 0) sonGelenMedyalar.delete(anahtar);
    else sonGelenMedyalar.set(anahtar, kalan);
  }
}, 60000);

function zamanlayicilariTemizle() {
  zamanlayicilar.forEach(t => clearInterval(t));
  zamanlayicilar = [];
}

function yenidenBaglanmayiPlanla(ms = 5000) {
  if (yenidenBaglanmaZamanlayici) return; // Aynı anda iki baslat() çalışmasın
  yenidenBaglanmaZamanlayici = setTimeout(() => {
    yenidenBaglanmaZamanlayici = null;
    baslat();
  }, ms);
}

function zamanAsimi(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error('Zaman aşımı')), ms));
}

async function baslat() {
  try {
    await baslatIc();
  } catch (e) {
    console.error('Başlatma hatası, 15 sn sonra tekrar denenecek:', e?.message || e);
    yenidenBaglanmayiPlanla(15000);
  }
}

async function baslatIc() {
  zamanlayicilariTemizle();

  const { state, saveCreds } = await useMultiFileAuthState(AUTH_KLASORU);

  // Eski WhatsApp sürümüyle bağlanmak eşleştirme kodunun reddedilmesinin en sık nedenidir
  let version;
  try {
    ({ version } = await fetchLatestBaileysVersion());
    console.log(`[BİLGİ] WhatsApp Web sürümü: ${version.join('.')}`);
  } catch {
    console.log('[Uyarı] Güncel sürüm alınamadı, varsayılan kullanılacak.');
  }

  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: state,
    printQRInTerminal: false,
    browser: Browsers.ubuntu('Chrome'),
    defaultQueryTimeoutMs: 60000,
    connectTimeoutMs: 60000,
    keepAliveIntervalMs: 25000,
    syncFullHistory: false,
    markOnlineOnConnect: false // Telefonunuza bildirim gelmeye devam etsin
    // NOT: shouldIgnoreJid KULLANILMIYOR. Durum (status@broadcast) mesajlarını yok saymak,
    // kütüphanenin bu mesajları WhatsApp'a "reddedildi" (nack) olarak bildirmesine yol açıyor.
    // WhatsApp da bağlantıyı "Stream Errored (ack)" ile kesip aynı mesajı tekrar tekrar
    // göndermeye çalışıyor; bu sırada kuyruktaki grup mesajları bota hiç ulaşmıyordu.
    // Durum ve kanal mesajları artık normal alınıyor, aşağıdaki işleyici zaten
    // sadece dinlenen grupları işliyor.
  });

  globalSock = sock;
  sock.ev.on('creds.update', saveCreds);

  // DURUM (STORY) ONAYI: WhatsApp son dönemde durum paylaşımlarını "status" etiketli ayrı
  // bir düğümle göndermeye başladı. Kütüphanede bunu karşılayan bir işleyici yok, yani bu
  // düğümler hiç onaylanmıyor. WhatsApp onaylanmamış düğümler biriktiğinde yeni mesaj
  // göndermeyi bırakıyor ve bir süre sonra bağlantıyı "Stream Errored (ack)" ile kesiyordu.
  // Burada bu düğümleri sadece onaylıyoruz; içerikleriyle ilgilenmiyoruz.
  let durumOnaySayisi = 0;
  sock.ws?.on?.('CB:status', async (node) => {
    try {
      if (!node?.attrs?.id || !node?.attrs?.from) return;
      // WhatsApp Web'in onay biçimi: <ack id=".." to=".." class="status" type=".."/>
      const attrs = { id: node.attrs.id, to: node.attrs.from, class: node.tag };
      if (node.attrs.participant) attrs.participant = node.attrs.participant;
      if (node.attrs.recipient) attrs.recipient = node.attrs.recipient;
      if (node.attrs.type) attrs.type = node.attrs.type;
      await sock.sendNode({ tag: 'ack', attrs });
      durumOnaySayisi++;
      if (durumOnaySayisi <= 3 || durumOnaySayisi % 50 === 0) {
        console.log(`[Durum] Durum paylaşımı onaylandı (bu bağlantıda toplam ${durumOnaySayisi}).`);
      }
    } catch (e) {
      console.error('Durum onayı gönderilemedi:', e?.message || e);
    }
  });

  let kodIstendi = false;

  let hedefGrupJid = null;
  const dinlenenGruplar = new Map();

  // Önbellekten yükle: grup listesi alınamasa bile bot hemen çalışabilsin
  try {
    const onbellek = JSON.parse(fs.readFileSync(GRUP_ONBELLEK, 'utf-8'));
    if (onbellek.hedef) hedefGrupJid = onbellek.hedef;
    for (const [j, a] of Object.entries(onbellek.kaynaklar || {})) dinlenenGruplar.set(j, a);
    if (dinlenenGruplar.size) {
      console.log(`📂 Gruplar önbellekten yüklendi: ${[...dinlenenGruplar.values()].join(', ')}`);
    }
  } catch { /* önbellek yok, ilk çalıştırma */ }

  // WhatsApp grup listesi sorgusunu sık sorarsak "rate-overlimit" verir.
  // Bu yüzden en fazla 10 dakikada bir sorgulanır (zorla=true hariç).
  async function gruplariGuncelle(zorla = false) {
    if (!zorla && Date.now() - sonGrupCekimi < 10 * 60 * 1000) return false;
    sonGrupCekimi = Date.now();
    try {
      const groups = await sock.groupFetchAllParticipating();
      const yeniListe = new Map();
      let yeniHedef = null;

      for (const jid in groups) {
        const grupAdi = (groups[jid].subject || '').trim();

        if (grupAdi.toLowerCase() === HEDEF_GRUP_ADI.trim().toLowerCase()) {
          yeniHedef = jid;
        }

        const eslesenKaynak = KAYNAK_GRUPLAR.find(ad => ad.trim().toLowerCase() === grupAdi.toLowerCase());
        if (eslesenKaynak) yeniListe.set(jid, grupAdi);
      }

      // Sadece başarılı olursa eski listeyi değiştir (boş listeyle kalmasın)
      if (yeniHedef) hedefGrupJid = yeniHedef;
      if (yeniListe.size > 0) {
        dinlenenGruplar.clear();
        for (const [j, a] of yeniListe) dinlenenGruplar.set(j, a);
      }

      if (!hedefGrupJid) console.warn('⚠️ Hedef grup bulunamadı! Grup adını kontrol edin.');
      if (dinlenenGruplar.size === 0) console.warn('⚠️ Dinlenecek kaynak grup bulunamadı!');

      // Bulunanları diske yaz: yeniden başlatmada sorgu gerekmesin
      try {
        fs.writeFileSync(GRUP_ONBELLEK, JSON.stringify({
          hedef: hedefGrupJid,
          kaynaklar: Object.fromEntries(dinlenenGruplar)
        }, null, 2));
      } catch {}

      console.log(`📡 Dinlenen gruplar: ${[...dinlenenGruplar.values()].join(', ') || '(yok)'}`);
      return true;
    } catch (e) {
      console.error('Grup listesi güncellenirken hata:', e?.message || e);
      return false;
    }
  }

  // Grup adı değişirse ya da bot gruba eklenirse: 2 dk bekle, sonra (sınır dahilinde) tazele
  let grupOlayZamanlayici = null;
  const grupOlayi = () => {
    if (sock !== globalSock) return; // eski bağlantının olayı
    clearTimeout(grupOlayZamanlayici);
    grupOlayZamanlayici = setTimeout(() => gruplariGuncelle(), 2 * 60 * 1000);
  };
  sock.ev.on('groups.upsert', grupOlayi);
  sock.ev.on('groups.update', grupOlayi);

  sock.ev.on('connection.update', async (update) => {
    if (sock !== globalSock) return; // Eski soketten gelen olayları yok say

    const { connection, lastDisconnect, qr } = update;

    // QR=1 ile başlatıldıysa QR'ı web sayfası için sakla
    if (qr && process.env.QR === '1') {
      sonQr = qr;
      console.log(`[QR] Yeni QR hazır. Tarayıcıda açın: http://SUNUCU_IP:${PORT}${QR_YOLU}`);
    }

    // Sunucu eşleştirmeye hazır olduğunda "qr" gelir; kod tam bu anda istenmeli
    if (qr && process.env.QR !== '1' && !sock.authState.creds.registered && !kodIstendi) {
      kodIstendi = true;
      try {
        const kod = await sock.requestPairingCode(TELEFON_NUMARANIZ);
        const okunakli = kod?.match(/.{1,4}/g)?.join('-') || kod;
        console.log('\n========================================');
        console.log(`🔑 EŞLEŞTİRME KODUNUZ: ${okunakli}`);
        console.log('   (Yaklaşık 1 dakika geçerli. Loglarda daha yeni');
        console.log('    bir kod çıkarsa EN SON kodu girin.)');
        console.log('========================================\n');
      } catch (hata) {
        console.error('Eşleştirme kodu üretilirken hata oluştu:', hata?.message || hata);
      }
    }

    if (connection === 'open') {
      sonBaglantiDurumu = 'bagli';
      sonQr = null;
      ardisikHata = 0;
      console.log('✅ WhatsApp Bağlantısı Başarılı!');

      // Kesinti var mıydı? (son 24 saat içindeki kopukluklar telafi edilir)
      const oncekiCanli = durum.sonCanli;
      const simdiMs = Date.now();
      canliIsaretle();
      await delay(3000);

      if (oncekiCanli && simdiMs - oncekiCanli > 10 * 60 * 1000) {
        const dk = Math.round((simdiMs - oncekiCanli) / 60000);
        console.log(`[Kesinti] Bot yaklaşık ${dk} dakika bağlantısız kaldı.`);
        setTimeout(async () => {
          try {
            let hedef = hedefGrupJid;
            if (!hedef) { try { hedef = JSON.parse(fs.readFileSync(GRUP_ONBELLEK, 'utf-8')).hedef; } catch {} }
            if (!hedef || sock !== globalSock) return;
            await sock.sendMessage(hedef, {
              text: `⚠️ *Bot bağlantı kesintisi*\n` +
                    `🕐 ${saatYaz(oncekiCanli)} – ${saatYaz(simdiMs)} (yaklaşık ${dk} dk)\n` +
                    `Bu sürede WhatsApp'ın geç teslim ettiği mesajlar şimdi işleniyor. ` +
                    `Yine de kaynak grupları bu saat aralığı için kontrol etmeniz önerilir.`
            });
          } catch (e) {
            console.error('Kesinti uyarısı gönderilemedi:', e?.message || e);
          }
        }, 20000);
      }

      // Grup listesini çek; rate-overlimit olursa giderek uzayan aralıklarla tekrar dene
      (async () => {
        const beklemeler = [0, 2, 5, 15, 30]; // dakika
        for (const dk of beklemeler) {
          if (sock !== globalSock) return;
          if (dk) {
            console.log(`[Bilgi] Grup listesi ${dk} dakika sonra tekrar denenecek...`);
            await delay(dk * 60 * 1000);
          }
          if (await gruplariGuncelle(true)) return;
        }
        console.log('[Uyarı] Grup listesi alınamadı; 6 saatlik düzenli denemede tekrar denenecek.');
      })();

      // Grup listesini 6 saatte bir tazele
      zamanlayicilar.push(setInterval(() => gruplariGuncelle(true), 6 * 60 * 60 * 1000));

      // SAĞLIK KONTROLÜ: 5 dakikada bir WhatsApp'a hafif bir "ping" gönder.
      // Cevap gelmezse bağlantı zombi demektir, zorla yeniden bağlan.
      let basarisizSayac = 0;
      zamanlayicilar.push(setInterval(async () => {
        try {
          await Promise.race([
            sock.query({
              tag: 'iq',
              attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'w:p' },
              content: [{ tag: 'ping', attrs: {} }]
            }),
            zamanAsimi(30000)
          ]);
          basarisizSayac = 0;
          canliIsaretle();
        } catch (e) {
          basarisizSayac++;
          console.log(`[Sağlık] Kontrol başarısız (${basarisizSayac}/2): ${e?.message || e}`);
          if (basarisizSayac >= 2) {
            console.log('[Sağlık] Bağlantı yanıt vermiyor, yeniden başlatılıyor...');
            try { sock.end(new Error('Saglik kontrolu basarisiz')); } catch {}
            yenidenBaglanmayiPlanla(3000);
          }
        }
      }, 5 * 60 * 1000));
    }

    if (connection === 'close') {
      sonBaglantiDurumu = 'kopuk';
      zamanlayicilariTemizle();
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      console.log(`Bağlantı koptu (Kod: ${statusCode}).`);

      if (statusCode === DisconnectReason.loggedOut) {
        // Telefon tarafında cihaz çıkarılmış: eski oturumu sil, yeni kod iste
        console.log('❌ Oturum kapatılmış. Eski oturum silinip yeni eşleştirme kodu istenecek.');
        fs.rmSync(AUTH_KLASORU, { recursive: true, force: true });
        yenidenBaglanmayiPlanla(3000);
      } else if (statusCode === DisconnectReason.connectionReplaced) {
        // Aynı oturumla başka bir kopya çalışıyor (ör. deploy sırasında iki instance)
        console.log('⚠️ Başka bir yerde aynı oturum açıldı. 60 sn sonra tekrar denenecek.');
        yenidenBaglanmayiPlanla(60000);
      } else {
        // Art arda başarısız denemelerde bekleme süresi 5 sn'den 5 dk'ya kadar uzar
        ardisikHata++;
        const bekleme = Math.min(5000 * 2 ** Math.min(ardisikHata - 1, 6), 5 * 60 * 1000);
        if (ardisikHata > 1) console.log(`[Bilgi] ${ardisikHata}. başarısız deneme, ${Math.round(bekleme / 1000)} sn sonra tekrar denenecek.`);
        yenidenBaglanmayiPlanla(bekleme);
      }
    }
  });

  // Zamanlayıcı dolunca paket kuyruktan ALINIR. Gönderim sürerken aynı kişiden gelen yeni
  // mesajlar yeni bir paket açar; böylece gönderim bitince yeni mesajlar silinmez.
  function medyaPaketiniGonder(anahtar) {
    const paket = medyaKuyrugu.get(anahtar);
    if (!paket) return;
    medyaKuyrugu.delete(anahtar);
    clearTimeout(paket.timer);
    paket.ilerleme = 0; // başarıyla gönderilen adım sayısı (tekrar denemede atlanır)
    paketiGonder(paket, 1);
  }

  async function paketiGonder(paket, deneme) {
    const tekrarDene = (neden) => {
      if (deneme < 20) {
        setTimeout(() => paketiGonder(paket, deneme + 1), 15000);
      } else {
        console.error(`❌ Bildirim 5 dakika boyunca gönderilemedi (${neden}): [${paket.kaynakGrupAdi}] ${paket.gonderen}`);
      }
    };

    // Bağlantı yenilenmiş olabilir: her zaman en güncel soketi kullan
    const aktifSock = globalSock;
    if (sonBaglantiDurumu !== 'bagli' || !aktifSock) return tekrarDene('bağlantı yok');

    if (!hedefGrupJid) {
      try { hedefGrupJid = JSON.parse(fs.readFileSync(GRUP_ONBELLEK, 'utf-8')).hedef || null; } catch {}
    }
    if (!hedefGrupJid) {
      await gruplariGuncelle();
      if (!hedefGrupJid) return tekrarDene('hedef grup bulunamadı');
    }

    const { metin, gonderen, kaynakGrupAdi, medyalar } = paket;

    // Bildirim metni ilk denemede bir kez oluşturulur; tekrar denemelerde aynısı kullanılır
    if (!paket.bildirimMetni) {
      const simdi = new Date();
      const tarih = simdi.toLocaleDateString('tr-TR', {
        timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', year: 'numeric'
      });
      const saat = simdi.toLocaleTimeString('tr-TR', {
        timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit'
      });
      const sablon = sablonuAyristir(metin);
      if (sablon) {
        const satirlar = ['⚠️ *[GÜVENLİK AKSAKLIK BİLDİRİMİ]*', `📍 *Grup:* ${kaynakGrupAdi}`];
        if (sablon.nokta) satirlar.push(`📌 *Nokta:* ${sablon.nokta}`);
        satirlar.push(`📅 *Tarih / Saat:* ${sablon.tarihSaat || `${tarih} – ${saat}`}`);
        if (sablon.tur) satirlar.push(`📂 *Olay Türü:* ${sablon.tur}`);
        satirlar.push(`👮‍♂️ *Bildiren:* ${sablon.personel || gonderen}`);
        if (sablon.ozet) satirlar.push(`📝 *Özet:* ${sablon.ozet}`);
        paket.bildirimMetni = satirlar.join('\n');
      } else {
        paket.bildirimMetni = `⚠️ *[GÜVENLİK AKSAKLIK BİLDİRİMİ]*\n📅 *Tarih:* ${tarih}\n⏰ *Saat:* ${saat}\n📍 *Grup:* ${kaynakGrupAdi}\n👤 *Bildiren:* ${gonderen}\n💬 *Açıklama:* ${metin || '(Görsel Bildirim)'}`;
      }
    }
    const bildirimMetni = paket.bildirimMetni;

    // Gönderim adımları: (varsa) ayrı metin, ardından her medya.
    // Uzun açıklamalar fotoğraf altında kesilebilir; 900 karakteri aşarsa ayrı mesaj olarak gider.
    const ayriMetin = medyalar.length === 0 || bildirimMetni.length > 900;
    const adimlar = [];
    if (ayriMetin) adimlar.push({ text: bildirimMetni });
    medyalar.forEach((item, i) => {
      const aciklama = (!ayriMetin && i === 0) ? bildirimMetni : undefined;
      if (item.tip === 'resim') adimlar.push({ image: item.buffer, caption: aciklama });
      else if (item.tip === 'video') adimlar.push({ video: item.buffer, caption: aciklama, mimetype: item.mimetype || 'video/mp4' });
    });

    try {
      // Önceki denemede gönderilmiş adımları atla: aynı fotoğraf/metin iki kez gitmesin
      for (let i = paket.ilerleme; i < adimlar.length; i++) {
        await aktifSock.sendMessage(hedefGrupJid, adimlar[i]);
        paket.ilerleme = i + 1;
        await delay(800);
      }
      iletilenBildirimSayisi++;
      canliIsaretle();
      console.log(`✅ Bildirim iletildi: [${kaynakGrupAdi}] ${gonderen} (${medyalar.length} medya)${deneme > 1 ? ` (${deneme}. denemede)` : ''}`);
    } catch (sendErr) {
      console.error(`Bildirim gönderilemedi (deneme ${deneme}, ${paket.ilerleme}/${adimlar.length} adım gitti):`, sendErr?.message || sendErr);
      tekrarDene('gönderim hatası');
    }
  }

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    // FİLTRE KOMUTLARI: sadece sizin numaranızdan, hedef grupta, "!" ile başlayan son 2 dakikalık mesajlar
    for (const msg of messages) {
      try {
        if (!msg.message || !msg.key.fromMe) continue;
        if (!hedefGrupJid || msg.key.remoteJid !== hedefGrupJid) continue;
        const zaman = zamanMs(msg.messageTimestamp);
        if (!zaman || Date.now() - zaman > 30 * 60 * 1000) continue;

        let km = msg.message;
        if (km.ephemeralMessage?.message) km = km.ephemeralMessage.message;
        const kmetin = (km.conversation || km.extendedTextMessage?.text || '').trim();
        if (!kmetin.startsWith('!')) continue;
        if (islenenKomutlar.has(msg.key.id)) continue;
        islenenKomutlar.add(msg.key.id);
        if (islenenKomutlar.size > 500) islenenKomutlar.clear();

        const cevap = filtreKomutu(kmetin);
        if (cevap) {
          await sock.sendMessage(hedefGrupJid, { text: cevap });
          console.log(`[Filtre] Komut işlendi: ${kmetin}`);
        }
      } catch (e) {
        console.error('Filtre komutu işlenirken hata:', e?.message || e);
      }
    }

    for (const msg of messages) {
      try {
        // İZLEME: dinlenen gruptan gelen ama içeriği okunamayan (şifresi çözülemeyen) mesaj
        const gJid = msg.key?.remoteJid || '';
        if (!msg.key?.fromMe && dinlenenGruplar.has(gJid) && !msg.message) {
          const grupAdiO = dinlenenGruplar.get(gJid);
          const kisi = msg.pushName || (msg.key.participant || '').split('@')[0] || 'bilinmeyen kişi';
          const zamanO = zamanMs(msg.messageTimestamp) || Date.now();
          mesajGeldiIsaretle();
          console.log(`[Okunamadı] ${grupAdiO} | ${kisi} | tür=${type} | ${msg.messageStubParameters?.join(' ') || msg.messageStubType || ''}`);
          const okunamayanId = msg.key.id;
          // Kütüphane göndericiden mesajı tekrar ister; 2 dk içinde gelmezse uyar
          if (type === 'notify' && okunamayanId && !okunamayanUyarilar.has(okunamayanId)) {
            okunamayanUyarilar.add(okunamayanId);
            setTimeout(async () => {
              try {
                if (islenenMesajlar.has(okunamayanId) || !hedefGrupJid || !globalSock) return;
                await globalSock.sendMessage(hedefGrupJid, {
                  text: `⚠️ *Okunamayan mesaj*\n📍 ${grupAdiO}\n👤 ${kisi}\n🕐 ${saatYaz(zamanO)}\n` +
                        `Bot bu mesajın içeriğini okuyamadı. Arıza bildirimi olabilir, lütfen grubu kontrol edin.`
                });
              } catch (e) { console.error('Okunamayan mesaj uyarısı gönderilemedi:', e?.message || e); }
            }, 2 * 60 * 1000);
          }
          continue;
        }

        if (!msg.message || msg.key.fromMe) continue;

        // Normal mesajlar "notify" ile gelir. Kesinti sonrasında WhatsApp'ın geç teslim
        // ettiği mesajlar "append" olarak gelebilir: kesinti aralığındakileri de işle.
        // Geç teslim edilen mesajlar ("append"): son 12 saat içindeyse işlenir.
        // Tekrarlar aşağıdaki kimlik kontrolüyle engellenir.
        if (type !== 'notify') {
          const zaman = zamanMs(msg.messageTimestamp);
          if (!zaman || Date.now() - zaman > 12 * 60 * 60 * 1000) continue;
        }

        const remoteJid = msg.key.remoteJid || '';

        if (!remoteJid.endsWith('@g.us')) continue;
        if (hedefGrupJid && remoteJid === hedefGrupJid) continue;
        if (!dinlenenGruplar.has(remoteJid)) continue;

        // Aynı mesaj iki kez gelirse bir kez işle (sadece dinlenen grupların mesajları tutulur)
        const mesajId = msg.key.id;
        if (mesajId) {
          if (islenenMesajlar.has(mesajId)) continue;
          islenenMesajlar.add(mesajId);
          if (islenenMesajlar.size > 5000) {
            const fazla = [...islenenMesajlar].slice(0, 1000);
            fazla.forEach(x => islenenMesajlar.delete(x));
          }
        }

        // Gruptan mesaj geldi: türü ne olursa olsun say (sessizlik alarmı ve sabah raporu için)
        mesajGeldiIsaretle();

        let m = msg.message;
        if (m?.editedMessage?.message) m = m.editedMessage.message;
        if (m?.protocolMessage?.editedMessage) m = m.protocolMessage.editedMessage;

        let katman = 0;
        while (
          m && katman++ < 10 && (
            m.ephemeralMessage ||
            m.viewOnceMessage ||
            m.viewOnceMessageV2 ||
            m.documentWithCaptionMessage
          )
        ) {
          m = (m.ephemeralMessage || m.viewOnceMessage || m.viewOnceMessageV2 || m.documentWithCaptionMessage).message;
          if (m?.editedMessage?.message) m = m.editedMessage.message;
        }
        if (!m) continue;

        const resimVar = Boolean(m.imageMessage);
        const videoVar = Boolean(m.videoMessage);
        const medyaVar = resimVar || videoVar;

        const metin = m.conversation ||
                      m.extendedTextMessage?.text ||
                      m.imageMessage?.caption ||
                      m.videoMessage?.caption ||
                      m.documentMessage?.caption ||
                      '';

        const gonderenId = msg.key.participant || msg.key.remoteJid;
        const takipAnahtari = `${remoteJid}_${gonderenId}`;

        let indirilenBuffer = null;
        if (medyaVar) {
          try {
            // İndirme takılırsa bildirim beklemesin: 90 sn sınır
            indirilenBuffer = await Promise.race([
              downloadMediaMessage(
                { key: msg.key, message: m },
                'buffer',
                {},
                { reuploadRequest: sock.updateMediaMessage }
              ),
              zamanAsimi(90000)
            ]);
          } catch (e) {
            console.error('Medya indirme hatası:', e?.message || e);
          }

          if (indirilenBuffer) {
            const eskiHavuz = sonGelenMedyalar.get(takipAnahtari) || [];
            eskiHavuz.push({
              tip: resimVar ? 'resim' : 'video',
              buffer: indirilenBuffer,
              mimetype: m.videoMessage?.mimetype,
              zaman: Date.now()
            });
            const guncelHavuz = eskiHavuz
              .filter(item => Date.now() - item.zaman < MEDYA_BEKLEME_MS)
              .slice(-MAX_MEDYA);
            sonGelenMedyalar.set(takipAnahtari, guncelHavuz);
          }
        }

        if (!metin && !medyaVar) continue;

        // Şablonlu mesajlarda tüm alanlar taranır; şablondaki "(Örn: ...)" örnekleri önceden temizlenir
        const sablon = sablonuAyristir(metin);
        const aranacakMetin = sablon ? Object.values(sablon).join('\n') : metin;
        const orijinalMetin = aranacakMetin.toLocaleLowerCase('tr-TR');
        const sadelestirilmisMetin = orijinalMetin
          .replace(/ı/g, 'i')
          .replace(/ğ/g, 'g')
          .replace(/ü/g, 'u')
          .replace(/ş/g, 's')
          .replace(/ö/g, 'o')
          .replace(/ç/g, 'c');

        // Not: Eski "kapı giriş-çıkış" istisnası kaldırıldı; "Araç giriş bariyeri bozuk" gibi
        // gerçek arıza mesajlarını da eliyordu. Gereksiz eşleşmeler !sil komutuyla ayarlanabilir.

        let kelimeEslesti = aktifKokler.some(kok =>
          orijinalMetin.includes(kok) || sadelestirilmisMetin.includes(kok)
        );
        let elemeNedeni = '';
        // Giriş/çıkış kaydıysa gerçek bir arıza ifadesi de aranır.
        // Şablonlu olay bildirimleri bu kurala tabi değildir. WhatsApp'tan !ekle ile eklenen
        // kelimeler de güçlü sayılır.
        const gucluEslesti =
          GUCLU_ARIZA_KOKLERI.some(kok => sadelestirilmisMetin.includes(kok)) ||
          aktifKokler.some(kok => !TEMEL_KOK_KUMESI.has(kok) &&
            (orijinalMetin.includes(kok) || sadelestirilmisMetin.includes(kok)));
        if (kelimeEslesti && !sablon && girisCikisKaydiMi(sadelestirilmisMetin) && !gucluEslesti) {
          kelimeEslesti = false;
          elemeNedeni = ' (giriş/çıkış kaydı)';
        }

        const kuyruktakiPaket = medyaKuyrugu.get(takipAnahtari);

        // İZLEME: dinlenen gruplardan gelen her mesaj kısaca loglanır
        console.log(`[Gelen] ${dinlenenGruplar.get(remoteJid)} | ${msg.pushName || '-'} | ${medyaVar ? 'medya' : 'metin'}${sablon ? ' | şablon' : ''} | ${kelimeEslesti ? 'EŞLEŞTİ' : 'eşleşmedi' + elemeNedeni} | ${metin.replace(/\s+/g, ' ').slice(0, 60)}`);

        if (kelimeEslesti || kuyruktakiPaket) {
          const gonderen = msg.pushName || 'Görevli';
          const kaynakGrupAdi = dinlenenGruplar.get(remoteJid) || 'Bölge Grubu';

          const gecmisMedyalar = sonGelenMedyalar.get(takipAnahtari) || [];

          if (!kuyruktakiPaket) {
            const gonderilecekMedyalar = [...gecmisMedyalar];
            if (indirilenBuffer && !gonderilecekMedyalar.some(x => x.buffer === indirilenBuffer)) {
              gonderilecekMedyalar.push({
                tip: resimVar ? 'resim' : 'video',
                buffer: indirilenBuffer,
                mimetype: m.videoMessage?.mimetype
              });
            }
            sonGelenMedyalar.delete(takipAnahtari);

            medyaKuyrugu.set(takipAnahtari, {
              metin,
              gonderen,
              kaynakGrupAdi,
              medyalar: gonderilecekMedyalar,
              timer: setTimeout(() => medyaPaketiniGonder(takipAnahtari), PAKET_BEKLEME_MS)
            });
          } else {
            clearTimeout(kuyruktakiPaket.timer);
            // Peş peşe gelen metinleri kaybetme, alt alta ekle
            if (metin && !kuyruktakiPaket.metin.includes(metin)) {
              kuyruktakiPaket.metin = kuyruktakiPaket.metin
                ? `${kuyruktakiPaket.metin}\n${metin}`
                : metin;
            }
            if (indirilenBuffer) {
              kuyruktakiPaket.medyalar.push({
                tip: resimVar ? 'resim' : 'video',
                buffer: indirilenBuffer,
                mimetype: m.videoMessage?.mimetype
              });
            }
            kuyruktakiPaket.timer = setTimeout(() => medyaPaketiniGonder(takipAnahtari), PAKET_BEKLEME_MS);
          }
        }
      } catch (e) {
        // Tek bir bozuk mesaj tüm döngüyü durdurmasın
        console.error('Mesaj işlenirken hata:', e?.message || e);
      }
    }
  });
}

// --- SESSİZLİK ALARMI ---
// Gündüz (08:00-22:00) 2 saat boyunca gruplardan hiç mesaj gelmezse hedef gruba uyarı gönderir.
const SESSIZLIK_SINIRI_MS = 2 * 60 * 60 * 1000;
setInterval(async () => {
  try {
    const saat = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', hour12: false }));
    if (saat < 8 || saat >= 22) {
      // Gece sessizliği normaldir: sayaç sabah 08:00'den itibaren işlemeye başlar
      sessizlikReferans = Date.now();
      return;
    }
    if (sessizlikAlarmiGonderildi) return;
    if (Date.now() - sessizlikReferans < SESSIZLIK_SINIRI_MS) return;
    if (sonBaglantiDurumu !== 'bagli' || !globalSock) return;
    let hedef = null;
    try { hedef = JSON.parse(fs.readFileSync(GRUP_ONBELLEK, 'utf-8')).hedef; } catch {}
    if (!hedef) return;

    const dk = Math.round((Date.now() - sonGelenZaman) / 60000);
    await globalSock.sendMessage(hedef, {
      text: `⚠️ *Bot mesaj almıyor*\n` +
            `Son ${dk} dakikadır kaynak gruplardan hiç mesaj gelmedi (son mesaj: ${saatYaz(sonGelenZaman)}).\n` +
            `Bu süre içinde yazılan arıza bildirimleri iletilmemiş olabilir. Botun yeniden eşleştirilmesi gerekebilir.`
    });
    sessizlikAlarmiGonderildi = true;
    console.log(`[Alarm] ${dk} dakikadır mesaj gelmiyor, uyarı gönderildi.`);
  } catch (e) {
    console.error('Sessizlik alarmı gönderilemedi:', e?.message || e);
  }
}, 5 * 60 * 1000);

// --- GÜNLÜK "BOT AKTİF" MESAJI (her sabah 08:00, İstanbul saati) ---
const GUNLUK_SAAT = '08:00';
const GUNLUK_DOSYA = 'son-gunluk-mesaj.txt';

setInterval(async () => {
  try {
    const simdi = new Date();
    const saat = simdi.toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' });
    const bugun = simdi.toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul' });
    if (saat < GUNLUK_SAAT) return;

    let sonGun = '';
    try { sonGun = fs.readFileSync(GUNLUK_DOSYA, 'utf-8').trim(); } catch {}
    if (sonGun === bugun) return; // bugün zaten gönderildi

    if (sonBaglantiDurumu !== 'bagli' || !globalSock) return;
    let hedef = null;
    try { hedef = JSON.parse(fs.readFileSync(GRUP_ONBELLEK, 'utf-8')).hedef; } catch {}
    if (!hedef) return;

    await globalSock.sendMessage(hedef, {
      text: `✅ *Güvenlik botu aktif*\n📅 ${bugun}\n` +
            `📥 Gruplardan alınan mesaj: ${alinanMesajSayisi}\n` +
            `📨 İletilen bildirim: ${iletilenBildirimSayisi}\n` +
            `_(Sayılar son rapordan bu yana)_`
    });
    alinanMesajSayisi = 0;
    fs.writeFileSync(GUNLUK_DOSYA, bugun);
    iletilenBildirimSayisi = 0;
    console.log('[Günlük] Bot aktif mesajı gönderildi.');
  } catch (e) {
    console.error('Günlük mesaj gönderilemedi:', e?.message || e);
  }
}, 60 * 1000);

baslat();
