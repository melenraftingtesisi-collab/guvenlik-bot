import http from 'http';
import fs from 'fs';
import makeWASocket, { useMultiFileAuthState, DisconnectReason, delay, downloadMediaMessage } from '@whiskeysockets/baileys';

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

// --- 1. Port Dinleyici + Kendi Kendini Uyandırma ---
const PORT = process.env.PORT || 3000;
let sonBaglantiDurumu = 'baslatiliyor';

http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(`Guvenlik Botu Aktif. WhatsApp durumu: ${sonBaglantiDurumu}`);
}).listen(PORT, () => {
  console.log(`Web portu dinleniyor: ${PORT}`);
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

// --- Genel durum (yeniden bağlanmalarda korunur) ---
let globalSock = null;
let zamanlayicilar = [];
let yenidenBaglanmaZamanlayici = null;

const medyaKuyrugu = new Map();
const sonGelenMedyalar = new Map();

// Bellek temizliği: 2 dakikadan eski bekleyen medyaları her dakika sil
setInterval(() => {
  const simdi = Date.now();
  for (const [anahtar, liste] of sonGelenMedyalar) {
    const kalan = liste.filter(item => simdi - item.zaman < 120000);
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
  zamanlayicilariTemizle();

  const { state, saveCreds } = await useMultiFileAuthState(AUTH_KLASORU);

  const sock = makeWASocket({
    auth: state,
    printQRInTerminal: false,
    browser: ['Ubuntu', 'Chrome', '20.0.04'],
    defaultQueryTimeoutMs: 60000,
    connectTimeoutMs: 60000,
    keepAliveIntervalMs: 25000,
    syncFullHistory: false,
    markOnlineOnConnect: false, // Telefonunuza bildirim gelmeye devam etsin
    shouldIgnoreJid: (jid) => jid.includes('broadcast') || jid.includes('newsletter')
  });

  globalSock = sock;
  sock.ev.on('creds.update', saveCreds);

  if (!sock.authState.creds.registered) {
    console.log(`[BİLGİ] Oturum yok, ${TELEFON_NUMARANIZ} için eşleştirme kodu isteniyor...`);
    setTimeout(async () => {
      try {
        const kod = await sock.requestPairingCode(TELEFON_NUMARANIZ);
        console.log('\n========================================');
        console.log(`🔑 EŞLEŞTİRME KODUNUZ: ${kod}`);
        console.log('========================================\n');
      } catch (hata) {
        console.error('Eşleştirme kodu üretilirken hata oluştu:', hata);
      }
    }, 5000);
  }

  let hedefGrupJid = null;
  const dinlenenGruplar = new Map();

  // hataFirlat=true ise hata dışarı atılır (sağlık kontrolü için)
  async function gruplariGuncelle(hataFirlat = false) {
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
    } catch (e) {
      console.error('Grup listesi güncellenirken hata:', e?.message || e);
      if (hataFirlat) throw e;
    }
  }

  // Grup adı değişirse ya da bot gruba eklenirse listeyi tazele
  sock.ev.on('groups.upsert', () => gruplariGuncelle());
  sock.ev.on('groups.update', () => gruplariGuncelle());

  sock.ev.on('connection.update', async (update) => {
    if (sock !== globalSock) return; // Eski soketten gelen olayları yok say

    const { connection, lastDisconnect } = update;

    if (connection === 'open') {
      sonBaglantiDurumu = 'bagli';
      console.log('✅ WhatsApp Bağlantısı Başarılı!');
      await delay(3000);

      // İlk grup çekimi başarısız olursa 3 kez dene
      for (let deneme = 1; deneme <= 3; deneme++) {
        try {
          await gruplariGuncelle(true);
          break;
        } catch {
          console.log(`[Uyarı] Grup listesi alınamadı, tekrar deneniyor (${deneme}/3)...`);
          await delay(10000);
        }
      }
      console.log(`📡 Dinlenen gruplar: ${[...dinlenenGruplar.values()].join(', ') || '(yok)'}`);

      // SAĞLIK KONTROLÜ: 5 dakikada bir WhatsApp'a gerçek bir sorgu at.
      // Cevap gelmezse bağlantı zombi demektir, zorla yeniden bağlan.
      let basarisizSayac = 0;
      zamanlayicilar.push(setInterval(async () => {
        try {
          await Promise.race([gruplariGuncelle(true), zamanAsimi(30000)]);
          basarisizSayac = 0;
        } catch {
          basarisizSayac++;
          console.log(`[Sağlık] Kontrol başarısız (${basarisizSayac}/2)`);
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
        yenidenBaglanmayiPlanla(5000);
      }
    }
  });

  async function medyaPaketiniGonder(anahtar) {
    const paket = medyaKuyrugu.get(anahtar);
    if (!paket) return;

    if (!hedefGrupJid) {
      await gruplariGuncelle();
      if (!hedefGrupJid) {
        console.error('❌ Hedef grup bulunamadığı için bildirim gönderilemedi.');
        medyaKuyrugu.delete(anahtar);
        return;
      }
    }
    medyaKuyrugu.delete(anahtar);

    const { metin, gonderen, kaynakGrupAdi, medyalar } = paket;

    const simdi = new Date();
    const tarih = simdi.toLocaleDateString('tr-TR', {
      timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', year: 'numeric'
    });
    const saat = simdi.toLocaleTimeString('tr-TR', {
      timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit'
    });

    const bildirimMetni = `⚠️ *[GÜVENLİK AKSAKLIK BİLDİRİMİ]*\n📅 *Tarih:* ${tarih}\n⏰ *Saat:* ${saat}\n📍 *Grup:* ${kaynakGrupAdi}\n👤 *Bildiren:* ${gonderen}\n💬 *Açıklama:* ${metin || '(Görsel Bildirim)'}`;

    try {
      if (medyalar.length === 0) {
        await sock.sendMessage(hedefGrupJid, { text: bildirimMetni });
      } else {
        for (let i = 0; i < medyalar.length; i++) {
          const item = medyalar[i];
          const aciklama = (i === 0) ? bildirimMetni : undefined;

          if (item.tip === 'resim') {
            await sock.sendMessage(hedefGrupJid, { image: item.buffer, caption: aciklama });
          } else if (item.tip === 'video') {
            await sock.sendMessage(hedefGrupJid, {
              video: item.buffer, caption: aciklama, mimetype: item.mimetype || 'video/mp4'
            });
          }
          await delay(800);
        }
      }
      console.log(`✅ Bildirim iletildi: [${kaynakGrupAdi}] ${gonderen} (${medyalar.length} medya)`);
    } catch (sendErr) {
      console.error('Mesaj/medya gönderilirken hata:', sendErr?.message || sendErr);
    }
  }

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;

    for (const msg of messages) {
      try {
        if (!msg.message || msg.key.fromMe) continue;

        const remoteJid = msg.key.remoteJid || '';

        if (!remoteJid.endsWith('@g.us')) continue;
        if (hedefGrupJid && remoteJid === hedefGrupJid) continue;
        if (!dinlenenGruplar.has(remoteJid)) continue;

        let m = msg.message;
        if (m.editedMessage?.message) m = m.editedMessage.message;
        if (m.protocolMessage?.editedMessage) m = m.protocolMessage.editedMessage;

        while (
          m.ephemeralMessage ||
          m.viewOnceMessage ||
          m.viewOnceMessageV2 ||
          m.documentWithCaptionMessage
        ) {
          m = (m.ephemeralMessage || m.viewOnceMessage || m.viewOnceMessageV2 || m.documentWithCaptionMessage).message;
          if (m.editedMessage?.message) m = m.editedMessage.message;
        }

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
            indirilenBuffer = await downloadMediaMessage(
              { key: msg.key, message: m },
              'buffer',
              {},
              { reuploadRequest: sock.updateMediaMessage }
            );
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
            const guncelHavuz = eskiHavuz.filter(item => Date.now() - item.zaman < 120000);
            sonGelenMedyalar.set(takipAnahtari, guncelHavuz);
          }
        }

        if (!metin && !medyaVar) continue;

        const orijinalMetin = metin.toLocaleLowerCase('tr-TR');
        const sadelestirilmisMetin = orijinalMetin
          .replace(/ı/g, 'i')
          .replace(/ğ/g, 'g')
          .replace(/ü/g, 'u')
          .replace(/ş/g, 's')
          .replace(/ö/g, 'o')
          .replace(/ç/g, 'c');

        const kapiGirisCikisMi = (
          orijinalMetin.includes('yaya giriş') || orijinalMetin.includes('yaya giris') ||
          orijinalMetin.includes('araç giriş') || orijinalMetin.includes('arac giris') ||
          orijinalMetin.includes('çıkış yapmıştır') || orijinalMetin.includes('cikis yapmistir') ||
          (orijinalMetin.endsWith('giriş') || orijinalMetin.endsWith('giris'))
        ) && (
          !orijinalMetin.includes('kırık') &&
          !orijinalMetin.includes('kirik') &&
          !orijinalMetin.includes('hasar') &&
          !orijinalMetin.includes('arız') &&
          !orijinalMetin.includes('ariz') &&
          !orijinalMetin.includes('kaza') &&
          !orijinalMetin.includes('çalışm') &&
          !orijinalMetin.includes('calism') &&
          !orijinalMetin.includes('yerinden çık') &&
          !orijinalMetin.includes('yerinden cik')
        );

        if (kapiGirisCikisMi) continue;

        const kelimeEslesti = TEMEL_KOKLER.some(kok =>
          orijinalMetin.includes(kok) || sadelestirilmisMetin.includes(kok)
        );

        const kuyruktakiPaket = medyaKuyrugu.get(takipAnahtari);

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
              timer: setTimeout(() => medyaPaketiniGonder(takipAnahtari), 3000)
            });
          } else {
            clearTimeout(kuyruktakiPaket.timer);
            if (metin && !kuyruktakiPaket.metin) kuyruktakiPaket.metin = metin;
            if (indirilenBuffer) {
              kuyruktakiPaket.medyalar.push({
                tip: resimVar ? 'resim' : 'video',
                buffer: indirilenBuffer,
                mimetype: m.videoMessage?.mimetype
              });
            }
            kuyruktakiPaket.timer = setTimeout(() => medyaPaketiniGonder(takipAnahtari), 3000);
          }
        }
      } catch (e) {
        // Tek bir bozuk mesaj tüm döngüyü durdurmasın
        console.error('Mesaj işlenirken hata:', e?.message || e);
      }
    }
  });
}

baslat();
