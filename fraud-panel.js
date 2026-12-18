(function() {
    if (document.getElementById("ys-fraud-panel")) {
        alert("Fraud Takip Paneli zaten aktif!");
        return;
    }

    // ==========================================
    // 1. SİTENİN OTOMATİK YENİLEME YETKİSİNİ KÖKTEN İPTAL ET
    // ==========================================
    window.location.reload = function() {
        console.warn("🚨 Fraud Paneli: Yemeksepeti'nin otomatik yenileme isteği engellendi!");
    };

    // 2. YANLIŞLIKLA YENİLEMEYE KARŞI TARAYICI UYARISI
    window.onbeforeunload = function(e) {
        var mesaj = "Fraud Paneli çalışıyor! Sayfayı yenilerseniz panel kapanır. Çıkmak istiyor musunuz?";
        e.returnValue = mesaj;
        return mesaj;
    };

    // ==========================================
    // YÖNETİCİ ŞİFRESİ, FORM VE BULUT AYARLARI
    // ==========================================
    var ADMIN_SIFRE = "1453";
    var FORM_URL = "https://docs.google.com/forms/d/e/1FAIpQLSdpY8CIHk4aNL6TxRPR3qFCOpNJh02HWvw4Rz2CmWyaYvLTXw/viewform";
    var FIREBASE_URL = "https://balcova-pano-default-rtdb.europe-west1.firebasedatabase.app";
    var sonIslemZamani = 0;
    var ilkBulutSenkronuTamam = false;

    // SAYFAYI UYUTMAMAK İÇİN SAHTE HAREKET GÖNDER (Yenileme yapmaz)
    if (window.location.href.indexOf("yemeksepeti.com") !== -1) {
        setInterval(function() {
            try {
                window.dispatchEvent(new Event('mousemove'));
                document.dispatchEvent(new Event('visibilitychange'));
            } catch(e) {}
        }, 25 * 1000);
    }

    // TÜM TÜRKİYE AKTİF MAĞAZA LİSTESİ (25 İL - 101 MAĞAZA)
    var VARSAYILAN_MAGAZALAR = [
        // Adana (2)
        "Çukurova (Adana)", "Seyhan (Adana)",
        // Ankara (13)
        "Alacaatli (Ankara)", "Bahçelievler (Ankara)", "Batıkent (Ankara)", "Bilkent (Ankara)",
        "Cebeci (Ankara)", "Çukurambar (Ankara)", "Dikmen (Ankara)", "Eryaman (Ankara)",
        "Esat (Ankara)", "Etimesgut (Ankara)", "Keçiören (Ankara)", "Şeref (Ankara)", "Turan Güneş (Ankara)",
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

    function adminDogrula() {
        var girilen = prompt("🔒 Yönetici (Admin) Şifresini Girin:");
        if (girilen === null) return false;
        if (girilen.trim() === ADMIN_SIFRE) return true;
        alert("❌ Hatalı Admin Şifresi! İşlem iptal edildi.");
        return false;
    }

    function injectStyles() {
        if (document.getElementById("ys-f-style")) return;
        var style = document.createElement("style");
        style.id = "ys-f-style";
        style.innerHTML = `
            #ys-fraud-panel { position: fixed !important; bottom: 20px !important; right: 20px !important; width: 365px !important; background: rgba(255, 255, 255, 0.98) !important; backdrop-filter: blur(12px) !important; border: 1px solid rgba(226, 232, 240, 0.95) !important; border-radius: 18px !important; box-shadow: 0 20px 45px -10px rgba(15, 23, 42, 0.25), 0 0 0 1px rgba(15, 23, 42, 0.04) !important; z-index: 2147483647 !important; font-family: 'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important; display: block !important; transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1) !important; overflow: hidden !important; visibility: visible !important; opacity: 1 !important; }
            #ys-fraud-panel.minimized { width: 265px !important; border-radius: 999px !important; }
            #ys-fraud-panel.minimized #ys-f-body { display: none !important; }
            
            #ys-f-header { background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%) !important; color: #ffffff !important; padding: 12px 16px !important; font-weight: 700 !important; font-size: 13px !important; display: flex !important; justify-content: space-between !important; align-items: center !important; user-select: none !important; cursor: move !important; border-bottom: 2px solid #ea002a !important; }
            .ys-f-header-title { display: flex !important; align-items: center !important; gap: 8px !important; }
            .ys-f-brand-mini { background: #ea002a !important; color: #ffffff !important; padding: 2px 7px !important; border-radius: 6px !important; font-size: 10px !important; font-weight: 900 !important; letter-spacing: 0.3px !important; text-transform: uppercase !important; }
            #ys-f-badge { background: rgba(255,255,255,0.14) !important; color: #f8fafc !important; padding: 3px 9px !important; border-radius: 999px !important; font-size: 10px !important; font-weight: 700 !important; border: 1px solid rgba(255,255,255,0.15) !important; }
            #ys-f-cloud-dot { width: 8px !important; height: 8px !important; border-radius: 50% !important; background: #10b981 !important; display: inline-block !important; box-shadow: 0 0 8px #10b981 !important; }
            #ys-f-toggle-btn { background: rgba(255,255,255,0.12) !important; color: #fff !important; border: none !important; border-radius: 999px !important; width: 24px !important; height: 24px !important; font-size: 11px !important; font-weight: 800 !important; cursor: pointer !important; display: flex !important; align-items: center !important; justify-content: center !important; margin-left: 6px !important; transition: 0.15s !important; }
            #ys-f-toggle-btn:hover { background: #ea002a !important; }
            
            #ys-f-tab-status { padding: 7px 12px !important; border-radius: 10px !important; font-size: 11px !important; font-weight: 700 !important; text-align: center !important; margin-bottom: 10px !important; letter-spacing: -0.1px !important; }
            .ys-tab-active { background: #ecfdf5 !important; color: #047857 !important; border: 1px solid #a7f3d0 !important; }
            .ys-tab-inactive { background: #fffbeb !important; color: #b45309 !important; border: 1px solid #fde68a !important; }
            
            #ys-f-body { padding: 14px !important; background: transparent !important; }
            .ys-f-btn-sub { background: #f8fafc !important; color: #334155 !important; border: 1px solid #e2e8f0 !important; padding: 6px 10px !important; border-radius: 10px !important; font-size: 10px !important; font-weight: 700 !important; cursor: pointer !important; transition: 0.15s !important; }
            .ys-f-btn-sub:hover { background: #f1f5f9 !important; border-color: #cbd5e1 !important; }
            
            .ys-f-group { display: flex !important; gap: 6px !important; margin-bottom: 8px !important; }
            .ys-f-group input, .ys-f-group select { flex: 1 !important; padding: 8px 12px !important; border: 1.5px solid #e2e8f0 !important; border-radius: 10px !important; font-size: 11px !important; outline: none !important; background: #f8fafc !important; color: #0f172a !important; font-weight: 600 !important; transition: 0.15s !important; }
            .ys-f-group input:focus, .ys-f-group select:focus { border-color: #ea002a !important; background: #ffffff !important; box-shadow: 0 0 0 3px rgba(234, 0, 42, 0.08) !important; }
            .ys-f-group button { background: #ea002a !important; color: #ffffff !important; border: none !important; padding: 8px 15px !important; border-radius: 10px !important; font-size: 11px !important; font-weight: 700 !important; cursor: pointer !important; transition: 0.15s !important; white-space: nowrap !important; }
            .ys-f-group button:hover { background: #c80024 !important; }
            
            .ys-f-filter-bar { display: flex !important; gap: 5px !important; margin-bottom: 8px !important; align-items: center !important; }
            #ys-f-search-inp { flex: 1 !important; padding: 7px 11px !important; border: 1px solid #e2e8f0 !important; border-radius: 10px !important; font-size: 10px !important; outline: none !important; background: #f8fafc !important; color: #0f172a !important; }
            #ys-f-search-inp:focus { border-color: #0f172a !important; background: #ffffff !important; }
            
            .ys-f-scope-btn { background: #f1f5f9 !important; border: 1px solid #e2e8f0 !important; color: #475569 !important; padding: 6px 9px !important; border-radius: 9px !important; font-size: 9px !important; font-weight: 800 !important; cursor: pointer !important; white-space: nowrap !important; transition: 0.15s !important; }
            .ys-f-scope-btn.active { background: #0f172a !important; color: #ffffff !important; border-color: #0f172a !important; }
            
            #ys-f-list { max-height: 120px !important; overflow-y: auto !important; background: #f8fafc !important; border: 1px solid #e2e8f0 !important; border-radius: 12px !important; padding: 6px !important; }
            .ys-f-item { padding: 7px 10px !important; margin-bottom: 5px !important; background: #ffffff !important; border-radius: 9px !important; border: 1px solid #f1f5f9 !important; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03) !important; display: flex !important; justify-content: space-between !important; align-items: center !important; }
            .ys-f-item:last-child { margin-bottom: 0 !important; }
            .ys-f-item-info { display: flex !important; flex-direction: column !important; gap: 2px !important; }
            .ys-f-item-name { font-size: 11px !important; font-weight: 700 !important; color: #0f172a !important; }
            .ys-f-store-tag { font-size: 9px !important; font-weight: 700 !important; color: #64748b !important; background: #f1f5f9 !important; padding: 1px 6px !important; border-radius: 5px !important; display: inline-block !important; width: fit-content !important; }
            .ys-f-store-tag.own { background: #fee2e2 !important; color: #b91c1c !important; }
            
            .ys-f-del { color: #94a3b8 !important; cursor: pointer !important; font-weight: 800 !important; padding: 3px 7px !important; border-radius: 6px !important; font-size: 10px !important; transition: 0.15s !important; }
            .ys-f-del:hover { color: #ea002a !important; background: #fee2e2 !important; }
            
            .ys-f-settings-box { border-top: 1px solid #e2e8f0 !important; padding-top: 10px !important; margin-top: 10px !important; }
            .ys-f-lbl { font-size: 10px !important; font-weight: 800 !important; color: #475569 !important; margin-bottom: 5px !important; letter-spacing: 0.3px !important; display: flex !important; justify-content: space-between !important; align-items: center !important; }
            
            .ys-f-alert-badge { background: linear-gradient(135deg, #ea002a 0%, #b91c1c 100%) !important; color: #ffffff !important; padding: 3px 9px !important; border-radius: 999px !important; font-size: 10px !important; font-weight: 800 !important; margin-left: 6px !important; display: inline-block !important; box-shadow: 0 2px 6px rgba(234, 0, 42, 0.3) !important; }
            .ys-f-quick-add { background: #0f172a !important; color: #ffffff !important; border: none !important; padding: 3px 9px !important; border-radius: 999px !important; font-size: 9px !important; font-weight: 700 !important; cursor: pointer !important; margin-left: 6px !important; display: inline-block !important; vertical-align: middle !important; transition: 0.15s !important; }
            .ys-f-quick-add:hover { background: #ea002a !important; }
            
            #ys-copy-toast { position: fixed !important; top: 20px !important; left: 50% !important; transform: translateX(-50%) !important; background: #0f172a !important; color: #ffffff !important; padding: 11px 24px !important; border-radius: 12px !important; font-size: 12px !important; font-weight: 700 !important; box-shadow: 0 15px 30px rgba(0,0,0,0.28) !important; z-index: 2147483647 !important; display: none !important; border-left: 4px solid #ea002a !important; }
            
            .ys-f-tools-btn { background: #f8fafc !important; border: 1px solid #e2e8f0 !important; color: #334155 !important; padding: 6px 10px !important; border-radius: 9px !important; font-size: 10px !important; font-weight: 700 !important; cursor: pointer !important; flex: 1 !important; transition: 0.15s !important; }
            .ys-f-tools-btn:hover { background: #f1f5f9 !important; }
            .ys-f-
