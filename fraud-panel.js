(function() {
    if (document.getElementById("ys-fraud-panel")) {
        alert("Fraud Takip Paneli zaten aktif!");
        return;
    }

    // ==========================================
    // 1. SİTENİN OTOMATİK YENİLEME YETKİSİNİ KÖKTEN İPTAL ET
    // ==========================================
    window.location.reload = function() {
        console.warn("Fraud Paneli: Otomatik yenileme isteği engellendi.");
    };

    // 2. YANLIŞLIKLA YENİLEMEYE KARŞI TARAYICI UYARISI
    window.onbeforeunload = function(e) {
        var mesaj = "Fraud Paneli çalışıyor! Sayfayı yenilerseniz panel kapanır. Çıkmak istiyor musunuz?";
        e.returnValue = mesaj;
        return mesaj;
    };

    // ==========================================
    // YÖNETİCİ ŞİFRESİ, FORM, RAPOR VE BULUT AYARLARI
    // ==========================================
    var ADMIN_SIFRE = "1453";
    var PANEL_VERSION = "2.5.0";
    var FORM_URL = "https://docs.google.com/forms/d/e/1FAIpQLSdpY8CIHk4aNL6TxRPR3qFCOpNJh02HWvw4Rz2CmWyaYvLTXw/viewform";
    var RAPOR_URL = "https://ardauzal-design.github.io/ys-fraud/";
    var FIREBASE_URL = "https://balcova-pano-default-rtdb.europe-west1.firebasedatabase.app";

    var VAKA_KATEGORILERI = [
        "Eksik Ürün İddiası",
        "Teslim Alınmadı İddiası",
        "Ödeme Şüphesi",
        "Tekrarlı İptal",
        "Kötüye Kullanım / İade",
        "Diğer"
    ];

    var sonIslemZamani = 0;
    var ilkBulutSenkronuTamam = false;
    var adminModeAktif = false;
    var sonYakalamaOzeti = "";
    var bulutAyarlar = { kvkkHashOnly: false };
    var aylikYakalamalar = {};
    var hashCache = {};
    var hashPending = {};
    var yakalamaImzalari = {};
    var yakalamaSonYazim = {};
    var yakalamaHataSayisi = {};
    var yakalamaUyariVerildi = false;
    var slackGonderildi = new Set();
    var tespitEdilenler = new Set();
    var listeGorunumKapsami = "store";
    var aktifPanelSekme = "takip";
    var sonTaramaTimer = null;
    var SNOOZE_MS = 15 * 60 * 1000;
    var CANCEL_24H_MS = 24 * 60 * 60 * 1000;
    var ORIJINAL_BASLIK = (document.title || "DMarts Portal").replace(/^🚨 \(\d+\) Fraud — /, "");
    var sonUygulananBaslik = "";
    var snoozeBitisiOnceki = 0;
    var duzenlenenKayitRef = null;
    var cancelGecmisi24s = {};
    var sonCancelKayitJson = "";
    (function loadCancel24s() {
        try {
            var raw = localStorage.getItem("YS_CANCEL_HISTORY_24H");
            if (!raw) return;
            var parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== "object") return;
            var now = Date.now();
            Object.keys(parsed).forEach(function(mKey) {
                var inner = parsed[mKey];
                if (!inner || typeof inner !== "object") return;
                Object.keys(inner).forEach(function(ok) {
                    var ts = Number(inner[ok]) || 0;
                    if (ts > 0 && (now - ts) <= CANCEL_24H_MS) {
                        if (!cancelGecmisi24s[mKey]) cancelGecmisi24s[mKey] = {};
                        cancelGecmisi24s[mKey][ok] = ts;
                    }
                });
            });
            sonCancelKayitJson = JSON.stringify(cancelGecmisi24s);
        } catch(e) {}
    })();

    // Canlı Şube Nabzı (Active Presence) Ayarları
    var NABIZ_INTERVAL_MS = 60 * 1000;
    var NABIZ_ONLINE_MS = 180 * 1000;
    var NABIZ_STALE_DELETE_MS = 24 * 60 * 60 * 1000;
    var SESSION_ID = (function() {
        try {
            var existing = sessionStorage.getItem("YS_FRAUD_SESSION_ID");
            if (existing) return existing;
            var gen = "s_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
            sessionStorage.setItem("YS_FRAUD_SESSION_ID", gen);
            return gen;
        } catch(e) {
            return "s_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
        }
    })();
    var oturumBaslangicIso = new Date().toISOString();
    var sonNabizGonderim = 0;
    var sonNabizSayfaModu = "";
    var nabizIlkCekmeTamam = false;
    var nabizTemizlikYapildi = false;
    var nabizUyariVerildi = false;
    var nabizOzet = { ok: true, screens: 0, stores: 0, scanning: 0, idle: 0 };

    // SAYFAYI UYUTMAMAK İÇİN SAHTE HAREKET GÖNDER (Yenileme yapmaz)
    setInterval(function() {
        try {
            window.dispatchEvent(new Event('mousemove'));
            document.dispatchEvent(new Event('visibilitychange'));
        } catch(e) {}
    }, 25 * 1000);

    // TÜM TÜRKİYE AKTİF MAĞAZA LİSTESİ (25 İL - 101 MAĞAZA | Kaynak: 14.12.2026)
    var VARSAYILAN_MAGAZALAR = [
        // Adana (2)
        "Çukurova (Adana)", "Seyhan (Adana)",
        // Ankara (13)
        "Alacaatli (Ankara)", "Bahçelievler (Ankara)", "Batıkent (Ankara)", "Bilkent (Ankara)",
        "Cebeci (Ankara)", "Çukurambar (Ankara)", "Dikmen (Ankara)", "Eryaman (Ankara)",
        "Esat (Ankara)", "Etimesgut (Ankara)", "Keçiören (Ankara)", "Şeref (Ankara)",
        "Turan Güneş (Ankara)",
        // Antalya (4)
        "Alanya (Antalya)", "Konyaaltı (Antalya)", "Lara (Antalya)", "Muratpaşa (Antalya)",
        // Aydın (1)
        "Kuşadası (Aydın)",
        // Balıkesir (1)
        "Bandırma (Balıkesir)",
        // Bolu (1)
        "Bolu Merkez (Bolu)",
        // Bursa (4)
        "Akpınar (Bursa)", "Çekirge (Bursa)", "Görükle (Bursa)", "Yıldırım (Bursa)",
        // Çanakkale (1)
        "İsmetpaşa (Çanakkale)",
        // Denizli (1)
        "Pamukkale (Denizli)",
        // Diyarbakır (1)
        "Dicle (Diyarbakır)",
        // Düzce (1)
        "Körpeşler (Düzce)",
        // Edirne (1)
        "Şükrüpaşa (Edirne)",
        // Eskişehir (1)
        "Tepebaşı (Eskişehir)",
        // Isparta (1)
        "Gülistan (Isparta)",
        // İstanbul (47)
        "Anadolu Hisarı (İstanbul)", "Anka (İstanbul)", "Avcılar (İstanbul)", "Ayazağa (İstanbul)",
        "Bağcılar Sancak (İstanbul)", "Bahçeşehir 2. Kısım (İstanbul)", "Başakşehir (İstanbul)", "Bayrampaşa (İstanbul)",
        "Bostancı (İstanbul)", "Çekmeköy (İstanbul)", "Etiler (İstanbul)", "Eyüp Çırçır (İstanbul)",
        "Fatih (İstanbul)", "Ferahevler (İstanbul)", "Fulya (İstanbul)", "Göktürk (İstanbul)",
        "Göztepe (İstanbul)", "İçerenköy (İstanbul)", "Karlıktepe (İstanbul)", "Kartal Cumhuriyet (İstanbul)",
        "Kavaklı (İstanbul)", "Kısıklı (İstanbul)", "Kozyatağı (İstanbul)", "Kulaksız (İstanbul)",
        "Lalezar (İstanbul)", "Maden (İstanbul)", "Maltepe (İstanbul)", "Mimaroba (İstanbul)",
        "Namık Kemal (İstanbul)", "Odak (İstanbul)", "Ortaköy (İstanbul)", "Osmangazi (İstanbul)",
        "Örnek (İstanbul)", "Ötüken (İstanbul)", "Pendik (İstanbul)", "Sabiha Gökçen (İstanbul)",
        "Şehit Turan (İstanbul)", "Şemsettin Günaltay (İstanbul)", "Taşköprü (İstanbul)", "Tatlısu (İstanbul)",
        "Tuna (İstanbul)", "Tuzla (İstanbul)", "Üsküdar (İstanbul)", "Yenikent (İstanbul)",
        "Yeni Çamlıca (İstanbul)", "Zeytinburnu (İstanbul)", "Zümrütevler (İstanbul)",
        // İzmir (8)
        "Alsancak (İzmir)", "Balçova (İzmir)", "Bornova (İzmir)", "Buca (İzmir)",
        "Çiğli (İzmir)", "Ege Üniversitesi (İzmir)", "Gaziemir (İzmir)", "İmbatlı (İzmir)",
        // Kayseri (1)
        "Melikgazi (Kayseri)",
        // Kocaeli (1)
        "Gebze (Kocaeli)",
        // Konya (2)
        "Beyhekim (Konya)", "Selçuklu (Konya)",
        // Mersin (1)
        "Yenişehir (Mersin)",
        // Muğla (2)
        "Gümbet (Muğla)", "Menteşe (Muğla)",
        // Sakarya (1)
        "Serdivan (Sakarya)",
        // Samsun (1)
        "Atakum (Samsun)",
        // Tekirdağ (3)
        "Çerkezköy (Tekirdağ)", "Çorlu (Tekirdağ)", "Süleymanpaşa (Tekirdağ)",
        // Yalova (1)
        "Yalova Merkez (Yalova)"
    ];

    // ==========================================
    // YARDIMCI FONKSİYONLAR
    // ==========================================
    function escapeHtml(str) {
        if (str === null || str === undefined) return "";
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function norm(str) {
        if (!str) return "";
        return String(str)
            .replace(/İ/g, "i").replace(/I/g, "i").replace(/ı/g, "i")
            .replace(/Ğ/g, "g").replace(/ğ/g, "g")
            .replace(/Ü/g, "u").replace(/ü/g, "u")
            .replace(/Ş/g, "s").replace(/ş/g, "s")
            .replace(/Ö/g, "o").replace(/ö/g, "o")
            .replace(/Ç/g, "c").replace(/ç/g, "c")
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, " ")
            .replace(/\s+/g, " ")
            .trim();
    }

    function maskName(str) {
        if (!str) return "***";
        var parts = String(str).trim().split(/\s+/).filter(Boolean);
        return parts.map(function(p) {
            return p.charAt(0).toLocaleUpperCase("tr-TR") + "***";
        }).join(" ");
    }

    function initialsFor(name) {
        if (!name) return "?";
        var parts = String(name).replace(/\*/g, "").trim().split(/\s+/).filter(Boolean);
        if (!parts.length) return "?";
        if (parts.length === 1) return parts[0].charAt(0).toLocaleUpperCase("tr-TR");
        return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toLocaleUpperCase("tr-TR");
    }

    function displayNameFor(item) {
        var maskOn = localStorage.getItem("YS_MASK_NAMES") === "true";
        if (item.name && !maskOn) return item.name;
        if (item.nameMasked) return item.nameMasked;
        if (item.name) return maskName(item.name);
        return "KVKK-Hash Kaydı";
    }

    function safeFbKey(str) {
        return String(str || "").replace(/[.#$\[\]\/]/g, "_").replace(/\s+/g, "_").slice(0, 80);
    }

    function getBugunAnahtari() {
        var d = new Date();
        return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    }

    function getAyAnahtari() {
        return getBugunAnahtari().slice(0, 7);
    }

    function parseTutar(rawStr) {
        if (!rawStr) return 0;
        var txt = String(rawStr).replace(/\u00a0/g, " ").trim();
        if (!txt || txt === "-" || txt === "—" || txt === "–") return 0;
        var m = txt.match(/(?:₺|TL|TRY)\s*([0-9]{1,3}(?:[.,\s][0-9]{3})*(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)/i);
        if (!m) {
            m = txt.match(/([0-9]{1,3}(?:[.,\s][0-9]{3})*(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)\s*(?:₺|TL|TRY)/i);
        }
        if (!m) {
            m = txt.match(/([0-9]{1,3}(?:[.,][0-9]{3})+(?:[.,][0-9]{1,2})?|[0-9]+[.,][0-9]{1,2}|[0-9]+)/);
        }
        if (!m) return 0;
        var s = m[1].replace(/\s+/g, "");
        if (s.indexOf(".") !== -1 && s.indexOf(",") !== -1) {
            if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
                s = s.replace(/\./g, "").replace(",", ".");
            } else {
                s = s.replace(/,/g, "");
            }
        } else if (s.indexOf(",") !== -1) {
            if (/,[0-9]{3}$/.test(s) && !/,[0-9]{1,2}$/.test(s)) {
                s = s.replace(/,/g, "");
            } else {
                s = s.replace(",", ".");
            }
        } else if (s.indexOf(".") !== -1) {
            if (/\.[0-9]{3}$/.test(s) && /(?:₺|TL|TRY)/i.test(txt)) {
                s = s.replace(/\./g, "");
            }
        }
        var v = parseFloat(s);
        if (!isFinite(v) || v < 0) return 0;
        return Math.round(v * 100) / 100;
    }

    function yakalamaImzasi(obj) {
        if (!obj) return "";
        var amt = (typeof obj.amount === "number" && isFinite(obj.amount)) ? obj.amount.toFixed(2) : "0.00";
        var st = norm(obj.stage || "");
        var act = obj.activeOrder ? "1" : "0";
        var res = obj.resolution || "";
        return amt + "|" + st + "|" + act + "|" + res;
    }

    function yakalamaBirlestir(eski, yeni) {
        if (!eski) return yeni;
        if (!yeni) return eski;
        var eTs = Date.parse(eski.updatedAt || eski.detectedAt || "") || 0;
        var yTs = Date.parse(yeni.updatedAt || yeni.detectedAt || "") || 0;
        var baz = (yTs >= eTs) ? Object.assign({}, eski, yeni) : Object.assign({}, yeni, eski);
        var eAmt = (typeof eski.amount === "number" && isFinite(eski.amount)) ? eski.amount : 0;
        var yAmt = (typeof yeni.amount === "number" && isFinite(yeni.amount)) ? yeni.amount : 0;
        if (eAmt > 0 && yAmt === 0) {
            baz.amount = eAmt;
            baz.amountRaw = eski.amountRaw || formatTL(eAmt);
        } else if (yAmt > 0 && eAmt === 0) {
            baz.amount = yAmt;
            baz.amountRaw = yeni.amountRaw || formatTL(yAmt);
        }
        if (eski.detectedAt && (!yeni.detectedAt || Date.parse(eski.detectedAt) <= Date.parse(yeni.detectedAt))) {
            baz.detectedAt = eski.detectedAt;
            baz.dateKey = eski.dateKey || yeni.dateKey;
        }
        var eResTs = Date.parse(eski.resolvedAt || "") || 0;
        var yResTs = Date.parse(yeni.resolvedAt || "") || 0;
        if (eResTs > yResTs) {
            baz.resolution = eski.resolution || "";
            baz.resolvedAt = eski.resolvedAt || "";
            baz.resolvedBy = eski.resolvedBy || "";
        } else if (yResTs > eResTs) {
            baz.resolution = yeni.resolution || "";
            baz.resolvedAt = yeni.resolvedAt || "";
            baz.resolvedBy = yeni.resolvedBy || "";
        }
        return baz;
    }

    function kisaZamanFarki(isoStr) {
        if (!isoStr) return "";
        var ts = Date.parse(isoStr);
        if (!isFinite(ts) || ts <= 0) return "";
        var diffSn = Math.max(0, Math.floor((Date.now() - ts) / 1000));
        if (diffSn < 60) return "az önce";
        var diffDk = Math.floor(diffSn / 60);
        if (diffDk < 60) return diffDk + " dk önce";
        var diffSa = Math.floor(diffDk / 60);
        if (diffSa < 24) return diffSa + " sa önce";
        var diffGun = Math.floor(diffSa / 24);
        return diffGun + " gün önce";
    }

    function sonGorulmeBilgisi(kayit, rowHash, haricOrderId) {
        if (!kayit) return "İlk eşleşme";
        var kHash = kayit.hash || rowHash || "";
        var kKey = kayitKimlikAnahtari(kayit);
        var enYeniTs = 0;
        var enYeniIso = "";
        var enYeniStore = "";
        Object.keys(aylikYakalamalar).forEach(function(k) {
            var y = aylikYakalamalar[k];
            if (!y || y.orderId === haricOrderId) return;
            var eslesti = false;
            if (kHash && y.targetHash && y.targetHash === kHash) eslesti = true;
            else if (kKey && y.matchedKey && y.matchedKey === kKey) eslesti = true;
            if (!eslesti) return;
            var ts = Date.parse(y.detectedAt || y.updatedAt || "") || 0;
            if (ts > enYeniTs) {
                enYeniTs = ts;
                enYeniIso = y.detectedAt || y.updatedAt || "";
                enYeniStore = y.store || "";
            }
        });
        if (enYeniTs > 0) {
            return "Önceki eşleşme: " + kisaZamanFarki(enYeniIso) + (enYeniStore ? " (" + enYeniStore + ")" : "");
        }
        if (kayit.createdAt) {
            return "Listeye eklenme: " + kisaZamanFarki(kayit.createdAt);
        }
        return "İlk eşleşme";
    }

    function formatTL(val) {
        var n = (typeof val === "number" && isFinite(val)) ? val : 0;
        try {
            return "₺" + n.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        } catch(e) {
            return "₺" + n.toFixed(2);
        }
    }

    function getIlFromMagaza(magaza) {
        var m = String(magaza || "").match(/\(([^)]+)\)\s*$/);
        return m ? m[1].trim() : "Diğer";
    }

    function getActorName() {
        var saved = (localStorage.getItem("YS_ACTOR_NAME") || "").trim();
        return saved || ("Mağaza Yetkilisi (" + getAktifMagaza() + ")");
    }

    function computeSha256(text) {
        return new Promise(function(resolve) {
            try {
                if (!text || !(window.crypto && window.crypto.subtle && window.TextEncoder)) {
                    resolve("");
                    return;
                }
                if (hashCache[text]) {
                    resolve(hashCache[text]);
                    return;
                }
                var data = new TextEncoder().encode(text);
                window.crypto.subtle.digest("SHA-256", data).then(function(buf) {
                    var bytes = new Uint8Array(buf);
                    var hex = "";
                    for (var i = 0; i < bytes.length; i++) {
                        hex += bytes[i].toString(16).padStart(2, "0");
                    }
                    hashCache[text] = hex;
                    resolve(hex);
                }).catch(function() { resolve(""); });
            } catch(e) { resolve(""); }
        });
    }

    function queueHash(normStr) {
        if (!normStr || hashCache[normStr] || hashPending[normStr]) return;
        hashPending[normStr] = true;
        computeSha256(normStr).then(function() {
            delete hashPending[normStr];
        });
    }

    function adminDogrula() {
        if (adminModeAktif) return true;
        var girilen = prompt("🔒 Merkez Admin Paneli Şifresini Girin:");
        if (girilen === null) return false;
        if (girilen.trim() === ADMIN_SIFRE) return true;
        alert("❌ Hatalı Admin Şifresi! İşlem iptal edildi.");
        return false;
    }

    function kayitKimlikAnahtari(item) {
        if (!item) return "";
        if (item.hash) return "h:" + item.hash;
        if (item.name) return "n:" + norm(item.name);
        if (item.nameMasked) return "m:" + norm(item.nameMasked);
        return "";
    }

    // ==========================================
    // YEMEKSEPETİ MARKET MODERN STİL SİSTEMİ
    // ==========================================
    function injectStyles() {
        if (document.getElementById("ys-f-style")) return;
        var style = document.createElement("style");
        style.id = "ys-f-style";
        style.innerHTML = `
            #ys-fraud-panel {
                position: fixed !important; bottom: 18px !important; right: 18px !important;
                width: 368px !important; max-height: 86vh !important;
                background: #ffffff !important;
                border: 1px solid #e5e9f0 !important;
                border-radius: 18px !important;
                box-shadow: 0 18px 42px -12px rgba(15, 23, 42, 0.16), 0 2px 10px rgba(15, 23, 42, 0.05) !important;
                z-index: 2147483647 !important;
                font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif !important;
                display: flex !important; flex-direction: column !important;
                overflow: hidden !important; visibility: visible !important; opacity: 1 !important;
                color: #0f172a !important; box-sizing: border-box !important;
                transition: width 0.2s ease, border-radius 0.2s ease !important;
                line-height: 1.38 !important; font-size: 12px !important;
            }
            #ys-fraud-panel * { box-sizing: border-box !important; font-family: inherit !important; }
            #ys-fraud-panel.minimized { width: 246px !important; border-radius: 999px !important; }
            #ys-fraud-panel.minimized #ys-f-tabs,
            #ys-fraud-panel.minimized #ys-f-body,
            #ys-fraud-panel.minimized #ys-f-footer { display: none !important; }
            #ys-fraud-panel.minimized #ys-f-header { padding: 9px 12px !important; border-bottom: none !important; }

            /* HEADER — Calm matte white with refined Yemeksepeti Market accent */
            #ys-f-header {
                background: #ffffff !important;
                color: #0f172a !important;
                border-bottom: 1px solid #edf0f5 !important;
                padding: 11px 13px !important;
                display: flex !important; justify-content: space-between !important; align-items: center !important;
                user-select: none !important; cursor: move !important; flex-shrink: 0 !important;
                gap: 8px !important;
            }
            .ys-f-brand { display: flex !important; align-items: center !important; gap: 6px !important; min-width: 0 !important; }
            #ys-f-cloud-dot {
                width: 8px !important; height: 8px !important; border-radius: 50% !important;
                background: #10b981 !important; display: inline-block !important; flex-shrink: 0 !important;
                box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.16) !important;
            }
            .ys-f-wordmark {
                font-size: 14px !important; font-weight: 800 !important; font-style: italic !important;
                letter-spacing: -0.45px !important; color: #e11d48 !important; line-height: 1 !important;
            }
            .ys-f-market-pill {
                background: #fff1f2 !important; color: #be123c !important; border: 1px solid #fecdd3 !important;
                padding: 1.5px 6px !important; border-radius: 6px !important;
                font-size: 9.5px !important; font-weight: 800 !important; letter-spacing: -0.1px !important;
                text-transform: lowercase !important; line-height: 1.25 !important;
            }
            .ys-f-hdr-right { display: flex !important; align-items: center !important; gap: 6px !important; flex-shrink: 0 !important; }
            #ys-f-badge {
                background: #f1f5f9 !important; color: #334155 !important;
                padding: 2.5px 8px !important; border-radius: 999px !important;
                font-size: 10px !important; font-weight: 700 !important; white-space: nowrap !important;
                border: 1px solid #e2e8f0 !important; font-variant-numeric: tabular-nums !important;
            }
            #ys-f-toggle-btn {
                background: #f8fafc !important; color: #475569 !important;
                border: 1px solid #e2e8f0 !important; border-radius: 999px !important;
                width: 24px !important; height: 24px !important;
                font-size: 11px !important; font-weight: 800 !important; cursor: pointer !important;
                display: flex !important; align-items: center !important; justify-content: center !important;
                transition: background 0.15s, color 0.15s !important; padding: 0 !important;
            }
            #ys-f-toggle-btn:hover { background: #e2e8f0 !important; color: #0f172a !important; }

            /* SEGMENTED NAV TABS */
            #ys-f-tabs {
                display: flex !important; gap: 4px !important; padding: 8px 12px 0 !important;
                background: #f6f8fb !important; flex-shrink: 0 !important;
            }
            .ys-f-nav-track {
                display: flex !important; width: 100% !important; background: #e9edf3 !important;
                border-radius: 11px !important; padding: 3px !important; gap: 3px !important;
            }
            .ys-f-nav-btn {
                flex: 1 !important; border: none !important; background: transparent !important;
                color: #475569 !important; font-size: 11px !important; font-weight: 600 !important;
                padding: 6px 10px !important; border-radius: 8px !important; cursor: pointer !important;
                transition: all 0.15s ease !important; line-height: 1.2 !important;
            }
            .ys-f-nav-btn:hover { color: #0f172a !important; }
            .ys-f-nav-btn.active {
                background: #ffffff !important; color: #0f172a !important;
                box-shadow: 0 1px 4px rgba(15, 23, 42, 0.08) !important; font-weight: 700 !important;
            }

            /* BODY */
            #ys-f-body {
                padding: 10px 12px 8px !important; background: #f6f8fb !important;
                overflow-y: auto !important; flex: 1 !important; min-height: 0 !important;
            }
            #ys-f-body::-webkit-scrollbar, #ys-f-list::-webkit-scrollbar { width: 5px !important; }
            #ys-f-body::-webkit-scrollbar-thumb, #ys-f-list::-webkit-scrollbar-thumb { background: #cbd5e1 !important; border-radius: 99px !important; }
            .ys-f-pane { display: none !important; }
            .ys-f-pane.active { display: block !important; }

            /* STATUS ROW */
            .ys-f-status-row {
                display: flex !important; align-items: center !important; gap: 6px !important; margin-bottom: 8px !important;
            }
            #ys-f-tab-status {
                flex: 1 !important; min-width: 0 !important;
                padding: 5.5px 10px !important; border-radius: 999px !important;
                font-size: 10px !important; font-weight: 600 !important;
                white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important;
                display: flex !important; align-items: center !important; gap: 6px !important;
            }
            .ys-tab-active { background: #ecfdf5 !important; color: #0f766e !important; border: 1px solid #a7f3d0 !important; }
            .ys-tab-inactive { background: #fffbeb !important; color: #92400e !important; border: 1px solid #fde68a !important; }
            .ys-f-pulse {
                width: 6px !important; height: 6px !important; border-radius: 50% !important;
                background: currentColor !important; flex-shrink: 0 !important;
            }
            #ys-f-quick-mute {
                background: #ffffff !important; border: 1px solid #e2e8f0 !important; color: #334155 !important;
                border-radius: 999px !important; padding: 5px 9px !important;
                font-size: 10px !important; font-weight: 600 !important; cursor: pointer !important;
                white-space: nowrap !important; flex-shrink: 0 !important; transition: background 0.15s !important;
            }
            #ys-f-quick-mute:hover { background: #f1f5f9 !important; }

            /* LIVE PRESENCE STRIP */
            #ys-f-live-strip {
                display: flex !important; align-items: center !important; justify-content: space-between !important;
                gap: 6px !important; margin-bottom: 9px !important;
                padding: 6px 10px !important; border-radius: 10px !important;
                background: #ffffff !important; border: 1px solid #e2e8f0 !important;
                border-left: 3px solid #10b981 !important;
                color: #334155 !important; font-size: 10px !important; font-weight: 600 !important;
                cursor: pointer !important; user-select: none !important; transition: border-color 0.15s, background 0.15s !important;
            }
            #ys-f-live-strip:hover { background: #f8fafc !important; }
            #ys-f-live-strip.warn {
                border-left-color: #d97706 !important; color: #92400e !important; background: #fffbeb !important;
            }
            .ys-f-live-left { display: flex !important; align-items: center !important; gap: 6px !important; min-width: 0 !important; }
            .ys-f-live-dot {
                width: 6.5px !important; height: 6.5px !important; border-radius: 50% !important;
                background: #10b981 !important; flex-shrink: 0 !important;
                box-shadow: 0 0 0 2.5px rgba(16, 185, 129, 0.18) !important;
            }
            #ys-f-live-strip.warn .ys-f-live-dot {
                background: #d97706 !important; box-shadow: 0 0 0 2.5px rgba(217, 119, 6, 0.2) !important;
            }
            #ys-f-live-txt { white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; }
            .ys-f-live-ref { font-size: 10.5px !important; font-weight: 700 !important; color: #64748b !important; flex-shrink: 0 !important; }

            /* MINI KPI CARDS */
            .ys-f-kpi-row {
                display: grid !important; grid-template-columns: 1fr 1fr !important;
                gap: 7px !important; margin-bottom: 9px !important;
            }
            .ys-f-kpi-card {
                background: #ffffff !important; border: 1px solid #e5e9f0 !important;
                border-radius: 12px !important; padding: 8px 10px !important;
            }
            .ys-f-kpi-card.risk {
                border-left: 3px solid #e11d48 !important;
            }
            .ys-f-kpi-lbl {
                font-size: 9px !important; font-weight: 700 !important; color: #64748b !important;
                text-transform: uppercase !important; letter-spacing: 0.35px !important;
            }
            .ys-f-kpi-val {
                font-size: 14.5px !important; font-weight: 800 !important; color: #0f172a !important;
                margin-top: 2px !important; letter-spacing: -0.25px !important;
                font-variant-numeric: tabular-nums !important;
            }
            .ys-f-kpi-card.risk .ys-f-kpi-val { color: #be123c !important; }
            .ys-f-kpi-sub {
                font-size: 9px !important; font-weight: 500 !important; color: #64748b !important; margin-top: 1px !important;
            }

            /* ADD CARD */
            .ys-f-card {
                background: #ffffff !important; border: 1px solid #e5e9f0 !important;
                border-radius: 13px !important; padding: 9px !important; margin-bottom: 9px !important;
            }
            .ys-f-card-title {
                font-size: 9.5px !important; font-weight: 700 !important; color: #475569 !important;
                text-transform: uppercase !important; letter-spacing: 0.3px !important;
                margin-bottom: 6px !important; display: flex !important; justify-content: space-between !important; align-items: center !important;
            }
            .ys-f-group { display: flex !important; gap: 6px !important; margin-bottom: 6px !important; align-items: center !important; }
            .ys-f-group:last-child { margin-bottom: 0 !important; }
            .ys-f-group input, .ys-f-group select {
                flex: 1 !important; min-width: 0 !important; padding: 6px 9px !important;
                border: 1px solid #dce2ea !important; border-radius: 9px !important;
                font-size: 11px !important; outline: none !important;
                background: #f8fafc !important; color: #0f172a !important; font-weight: 500 !important;
                height: 31px !important; transition: border-color 0.15s, box-shadow 0.15s, background 0.15s !important;
            }
            .ys-f-group input:focus, .ys-f-group select:focus {
                border-color: #e11d48 !important; background: #ffffff !important;
                box-shadow: 0 0 0 3px rgba(225, 29, 72, 0.08) !important;
            }
            .ys-f-btn-primary {
                background: #e11d48 !important;
                color: #ffffff !important; border: none !important;
                padding: 0 14px !important; height: 31px !important; border-radius: 9px !important;
                font-size: 11px !important; font-weight: 700 !important; cursor: pointer !important;
                white-space: nowrap !important;
                transition: background 0.15s, transform 0.1s !important;
            }
            .ys-f-btn-primary:hover { background: #be123c !important; }
            .ys-f-btn-primary:active { transform: scale(0.97) !important; }
            .ys-f-btn-sub {
                background: #f8fafc !important; color: #334155 !important;
                border: 1px solid #dce2ea !important; padding: 5px 9px !important;
                border-radius: 9px !important; font-size: 10px !important; font-weight: 600 !important;
                cursor: pointer !important; transition: background 0.15s !important; height: 30px !important;
                white-space: nowrap !important;
            }
            .ys-f-btn-sub:hover { background: #f1f5f9 !important; border-color: #cbd5e1 !important; }

            /* FILTER & LIST */
            .ys-f-filter-bar { display: flex !important; gap: 5px !important; margin-bottom: 6px !important; align-items: center !important; }
            #ys-f-search-inp {
                flex: 1 !important; min-width: 0 !important; padding: 6px 10px !important;
                border: 1px solid #dce2ea !important; border-radius: 999px !important;
                font-size: 10.5px !important; outline: none !important;
                background: #ffffff !important; color: #0f172a !important; height: 30px !important;
            }
            #ys-f-search-inp:focus { border-color: #94a3b8 !important; }
            .ys-f-scope-wrap {
                display: flex !important; background: #e9edf3 !important; border-radius: 999px !important; padding: 2px !important;
            }
            .ys-f-scope-btn {
                background: transparent !important; border: none !important; color: #475569 !important;
                padding: 4px 9px !important; border-radius: 999px !important;
                font-size: 9.5px !important; font-weight: 700 !important; cursor: pointer !important; white-space: nowrap !important;
            }
            .ys-f-scope-btn.active { background: #0f172a !important; color: #ffffff !important; }

            #ys-f-list {
                max-height: 158px !important; overflow-y: auto !important;
                background: #eef2f6 !important; border: 1px solid #e2e8f0 !important;
                border-radius: 13px !important; padding: 6px !important;
            }
            .ys-f-item {
                padding: 7px 9px !important; margin-bottom: 5px !important;
                background: #ffffff !important; border-radius: 10px !important;
                border: 1px solid #e5e9f0 !important;
                display: flex !important; justify-content: space-between !important; align-items: flex-start !important; gap: 7px !important;
            }
            .ys-f-item:last-child { margin-bottom: 0 !important; }
            .ys-f-avatar {
                width: 26px !important; height: 26px !important; border-radius: 8px !important;
                background: #fff1f2 !important; color: #be123c !important;
                font-size: 9.5px !important; font-weight: 800 !important;
                display: flex !important; align-items: center !important; justify-content: center !important;
                flex-shrink: 0 !important; margin-top: 1px !important;
            }
            .ys-f-item-info { display: flex !important; flex-direction: column !important; gap: 2.5px !important; min-width: 0 !important; flex: 1 !important; }
            .ys-f-item-name { font-size: 11px !important; font-weight: 600 !important; color: #0f172a !important; word-break: break-word !important; }
            .ys-f-tags-row { display: flex !important; flex-wrap: wrap !important; gap: 3px !important; align-items: center !important; }
            .ys-f-store-tag { font-size: 8.8px !important; font-weight: 600 !important; color: #475569 !important; background: #f1f5f9 !important; padding: 1px 6px !important; border-radius: 999px !important; }
            .ys-f-store-tag.own { background: #fff1f2 !important; color: #be123c !important; }
            .ys-f-cat-tag { font-size: 8.8px !important; font-weight: 600 !important; color: #334155 !important; background: #e2e8f0 !important; padding: 1px 6px !important; border-radius: 999px !important; }
            .ys-f-multi-tag { font-size: 8.8px !important; font-weight: 700 !important; color: #92400e !important; background: #fef3c7 !important; padding: 1px 6px !important; border-radius: 999px !important; }
            .ys-f-hash-tag { font-size: 8.5px !important; font-weight: 700 !important; color: #0f766e !important; background: #ecfdf5 !important; padding: 1px 6px !important; border-radius: 999px !important; }
            .ys-f-note-txt { font-size: 9.2px !important; color: #64748b !important; line-height: 1.25 !important; }
            .ys-f-del {
                color: #94a3b8 !important; cursor: pointer !important; font-weight: 700 !important;
                padding: 3px 6px !important; border-radius: 7px !important; font-size: 10px !important; flex-shrink: 0 !important;
            }
            .ys-f-del:hover { color: #be123c !important; background: #fff1f2 !important; }
            .ys-f-locked-ico { color: #cbd5e1 !important; font-size: 11px !important; padding: 3px 5px !important; cursor: not-allowed !important; flex-shrink: 0 !important; }

            /* FOOTER */
            #ys-f-footer {
                padding: 9px 12px 10px !important; background: #ffffff !important;
                border-top: 1px solid #edf0f5 !important; flex-shrink: 0 !important;
            }
            .ys-f-action-row { display: flex !important; gap: 7px !important; }
            .ys-f-form-btn {
                display: flex !important; align-items: center !important; justify-content: center !important; gap: 5px !important;
                flex: 1 !important; background: #f8fafc !important; color: #334155 !important;
                border: 1px solid #e2e8f0 !important; padding: 7.5px 10px !important;
                border-radius: 10px !important; font-size: 10.5px !important; font-weight: 700 !important;
                cursor: pointer !important; text-decoration: none !important; transition: background 0.15s !important;
            }
            .ys-f-form-btn:hover { background: #f1f5f9 !important; color: #0f172a !important; }
            .ys-f-report-btn {
                display: flex !important; align-items: center !important; justify-content: center !important; gap: 5px !important;
                flex: 1 !important; background: #0f172a !important;
                color: #ffffff !important; border: none !important; padding: 7.5px 10px !important;
                border-radius: 10px !important; font-size: 10.5px !important; font-weight: 700 !important;
                cursor: pointer !important; text-decoration: none !important; transition: background 0.15s !important;
            }
            .ys-f-report-btn:hover { background: #1e293b !important; }

            /* SETTINGS */
            .ys-f-tools-row { display: flex !important; gap: 6px !important; }
            .ys-f-tools-btn {
                background: #f8fafc !important; border: 1px solid #dce2ea !important; color: #334155 !important;
                padding: 6px 8px !important; border-radius: 9px !important;
                font-size: 10px !important; font-weight: 600 !important; cursor: pointer !important; flex: 1 !important;
            }
            .ys-f-tools-btn:hover { background: #f1f5f9 !important; }
            .ys-f-danger-btn {
                background: #fff1f2 !important; border: 1px solid #fecdd3 !important; color: #be123c !important;
                padding: 6px 9px !important; border-radius: 9px !important;
                font-size: 10px !important; font-weight: 700 !important; cursor: pointer !important; white-space: nowrap !important;
            }
            .ys-f-danger-btn:hover { background: #ffe4e6 !important; }
            .ys-f-check-lbl {
                display: flex !important; align-items: center !important; gap: 7px !important;
                font-size: 10.2px !important; font-weight: 600 !important; color: #334155 !important;
                margin-bottom: 6px !important; cursor: pointer !important;
            }
            .ys-f-check-lbl input[type="checkbox"] {
                width: 14px !important; height: 14px !important; flex: none !important; margin: 0 !important;
                accent-color: #e11d48 !important; cursor: pointer !important;
            }
            .ys-f-admin-btn {
                width: 100% !important; background: #0f172a !important; color: #ffffff !important;
                border: none !important; padding: 8.5px 10px !important; border-radius: 9px !important;
                font-size: 10.5px !important; font-weight: 700 !important; cursor: pointer !important;
                transition: background 0.15s !important;
            }
            .ys-f-admin-btn:hover { background: #1e293b !important; }
            .ys-f-admin-btn.unlocked { background: #be123c !important; }
            .ys-f-admin-btn.unlocked:hover { background: #9f1239 !important; }
            #ys-f-admin-content {
                display: none; margin-top: 8px !important; padding-top: 8px !important;
                border-top: 1px dashed #cbd5e1 !important;
            }
            #ys-f-admin-content.open { display: block !important; }
            .ys-f-admin-note {
                font-size: 9.5px !important; color: #64748b !important; margin-top: 5px !important;
                text-align: center !important; line-height: 1.32 !important;
            }
            .ys-f-admin-badge {
                display: inline-block !important; background: #f1f5f9 !important; color: #475569 !important;
                border: 1px solid #e2e8f0 !important; padding: 1px 6px !important; border-radius: 999px !important;
                font-size: 8.5px !important; font-weight: 700 !important;
            }
            .ys-f-admin-card {
                background: #ffffff !important; border: 1px solid #e2e8f0 !important;
                border-radius: 13px !important; padding: 9px !important; margin-bottom: 6px !important;
            }
            .ys-f-admin-card.unlocked {
                background: #fffafb !important; border-color: #fecdd3 !important;
            }
            .ys-f-admin-card.unlocked .ys-f-admin-badge {
                background: #fff1f2 !important; color: #be123c !important; border-color: #fecdd3 !important;
            }
            .ys-f-admin-subcard {
                background: #f8fafc !important; border: 1px solid #e5e9f0 !important;
                border-radius: 10px !important; padding: 8px !important; margin-bottom: 7px !important;
            }
            .ys-f-admin-subcard:last-child { margin-bottom: 0 !important; }
            .ys-f-list-hint {
                font-size: 9.2px !important; color: #64748b !important; margin-bottom: 5px !important;
                display: flex !important; justify-content: space-between !important; align-items: center !important;
            }
            .ys-f-link-sm { color: #be123c !important; cursor: pointer !important; font-weight: 700 !important; text-transform: none !important; letter-spacing: 0 !important; }
            .ys-f-link-blue { color: #0f766e !important; cursor: pointer !important; font-weight: 700 !important; text-transform: none !important; letter-spacing: 0 !important; margin-right: 8px !important; }

            /* PORTAL TABLE BADGES — Gentler contrast for long shifts */
            .ys-f-alert-badge {
                background: #fff1f2 !important; color: #be123c !important; border: 1px solid #fda4af !important;
                padding: 2px 8px !important; border-radius: 999px !important;
                font-size: 9.5px !important; font-weight: 700 !important; margin-left: 6px !important;
                display: inline-block !important; vertical-align: middle !important;
            }
            .ys-f-repeat-badge {
                background: #fffbeb !important; color: #92400e !important; border: 1px solid #fcd34d !important;
                padding: 2px 7px !important; border-radius: 999px !important;
                font-size: 9.5px !important; font-weight: 700 !important; margin-left: 6px !important;
                display: inline-block !important; vertical-align: middle !important;
            }
            .ys-f-quick-add {
                background: #f8fafc !important; color: #334155 !important; border: 1px solid #e2e8f0 !important;
                padding: 2px 8px !important; border-radius: 999px !important;
                font-size: 9px !important; font-weight: 600 !important; cursor: pointer !important;
                margin-left: 6px !important; display: inline-block !important; vertical-align: middle !important;
                transition: all 0.15s !important;
            }
            .ys-f-quick-add:hover { background: #e11d48 !important; color: #ffffff !important; border-color: #e11d48 !important; }

            /* v2.5.0: SNOOZE, EDIT, COPY & RESOLUTION CONTROLS */
            #ys-f-snooze-btn {
                background: #ffffff !important; border: 1px solid #e2e8f0 !important; color: #475569 !important;
                border-radius: 999px !important; padding: 5px 8px !important;
                font-size: 9.5px !important; font-weight: 700 !important; cursor: pointer !important;
                white-space: nowrap !important; flex-shrink: 0 !important; transition: all 0.15s !important;
            }
            #ys-f-snooze-btn:hover { background: #f1f5f9 !important; color: #0f172a !important; }
            #ys-f-snooze-btn.active {
                background: #fffbeb !important; border-color: #fcd34d !important; color: #92400e !important;
            }
            .ys-f-item-actions { display: flex !important; align-items: center !important; gap: 2px !important; flex-shrink: 0 !important; }
            .ys-f-edit {
                color: #94a3b8 !important; cursor: pointer !important; font-weight: 700 !important;
                padding: 3px 5px !important; border-radius: 7px !important; font-size: 10.5px !important; flex-shrink: 0 !important;
            }
            .ys-f-edit:hover { color: #0f766e !important; background: #ecfdf5 !important; }
            #ys-f-edit-modal {
                position: absolute !important; inset: 0 !important; background: rgba(15, 23, 42, 0.42) !important;
                display: none !important; align-items: center !important; justify-content: center !important;
                padding: 14px !important; z-index: 20 !important;
            }
            #ys-f-edit-modal.open { display: flex !important; }
            .ys-f-modal-card {
                width: 100% !important; background: #ffffff !important; border-radius: 14px !important;
                border: 1px solid #e2e8f0 !important; padding: 12px !important;
                box-shadow: 0 18px 36px rgba(15, 23, 42, 0.25) !important;
            }
            .ys-f-modal-title {
                font-size: 11px !important; font-weight: 800 !important; color: #0f172a !important;
                margin-bottom: 3px !important;
            }
            .ys-f-modal-sub {
                font-size: 9.5px !important; color: #64748b !important; margin-bottom: 9px !important;
            }
            .ys-f-res-wrap {
                display: inline-flex !important; flex-wrap: wrap !important; align-items: center !important;
                gap: 4px !important; margin-left: 6px !important; vertical-align: middle !important;
            }
            .ys-f-copy-case, .ys-f-res-btn {
                border: 1px solid #cbd5e1 !important; background: #ffffff !important; color: #334155 !important;
                padding: 1.5px 6px !important; border-radius: 999px !important;
                font-size: 9px !important; font-weight: 700 !important; cursor: pointer !important;
                line-height: 1.35 !important; transition: all 0.14s !important;
            }
            .ys-f-copy-case:hover { background: #0f172a !important; color: #ffffff !important; border-color: #0f172a !important; }
            .ys-f-res-btn.int:hover { background: #ecfdf5 !important; color: #0f766e !important; border-color: #6ee7b7 !important; }
            .ys-f-res-btn.int.active { background: #0f766e !important; color: #ffffff !important; border-color: #0f766e !important; }
            .ys-f-res-btn.fp:hover { background: #f1f5f9 !important; color: #0f172a !important; border-color: #94a3b8 !important; }
            .ys-f-res-btn.fp.active { background: #475569 !important; color: #ffffff !important; border-color: #475569 !important; }

            #ys-copy-toast {
                position: fixed !important; top: 18px !important; left: 50% !important; transform: translateX(-50%) !important;
                background: #0f172a !important; color: #f8fafc !important;
                padding: 9px 16px !important; border-radius: 999px !important;
                font-size: 12px !important; font-weight: 600 !important;
                box-shadow: 0 12px 28px rgba(15, 23, 42, 0.22) !important;
                z-index: 2147483647 !important; display: none !important;
                border: 1px solid #334155 !important; max-width: 92vw !important;
                font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif !important;
            }
        `;
        (document.head || document.documentElement).appendChild(style);
    }

    // ==========================================
    // SES, BİLDİRİM VE SLACK
    // ==========================================
    function sesliUyariKonus() {
        try {
            if (!('speechSynthesis' in window)) return;
            window.speechSynthesis.cancel();
            var msg = new SpeechSynthesisUtterance("Dikkat! Fraud kullanıcı.");
            msg.lang = "tr-TR";
            msg.volume = 1.0;
            msg.rate = 0.95;
            msg.pitch = 1.05;
            window.speechSynthesis.speak(msg);
        } catch(e) {}
    }

    function getSnoozeRemainMs() {
        var until = Number(localStorage.getItem("YS_SOUND_SNOOZE_UNTIL")) || 0;
        var rem = until - Date.now();
        if (rem <= 0) {
            if (until > 0) localStorage.removeItem("YS_SOUND_SNOOZE_UNTIL");
            return 0;
        }
        return rem;
    }

    function isSoundBlocked() {
        if (localStorage.getItem("YS_SOUND_MUTED") === "true") return true;
        return getSnoozeRemainMs() > 0;
    }

    function tabBaslikGuncelle(aktifSayi) {
        try {
            if (document.title && document.title !== sonUygulananBaslik && document.title.indexOf("🚨 (") !== 0) {
                ORIJINAL_BASLIK = document.title;
            }
            var hedef = (aktifSayi > 0)
                ? ("🚨 (" + aktifSayi + ") Fraud — " + ORIJINAL_BASLIK)
                : ORIJINAL_BASLIK;
            if (document.title !== hedef) {
                document.title = hedef;
                sonUygulananBaslik = hedef;
            }
        } catch(e) {}
    }

    function masaustuBildirimGonder(baslik, govde, orderKey) {
        try {
            if (localStorage.getItem("YS_DESKTOP_NOTIF") !== "true") return;
            if (!("Notification" in window) || Notification.permission !== "granted") return;
            var n = new Notification(baslik, {
                body: govde,
                tag: "ys-fraud-" + (orderKey || Date.now()),
                requireInteraction: false
            });
            n.onclick = function() {
                try { window.focus(); } catch(e) {}
                try { this.close(); } catch(e) {}
            };
        } catch(e) {}
    }

    function vakaOzetiOlustur(r, eslesenKayit, detObj) {
        var maskOn = localStorage.getItem("YS_MASK_NAMES") === "true";
        var resText = "";
        if (detObj && detObj.resolution === "intervened") resText = " | Karar: Müdahale Edildi";
        else if (detObj && detObj.resolution === "false_positive") resText = " | Karar: Yanlış Alarm";
        var amtVal = (detObj && typeof detObj.amount === "number" && detObj.amount > 0) ? detObj.amount : r.amountVal;
        return "Mağaza: " + getAktifMagaza() +
            " | Sipariş: #" + r.orderKey +
            " | Tutar: " + formatTL(amtVal) +
            " | Müşteri: " + (maskOn ? maskName(r.rawName) : r.rawName) +
            " | Kayıt Şubesi: " + eslesenKayit.store +
            " | Kategori: " + (eslesenKayit.category || "Belirtilmedi") +
            (eslesenKayit.note ? " | Not: " + eslesenKayit.note : "") +
            " | Durum: " + (r.stageRaw || (detObj && detObj.stage) || "—") +
            resText;
    }

    var audioCtx = null;
    function acilDurumAlarmiCal() {
        try {
            if (isSoundBlocked()) return;
            var soundMode = localStorage.getItem("YS_SOUND_MODE") || "siren";
            if (!audioCtx) {
                var AudioCtxClass = window.AudioContext || window.webkitAudioContext;
                if (AudioCtxClass) audioCtx = new AudioCtxClass();
            }
            if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
            var now = audioCtx.currentTime;
            var osc = audioCtx.createOscillator();
            var gain = audioCtx.createGain();
            var alarmSuresiMs = 1500;
            if (soundMode === "bip") {
                osc.type = 'sine';
                osc.frequency.setValueAtTime(800, now);
                osc.frequency.setValueAtTime(1200, now + 0.1);
                osc.frequency.setValueAtTime(800, now + 0.2);
                gain.gain.setValueAtTime(0.8, now);
                gain.gain.exponentialRampToValueAtTime(0.01, now + 0.5);
                osc.connect(gain);
                gain.connect(audioCtx.destination);
                osc.start(now);
                osc.stop(now + 0.5);
                alarmSuresiMs = 600;
            } else {
                osc.type = 'sawtooth';
                for (var i = 0; i < 4; i++) {
                    var step = 1.6 / 4;
                    var t = now + (i * step);
                    osc.frequency.setValueAtTime(1000, t);
                    osc.frequency.exponentialRampToValueAtTime(2500, t + (step / 2));
                    osc.frequency.exponentialRampToValueAtTime(1000, t + step);
                }
                gain.gain.setValueAtTime(1.0, now);
                gain.gain.exponentialRampToValueAtTime(0.01, now + 1.6);
                osc.connect(gain);
                gain.connect(audioCtx.destination);
                osc.start(now);
                osc.stop(now + 1.6);
                alarmSuresiMs = 1650;
            }
            setTimeout(function() { sesliUyariKonus(); }, alarmSuresiMs);
        } catch(e) {
            sesliUyariKonus();
        }
    }

    function toastGoster(mesaj, sureMs) {
        try {
            var toast = document.getElementById("ys-copy-toast");
            if (!toast) {
                toast = document.createElement("div");
                toast.id = "ys-copy-toast";
                document.documentElement.appendChild(toast);
            }
            toast.innerText = mesaj;
            toast.style.display = "block";
            if (window._ysToastTimer) clearTimeout(window._ysToastTimer);
            window._ysToastTimer = setTimeout(function() { toast.style.display = "none"; }, sureMs || 3200);
        } catch(e) {}
    }

    function slackGonder(mesaj, manuelMi) {
        var webhook = (localStorage.getItem("YS_SLACK_WEBHOOK") || "").trim();
        if (!webhook) {
            if (manuelMi) toastGoster("⚠️ Merkez Admin Panelinden Slack Webhook URL girin.");
            return;
        }
        if (webhook.indexOf("https://") !== 0) {
            if (manuelMi) toastGoster("⚠️ Geçerli bir https:// Slack Webhook URL girin.");
            return;
        }
        try {
            fetch(webhook, {
                method: "POST",
                mode: "no-cors",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: "payload=" + encodeURIComponent(JSON.stringify({ text: mesaj }))
            }).then(function() {
                if (manuelMi) toastGoster("📨 Slack'e gönderim isteği iletildi (kanalı kontrol edin).");
            }).catch(function() {
                if (manuelMi) toastGoster("⚠️ Slack bağlantısı kurulamadı.");
            });
        } catch(e) {
            if (manuelMi) toastGoster("⚠️ Slack gönderim hatası.");
        }
    }

    // ==========================================
    // VERİ NORMALİZASYONU & DEPOLAMA
    // ==========================================
    function normalizeKayitlar(rawArr) {
        var arr = [];
        if (Array.isArray(rawArr)) {
            arr = rawArr;
        } else if (rawArr && typeof rawArr === "object") {
            arr = Object.keys(rawArr).map(function(k) { return rawArr[k]; });
        }
        return arr.map(function(item) {
            if (typeof item === "string") {
                var s = item.trim();
                if (!s) return null;
                return { name: s, nameMasked: maskName(s), store: "Ortak Havuz", category: "Belirtilmedi" };
            }
            if (item && typeof item === "object" && (item.name || item.hash || item.nameMasked)) {
                var obj = Object.assign({}, item);
                obj.store = obj.store || "Ortak Havuz";
                obj.category = obj.category || "Belirtilmedi";
                if (!obj.nameMasked && obj.name) obj.nameMasked = maskName(obj.name);
                return obj;
            }
            return null;
        }).filter(Boolean);
    }

    function getMagazalar() {
        var birlesik = VARSAYILAN_MAGAZALAR.slice();
        try {
            var s = localStorage.getItem("YS_PORTAL_MAGAZALAR");
            if (s !== null) {
                var parsed = JSON.parse(s);
                if (Array.isArray(parsed)) {
                    parsed.forEach(function(m) {
                        if (m && !birlesik.includes(m)) birlesik.push(m);
                    });
                }
            }
        } catch(e) {}
        return birlesik;
    }

    function setMagazalar(mList) {
        try {
            sonIslemZamani = Date.now();
            localStorage.setItem("YS_PORTAL_MAGAZALAR", JSON.stringify(mList));
            fetch(FIREBASE_URL + "/ys_magaza_listesi.json", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(mList)
            }).catch(function() {});
        } catch(e) {}
    }

    function detectStoreFromPage() {
        try {
            var txt = document.body ? (document.body.innerText || "") : "";
            var m = txt.match(/Yemeksepeti Market,\s*([^\/\n\r]+)/i);
            if (!m) return "";
            var raw = m[1].trim().replace(/\s*\(\s*/, " (").replace(/\s*\)\s*/, ")");
            var rawNorm = norm(raw);
            var magazalar = getMagazalar();
            var exact = magazalar.find(function(x) { return norm(x) === rawNorm; });
            return exact || "";
        } catch(e) { return ""; }
    }

    function getAktifMagaza() {
        var magazalar = getMagazalar();
        var saved = localStorage.getItem("YS_USER_DEPO");
        if (saved) return saved;
        var autoStore = detectStoreFromPage();
        if (autoStore) {
            localStorage.setItem("YS_USER_DEPO", autoStore);
            return autoStore;
        }
        return magazalar[0];
    }

    function getListe() {
        try {
            var s = localStorage.getItem("YS_PORTAL_FRAUD_LIST");
            if (s !== null) return normalizeKayitlar(JSON.parse(s));
        } catch(e) {}
        return [];
    }

    function auditLogYaz(action, detayObj) {
        try {
            var payload = {
                action: action,
                store: getAktifMagaza(),
                province: getIlFromMagaza(getAktifMagaza()),
                actor: getActorName(),
                targetMasked: (detayObj && detayObj.targetMasked) || "",
                targetHash: (detayObj && detayObj.targetHash) ? String(detayObj.targetHash).slice(0, 16) : "",
                category: (detayObj && detayObj.category) || "",
                note: (detayObj && detayObj.note) || "",
                timestamp: new Date().toISOString(),
                dateKey: getBugunAnahtari(),
                version: PANEL_VERSION
            };
            fetch(FIREBASE_URL + "/ys_audit_log.json", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            }).then(function(res) {
                if (!res.ok) console.warn("Fraud Paneli: Audit Log yazılamadı HTTP " + res.status);
            }).catch(function(err) {
                console.warn("Fraud Paneli: Audit Log ağ hatası", err);
            });
        } catch(e) {}
    }

    function setCloudDot(color) {
        var dot = document.getElementById("ys-f-cloud-dot");
        if (dot) dot.style.background = color;
    }

    function bulutListeMutasyon(mutatorFn, izinliBosYazma, onSuccess) {
        setCloudDot("#fde047");
        fetch(FIREBASE_URL + "/ys_fraud_listesi.json?t=" + Date.now())
            .then(function(res) {
                if (!res.ok) throw new Error("read_http_" + res.status);
                return res.json();
            })
            .then(function(cloudData) {
                var cloudList = normalizeKayitlar(cloudData);
                if (cloudData === null && getListe().length > 0 && !izinliBosYazma) {
                    cloudList = getListe();
                }
                var oncekiJson = JSON.stringify(cloudList);
                var yeniListe = normalizeKayitlar(mutatorFn(cloudList));
                if (yeniListe.length === 0 && !izinliBosYazma) throw new Error("empty_blocked");
                if (JSON.stringify(yeniListe) === oncekiJson) {
                    setCloudDot("#6ee7b7");
                    if (onSuccess) onSuccess(yeniListe);
                    return;
                }
                return fetch(FIREBASE_URL + "/ys_fraud_listesi.json", {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(yeniListe)
                }).then(function(putRes) {
                    if (!putRes.ok) throw new Error("write_http_" + putRes.status);
                    sonIslemZamani = Date.now();
                    ilkBulutSenkronuTamam = true;
                    localStorage.setItem("YS_PORTAL_FRAUD_LIST", JSON.stringify(yeniListe));
                    setCloudDot("#6ee7b7");
                    var sv = document.getElementById("ys-f-search-inp") ? document.getElementById("ys-f-search-inp").value : "";
                    renderListe(sv);
                    if (onSuccess) onSuccess(yeniListe);
                });
            })
            .catch(function(err) {
                setCloudDot("#fca5a5");
                console.warn("Fraud Paneli bulut yazma hatası:", err);
                toastGoster("⚠️ Buluta yazılamadı (" + (err && err.message ? err.message : "bağlantı hatası") + ")");
            });
    }

    function yakalamaBulutaYaz(kayit, oncekiImza) {
        if (!kayit || !kayit.orderId) return;
        var sKey = safeFbKey(kayit.orderId);
        var ay = (kayit.dateKey || getBugunAnahtari()).slice(0, 7);
        aylikYakalamalar[sKey] = kayit;
        sayacGuncelle();

        fetch(FIREBASE_URL + "/ys_yakalamalar/" + ay + "/" + sKey + ".json", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(kayit)
        }).then(function(res) {
            if (!res.ok) {
                throw new Error("HTTP " + res.status);
            }
            delete yakalamaHataSayisi[kayit.orderId];
        }).catch(function(err) {
            var cnt = (yakalamaHataSayisi[kayit.orderId] || 0) + 1;
            yakalamaHataSayisi[kayit.orderId] = cnt;
            if (cnt < 2) {
                if (oncekiImza) yakalamaImzalari[kayit.orderId] = oncekiImza;
                else delete yakalamaImzalari[kayit.orderId];
            }
            console.warn("Fraud Paneli: Yakalama rapora yazılamadı:", kayit.orderId, err);
            if (!yakalamaUyariVerildi) {
                yakalamaUyariVerildi = true;
                toastGoster("⚠️ Yakalama rapora yazılamadı (" + (err && err.message ? err.message : "ağ hatası") + "). Firebase kurallarını kontrol edin.", 5000);
            }
        });
    }

    // ==========================================
    // BULUT SENKRONİZASYON (KOTA KORUMALI)
    // ==========================================
    var sonAyarCekme = 0;
    var sonYakalamaCekme = 0;
    var sonMagazaCekme = 0;

    function buluttanCek(zorla) {
        if (!zorla && document.hidden) return;
        if (!zorla && Date.now() - sonIslemZamani < 7000) return;

        fetch(FIREBASE_URL + "/ys_fraud_listesi.json?t=" + Date.now())
            .then(function(res) {
                if (!res.ok) throw new Error("HTTP " + res.status);
                return res.json();
            })
            .then(function(data) {
                if (Date.now() - sonIslemZamani < 7000) return;
                setCloudDot("#6ee7b7");
                if (data === null && getListe().length > 0) {
                    ilkBulutSenkronuTamam = true;
                    return;
                }
                var cloudList = normalizeKayitlar(data);
                ilkBulutSenkronuTamam = true;
                var localList = getListe();
                if (JSON.stringify(cloudList) !== JSON.stringify(localList)) {
                    localStorage.setItem("YS_PORTAL_FRAUD_LIST", JSON.stringify(cloudList));
                    var sv = document.getElementById("ys-f-search-inp") ? document.getElementById("ys-f-search-inp").value : "";
                    renderListe(sv);
                }
            }).catch(function() {
                setCloudDot("#fca5a5");
            });

        if (zorla || Date.now() - sonAyarCekme > 120000) {
            sonAyarCekme = Date.now();
            fetch(FIREBASE_URL + "/ys_ayarlar.json?t=" + Date.now())
                .then(function(res) { return res.ok ? res.json() : null; })
                .then(function(cfg) {
                    if (cfg && typeof cfg === "object") {
                        bulutAyarlar.kvkkHashOnly = Boolean(cfg.kvkkHashOnly);
                        var cb = document.getElementById("ys-f-kvkk-hash");
                        if (cb) cb.checked = bulutAyarlar.kvkkHashOnly;
                    }
                }).catch(function() {});
        }

        if (zorla || Date.now() - sonYakalamaCekme > 120000) {
            sonYakalamaCekme = Date.now();
            fetch(FIREBASE_URL + "/ys_yakalamalar/" + getAyAnahtari() + ".json?t=" + Date.now())
                .then(function(res) { return res.ok ? res.json() : null; })
                .then(function(yData) {
                    if (yData && typeof yData === "object") {
                        var birlesikY = Object.assign({}, aylikYakalamalar);
                        Object.keys(yData).forEach(function(k) {
                            birlesikY[k] = yakalamaBirlestir(birlesikY[k], yData[k]);
                        });
                        aylikYakalamalar = birlesikY;
                        Object.keys(aylikYakalamalar).forEach(function(k) {
                            var rec = aylikYakalamalar[k];
                            if (rec && rec.orderId) {
                                yakalamaImzalari[rec.orderId] = yakalamaImzasi(rec);
                            }
                        });
                        sayacGuncelle();
                        var sv = document.getElementById("ys-f-search-inp") ? document.getElementById("ys-f-search-inp").value : "";
                        renderListe(sv);
                    }
                }).catch(function() {});
        }

        if (zorla || Date.now() - sonMagazaCekme > 300000) {
            sonMagazaCekme = Date.now();
            fetch(FIREBASE_URL + "/ys_magaza_listesi.json?t=" + Date.now())
                .then(function(res) { return res.ok ? res.json() : null; })
                .then(function(mData) {
                    if (Array.isArray(mData) && mData.length > 0) {
                        var localM = getMagazalar();
                        var yeniVar = mData.some(function(m) { return !localM.includes(m); });
                        if (yeniVar) {
                            localStorage.setItem("YS_PORTAL_MAGAZALAR", JSON.stringify(mData));
                            magazaSelectGuncelle();
                        }
                    }
                }).catch(function() {});
        }
    }

    // ==========================================
    // CANLI ŞUBE NABZI (ONLINE OTURUM TAKİBİ)
    // ==========================================
    function getNabizTs(entry) {
        if (!entry || typeof entry !== "object") return 0;
        if (typeof entry.lastSeen === "number" && isFinite(entry.lastSeen)) return entry.lastSeen;
        if (entry.lastSeenIso) {
            var parsed = Date.parse(entry.lastSeenIso);
            if (isFinite(parsed)) return parsed;
        }
        return 0;
    }

    function nabizUIYansit() {
        var strip = document.getElementById("ys-f-live-strip");
        var txt = document.getElementById("ys-f-live-txt");
        if (!strip || !txt) return;
        if (!nabizOzet.ok) {
            strip.classList.add("warn");
            txt.innerText = "Canlı nabız erişilemiyor (Firebase kuralı)";
            strip.title = "Firebase Realtime Database kurallarında /ys_canli_nabiz okuma/yazma iznini kontrol edin.";
            return;
        }
        strip.classList.remove("warn");
        if (!nabizIlkCekmeTamam) {
            txt.innerText = "Canlı panel sayısı yükleniyor...";
            return;
        }
        txt.innerText = "Canlı: " + nabizOzet.screens + " ekran • " + nabizOzet.stores + " şube çevrimiçi";
        strip.title = nabizOzet.screens + " aktif DMarts paneli • " + nabizOzet.stores + " şube çevrimiçi (" +
            nabizOzet.scanning + " taramada, " + nabizOzet.idle + " beklemede). Yenilemek için tıklayın.";
    }

    function nabizOzetGuncelle(rawData, nowMs) {
        var screens = 0, scanning = 0, idle = 0;
        var storeSet = new Set();
        if (rawData && typeof rawData === "object") {
            Object.keys(rawData).forEach(function(k) {
                var e = rawData[k];
                if (!e || typeof e !== "object") return;
                var ts = getNabizTs(e);
                if (!ts) return;
                var diff = nowMs - ts;
                if (diff < 0) diff = 0;
                if (diff <= NABIZ_ONLINE_MS) {
                    screens++;
                    if (e.store) storeSet.add(norm(e.store));
                    if (e.scanning) scanning++; else idle++;
                }
            });
        }
        nabizOzet = { ok: true, screens: screens, stores: storeSet.size, scanning: scanning, idle: idle };
        nabizIlkCekmeTamam = true;
        nabizUIYansit();
    }

    function nabizEskiTemizle(rawData, nowMs) {
        if (nabizTemizlikYapildi || !rawData || typeof rawData !== "object") return;
        nabizTemizlikYapildi = true;
        var silinecek = [];
        Object.keys(rawData).forEach(function(k) {
            if (k === SESSION_ID) return;
            var e = rawData[k];
            var ts = getNabizTs(e);
            if (!ts || (nowMs - ts) > NABIZ_STALE_DELETE_MS) {
                silinecek.push(k);
            }
        });
        silinecek.slice(0, 5).forEach(function(k) {
            fetch(FIREBASE_URL + "/ys_canli_nabiz/" + encodeURIComponent(k) + ".json", {
                method: "DELETE"
            }).catch(function() {});
        });
    }

    function nabizCek(manuelMi) {
        if (!manuelMi && document.hidden && nabizIlkCekmeTamam) return;
        fetch(FIREBASE_URL + "/ys_canli_nabiz.json?t=" + Date.now())
            .then(function(res) {
                if (!res.ok) throw new Error("HTTP " + res.status);
                var serverDateHdr = res.headers ? res.headers.get("Date") : null;
                var serverNow = serverDateHdr ? Date.parse(serverDateHdr) : Date.now();
                if (!isFinite(serverNow)) serverNow = Date.now();
                return res.json().then(function(data) {
                    return { data: data, now: serverNow };
                });
            })
            .then(function(pack) {
                nabizOzetGuncelle(pack.data, pack.now);
                nabizEskiTemizle(pack.data, pack.now);
                if (manuelMi) {
                    toastGoster("🟢 Canlı Panel: " + nabizOzet.screens + " ekran • " + nabizOzet.stores + " şube çevrimiçi (" + nabizOzet.scanning + " taramada)", 3400);
                }
            })
            .catch(function(err) {
                nabizOzet.ok = false;
                nabizUIYansit();
                console.warn("Fraud Paneli: Canlı nabız okunamadı:", err);
                if (manuelMi) toastGoster("⚠️ Canlı nabız okunamadı (" + (err && err.message ? err.message : "bağlantı hatası") + ").");
            });
    }

    function nabizGonder(force) {
        var now = Date.now();
        if (!force && (now - sonNabizGonderim) < 10000) return;
        sonNabizGonderim = now;

        var pageState = detectPageMode();
        sonNabizSayfaModu = pageState.mode;
        var aktifMagaza = getAktifMagaza();
        var customActor = (localStorage.getItem("YS_ACTOR_NAME") || "").trim();
        var payload = {
            sessionId: SESSION_ID,
            store: aktifMagaza,
            province: getIlFromMagaza(aktifMagaza),
            actor: customActor || ("Mağaza Yetkilisi (" + aktifMagaza + ")"),
            hasCustomActor: Boolean(customActor),
            pageMode: pageState.mode,
            pageLabel: pageState.label,
            scanning: Boolean(pageState.active),
            startedAt: oturumBaslangicIso,
            lastSeen: { ".sv": "timestamp" },
            lastSeenIso: new Date().toISOString(),
            version: PANEL_VERSION
        };

        var ilkGonderim = !nabizIlkCekmeTamam;
        fetch(FIREBASE_URL + "/ys_canli_nabiz/" + encodeURIComponent(SESSION_ID) + ".json", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        }).then(function(res) {
            if (!res.ok) throw new Error("HTTP " + res.status);
            nabizOzet.ok = true;
            if (ilkGonderim) nabizCek(false);
        }).catch(function(err) {
            nabizOzet.ok = false;
            nabizUIYansit();
            console.warn("Fraud Paneli: Canlı nabız yazılamadı:", err);
            if (!nabizUyariVerildi) {
                nabizUyariVerildi = true;
                toastGoster("⚠️ Canlı şube nabzı yazılamadı (" + (err && err.message ? err.message : "hata") + "). Firebase kurallarında /ys_canli_nabiz iznini kontrol edin.", 5200);
            }
        });
    }

    function nabizSilCikis() {
        try {
            fetch(FIREBASE_URL + "/ys_canli_nabiz/" + encodeURIComponent(SESSION_ID) + ".json", {
                method: "DELETE",
                keepalive: true
            }).catch(function() {});
        } catch(e) {}
    }

    // ==========================================
    // MAĞAZA SEÇİM & SAYAÇLAR
    // ==========================================
    function buildMagazaOptionsHtml(magazalar, savedDepo) {
        var gruplar = {};
        magazalar.forEach(function(m) {
            var il = getIlFromMagaza(m);
            if (!gruplar[il]) gruplar[il] = [];
            gruplar[il].push(m);
        });
        return Object.keys(gruplar).sort(function(a, b) {
            return a.localeCompare(b, 'tr');
        }).map(function(il) {
            var opts = gruplar[il].sort(function(a, b) {
                return a.localeCompare(b, 'tr');
            }).map(function(m) {
                var sel = (savedDepo === m) ? "selected" : "";
                return '<option value="' + escapeHtml(m) + '" ' + sel + '>Yemeksepeti Market, ' + escapeHtml(m) + '</option>';
            }).join("");
            return '<optgroup label="' + escapeHtml(il) + ' (' + gruplar[il].length + ')">' + opts + '</optgroup>';
        }).join("");
    }

    function magazaSelectGuncelle() {
        var selEl = document.getElementById("ys-f-depo-select");
        if (!selEl) return;
        selEl.innerHTML = buildMagazaOptionsHtml(getMagazalar(), getAktifMagaza());
    }

    function hesaplaMagazaSayilari(fullList) {
        var map = {};
        fullList.forEach(function(item) {
            var k = kayitKimlikAnahtari(item);
            if (!k) return;
            if (!map[k]) map[k] = new Set();
            map[k].add(norm(item.store));
            if (item.name) {
                var nk = "n:" + norm(item.name);
                if (!map[nk]) map[nk] = new Set();
                map[nk].add(norm(item.store));
            }
        });
        Object.keys(aylikYakalamalar).forEach(function(ok) {
            var y = aylikYakalamalar[ok];
            if (!y || !y.store) return;
            var stNorm = norm(y.store);
            if (y.targetHash) {
                var hk = "h:" + y.targetHash;
                if (!map[hk]) map[hk] = new Set();
                map[hk].add(stNorm);
            }
            if (y.matchedKey) {
                if (!map[y.matchedKey]) map[y.matchedKey] = new Set();
                map[y.matchedKey].add(stNorm);
            }
        });
        return map;
    }

    function sayacGuncelle() {
        var todayValEl = document.getElementById("ys-f-kpi-today-val");
        var todaySubEl = document.getElementById("ys-f-kpi-today-sub");
        var riskValEl = document.getElementById("ys-f-kpi-risk-val");
        var riskSubEl = document.getElementById("ys-f-kpi-risk-sub");
        if (!todayValEl || !riskValEl) return;

        var today = getBugunAnahtari();
        var aktifMagazaNorm = norm(getAktifMagaza());
        var todayCount = 0, todayTutar = 0, todayActiveTutar = 0, todaySavedTutar = 0, monthCount = 0, monthTutar = 0;

        Object.keys(aylikYakalamalar).forEach(function(ok) {
            var y = aylikYakalamalar[ok];
            if (!y) return;
            var amt = (typeof y.amount === "number" && isFinite(y.amount)) ? y.amount : 0;
            monthCount++;
            monthTutar += amt;
            if (y.dateKey === today && norm(y.store) === aktifMagazaNorm) {
                todayCount++;
                todayTutar += amt;
                if (y.resolution === "intervened") {
                    todaySavedTutar += amt;
                } else if (y.activeOrder && y.resolution !== "false_positive") {
                    todayActiveTutar += amt;
                }
            }
        });

        todayValEl.innerText = formatTL(todayTutar);
        todaySubEl.innerText = todaySavedTutar > 0
            ? (todayCount + " sipariş • Kurtarılan: " + formatTL(todaySavedTutar))
            : (todayCount + " eşleşen sipariş (Şube)");
        riskValEl.innerText = formatTL(todayActiveTutar);
        riskSubEl.innerText = "Bu ay TR: " + monthCount + " • " + formatTL(monthTutar);
    }

    // ==========================================
    // LİSTE RENDER (YEMEKSEPETİ MARKET KARTLARI)
    // ==========================================
    function renderListe(filterText) {
        try {
            var fullList = getListe();
            var aktifMagaza = getAktifMagaza();
            var box = document.getElementById("ys-f-list");
            var badge = document.getElementById("ys-f-badge");
            if (!box) return;

            var magazaKayitlari = fullList.filter(function(item) {
                return norm(item.store) === norm(aktifMagaza);
            });

            if (badge) badge.innerText = magazaKayitlari.length + " / " + fullList.length;
            box.innerHTML = "";

            var kaynakListe = (listeGorunumKapsami === "store") ? magazaKayitlari : fullList;
            var filter = filterText ? norm(filterText) : "";
            var filteredList = kaynakListe.filter(function(item) {
                if (filter === "") return true;
                return norm(item.name || "").indexOf(filter) !== -1 ||
                    norm(item.nameMasked || "").indexOf(filter) !== -1 ||
                    norm(item.store || "").indexOf(filter) !== -1 ||
                    norm(item.category || "").indexOf(filter) !== -1 ||
                    norm(item.note || "").indexOf(filter) !== -1;
            });

            if (kaynakListe.length === 0) {
                var bosMesaj = (listeGorunumKapsami === "store")
                    ? "<strong>" + escapeHtml(aktifMagaza) + "</strong> için kayıt yok.<br><span style='font-size:9.5px; color:#6b7280;'>Diğer şubelerdeki " + fullList.length + " kayıt arka planda taranıyor.</span>"
                    : "Ortak bulut havuzunda kayıtlı kişi yok.";
                box.innerHTML = "<div style='text-align:center; padding:16px 10px; color:#6b7280; font-size:10.5px; line-height:1.45;'>" + bosMesaj + "</div>";
                return;
            }

            if (filteredList.length === 0) {
                box.innerHTML = "<div style='text-align:center; padding:14px; color:#6b7280; font-size:10.5px;'>Eşleşen kayıt bulunamadı.</div>";
                return;
            }

            var storeCounts = hesaplaMagazaSayilari(fullList);

            filteredList.forEach(function(itemObj) {
                var isOwnStore = norm(itemObj.store) === norm(aktifMagaza);
                var silmeIzinli = isOwnStore || adminModeAktif;
                var shownName = displayNameFor(itemObj);

                var cKey = kayitKimlikAnahtari(itemObj);
                var combinedStores = new Set();
                if (cKey && storeCounts[cKey]) storeCounts[cKey].forEach(function(v) { combinedStores.add(v); });
                if (itemObj.name && storeCounts["n:" + norm(itemObj.name)]) storeCounts["n:" + norm(itemObj.name)].forEach(function(v) { combinedStores.add(v); });
                var multiCount = combinedStores.size || 1;

                var item = document.createElement("div");
                item.className = "ys-f-item";

                var tagsHtml = '<span class="ys-f-store-tag ' + (isOwnStore ? 'own' : '') + '">' + escapeHtml(itemObj.store) + '</span>';
                if (itemObj.category && itemObj.category !== "Belirtilmedi") {
                    tagsHtml += '<span class="ys-f-cat-tag">' + escapeHtml(itemObj.category) + '</span>';
                }
                if (multiCount >= 2) {
                    tagsHtml += '<span class="ys-f-multi-tag">🔁 ' + multiCount + ' şube</span>';
                }
                if (itemObj.hash && !itemObj.name) {
                    tagsHtml += '<span class="ys-f-hash-tag">SHA-256</span>';
                }

                var noteHtml = itemObj.note ? '<span class="ys-f-note-txt">' + escapeHtml(itemObj.note) + '</span>' : '';
                var actionHtml = silmeIzinli
                    ? '<div class="ys-f-item-actions">' +
                        '<span class="ys-f-edit" title="Kategori veya notu düzenle">✎</span>' +
                        '<span class="ys-f-del" title="' + (adminModeAktif ? 'Merkez Admin: Kaydı Sil' : 'Kendi şubenize ait bu kaydı sil') + '">✕</span>' +
                      '</div>'
                    : '<span class="ys-f-locked-ico" title="Başka mağazanın kaydı — yalnızca Merkez Admin panelinden silinebilir">🔒</span>';

                item.innerHTML =
                    '<div class="ys-f-avatar">' + escapeHtml(initialsFor(shownName)) + '</div>' +
                    '<div class="ys-f-item-info">' +
                        '<span class="ys-f-item-name">' + escapeHtml(shownName) + '</span>' +
                        '<div class="ys-f-tags-row">' + tagsHtml + '</div>' +
                        noteHtml +
                    '</div>' + actionHtml;

                var editBtn = item.querySelector(".ys-f-edit");
                if (editBtn) {
                    editBtn.onclick = function() {
                        if (!isOwnStore && !adminModeAktif) {
                            toastGoster("🔒 Başka mağazanın kaydını yalnızca Merkez Admin düzenleyebilir.");
                            return;
                        }
                        kayitDuzenleModalAc(itemObj, shownName);
                    };
                }
                var delBtn = item.querySelector(".ys-f-del");
                if (delBtn) {
                    delBtn.onclick = function() {
                        // Kendi şubesinin kaydını şifresiz silebilir; başka şube kaydı için Admin (1453) zorunlu!
                        if (!isOwnStore && !adminModeAktif) {
                            toastGoster("🔒 Başka mağazanın kaydını yalnızca Merkez Admin silebilir.");
                            return;
                        }
                        var onayMesaj = isOwnStore
                            ? ("Kendi şubenize (" + itemObj.store + ") ait bu kayıt silinsin mi?\n" + shownName)
                            : ("⚠️ Merkez Admin: '" + itemObj.store + "' mağazasının kaydı silinsin mi?\n" + shownName);
                        if (!confirm(onayMesaj)) return;

                        var hedefId = itemObj.id || "";
                        var hedefNorm = itemObj.name ? norm(itemObj.name) : "";
                        var hedefHash = itemObj.hash || "";
                        var hedefStore = norm(itemObj.store);
                        var isAdminOverride = adminModeAktif && !isOwnStore;

                        bulutListeMutasyon(function(cloudList) {
                            return cloudList.filter(function(x) {
                                var sameStore = norm(x.store) === hedefStore;
                                if (!adminModeAktif && norm(x.store) !== norm(aktifMagaza)) return true;
                                if (hedefId && x.id && x.id === hedefId) return false;
                                if (hedefHash && x.hash && x.hash === hedefHash && sameStore) return false;
                                if (hedefNorm && x.name && norm(x.name) === hedefNorm && sameStore) return false;
                                return true;
                            });
                        }, true, function() {
                            auditLogYaz("SIL", {
                                targetMasked: itemObj.nameMasked || maskName(shownName),
                                targetHash: hedefHash,
                                category: itemObj.category || "",
                                note: (isAdminOverride ? "Merkez Admin sildi: " : "Şube kendi kaydını sildi: ") + itemObj.store
                            });
                            toastGoster("🗑️ Kayıt silindi: " + shownName);
                        });
                    };
                }
                box.appendChild(item);
            });
        } catch(e) {}
    }

    function kayitDuzenleModalAc(itemObj, shownName) {
        var modal = document.getElementById("ys-f-edit-modal");
        var sub = document.getElementById("ys-f-edit-sub");
        var catSel = document.getElementById("ys-f-edit-cat");
        var noteInp = document.getElementById("ys-f-edit-note");
        if (!modal || !catSel || !noteInp) return;
        duzenlenenKayitRef = itemObj;
        if (sub) sub.innerText = shownName + " • " + itemObj.store;
        var mevcutKat = (itemObj.category && VAKA_KATEGORILERI.indexOf(itemObj.category) !== -1) ? itemObj.category : "Diğer";
        catSel.value = mevcutKat;
        noteInp.value = itemObj.note || "";
        modal.classList.add("open");
        setTimeout(function() { try { noteInp.focus(); } catch(e) {} }, 60);
    }

    function kayitDuzenleModalKapat() {
        var modal = document.getElementById("ys-f-edit-modal");
        if (modal) modal.classList.remove("open");
        duzenlenenKayitRef = null;
    }

    function yakalamaKararKaydet(orderKey, karar, detectionBase) {
        if (!orderKey || !detectionBase) return;
        var sKey = safeFbKey(orderKey);
        var onceki = aylikYakalamalar[sKey] || detectionBase;
        var yeniKarar = (onceki.resolution === karar) ? "" : karar;
        var oncekiImza = yakalamaImzalari[orderKey] || yakalamaImzasi(onceki);
        var simdiIso = new Date().toISOString();
        var guncel = Object.assign({}, onceki, {
            orderId: orderKey,
            resolution: yeniKarar,
            resolvedAt: yeniKarar ? simdiIso : "",
            resolvedBy: yeniKarar ? getActorName() : "",
            updatedAt: simdiIso
        });
        yakalamaImzalari[orderKey] = yakalamaImzasi(guncel);
        yakalamaSonYazim[orderKey] = Date.now();
        yakalamaBulutaYaz(guncel, oncekiImza);

        var actName = yeniKarar === "intervened" ? "MUDAHALE" : (yeniKarar === "false_positive" ? "YANLIS_ALARM" : "KARAR_GERI_AL");
        auditLogYaz(actName, {
            targetMasked: guncel.nameMasked || "",
            targetHash: guncel.targetHash || "",
            category: guncel.category || "",
            note: "Sipariş #" + orderKey + " • " + formatTL(guncel.amount || 0)
        });
        if (yeniKarar === "intervened") toastGoster("✅ Müdahale edildi olarak işaretlendi: #" + orderKey);
        else if (yeniKarar === "false_positive") toastGoster("ℹ️ Yanlış alarm olarak işaretlendi: #" + orderKey);
        else toastGoster("↩️ Karar temizlendi: #" + orderKey);
        setTimeout(function() { taramaTekTur(); }, 80);
    }

    // ==========================================
    // KAYIT EKLEME (NET GERİ BİLDİRİM + HIZLI TARAMA)
    // ==========================================
    function musteriKayitEkle(musteriAdi, kategori, notMetni, ekstraSiparisBilgi, tablodanMi) {
        var temizAd = String(musteriAdi || "").trim();
        if (!temizAd) return;
        var nAd = norm(temizAd);
        if (nAd.length < 2) return;

        if (nAd.indexOf(" ") === -1 || nAd.length < 5) {
            if (!confirm("⚠️ '" + temizAd + "' çok kısa veya tek kelimelik bir isim.\nYanlış alarm riskini azaltmak için Ad Soyad girilmesi önerilir.\nYine de eklensin mi?")) {
                return;
            }
        }

        var aktifMagaza = getAktifMagaza();
        var seciliKat = kategori || (document.getElementById("ys-f-cat-select") ? document.getElementById("ys-f-cat-select").value : "Diğer");
        var temizNot = String(notMetni || "").trim().slice(0, 180);
        var masked = maskName(temizAd);

        computeSha256(nAd).then(function(hashHex) {
            var eklendiMi = false;
            bulutListeMutasyon(function(cloudList) {
                var varMi = cloudList.some(function(x) {
                    if (norm(x.store) !== norm(aktifMagaza)) return false;
                    if (hashHex && x.hash && x.hash === hashHex) return true;
                    if (x.name && norm(x.name) === nAd) return true;
                    return false;
                });
                if (varMi) {
                    toastGoster("⚠️ " + masked + " bu şube listesinde zaten kayıtlı.");
                    return cloudList;
                }
                eklendiMi = true;
                var yeniKayit = {
                    id: "fr_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
                    nameMasked: masked,
                    store: aktifMagaza,
                    category: seciliKat,
                    note: temizNot,
                    createdAt: new Date().toISOString(),
                    createdBy: getActorName()
                };
                if (hashHex) yeniKayit.hash = hashHex;
                if (!bulutAyarlar.kvkkHashOnly || !hashHex) {
                    yeniKayit.name = temizAd;
                }

                cloudList.unshift(yeniKayit);
                auditLogYaz("EKLE", {
                    targetMasked: masked,
                    targetHash: hashHex,
                    category: seciliKat,
                    note: temizNot
                });

                var ozet = "Mağaza: " + aktifMagaza +
                    " | Müşteri: " + masked +
                    " | Kategori: " + seciliKat +
                    (ekstraSiparisBilgi ? " | " + ekstraSiparisBilgi : "") +
                    (temizNot ? " | Not: " + temizNot : "") +
                    " | Tarih: " + new Date().toLocaleString("tr-TR");
                sonYakalamaOzeti = ozet;

                if (localStorage.getItem("YS_SLACK_AUTO") === "true") {
                    slackGonder("🚨 *Yeni Fraud Kaydı*\n" + ozet, false);
                }
                return cloudList;
            }, false, function() {
                if (eklendiMi) {
                    var etiket = (bulutAyarlar.kvkkHashOnly && hashHex) ? (masked + " (Hash)") : temizAd;
                    if (tablodanMi) {
                        toastGoster("☁️ " + etiket + " eklendi — sipariş Yakalamalar'a işleniyor...");
                    } else {
                        toastGoster("☁️ " + etiket + " Kara Liste Havuzu'na eklendi (sipariş eşleşince Yakalamalar'a düşer).", 4200);
                    }
                    // Görünür sipariş satırını beklemeden hemen tara ve rapora düşür
                    setTimeout(function() { taramaTekTur(); }, 180);
                }
            });
        });
    }

    // ==========================================
    // SÜRÜKLEME & SAYFA ALGILAMA
    // ==========================================
    function makeDraggable(el, handle) {
        var pos1 = 0, pos2 = 0, pos3 = 0, pos4 = 0;
        handle.onmousedown = function(e) {
            if (e.target.id === "ys-f-toggle-btn") return;
            e.preventDefault();
            pos3 = e.clientX;
            pos4 = e.clientY;
            document.onmouseup = function() { document.onmouseup = null; document.onmousemove = null; };
            document.onmousemove = function(ev) {
                ev.preventDefault();
                pos1 = pos3 - ev.clientX;
                pos2 = pos4 - ev.clientY;
                pos3 = ev.clientX;
                pos4 = ev.clientY;
                el.style.top = Math.max(0, el.offsetTop - pos2) + "px";
                el.style.left = Math.max(0, el.offsetLeft - pos1) + "px";
                el.style.bottom = "auto";
                el.style.right = "auto";
            };
        };
    }

    function detectPageMode() {
        var url = (window.location.href || "").toLowerCase();
        var headings = document.querySelectorAll("h1, h2");
        var hText = "";
        for (var i = 0; i < headings.length; i++) {
            var t = norm(headings[i].innerText || headings[i].textContent || "");
            if (t === "order history" || t === "cancellations" || t === "order issues") {
                hText = t;
                break;
            }
        }

        var headers = document.querySelectorAll('table thead th, div[role="columnheader"]');
        var hasCustomerHeader = false;
        var hasOrderHeader = false;
        for (var h = 0; h < headers.length; h++) {
            var ht = norm(headers[h].innerText || headers[h].textContent || "");
            if (ht === "customer" || ht.indexOf("customer") !== -1) hasCustomerHeader = true;
            if (ht.indexOf("order") !== -1) hasOrderHeader = true;
        }

        if (url.indexOf("/cancellations") !== -1 || hText === "cancellations") {
            return { active: true, mode: "cancellations", label: "Cancellations • İptal Radarı Aktif" };
        }
        if (url.indexOf("/order-issues") !== -1 || url.indexOf("/issues") !== -1 || hText === "order issues") {
            return { active: true, mode: "issues", label: "Order Issues • Tarama Aktif" };
        }
        if (hasCustomerHeader && hasOrderHeader) {
            return { active: true, mode: "order_history", label: "Order History • Canlı Tarama Aktif" };
        }

        var allEls = document.querySelectorAll('button, [role="tab"], a, div, span');
        for (var k = 0; k < allEls.length; k++) {
            var el = allEls[k];
            if (el.children.length === 0 && (el.textContent || "").trim() === "Devam ediyor") {
                var curr = el;
                for (var p = 0; p < 6 && curr && curr !== document.documentElement; p++) {
                    var cls = (curr.className && typeof curr.className === "string") ? curr.className.toLowerCase() : "";
                    var bg = window.getComputedStyle(curr).backgroundColor;
                    if (curr.getAttribute("aria-selected") === "true" || cls.includes("active") || cls.includes("selected") || cls.includes("dark") || cls.includes("black")) {
                        return { active: true, mode: "legacy", label: "Devam Ediyor • Eski Panel Aktif" };
                    }
                    if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
                        var rgb = bg.match(/\d+/g);
                        if (rgb && parseInt(rgb[0]) < 130 && parseInt(rgb[1]) < 130 && parseInt(rgb[2]) < 130) {
                            return { active: true, mode: "legacy", label: "Devam Ediyor • Eski Panel Aktif" };
                        }
                    }
                    curr = curr.parentElement;
                }
            }
        }
        var pageText = document.documentElement.innerText || "";
        if (pageText.indexOf("KALAN ZAMAN") !== -1 && (pageText.indexOf("Atanmamış") !== -1 || pageText.indexOf("Başladı") !== -1 || pageText.indexOf("Beklemede") !== -1)) {
            return { active: true, mode: "legacy", label: "Devam Ediyor • Eski Panel Aktif" };
        }

        return { active: false, mode: "idle", label: "Beklemede • Order history açın" };
    }

    function getSutunIndeksleri() {
        var headers = document.querySelectorAll('table thead th, div[role="columnheader"]');
        var musteriIdx = 6, stageIdx = -1, amountIdx = -1, amountFallbackIdx = -1, orderIdx = 0;
        for (var i = 0; i < headers.length; i++) {
            var hRaw = headers[i].innerText || headers[i].textContent || "";
            var hTxt = norm(hRaw);
            if (hTxt === "customer" || hTxt.indexOf("customer") !== -1 || hTxt === "musteri" || hTxt.indexOf("musteri") !== -1) musteriIdx = i;
            if (hTxt === "stage" || hTxt === "durum" || hTxt === "status" || hTxt === "state" || hTxt.indexOf("stage") !== -1 || hTxt.indexOf("status") !== -1) stageIdx = i;
            var isExcludedAmt = hTxt.indexOf("discount") !== -1 || hTxt.indexOf("indirim") !== -1 || hTxt.indexOf("fee") !== -1 || hTxt.indexOf("kurye") !== -1 || hTxt.indexOf("tip") !== -1 || hTxt.indexOf("bahsis") !== -1;
            if (!isExcludedAmt) {
                if (hTxt === "amount" || hTxt === "tutar" || hTxt === "total" || hTxt === "toplam" || hTxt === "order value" || hTxt === "total amount" || hTxt === "net amount" || hTxt === "price" || hTxt === "fiyat" || hTxt === "ucret") {
                    amountIdx = i;
                } else if (amountFallbackIdx === -1 && (hTxt.indexOf("amount") !== -1 || hTxt.indexOf("tutar") !== -1 || hTxt.indexOf("total") !== -1 || hTxt.indexOf("toplam") !== -1 || hTxt.indexOf("value") !== -1 || hTxt.indexOf("fiyat") !== -1 || hTxt.indexOf("price") !== -1 || hTxt.indexOf("ucret") !== -1)) {
                    amountFallbackIdx = i;
                }
            }
            if (hTxt.indexOf("order") !== -1 && hTxt.indexOf("issue") === -1 && hTxt.indexOf("value") === -1) {
                if (hTxt === "order" || hTxt.indexOf("order id") !== -1 || hRaw.indexOf("#") !== -1) orderIdx = i;
            }
        }
        if (amountIdx === -1) amountIdx = amountFallbackIdx;
        return { musteriIdx: musteriIdx, stageIdx: stageIdx, amountIdx: amountIdx, orderIdx: orderIdx };
    }

    // ==========================================
    // PANEL ARAYÜZÜ
    // ==========================================
    function switchPanelTab(tabName) {
        aktifPanelSekme = tabName;
        var bT = document.getElementById("ys-f-nav-takip");
        var bA = document.getElementById("ys-f-nav-ayar");
        var pT = document.getElementById("ys-f-pane-takip");
        var pA = document.getElementById("ys-f-pane-ayar");
        if (!bT || !bA || !pT || !pA) return;
        bT.classList.toggle("active", tabName === "takip");
        bA.classList.toggle("active", tabName === "ayar");
        pT.classList.toggle("active", tabName === "takip");
        pA.classList.toggle("active", tabName === "ayar");
    }

    function syncMuteUI() {
        var muted = localStorage.getItem("YS_SOUND_MUTED") === "true";
        var remMs = getSnoozeRemainMs();
        var snoozeOn = remMs > 0;
        var remDk = Math.ceil(remMs / 60000);
        var qm = document.getElementById("ys-f-quick-mute");
        var m2 = document.getElementById("ys-f-mute-btn");
        var sb = document.getElementById("ys-f-snooze-btn");
        var sba = document.getElementById("ys-f-snooze-ayar-btn");
        if (qm) qm.innerText = muted ? "🔇 Sessiz" : "🔊 Ses";
        if (m2) m2.innerText = muted ? "🔇 Sessiz" : "🔊 Açık";
        if (sb) {
            sb.classList.toggle("active", snoozeOn);
            sb.innerText = snoozeOn ? ("⏱ " + remDk + " dk") : "15 dk";
            sb.title = snoozeOn ? ("Ses " + remDk + " dakika daha kapalı — açmak için tıklayın") : "Alarm sesini 15 dakika ertele";
        }
        if (sba) {
            sba.innerText = snoozeOn ? ("⏱ Ertele (" + remDk + " dk)") : "⏱ 15 dk Sustur";
        }
    }

    function adminUIStateGuncelle() {
        var card = document.getElementById("ys-f-admin-card");
        var box = document.getElementById("ys-f-admin-content");
        var btn = document.getElementById("ys-f-admin-mode-btn");
        var note = document.getElementById("ys-f-admin-note");
        var badge = document.getElementById("ys-f-admin-state-badge");
        var clrStore = document.getElementById("ys-f-clear-store-btn");
        if (card) card.classList.toggle("unlocked", adminModeAktif);
        if (box) box.classList.toggle("open", adminModeAktif);
        if (btn) {
            btn.classList.toggle("unlocked", adminModeAktif);
            btn.innerText = adminModeAktif ? "🔓 Admin Paneli Açık (Kilitle)" : "🔒 Merkez Admin Panelini Aç";
        }
        if (badge) {
            badge.innerText = adminModeAktif ? "AÇIK" : "KİLİTLİ";
        }
        if (note) {
            note.innerText = adminModeAktif
                ? "Admin yetkisi bu sekme yenilenene/kapanana kadar açıktır."
                : "Toplu temizlik, yedekleme, yeni mağaza, KVKK Hash-Only, Slack ve başka şube kaydı silme için şifre gerekir.";
        }
        if (clrStore) {
            clrStore.innerText = "🗑️ Şube Temizle";
        }
        var lHint = document.getElementById("ys-f-list-lock-hint");
        if (lHint) lHint.innerText = adminModeAktif ? "🔓 Tüm şubeler açık" : "🔒 Diğer şubeler";
    }

    function initFraudSystem() {
        try {
            injectStyles();
            var targetBody = document.documentElement;
            if (!targetBody || document.getElementById("ys-fraud-panel")) return;

            var magazalar = getMagazalar();
            var savedDepo = getAktifMagaza();
            var isMinimized = localStorage.getItem("YS_PANEL_MINIMIZED") === "true";
            var soundMode = localStorage.getItem("YS_SOUND_MODE") || "siren";
            var maskNames = localStorage.getItem("YS_MASK_NAMES") === "true";
            var desktopNotif = localStorage.getItem("YS_DESKTOP_NOTIF") === "true";
            var slackAuto = localStorage.getItem("YS_SLACK_AUTO") === "true";
            var savedActor = localStorage.getItem("YS_ACTOR_NAME") || "";
            var savedWebhook = localStorage.getItem("YS_SLACK_WEBHOOK") || "";
            var optionsHtml = buildMagazaOptionsHtml(magazalar, savedDepo);
            var catOptionsHtml = VAKA_KATEGORILERI.map(function(c) {
                return '<option value="' + escapeHtml(c) + '">' + escapeHtml(c) + '</option>';
            }).join("");

            var panel = document.createElement("div");
            panel.id = "ys-fraud-panel";
            if (isMinimized) panel.classList.add("minimized");

            panel.innerHTML =
                '<div id="ys-f-header">' +
                    '<div class="ys-f-brand">' +
                        '<span id="ys-f-cloud-dot" title="Firebase Bulut Bağlantısı"></span>' +
                        '<span class="ys-f-wordmark">yemeksepeti</span>' +
                        '<span class="ys-f-market-pill">market</span>' +
                    '</div>' +
                    '<div class="ys-f-hdr-right">' +
                        '<span id="ys-f-badge" title="Bu Şube / Toplam Havuz">0 / 0</span>' +
                        '<button id="ys-f-toggle-btn" title="Küçült / Genişlet (Alt+F)">' + (isMinimized ? '▲' : '—') + '</button>' +
                    '</div>' +
                '</div>' +
                '<div id="ys-f-tabs">' +
                    '<div class="ys-f-nav-track">' +
                        '<button class="ys-f-nav-btn active" id="ys-f-nav-takip">Fraud Takip</button>' +
                        '<button class="ys-f-nav-btn" id="ys-f-nav-ayar">Ayarlar &amp; Admin</button>' +
                    '</div>' +
                '</div>' +
                '<div id="ys-f-body">' +
                    // ===== SEKME 1: TAKİP =====
                    '<div class="ys-f-pane active" id="ys-f-pane-takip">' +
                        '<div class="ys-f-status-row">' +
                            '<div id="ys-f-tab-status" class="ys-tab-inactive"><span class="ys-f-pulse"></span><span id="ys-f-status-txt">Kontrol ediliyor...</span></div>' +
                            '<button id="ys-f-snooze-btn" title="Alarm sesini 15 dakika ertele">15 dk</button>' +
                            '<button id="ys-f-quick-mute" title="Alarm sesini aç/kapat">🔊 Ses</button>' +
                        '</div>' +
                        '<div id="ys-f-live-strip" title="Canlı çevrimiçi panel sayısı — yenilemek için tıklayın">' +
                            '<div class="ys-f-live-left"><span class="ys-f-live-dot"></span><span id="ys-f-live-txt">Canlı panel sayısı yükleniyor...</span></div>' +
                            '<span class="ys-f-live-ref">↻</span>' +
                        '</div>' +
                        '<div class="ys-f-kpi-row">' +
                            '<div class="ys-f-kpi-card risk">' +
                                '<div class="ys-f-kpi-lbl">Bugün (Şube)</div>' +
                                '<div class="ys-f-kpi-val" id="ys-f-kpi-today-val">₺0,00</div>' +
                                '<div class="ys-f-kpi-sub" id="ys-f-kpi-today-sub">0 eşleşen sipariş</div>' +
                            '</div>' +
                            '<div class="ys-f-kpi-card">' +
                                '<div class="ys-f-kpi-lbl">Aktif Risk</div>' +
                                '<div class="ys-f-kpi-val" id="ys-f-kpi-risk-val">₺0,00</div>' +
                                '<div class="ys-f-kpi-sub" id="ys-f-kpi-risk-sub">Bu ay TR: 0 • ₺0,00</div>' +
                            '</div>' +
                        '</div>' +
                        '<div class="ys-f-card">' +
                            '<div class="ys-f-card-title"><span>Hızlı Kara Liste Ekle</span><span style="font-weight:600;color:#9ca3af;text-transform:none;">v' + PANEL_VERSION + '</span></div>' +
                            '<div class="ys-f-group">' +
                                '<input type="text" id="ys-f-input" placeholder="Müşteri Adı Soyadı...">' +
                                '<button class="ys-f-btn-primary" id="ys-f-add">Ekle</button>' +
                            '</div>' +
                            '<div class="ys-f-group">' +
                                '<select id="ys-f-cat-select" title="Vaka Kategorisi">' + catOptionsHtml + '</select>' +
                                '<input type="text" id="ys-f-note-input" placeholder="Kısa not (opsiyonel)">' +
                            '</div>' +
                        '</div>' +
                        '<div class="ys-f-filter-bar">' +
                            '<input type="text" id="ys-f-search-inp" placeholder="🔍 İsim, mağaza veya kategori ara...">' +
                            '<div class="ys-f-scope-wrap">' +
                                '<button class="ys-f-scope-btn active" id="ys-f-scope-store" title="Yalnızca seçili şube">Şube</button>' +
                                '<button class="ys-f-scope-btn" id="ys-f-scope-all" title="Tüm Türkiye havuzu">Tümü</button>' +
                            '</div>' +
                        '</div>' +
                        '<div class="ys-f-list-hint"><span>Kendi şube kaydınızı <strong>✕</strong> ile silebilirsiniz.</span><span id="ys-f-list-lock-hint">🔒 Diğer şubeler</span></div>' +
                        '<div id="ys-f-list"></div>' +
                    '</div>' +
                    // ===== SEKME 2: AYARLAR & ADMİN =====
                    '<div class="ys-f-pane" id="ys-f-pane-ayar">' +
                        '<div class="ys-f-card">' +
                            '<div class="ys-f-card-title">' +
                                '<span>Aktif Mağaza (25 İl / 101)</span>' +
                                '<span id="ys-f-detect-store" class="ys-f-link-blue" style="margin-right:0 !important;">Sayfadan Al</span>' +
                            '</div>' +
                            '<div class="ys-f-group">' +
                                '<select id="ys-f-depo-select">' + optionsHtml + '</select>' +
                            '</div>' +
                        '</div>' +
                        '<div class="ys-f-card">' +
                            '<div class="ys-f-card-title"><span>Alarm &amp; Ses Ayarı</span></div>' +
                            '<div class="ys-f-group">' +
                                '<button class="ys-f-btn-sub" id="ys-f-test-sound" style="flex:1;">📢 Alarm Test</button>' +
                                '<select id="ys-f-sound-mode" style="width:104px;flex:none;">' +
                                    '<option value="siren" ' + (soundMode === 'siren' ? 'selected' : '') + '>🚨 Siren</option>' +
                                    '<option value="bip" ' + (soundMode === 'bip' ? 'selected' : '') + '>🔔 Bip</option>' +
                                '</select>' +
                            '</div>' +
                            '<div class="ys-f-group" style="margin-bottom:0;">' +
                                '<button class="ys-f-btn-sub" id="ys-f-snooze-ayar-btn" style="flex:1;" title="15 dakika ertele">⏱ 15 dk Sustur</button>' +
                                '<button class="ys-f-btn-sub" id="ys-f-mute-btn" style="flex:1;">🔊 Açık</button>' +
                            '</div>' +
                        '</div>' +
                        '<div class="ys-f-card">' +
                            '<div class="ys-f-card-title"><span>Görünüm &amp; Operatör</span></div>' +
                            '<label class="ys-f-check-lbl"><input type="checkbox" id="ys-f-mask-chk" ' + (maskNames ? 'checked' : '') + '> İsimleri maskeli göster (D*** T***)</label>' +
                            '<label class="ys-f-check-lbl"><input type="checkbox" id="ys-f-desktop-notif" ' + (desktopNotif ? 'checked' : '') + '> Masaüstü bildirimi (sekme arkadayken)</label>' +
                            '<div class="ys-f-group"><input type="text" id="ys-f-actor-inp" value="' + escapeHtml(savedActor) + '" placeholder="Adınız (Audit Log için opsiyonel)"></div>' +
                        '</div>' +
                        '<div class="ys-f-admin-card" id="ys-f-admin-card">' +
                            '<div class="ys-f-card-title">' +
                                '<span>Merkez Admin Paneli</span>' +
                                '<span class="ys-f-admin-badge" id="ys-f-admin-state-badge">KİLİTLİ</span>' +
                            '</div>' +
                            '<button class="ys-f-admin-btn" id="ys-f-admin-mode-btn">🔒 Merkez Admin Panelini Aç</button>' +
                            '<div class="ys-f-admin-note" id="ys-f-admin-note">Toplu temizlik, yedekleme, yeni mağaza, KVKK Hash-Only, Slack ve başka şube kaydı silme için şifre gerekir.</div>' +
                            '<div id="ys-f-admin-content">' +
                                '<div class="ys-f-admin-subcard">' +
                                    '<div class="ys-f-card-title"><span>Yeni Mağaza Ekle</span><span id="ys-f-toggle-new-store" class="ys-f-link-sm">+ Aç / Kapat</span></div>' +
                                    '<div id="ys-f-new-store-box" class="ys-f-group" style="display:none;">' +
                                        '<input type="text" id="ys-f-new-store-inp" placeholder="Örn: Karşıyaka (İzmir)">' +
                                        '<button class="ys-f-btn-primary" id="ys-f-new-store-save">Kaydet</button>' +
                                    '</div>' +
                                '</div>' +
                                '<div class="ys-f-admin-subcard">' +
                                    '<div class="ys-f-card-title"><span>Yedek &amp; Toplu Temizlik</span></div>' +
                                    '<div class="ys-f-tools-row" style="margin-bottom:6px;">' +
                                        '<button class="ys-f-tools-btn" id="ys-f-exp-btn">📥 Yedek İndir</button>' +
                                        '<button class="ys-f-tools-btn" id="ys-f-imp-btn">📤 Yedek Yükle</button>' +
                                        '<input type="file" id="ys-f-file-inp" accept=".json" style="display:none;">' +
                                    '</div>' +
                                    '<div class="ys-f-tools-row">' +
                                        '<button class="ys-f-danger-btn" id="ys-f-clear-store-btn" style="flex:1;">🗑️ Şube Temizle</button>' +
                                        '<button class="ys-f-danger-btn" id="ys-f-clear-all-btn" style="flex:1;">⚠️ Tüm Havuz</button>' +
                                    '</div>' +
                                '</div>' +
                                '<div class="ys-f-admin-subcard">' +
                                    '<div class="ys-f-card-title"><span>KVKK &amp; Slack Ayarları</span></div>' +
                                    '<label class="ys-f-check-lbl"><input type="checkbox" id="ys-f-kvkk-hash" ' + (bulutAyarlar.kvkkHashOnly ? 'checked' : '') + '> KVKK Hash-Only Kayıt (Yeni kayıtlar)</label>' +
                                    '<div class="ys-f-group"><input type="password" id="ys-f-slack-inp" value="' + escapeHtml(savedWebhook) + '" placeholder="Slack Webhook URL (yerel saklanır)"></div>' +
                                    '<div class="ys-f-group" style="margin-bottom:0;">' +
                                        '<label class="ys-f-check-lbl" style="margin:0;flex:1;"><input type="checkbox" id="ys-f-slack-auto" ' + (slackAuto ? 'checked' : '') + '> Oto Slack bildirimi</label>' +
                                        '<button class="ys-f-btn-sub" id="ys-f-slack-test">Slack Test</button>' +
                                    '</div>' +
                                '</div>' +
                            '</div>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
                '<div id="ys-f-edit-modal">' +
                    '<div class="ys-f-modal-card">' +
                        '<div class="ys-f-modal-title">Kaydı Düzenle</div>' +
                        '<div class="ys-f-modal-sub" id="ys-f-edit-sub">—</div>' +
                        '<div class="ys-f-group"><select id="ys-f-edit-cat">' + catOptionsHtml + '</select></div>' +
                        '<div class="ys-f-group"><input type="text" id="ys-f-edit-note" placeholder="Kısa not..."></div>' +
                        '<div class="ys-f-group" style="margin-bottom:0;">' +
                            '<button class="ys-f-btn-sub" id="ys-f-edit-cancel" style="flex:1;">İptal</button>' +
                            '<button class="ys-f-btn-primary" id="ys-f-edit-save" style="flex:1;">Kaydet</button>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
                '<div id="ys-f-footer">' +
                    '<div class="ys-f-action-row">' +
                        '<a href="' + FORM_URL + '" target="_blank" rel="noopener noreferrer" id="ys-f-form-link" class="ys-f-form-btn">📋 Fraud Formu</a>' +
                        '<a href="' + RAPOR_URL + '" target="_blank" rel="noopener noreferrer" class="ys-f-report-btn">📊 Canlı Rapor</a>' +
                    '</div>' +
                '</div>';

            targetBody.appendChild(panel);
            makeDraggable(panel, document.getElementById("ys-f-header"));

            // Event Bindings
            function togglePanelMinimize() {
                var p = document.getElementById("ys-fraud-panel");
                var tb = document.getElementById("ys-f-toggle-btn");
                if (!p || !tb) return;
                var min = p.classList.toggle("minimized");
                localStorage.setItem("YS_PANEL_MINIMIZED", min.toString());
                tb.innerText = min ? "▲" : "—";
            }
            window._ysToggleFraudPanel = togglePanelMinimize;
            document.getElementById("ys-f-toggle-btn").onclick = function(e) {
                e.stopPropagation();
                togglePanelMinimize();
            };

            document.getElementById("ys-f-nav-takip").onclick = function() { switchPanelTab("takip"); };
            document.getElementById("ys-f-nav-ayar").onclick = function() { switchPanelTab("ayar"); };
            document.getElementById("ys-f-live-strip").onclick = function() { nabizCek(true); };

            document.getElementById("ys-f-scope-store").onclick = function() {
                listeGorunumKapsami = "store";
                this.classList.add("active");
                document.getElementById("ys-f-scope-all").classList.remove("active");
                renderListe(document.getElementById("ys-f-search-inp").value);
            };
            document.getElementById("ys-f-scope-all").onclick = function() {
                listeGorunumKapsami = "all";
                this.classList.add("active");
                document.getElementById("ys-f-scope-store").classList.remove("active");
                renderListe(document.getElementById("ys-f-search-inp").value);
            };

            document.getElementById("ys-f-detect-store").onclick = function() {
                var found = detectStoreFromPage();
                if (found) {
                    localStorage.setItem("YS_USER_DEPO", found);
                    magazaSelectGuncelle();
                    renderListe(document.getElementById("ys-f-search-inp").value);
                    sayacGuncelle();
                    nabizGonder(true);
                    toastGoster("📍 Sayfadan seçildi: " + found);
                } else {
                    toastGoster("⚠️ Üst menüde mağaza adı bulunamadı.");
                }
            };

            document.getElementById("ys-f-toggle-new-store").onclick = function() {
                var box = document.getElementById("ys-f-new-store-box");
                box.style.display = (box.style.display === "none") ? "flex" : "none";
            };

            document.getElementById("ys-f-new-store-save").onclick = function() {
                if (!adminModeAktif) { toastGoster("🔒 Önce Merkez Admin Panelini açın."); return; }
                var inp = document.getElementById("ys-f-new-store-inp");
                var yeniMagaza = inp.value.trim();
                if (!yeniMagaza) return;
                var mList = getMagazalar();
                if (!mList.includes(yeniMagaza)) {
                    mList.push(yeniMagaza);
                    setMagazalar(mList);
                    localStorage.setItem("YS_USER_DEPO", yeniMagaza);
                    magazaSelectGuncelle();
                    renderListe();
                    sayacGuncelle();
                    auditLogYaz("MAGAZA_EKLE", { note: "Yeni mağaza: " + yeniMagaza });
                    nabizGonder(true);
                    toastGoster("🏢 Yeni mağaza buluta eklendi: " + yeniMagaza);
                } else {
                    toastGoster("⚠️ Bu mağaza zaten listede mevcut!");
                }
                inp.value = "";
                document.getElementById("ys-f-new-store-box").style.display = "none";
            };

            function toggleMute() {
                var currentMute = localStorage.getItem("YS_SOUND_MUTED") === "true";
                localStorage.setItem("YS_SOUND_MUTED", (!currentMute).toString());
                if (currentMute) localStorage.removeItem("YS_SOUND_SNOOZE_UNTIL");
                syncMuteUI();
            }
            function toggleSnooze15() {
                if (getSnoozeRemainMs() > 0) {
                    localStorage.removeItem("YS_SOUND_SNOOZE_UNTIL");
                    snoozeBitisiOnceki = 0;
                    toastGoster("🔊 Alarm sesi tekrar açıldı.");
                } else {
                    var until = Date.now() + SNOOZE_MS;
                    localStorage.setItem("YS_SOUND_SNOOZE_UNTIL", String(until));
                    snoozeBitisiOnceki = until;
                    toastGoster("⏱ Alarm sesi 15 dakika ertelendi.");
                }
                syncMuteUI();
            }
            document.getElementById("ys-f-quick-mute").onclick = toggleMute;
            document.getElementById("ys-f-mute-btn").onclick = toggleMute;
            document.getElementById("ys-f-snooze-btn").onclick = toggleSnooze15;
            document.getElementById("ys-f-snooze-ayar-btn").onclick = toggleSnooze15;

            document.getElementById("ys-f-edit-cancel").onclick = kayitDuzenleModalKapat;
            document.getElementById("ys-f-edit-modal").onclick = function(e) {
                if (e.target === this) kayitDuzenleModalKapat();
            };
            document.getElementById("ys-f-edit-save").onclick = function() {
                var ref = duzenlenenKayitRef;
                if (!ref) return;
                var yeniKat = document.getElementById("ys-f-edit-cat").value;
                var yeniNot = document.getElementById("ys-f-edit-note").value.trim().slice(0, 180);
                var hedefId = ref.id || "";
                var hedefHash = ref.hash || "";
                var hedefNorm = ref.name ? norm(ref.name) : "";
                var hedefStore = norm(ref.store);
                var shown = displayNameFor(ref);
                bulutListeMutasyon(function(cloudList) {
                    return cloudList.map(function(x) {
                        var match = false;
                        if (hedefId && x.id && x.id === hedefId) match = true;
                        else if (norm(x.store) === hedefStore) {
                            if (hedefHash && x.hash && x.hash === hedefHash) match = true;
                            else if (hedefNorm && x.name && norm(x.name) === hedefNorm) match = true;
                        }
                        if (!match) return x;
                        return Object.assign({}, x, {
                            category: yeniKat,
                            note: yeniNot,
                            updatedAt: new Date().toISOString(),
                            updatedBy: getActorName()
                        });
                    });
                }, false, function() {
                    auditLogYaz("DUZENLE", {
                        targetMasked: ref.nameMasked || maskName(shown),
                        targetHash: hedefHash,
                        category: yeniKat,
                        note: (yeniNot ? ("Not: " + yeniNot + " • ") : "") + "Şube: " + ref.store
                    });
                    kayitDuzenleModalKapat();
                    toastGoster("✎ Kayıt güncellendi: " + shown);
                });
            };
            document.getElementById("ys-f-edit-note").onkeydown = function(e) {
                if (e.key === "Enter") document.getElementById("ys-f-edit-save").click();
                if (e.key === "Escape") kayitDuzenleModalKapat();
            };

            document.getElementById("ys-f-desktop-notif").onchange = function() {
                var chk = this;
                if (!chk.checked) {
                    localStorage.setItem("YS_DESKTOP_NOTIF", "false");
                    toastGoster("ℹ️ Masaüstü bildirimleri kapatıldı.");
                    return;
                }
                if (!("Notification" in window)) {
                    chk.checked = false;
                    toastGoster("⚠️ Bu tarayıcı masaüstü bildirimini desteklemiyor.");
                    return;
                }
                if (Notification.permission === "granted") {
                    localStorage.setItem("YS_DESKTOP_NOTIF", "true");
                    toastGoster("🔔 Masaüstü bildirimleri aktif!");
                } else if (Notification.permission === "denied") {
                    chk.checked = false;
                    toastGoster("⚠️ Tarayıcı bildirim izni engellenmiş. Adres çubuğundaki kilit simgesinden izin verin.", 4500);
                } else {
                    Notification.requestPermission().then(function(perm) {
                        if (perm === "granted") {
                            localStorage.setItem("YS_DESKTOP_NOTIF", "true");
                            toastGoster("🔔 Masaüstü bildirimleri aktif!");
                        } else {
                            chk.checked = false;
                            localStorage.setItem("YS_DESKTOP_NOTIF", "false");
                            toastGoster("⚠️ Bildirim izni verilmedi.");
                        }
                    });
                }
            };

            document.getElementById("ys-f-sound-mode").onchange = function() {
                localStorage.setItem("YS_SOUND_MODE", this.value);
            };
            document.getElementById("ys-f-search-inp").oninput = function() {
                renderListe(this.value);
            };
            document.getElementById("ys-f-test-sound").onclick = acilDurumAlarmiCal;

            document.getElementById("ys-f-add").onclick = function() {
                var inp = document.getElementById("ys-f-input");
                var noteInp = document.getElementById("ys-f-note-input");
                var catSel = document.getElementById("ys-f-cat-select");
                var val = inp.value.trim();
                if (val) {
                    musteriKayitEkle(val, catSel.value, noteInp.value.trim(), "", false);
                    inp.value = "";
                    noteInp.value = "";
                }
            };
            document.getElementById("ys-f-input").onkeydown = function(e) {
                if (e.key === "Enter") document.getElementById("ys-f-add").click();
            };

            document.getElementById("ys-f-form-link").onclick = function() {
                var kopya = sonYakalamaOzeti || ("Mağaza: " + getAktifMagaza() + " | Tarih: " + new Date().toLocaleString("tr-TR"));
                try {
                    if (navigator.clipboard) navigator.clipboard.writeText(kopya).catch(function() {});
                } catch(e) {}
                toastGoster("📋 Vaka özeti panoya kopyalandı, form açılıyor...");
            };

            document.getElementById("ys-f-exp-btn").onclick = function() {
                if (!adminModeAktif) { toastGoster("🔒 Önce Merkez Admin Panelini açın."); return; }
                var blob = new Blob([JSON.stringify(getListe(), null, 2)], { type: 'application/json' });
                var a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = "Fraud_Bulut_Yedek_" + getBugunAnahtari() + ".json";
                a.click();
            };
            document.getElementById("ys-f-imp-btn").onclick = function() {
                if (!adminModeAktif) { toastGoster("🔒 Önce Merkez Admin Panelini açın."); return; }
                document.getElementById("ys-f-file-inp").click();
            };

            document.getElementById("ys-f-clear-store-btn").onclick = function() {
                if (!adminModeAktif) { toastGoster("🔒 Önce Merkez Admin Panelini açın."); return; }
                var aktifMagaza = getAktifMagaza();
                if (!confirm("⚠️ Yalnızca '" + aktifMagaza + "' mağazasının eklediği tüm kayıtlar silinecek. Emin misiniz?")) return;
                bulutListeMutasyon(function(cloudList) {
                    return cloudList.filter(function(x) { return norm(x.store) !== norm(aktifMagaza); });
                }, true, function() {
                    auditLogYaz("TEMIZLE", { note: "Admin tarafından şube kayıtları temizlendi: " + aktifMagaza });
                    toastGoster("🗑️ " + aktifMagaza + " kayıtları temizlendi.");
                });
            };

            document.getElementById("ys-f-clear-all-btn").onclick = function() {
                if (!adminModeAktif) { toastGoster("🔒 Önce Merkez Admin Panelini açın."); return; }
                if (!confirm("⚠️ DİKKAT: TÜM TÜRKİYE ortak bulut havuzu silinecek! Devam edilsin mi?")) return;
                if (!confirm("Son onay: 101 mağazanın tüm kayıtları silinsin mi?")) return;
                bulutListeMutasyon(function() { return []; }, true, function() {
                    tespitEdilenler.clear();
                    auditLogYaz("TEMIZLE", { note: "Merkez Admin tarafından TÜM havuz temizlendi" });
                    toastGoster("🗑️ Tüm bulut havuzu temizlendi.");
                });
            };

            document.getElementById("ys-f-file-inp").onchange = function(e) {
                var file = e.target.files[0];
                if (!file) return;
                var reader = new FileReader();
                reader.onload = function(evt) {
                    try {
                        var imported = normalizeKayitlar(JSON.parse(evt.target.result));
                        if (imported.length === 0) {
                            alert("❌ Dosyada geçerli kayıt bulunamadı!");
                            return;
                        }
                        bulutListeMutasyon(function(cloudList) {
                            var existingKeys = new Set();
                            cloudList.forEach(function(x) {
                                existingKeys.add(norm(x.store) + "|" + (x.hash || norm(x.name || "")));
                            });
                            var eklenecek = [];
                            imported.forEach(function(x) {
                                var k = norm(x.store) + "|" + (x.hash || norm(x.name || ""));
                                if (!existingKeys.has(k)) {
                                    existingKeys.add(k);
                                    eklenecek.push(x);
                                }
                            });
                            auditLogYaz("ICE_AKTAR", { note: eklenecek.length + " yeni kayıt içe aktarıldı" });
                            toastGoster("☁️ " + eklenecek.length + " yeni kayıt havuza eklendi!");
                            return eklenecek.concat(cloudList);
                        }, false);
                    } catch(err) { alert("❌ Geçersiz JSON dosyası!"); }
                    e.target.value = "";
                };
                reader.readAsText(file);
            };

            document.getElementById("ys-f-depo-select").onchange = function() {
                localStorage.setItem("YS_USER_DEPO", this.value);
                renderListe(document.getElementById("ys-f-search-inp").value);
                sayacGuncelle();
                nabizGonder(true);
                toastGoster("📍 Aktif Mağaza: " + this.value);
            };
            document.getElementById("ys-f-mask-chk").onchange = function() {
                localStorage.setItem("YS_MASK_NAMES", this.checked.toString());
                renderListe(document.getElementById("ys-f-search-inp").value);
            };
            document.getElementById("ys-f-kvkk-hash").onchange = function() {
                var targetState = this.checked;
                if (!adminModeAktif) {
                    this.checked = bulutAyarlar.kvkkHashOnly;
                    return;
                }
                if (targetState && !confirm("KVKK Hash-Only Modu açıldığında YENİ eklenen kayıtlar açık isim yerine yalnızca SHA-256 özeti + maskeli isim olarak kaydedilir.\n(Tüm mağazaların v2.4 sürümünü kullandığından emin olun.)\nDevam edilsin mi?")) {
                    this.checked = false;
                    return;
                }
                bulutAyarlar.kvkkHashOnly = targetState;
                fetch(FIREBASE_URL + "/ys_ayarlar.json", {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ kvkkHashOnly: targetState, updatedAt: new Date().toISOString() })
                }).then(function(res) {
                    if (!res.ok) throw new Error("HTTP " + res.status);
                    auditLogYaz("KVKK_MOD", { note: "kvkkHashOnly=" + targetState });
                    toastGoster(targetState ? "🔒 KVKK Hash-Only Modu AKTİF!" : "ℹ️ KVKK Hash-Only Modu kapatıldı.");
                }).catch(function(err) {
                    toastGoster("⚠️ Ayar kaydedilemedi (" + (err && err.message ? err.message : "hata") + ").");
                });
            };
            document.getElementById("ys-f-actor-inp").onchange = function() {
                localStorage.setItem("YS_ACTOR_NAME", this.value.trim());
                nabizGonder(true);
                toastGoster("👤 Operatör adı kaydedildi.");
            };
            document.getElementById("ys-f-slack-inp").onchange = function() {
                if (!adminModeAktif) { toastGoster("🔒 Önce Merkez Admin Panelini açın."); return; }
                localStorage.setItem("YS_SLACK_WEBHOOK", this.value.trim());
                toastGoster("🔗 Slack Webhook kaydedildi (yerel).");
            };
            document.getElementById("ys-f-slack-auto").onchange = function() {
                if (!adminModeAktif) { this.checked = localStorage.getItem("YS_SLACK_AUTO") === "true"; toastGoster("🔒 Önce Merkez Admin Panelini açın."); return; }
                localStorage.setItem("YS_SLACK_AUTO", this.checked.toString());
            };
            document.getElementById("ys-f-slack-test").onclick = function() {
                if (!adminModeAktif) { toastGoster("🔒 Önce Merkez Admin Panelini açın."); return; }
                slackGonder("🧪 *Yemeksepeti Market Fraud Takip Test*\nMağaza: " + getAktifMagaza() + "\nSürüm: v" + PANEL_VERSION + "\nTarih: " + new Date().toLocaleString("tr-TR"), true);
            };
            document.getElementById("ys-f-admin-mode-btn").onclick = function() {
                if (adminModeAktif) {
                    adminModeAktif = false;
                    adminUIStateGuncelle();
                    renderListe(document.getElementById("ys-f-search-inp").value);
                    toastGoster("🔒 Merkez Admin Paneli kilitlendi.");
                } else if (adminDogrula()) {
                    adminModeAktif = true;
                    adminUIStateGuncelle();
                    renderListe(document.getElementById("ys-f-search-inp").value);
                    toastGoster("🔓 Merkez Admin Paneli açıldı (sekme kapanana kadar).");
                }
            };

            syncMuteUI();
            adminUIStateGuncelle();
            renderListe();
            sayacGuncelle();
            nabizUIYansit();
        } catch(e) {}
    }

    // ==========================================
    // DÖNGÜLER
    // ==========================================
    function korumaDongusu() {
        if (!document.getElementById("ys-fraud-panel")) {
            initFraudSystem();
        }
        setTimeout(korumaDongusu, 1000);
    }
    korumaDongusu();

    buluttanCek(true);
    function bulutDongusu() {
        buluttanCek(false);
        setTimeout(bulutDongusu, 30000);
    }
    setTimeout(bulutDongusu, 30000);

    nabizGonder(true);
    function nabizDongusu() {
        nabizGonder(false);
        if (!document.hidden) nabizCek(false);
        setTimeout(nabizDongusu, NABIZ_INTERVAL_MS);
    }
    setTimeout(nabizDongusu, NABIZ_INTERVAL_MS);

    window.addEventListener("pagehide", nabizSilCikis);

    document.addEventListener("keydown", function(e) {
        try {
            if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "f" || e.key === "F" || e.code === "KeyF")) {
                e.preventDefault();
                if (window._ysToggleFraudPanel) window._ysToggleFraudPanel();
            }
        } catch(err) {}
    });

    setInterval(function() {
        var storedUntil = Number(localStorage.getItem("YS_SOUND_SNOOZE_UNTIL")) || 0;
        if (storedUntil > 0 && Date.now() >= storedUntil) {
            localStorage.removeItem("YS_SOUND_SNOOZE_UNTIL");
            snoozeBitisiOnceki = 0;
            syncMuteUI();
            toastGoster("🔔 15 dakikalık erteleme bitti — alarm sesi tekrar açık.");
        } else if (storedUntil > 0) {
            syncMuteUI();
        }
    }, 10000);

    document.addEventListener("visibilitychange", function() {
        if (!document.hidden) {
            buluttanCek(false);
            if ((Date.now() - sonNabizGonderim) > 20000) nabizGonder(false);
            nabizCek(false);
        }
    });

    // ==========================================
    // ANA TARAMA DÖNGÜSÜ
    // ==========================================
    function extractRowData(rowEl, idxObj) {
        var cells = rowEl.querySelectorAll('td, div[role="gridcell"]');
        if (!cells || cells.length <= idxObj.musteriIdx) return null;

        var siparisCell = cells[idxObj.orderIdx] || cells[0];
        var siparisMatch = (siparisCell.innerText || "").match(/[a-z0-9]{3,6}-[0-9]{3,6}-[a-z0-9]{3,6}/i);
        if (!siparisMatch) return null;
        var orderKey = siparisMatch[0].replace(/^#/, "").trim();

        var musteriCell = cells[idxObj.musteriIdx];
        if (!musteriCell) return null;
        var cloneCell = musteriCell.cloneNode(true);
        cloneCell.querySelectorAll("button, span.ys-f-alert-badge, span.ys-f-repeat-badge, div.ys-f-res-wrap, span.ys-f-res-wrap").forEach(function(b) { b.remove(); });
        var rawName = (cloneCell.innerText || cloneCell.textContent || "").trim();
        if (!rawName || rawName.length < 2 || rawName === "—" || rawName === "-") return null;

        var stageRaw = (idxObj.stageIdx !== -1 && cells[idxObj.stageIdx]) ? (cells[idxObj.stageIdx].innerText || "").replace(/\s+/g, " ").trim() : "";
        var stageNorm = norm(stageRaw);
        var amountRaw = (idxObj.amountIdx !== -1 && cells[idxObj.amountIdx]) ? (cells[idxObj.amountIdx].innerText || "").replace(/\s+/g, " ").trim() : "";
        var amountVal = parseTutar(amountRaw);
        if (amountVal <= 0) {
            for (var ci = 0; ci < cells.length; ci++) {
                if (ci === idxObj.orderIdx || ci === idxObj.musteriIdx || ci === idxObj.stageIdx) continue;
                var cTxt = (cells[ci].innerText || "").replace(/\s+/g, " ").trim();
                if (!cTxt || cTxt.length > 40) continue;
                if (/(?:₺|\bTL\b|\bTRY\b)/i.test(cTxt)) {
                    var cVal = parseTutar(cTxt);
                    if (cVal > 0) {
                        amountRaw = cTxt;
                        amountVal = cVal;
                        break;
                    }
                }
            }
        }

        return {
            rowEl: rowEl,
            siparisCell: siparisCell,
            musteriCell: musteriCell,
            orderKey: orderKey,
            rawName: rawName,
            musteriNorm: norm(rawName),
            stageRaw: stageRaw,
            stageNorm: stageNorm,
            amountRaw: amountRaw || "—",
            amountVal: amountVal
        };
    }

    function taramaTekTur() {
        try {
            var pageState = detectPageMode();
            var statusWrap = document.getElementById("ys-f-tab-status");
            var statusTxt = document.getElementById("ys-f-status-txt");
            if (statusWrap && statusTxt) {
                statusWrap.className = pageState.active ? "ys-tab-active" : "ys-tab-inactive";
                statusTxt.innerText = pageState.label;
            }
            if (pageState.mode !== sonNabizSayfaModu) {
                nabizGonder(false);
            }
            if (!pageState.active) return;

            var TUM_BULUT_LISTESI = getListe();
            var idxObj = getSutunIndeksleri();
            var rows = document.querySelectorAll('table tbody tr, div[role="row"]');
            var parsedRows = [];
            var cancelCounts = {};
            var nowMs = Date.now();
            var cancelDegisti = false;
            Object.keys(cancelGecmisi24s).forEach(function(mKey) {
                var grp = cancelGecmisi24s[mKey];
                Object.keys(grp).forEach(function(ok) {
                    if ((nowMs - grp[ok]) > CANCEL_24H_MS) {
                        delete grp[ok];
                        cancelDegisti = true;
                    }
                });
                if (Object.keys(grp).length === 0) {
                    delete cancelGecmisi24s[mKey];
                    cancelDegisti = true;
                }
            });

            rows.forEach(function(rowEl) {
                var r = extractRowData(rowEl, idxObj);
                if (!r) return;
                parsedRows.push(r);
                queueHash(r.musteriNorm);
                var iptalMi = (pageState.mode === "cancellations") ||
                    (r.stageNorm.indexOf("cancel") !== -1 || r.stageNorm.indexOf("iptal") !== -1 || r.stageNorm.indexOf("reject") !== -1 || r.stageNorm.indexOf("redded") !== -1);
                if (iptalMi) {
                    if (!cancelCounts[r.musteriNorm]) cancelCounts[r.musteriNorm] = new Set();
                    cancelCounts[r.musteriNorm].add(r.orderKey);
                    if (!cancelGecmisi24s[r.musteriNorm]) cancelGecmisi24s[r.musteriNorm] = {};
                    if (!cancelGecmisi24s[r.musteriNorm][r.orderKey]) {
                        cancelGecmisi24s[r.musteriNorm][r.orderKey] = nowMs;
                        cancelDegisti = true;
                    }
                }
            });
            Object.keys(cancelGecmisi24s).forEach(function(mKey) {
                if (!cancelCounts[mKey]) cancelCounts[mKey] = new Set();
                Object.keys(cancelGecmisi24s[mKey]).forEach(function(ok) {
                    cancelCounts[mKey].add(ok);
                });
            });
            if (cancelDegisti) {
                try {
                    var cJson = JSON.stringify(cancelGecmisi24s);
                    if (cJson !== sonCancelKayitJson) {
                        sonCancelKayitJson = cJson;
                        localStorage.setItem("YS_CANCEL_HISTORY_24H", cJson);
                    }
                } catch(e) {}
            }
            var aktifFraudSayisi = 0;

            var storeCounts = hesaplaMagazaSayilari(TUM_BULUT_LISTESI);

            parsedRows.forEach(function(r) {
                if (!r.siparisCell.getAttribute("data-copy-bound")) {
                    r.siparisCell.setAttribute("data-copy-bound", "true");
                    r.siparisCell.style.cursor = "pointer";
                    r.siparisCell.title = "Tıkla ve Sipariş ID'sini Kopyala";
                    r.siparisCell.onclick = function(e) {
                        e.stopPropagation();
                        try { if (navigator.clipboard) navigator.clipboard.writeText(r.orderKey); } catch(err) {}
                        toastGoster("📋 Sipariş ID Kopyalandı: " + r.orderKey);
                    };
                }

                if (!r.musteriCell.querySelector(".ys-f-quick-add")) {
                    var qBtn = document.createElement("button");
                    qBtn.className = "ys-f-quick-add";
                    qBtn.innerText = "+ Frauda Ekle";
                    qBtn.onclick = function(e) {
                        e.stopPropagation();
                        e.preventDefault();
                        var seciliKat = document.getElementById("ys-f-cat-select") ? document.getElementById("ys-f-cat-select").value : "Diğer";
                        var varsayilanNot = r.orderKey + (r.amountVal > 0 ? " (" + formatTL(r.amountVal) + ")" : "");
                        var kullaniciNotu = prompt(
                            "Frauda Ekle: " + r.rawName + "\nKategori: " + seciliKat + "\nKısa not (Vazgeç = İptal):",
                            varsayilanNot
                        );
                        if (kullaniciNotu === null) return;
                        musteriKayitEkle(r.rawName, seciliKat, kullaniciNotu, "Sipariş: " + r.orderKey + " | Tutar: " + formatTL(r.amountVal), true);
                    };
                    r.musteriCell.appendChild(qBtn);
                }

                var iptalSayisi = cancelCounts[r.musteriNorm] ? cancelCounts[r.musteriNorm].size : 0;
                var mevcutRepeat = r.musteriCell.querySelector(".ys-f-repeat-badge");
                if (iptalSayisi >= 2) {
                    var repTxt = "⚠️ Tekrarlı İptal (" + iptalSayisi + "x • 24s)";
                    if (!mevcutRepeat) {
                        var rb = document.createElement("span");
                        rb.className = "ys-f-repeat-badge";
                        rb.innerText = repTxt;
                        rb.title = "Son 24 saatte bu müşteriye ait " + iptalSayisi + " farklı iptal siparişi tespit edildi.";
                        r.musteriCell.appendChild(rb);
                    } else {
                        if (mevcutRepeat.innerText !== repTxt) mevcutRepeat.innerText = repTxt;
                        mevcutRepeat.title = "Son 24 saatte bu müşteriye ait " + iptalSayisi + " farklı iptal siparişi tespit edildi.";
                    }
                } else if (mevcutRepeat) {
                    mevcutRepeat.remove();
                }

                var rowHash = hashCache[r.musteriNorm] || "";
                var eslesenKayit = TUM_BULUT_LISTESI.find(function(kayit) {
                    if (rowHash && kayit.hash && kayit.hash === rowHash) return true;
                    if (kayit.name) {
                        var kNorm = norm(kayit.name);
                        if (kNorm.length >= 2 && kNorm === r.musteriNorm) return true;
                    }
                    return false;
                });

                var mevcutRozet = r.musteriCell.querySelector(".ys-f-alert-badge");
                var bitmisSiparisMi = (pageState.mode === "cancellations") ||
                    (r.stageNorm.indexOf("success") !== -1 || r.stageNorm.indexOf("deliver") !== -1 || r.stageNorm.indexOf("complet") !== -1 ||
                     r.stageNorm.indexOf("cancel") !== -1 || r.stageNorm.indexOf("iptal") !== -1 || r.stageNorm.indexOf("teslim") !== -1 ||
                     r.stageNorm.indexOf("tamamland") !== -1 || r.stageNorm.indexOf("reject") !== -1 || r.stageNorm.indexOf("redded") !== -1 ||
                     r.stageNorm.indexOf("refund") !== -1 || r.stageNorm.indexOf("iade") !== -1 || r.stageNorm === "failed" || r.stageNorm === "void");

                if (eslesenKayit) {
                    r.rowEl.style.setProperty("background-color", "#fff5f7", "important");
                    r.rowEl.style.setProperty("border-left", "3px solid #e11d48", "important");

                    var cKey = kayitKimlikAnahtari(eslesenKayit);
                    var combinedScan = new Set();
                    if (cKey && storeCounts[cKey]) storeCounts[cKey].forEach(function(v) { combinedScan.add(v); });
                    if (eslesenKayit.name && storeCounts["n:" + norm(eslesenKayit.name)]) storeCounts["n:" + norm(eslesenKayit.name)].forEach(function(v) { combinedScan.add(v); });
                    var multiCnt = combinedScan.size || 1;
                    var badgeText = "🚨 FRAUD (" + eslesenKayit.store + (multiCnt >= 2 ? " • " + multiCnt + " şube" : "") + ")";

                    var sDetKey = safeFbKey(r.orderKey);
                    var mevcutDet = aylikYakalamalar[sDetKey] || null;
                    var sonGorulme = sonGorulmeBilgisi(eslesenKayit, rowHash, r.orderKey);
                    var badgeTitle = (eslesenKayit.category || "Belirtilmedi") +
                        (eslesenKayit.note ? " — " + eslesenKayit.note : "") +
                        " | " + sonGorulme;

                    if (!mevcutRozet) {
                        var badge = document.createElement("span");
                        badge.className = "ys-f-alert-badge";
                        badge.innerText = badgeText;
                        badge.title = badgeTitle;
                        r.musteriCell.appendChild(badge);
                    } else {
                        if (mevcutRozet.innerText !== badgeText) mevcutRozet.innerText = badgeText;
                        if (mevcutRozet.title !== badgeTitle) mevcutRozet.title = badgeTitle;
                    }

                    var seciliTutar = r.amountVal;
                    var seciliTutarRaw = r.amountRaw;
                    if (seciliTutar <= 0 && mevcutDet && typeof mevcutDet.amount === "number" && mevcutDet.amount > 0) {
                        seciliTutar = mevcutDet.amount;
                        seciliTutarRaw = mevcutDet.amountRaw || formatTL(seciliTutar);
                    }
                    var seciliStage = r.stageRaw || (mevcutDet && mevcutDet.stage ? mevcutDet.stage : (pageState.mode === "cancellations" ? "Cancelled" : "—"));
                    var simdiIso = new Date().toISOString();
                    var aktifMagaza = getAktifMagaza();
                    var detectionObj = {
                        orderId: r.orderKey,
                        store: (mevcutDet && mevcutDet.store) ? mevcutDet.store : aktifMagaza,
                        province: (mevcutDet && mevcutDet.province) ? mevcutDet.province : getIlFromMagaza(aktifMagaza),
                        matchedStore: eslesenKayit.store,
                        matchedKey: cKey,
                        targetHash: eslesenKayit.hash || rowHash || (mevcutDet && mevcutDet.targetHash) || "",
                        nameMasked: eslesenKayit.nameMasked || maskName(r.rawName),
                        category: (eslesenKayit.category && eslesenKayit.category !== "Belirtilmedi") ? eslesenKayit.category : ((mevcutDet && mevcutDet.category) || "Belirtilmedi"),
                        amount: seciliTutar,
                        amountRaw: seciliTutarRaw,
                        stage: seciliStage,
                        activeOrder: !bitmisSiparisMi,
                        pageMode: pageState.mode,
                        detectedAt: (mevcutDet && mevcutDet.detectedAt) ? mevcutDet.detectedAt : simdiIso,
                        dateKey: (mevcutDet && mevcutDet.dateKey) ? mevcutDet.dateKey : getBugunAnahtari(),
                        resolution: (mevcutDet && mevcutDet.resolution) ? mevcutDet.resolution : "",
                        resolvedAt: (mevcutDet && mevcutDet.resolvedAt) ? mevcutDet.resolvedAt : "",
                        resolvedBy: (mevcutDet && mevcutDet.resolvedBy) ? mevcutDet.resolvedBy : "",
                        updatedAt: simdiIso
                    };

                    var kararDurum = detectionObj.resolution || "";
                    if (!bitmisSiparisMi && kararDurum !== "false_positive" && kararDurum !== "intervened") {
                        aktifFraudSayisi++;
                    }
                    if (kararDurum === "intervened") {
                        r.rowEl.style.setProperty("background-color", "#f0fdf4", "important");
                        r.rowEl.style.setProperty("border-left", "3px solid #0f766e", "important");
                    } else if (kararDurum === "false_positive") {
                        r.rowEl.style.setProperty("background-color", "#f8fafc", "important");
                        r.rowEl.style.setProperty("border-left", "3px solid #94a3b8", "important");
                    }

                    var resWrap = r.musteriCell.querySelector(".ys-f-res-wrap");
                    if (!resWrap) {
                        resWrap = document.createElement("span");
                        resWrap.className = "ys-f-res-wrap";
                        var cpBtn = document.createElement("button");
                        cpBtn.className = "ys-f-copy-case";
                        cpBtn.innerText = "📋";
                        cpBtn.title = "Tüm vaka özetini panoya kopyala";
                        var intBtn = document.createElement("button");
                        intBtn.className = "ys-f-res-btn int";
                        intBtn.innerText = "✓ Müdahale";
                        intBtn.title = "Müdahale edildi / önlendi olarak işaretle";
                        var fpBtn = document.createElement("button");
                        fpBtn.className = "ys-f-res-btn fp";
                        fpBtn.innerText = "× Yanlış";
                        fpBtn.title = "Yanlış alarm (isim benzerliği vb.) olarak işaretle";
                        resWrap.appendChild(cpBtn);
                        resWrap.appendChild(intBtn);
                        resWrap.appendChild(fpBtn);
                        r.musteriCell.appendChild(resWrap);
                    }
                    var wCp = resWrap.querySelector(".ys-f-copy-case");
                    var wInt = resWrap.querySelector(".ys-f-res-btn.int");
                    var wFp = resWrap.querySelector(".ys-f-res-btn.fp");
                    if (wInt) {
                        wInt.classList.toggle("active", kararDurum === "intervened");
                        wInt.innerText = (kararDurum === "intervened") ? "✓ Müdahale Edildi" : "✓ Müdahale";
                        wInt.onclick = function(e) {
                            e.stopPropagation(); e.preventDefault();
                            yakalamaKararKaydet(r.orderKey, "intervened", detectionObj);
                        };
                    }
                    if (wFp) {
                        wFp.classList.toggle("active", kararDurum === "false_positive");
                        wFp.innerText = (kararDurum === "false_positive") ? "× Yanlış Alarm" : "× Yanlış";
                        wFp.onclick = function(e) {
                            e.stopPropagation(); e.preventDefault();
                            yakalamaKararKaydet(r.orderKey, "false_positive", detectionObj);
                        };
                    }
                    if (wCp) {
                        wCp.onclick = function(e) {
                            e.stopPropagation(); e.preventDefault();
                            var copyTxt = vakaOzetiOlustur(r, eslesenKayit, aylikYakalamalar[sDetKey] || detectionObj);
                            sonYakalamaOzeti = copyTxt;
                            try { if (navigator.clipboard) navigator.clipboard.writeText(copyTxt); } catch(err) {}
                            toastGoster("📋 Vaka özeti kopyalandı (#" + r.orderKey + ")");
                        };
                    }

                    var yeniImza = yakalamaImzasi(detectionObj);
                    var oncekiImza = yakalamaImzalari[r.orderKey] || (mevcutDet ? yakalamaImzasi(mevcutDet) : "");
                    var sonYaz = yakalamaSonYazim[r.orderKey] || 0;
                    if (yeniImza !== oncekiImza && (Date.now() - sonYaz) > 1500) {
                        yakalamaImzalari[r.orderKey] = yeniImza;
                        yakalamaSonYazim[r.orderKey] = Date.now();
                        yakalamaBulutaYaz(detectionObj, oncekiImza);
                    }

                    if (!tespitEdilenler.has(r.orderKey)) {
                        tespitEdilenler.add(r.orderKey);
                        var ozet = vakaOzetiOlustur(r, eslesenKayit, aylikYakalamalar[sDetKey] || detectionObj);
                        sonYakalamaOzeti = ozet;

                        if (!bitmisSiparisMi && kararDurum !== "false_positive" && kararDurum !== "intervened") {
                            var gosterilenAd = localStorage.getItem("YS_MASK_NAMES") === "true" ? maskName(r.rawName) : r.rawName;
                            acilDurumAlarmiCal();
                            toastGoster("🚨 FRAUD! " + gosterilenAd + " • " + formatTL(seciliTutar) + " (" + eslesenKayit.store + ")");
                            masaustuBildirimGonder(
                                "🚨 Fraud Uyarısı • " + formatTL(seciliTutar),
                                gosterilenAd + " (#" + r.orderKey + ") — " + eslesenKayit.store + " • " + (eslesenKayit.category || "Belirtilmedi"),
                                r.orderKey
                            );
                            if (localStorage.getItem("YS_SLACK_AUTO") === "true" && !slackGonderildi.has(r.orderKey)) {
                                slackGonderildi.add(r.orderKey);
                                slackGonder("🚨 *AKTİF FRAUD SİPARİŞ TESPİTİ*\n" + ozet, false);
                            }
                        }
                    }
                } else {
                    if (mevcutRozet) mevcutRozet.remove();
                    var oldResWrap = r.musteriCell.querySelector(".ys-f-res-wrap");
                    if (oldResWrap) oldResWrap.remove();
                    if (iptalSayisi >= 2) {
                        r.rowEl.style.setProperty("background-color", "#fffbeb", "important");
                        r.rowEl.style.setProperty("border-left", "3px solid #d97706", "important");
                    } else {
                        r.rowEl.style.removeProperty("background-color");
                        r.rowEl.style.removeProperty("border-left");
                    }
                    tespitEdilenler.delete(r.orderKey);
                }
            });
            tabBaslikGuncelle(aktifFraudSayisi);
        } catch(e) {}
    }

    function taramaDongusu() {
        taramaTekTur();
        sonTaramaTimer = setTimeout(taramaDongusu, 1000);
    }
    taramaDongusu();
})();
