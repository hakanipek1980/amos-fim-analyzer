(() => {
  "use strict";

  const SUPABASE_URL = "https://xonzggswnstzheivtcky.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_RgNUD_MURNLwQ3lTDJ4azg_3caVIUwo";
  const IDB_NAME = "amos-fim-offline-v1";
  const IDB_STORE = "workorders";
  const PAGE_SIZE = 40;
  const COMP_PAGE_SIZE = 50;

  const ATA_NAMES = {
    "21": "Air Conditioning & Pressurization",
    "22": "Auto Flight",
    "23": "Communications",
    "24": "Electrical Power",
    "25": "Equipment / Furnishings",
    "26": "Fire Protection",
    "27": "Flight Controls",
    "28": "Fuel",
    "29": "Hydraulic Power",
    "30": "Ice & Rain Protection",
    "31": "Indicating / Recording",
    "32": "Landing Gear",
    "33": "Lights",
    "34": "Navigation",
    "35": "Oxygen",
    "36": "Pneumatic",
    "38": "Water / Waste",
    "46": "Information Systems",
    "47": "Inert Gas System (NGS)",
    "49": "APU",
    "50": "Cargo Compartments",
    "51": "Standard Practices & Structures",
    "52": "Doors",
    "53": "Fuselage",
    "54": "Nacelles / Pylons",
    "55": "Stabilizers",
    "56": "Windows",
    "57": "Wings",
    "70": "Standard Practices - Engine",
    "71": "Power Plant",
    "72": "Engine (Turbine / Fan)",
    "73": "Engine Fuel & Control",
    "74": "Ignition",
    "75": "Engine Air / Bleed",
    "76": "Engine Controls",
    "77": "Engine Indicating",
    "78": "Exhaust & Thrust Reverser",
    "79": "Engine Oil",
    "80": "Engine Starting"
  };

  const RES_LABELS = {
    REPLACED: "Parça Değişimi (Replaced)",
    REPAIRED_SERVICED: "Onarım / Servis / Ayar",
    RESET_TEST_OPS: "Reset / BITE / Ops Test",
    DEFERRED_MEL_HIL: "MEL / HIL / DIL Erteleme",
    INSPECTED_NFF: "Kontrol / NFF / Normal",
    OTHER_ACTION: "Diğer Bakım İşlemi",
    CLOSED_NO_ACTION: "Kapalı (Aksiyon Metni Yok)",
    OPEN_NO_ACTION: "Açık (Henüz Aksiyon Yok)",
    TRANSFERRED_ADMIN: "CAMO / İdari Transfer"
  };

  const LS_KEYS = {
    theme: "amos-fim-theme-v1",
    maskSign: "amos-fim-mask-sign-v1",
    geminiKey: "amos-fim-gemini-key-v1",
    scanModel: "amos-fim-scan-model-v1",
    deepModel: "amos-fim-deep-model-v1",
    dashCache: "amos-fim-dash-cache-v1"
  };

  let supa = null;

  const state = {
    mode: "cloud", // "local" | "cloud" | "offline"
    user: null,
    activeTab: "search",
    maskSign: localStorage.getItem(LS_KEYS.maskSign) !== "false",
    offlineCount: 0,
    dashboard: null,
    roster: [],
    filters: {
      query: "",
      fleet: "ALL",
      aircraft: "",
      ata: "",
      status: "ALL",
      scope: "all",
      onlyMel: false,
      onlyFim: false,
      resCat: "ALL",
      offset: 0
    },
    lastSearch: { total_count: 0, items: [] },
    lastComparison: null,
    currentDossierAc: "",
    lastDossier: null,
    lastAiMarkdown: "",
    compFilters: {
      pn: "",
      sn: "",
      tail: "",
      ata: "",
      ataSub: "",
      fleet: "ALL",
      offset: 0
    },
    lastComp: { total_count: 0, items: [] },
    lastCompSummary: null,
    drawerComp: {
      tail: "",
      ata: "",
      q: "",
      offset: 0,
      total: 0,
      items: []
    }
  };

  const $ = (id) => document.getElementById(id);

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtNum(n) {
    return Number(n || 0).toLocaleString("tr-TR");
  }

  function normalizeTail(raw) {
    const t = String(raw || "").trim().toUpperCase();
    if (!t) return "";
    if (t.startsWith("TC-")) return t;
    if (/^[A-Z0-9]{3}$/.test(t)) return "TC-" + t;
    return t;
  }

  function stripTc(tail) {
    const t = String(tail || "").trim().toUpperCase();
    return t.startsWith("TC-") ? t.slice(3) : t;
  }

  function compStatusBadgeClass(status) {
    const s = String(status || "").trim().toUpperCase();
    if (s === "CORRECT") return "badge-status-ok";
    if (s === "ADDITIONAL") return "badge-status-add";
    if (s === "WRONG" || s === "MULTI_BOOKED") return "badge-status-err";
    if (s === "UNKNOWN" || s === "UNDETECTED" || s === "OK_NOT_PREFMAN") return "badge-status-warn";
    return "badge-res";
  }

  function compFleetLabel(acType) {
    const t = String(acType || "").toUpperCase();
    if (t.includes("MAX")) return "737MAX";
    if (t.includes("800") || t.includes("NG")) return "737NG";
    return acType || "—";
  }

  function maskTechSign(sign) {
    if (!sign) return "—";
    if (!state.maskSign) return sign;
    return sign.slice(0, 2) + "••••";
  }

  function toast(msg, ms = 2600) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.add("hidden"), ms);
  }

  // ==================== IndexedDB Offline Engine ====================
  function openIdb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          const st = db.createObjectStore(IDB_STORE, { keyPath: "wo_no" });
          st.createIndex("fleet", "fleet");
          st.createIndex("aircraft", "aircraft");
          st.createIndex("ata_chapter", "ata_chapter");
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbCount() {
    try {
      const db = await openIdb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readonly");
        const req = tx.objectStore(IDB_STORE).count();
        req.onsuccess = () => resolve(req.result || 0);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return 0;
    }
  }

  async function idbPutBatch(rows) {
    const db = await openIdb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      for (const r of rows) store.put(r);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbClear() {
    const db = await openIdb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbGetAll() {
    const db = await openIdb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  function matchOfflineRow(w, p, includeAc = true) {
    if (p.p_fleet && p.p_fleet !== "ALL" && w.fleet !== p.p_fleet) return false;
    if (includeAc && p.p_aircraft && w.aircraft !== p.p_aircraft.toUpperCase()) return false;
    if (p.p_ata) {
      const ata = p.p_ata.trim();
      if (ata.length <= 2) {
        if (w.ata_chapter !== ata.padStart(2, "0")) return false;
      } else if (!(w.ata_full || "").startsWith(ata)) {
        return false;
      }
    }
    if (p.p_status && p.p_status !== "ALL" && w.status !== p.p_status) return false;
    if (p.p_scope === "line" && w.is_nrc) return false;
    if (p.p_scope === "nrc" && !w.is_nrc) return false;
    if (p.p_only_mel && !w.is_mel) return false;
    if (p.p_only_fim && !((w.fim_refs && w.fim_refs.length) || (w.fault_codes && w.fault_codes.length))) return false;
    if (p.p_res_cat && p.p_res_cat !== "ALL" && w.resolution_cat !== p.p_res_cat) return false;
    const q = (p.p_query || "").trim().toLowerCase();
    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean);
      const hay = `${w.wo_no} ${w.aircraft} ${w.ata_full} ${w.refs_text || ""} ${w.defect_text || ""} ${w.action_text || ""}`.toLowerCase();
      for (const tk of tokens) {
        if (!hay.includes(tk)) return false;
      }
    }
    return true;
  }

  async function offlineRpc(name, params = {}) {
    const all = await idbGetAll();
    all.sort((a, b) => ((b.open_date || "").localeCompare(a.open_date || "")) || b.wo_no.localeCompare(a.wo_no));

    if (name === "search_amos_workorders") {
      const matched = all.filter((w) => matchOfflineRow(w, params, true));
      const limit = params.p_limit || PAGE_SIZE;
      const offset = params.p_offset || 0;
      return { total_count: matched.length, limit, offset, items: matched.slice(offset, offset + limit) };
    }

    if (name === "get_amos_comparison") {
      const fleetRows = all.filter((w) => matchOfflineRow(w, params, false));
      const ac = (params.p_aircraft || "").toUpperCase();
      const countMap = (arr) => {
        const m = {};
        for (const x of arr) m[x] = (m[x] || 0) + 1;
        return Object.entries(m).sort((a, b) => b[1] - a[1]);
      };
      const fleetSplit = {};
      const resMap = {};
      const acMap = {};
      const amm = [], fim = [], fc = [], mel = [], pn = [];
      let fOpen = 0, fClosed = 0;
      const acRows = [];
      const acRes = {};
      let acOpen = 0, acClosed = 0;

      for (const r of fleetRows) {
        fleetSplit[r.fleet] = (fleetSplit[r.fleet] || 0) + 1;
        resMap[r.resolution_cat] = (resMap[r.resolution_cat] || 0) + 1;
        if (r.status === "Open") fOpen++; else fClosed++;
        if (!acMap[r.aircraft]) acMap[r.aircraft] = { aircraft: r.aircraft, fleet: r.fleet, count: 0, open_count: 0 };
        acMap[r.aircraft].count++;
        if (r.status === "Open") acMap[r.aircraft].open_count++;
        (r.amm_refs || []).forEach((x) => amm.push(x));
        (r.fim_refs || []).forEach((x) => fim.push(x));
        (r.fault_codes || []).forEach((x) => fc.push(x));
        (r.mel_refs || []).forEach((x) => mel.push(x));
        (r.part_numbers || []).forEach((x) => pn.push(x));
        if (ac && r.aircraft === ac) {
          acRes[r.resolution_cat] = (acRes[r.resolution_cat] || 0) + 1;
          if (r.status === "Open") acOpen++; else acClosed++;
          if (acRows.length < 35) acRows.push(r);
        }
      }

      return {
        fleet_total: fleetRows.length,
        fleet_closed: fClosed,
        fleet_open: fOpen,
        fleet_split: fleetSplit,
        resolution_breakdown: Object.entries(resMap).sort((a, b) => b[1] - a[1]).map(([cat, count]) => ({ cat, count })),
        top_aircraft: Object.values(acMap).sort((a, b) => b.count - a.count).slice(0, 12),
        top_amm: countMap(amm).slice(0, 10).map(([ref, count]) => ({ ref, count })),
        top_fim: countMap(fim).slice(0, 10).map(([ref, count]) => ({ ref, count })),
        top_fault_codes: countMap(fc).slice(0, 10).map(([ref, count]) => ({ ref, count })),
        top_mel: countMap(mel).slice(0, 8).map(([ref, count]) => ({ ref, count })),
        top_pns: countMap(pn).slice(0, 10).map(([ref, count]) => ({ ref, count })),
        selected_aircraft: ac ? {
          aircraft: ac,
          total: acOpen + acClosed,
          open: acOpen,
          closed: acClosed,
          resolution_breakdown: Object.entries(acRes).sort((a, b) => b[1] - a[1]).map(([cat, count]) => ({ cat, count })),
          items: acRows
        } : null
      };
    }

    if (name === "get_amos_aircraft_dossier") {
      const ac = (params.p_aircraft || "").toUpperCase();
      const rows = all.filter((w) => w.aircraft === ac);
      const resMap = {}, ataMap = {}, subMap = {};
      let open = 0, closed = 0, line = 0, nrc = 0, mel = 0;
      const dates = [];
      for (const r of rows) {
        if (r.status === "Open") open++; else closed++;
        if (r.is_nrc) nrc++; else line++;
        if (r.is_mel) mel++;
        if (r.open_date) dates.push(r.open_date);
        resMap[r.resolution_cat] = (resMap[r.resolution_cat] || 0) + 1;
        if (!ataMap[r.ata_chapter]) ataMap[r.ata_chapter] = { ata: r.ata_chapter, total: 0, open: 0, line: 0 };
        ataMap[r.ata_chapter].total++;
        if (r.status === "Open") ataMap[r.ata_chapter].open++;
        if (!r.is_nrc) ataMap[r.ata_chapter].line++;
        if (!r.is_nrc && (r.ata_sub || "").length >= 5) {
          if (!subMap[r.ata_sub]) subMap[r.ata_sub] = [];
          subMap[r.ata_sub].push(r);
        }
      }
      dates.sort();
      const chronic = Object.entries(subMap)
        .filter(([, arr]) => arr.length >= 3)
        .map(([ata_sub, arr]) => ({
          ata_sub,
          count: arr.length,
          replaced: arr.filter((x) => x.resolution_cat === "REPLACED").length,
          reset_ops: arr.filter((x) => x.resolution_cat === "RESET_TEST_OPS").length,
          last_date: arr[0].open_date || "",
          sample_defect: arr[0].defect_summary || ""
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 15);
      return {
        aircraft: ac,
        fleet: rows[0] ? rows[0].fleet : "",
        total: rows.length, open, closed, line_count: line, nrc_count: nrc, mel_count: mel,
        first_date: dates[0] || "", last_date: dates[dates.length - 1] || "",
        resolution_breakdown: Object.entries(resMap).sort((a, b) => b[1] - a[1]).map(([cat, count]) => ({ cat, count })),
        ata_breakdown: Object.values(ataMap).sort((a, b) => b.total - a.total),
        chronic_sub_atas: chronic,
        open_workorders: rows.filter((r) => r.status === "Open").slice(0, 50),
        recent_workorders: rows.slice(0, 30)
      };
    }

    if (name === "get_amos_dashboard_stats") {
      const fl = {}, chMap = {}, acMap = {}, stMap = {}, resMap = {};
      let open = 0, closed = 0, line = 0, nrc = 0, mel = 0, fim = 0;
      for (const r of all) {
        fl[r.fleet] = (fl[r.fleet] || 0) + 1;
        if (r.status === "Open") open++; else closed++;
        if (r.is_nrc) nrc++; else line++;
        if (r.is_mel) mel++;
        if ((r.fim_refs && r.fim_refs.length) || (r.fault_codes && r.fault_codes.length)) fim++;
        resMap[r.resolution_cat] = (resMap[r.resolution_cat] || 0) + 1;
        if (r.station) stMap[r.station] = (stMap[r.station] || 0) + 1;
        if (!chMap[r.ata_chapter]) chMap[r.ata_chapter] = { ata: r.ata_chapter, total: 0, ng: 0, max: 0, open: 0, line: 0, mel: 0 };
        const c = chMap[r.ata_chapter];
        c.total++;
        if (r.fleet === "737NG") c.ng++; else c.max++;
        if (r.status === "Open") c.open++;
        if (!r.is_nrc) c.line++;
        if (r.is_mel) c.mel++;
        if (!acMap[r.aircraft]) acMap[r.aircraft] = { aircraft: r.aircraft, fleet: r.fleet, total: 0, open: 0, line: 0 };
        acMap[r.aircraft].total++;
        if (r.status === "Open") acMap[r.aircraft].open++;
        if (!r.is_nrc) acMap[r.aircraft].line++;
      }
      return {
        total: all.length, open, closed, line_count: line, nrc_count: nrc, mel_count: mel, fim_count: fim,
        fleet_counts: fl,
        chapters: Object.values(chMap).sort((a, b) => a.ata.localeCompare(b.ata)),
        aircraft_roster: Object.values(acMap).sort((a, b) => b.fleet.localeCompare(a.fleet) || a.aircraft.localeCompare(b.aircraft)),
        top_stations: Object.entries(stMap).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([station, count]) => ({ station, count })),
        resolution_breakdown: Object.entries(resMap).sort((a, b) => b[1] - a[1]).map(([cat, count]) => ({ cat, count })),
        meta: { source: "IndexedDB Offline Cache", unique_workorders: all.length }
      };
    }

    throw new Error("Unknown offline RPC: " + name);
  }

  // ==================== Unified Data Service ====================
  async function callRpc(name, params = {}, retry = 1) {
    if (state.mode === "local") {
      const res = await fetch(`/api/rpc/${name}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params)
      });
      if (!res.ok) throw new Error(`Local API HTTP ${res.status}`);
      return await res.json();
    }
    if (state.mode === "offline") {
      return await offlineRpc(name, params);
    }
    if (!supa) throw new Error("Supabase istemcisi başlatılmadı");
    const { data, error } = await supa.rpc(name, params);
    if (error) {
      const msg = String(error.message || "");
      const isAuthErr = error.code === "PGRST301" || error.status === 401 || /jwt|expired|unauthorized/i.test(msg);
      if (isAuthErr && retry > 0) {
        const { data: ref } = await supa.auth.refreshSession();
        if (ref && ref.session) {
          return callRpc(name, params, retry - 1);
        }
        state.user = null;
        $("sign-out-btn").classList.add("hidden");
        $("auth-gate").classList.remove("hidden");
        throw new Error("Oturum süresi doldu — lütfen tekrar giriş yapın.");
      }
      if (retry > 0 && /timeout|network|fetch|57014/i.test(msg + " " + (error.code || ""))) {
        await new Promise((r) => setTimeout(r, 450));
        return callRpc(name, params, retry - 1);
      }
      throw error;
    }
    return data;
  }

  async function queryFleetComponents({ pn = "", sn = "", tail = "", ata = "", fleet = "ALL", limit = COMP_PAGE_SIZE, offset = 0 } = {}, retry = 1) {
    const cleanPn = String(pn || "").trim();
    const cleanSn = String(sn || "").trim();
    const cleanTail = normalizeTail(tail);
    const cleanAta = String(ata || "").trim();
    const cleanFleet = String(fleet || "ALL").trim().toUpperCase();

    if (state.mode === "local") {
      const res = await fetch("/api/fleet_components", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pn: cleanPn, sn: cleanSn, tail: cleanTail, ata: cleanAta, fleet: cleanFleet, limit, offset })
      });
      if (!res.ok) {
        let msg = `Local API HTTP ${res.status}`;
        try {
          const j = await res.json();
          if (j && j.error) msg = j.error;
        } catch {}
        throw new Error(msg);
      }
      return await res.json();
    }

    if (state.mode === "offline") {
      throw new Error("Filo Komponent sorgusu (91.018 kayıt) sunucu taraflı çalışır. Sorgulamak için Cloud veya Yerel SQLite moduna geçin.");
    }

    if (!supa) throw new Error("Supabase istemcisi başlatılmadı");

    let q = supa
      .from("fleet_components")
      .select("id,tail,ac_type,pn,desc,sn,ata,ata_chapter,pos,pos_desc,status,updated", { count: "exact" });

    if (cleanPn) q = q.ilike("pn", `%${cleanPn}%`);
    if (cleanSn) q = q.ilike("sn", `%${cleanSn}%`);
    if (cleanTail) q = q.eq("tail", cleanTail);
    if (cleanAta) {
      if (cleanAta.length <= 2) {
        q = q.eq("ata_chapter", cleanAta.padStart(2, "0"));
      } else {
        q = q.ilike("ata", `${cleanAta}%`);
      }
    }
    if (cleanFleet === "737MAX") {
      q = q.ilike("ac_type", "%MAX%");
    } else if (cleanFleet === "737NG") {
      q = q.ilike("ac_type", "%800%");
    }

    q = q
      .order("tail", { ascending: true })
      .order("ata", { ascending: true })
      .order("pn", { ascending: true })
      .range(offset, offset + limit - 1);

    const { data, count, error } = await q;
    if (error) {
      const msg = String(error.message || "");
      const isAuthErr = error.code === "PGRST301" || error.status === 401 || /jwt|expired|unauthorized/i.test(msg);
      if (isAuthErr && retry > 0) {
        const { data: ref } = await supa.auth.refreshSession();
        if (ref && ref.session) {
          return queryFleetComponents({ pn, sn, tail, ata, fleet, limit, offset }, retry - 1);
        }
        state.user = null;
        $("sign-out-btn").classList.add("hidden");
        $("auth-gate").classList.remove("hidden");
        throw new Error("Oturum süresi doldu — lütfen tekrar giriş yapın.");
      }
      if (retry > 0 && /timeout|network|fetch|57014/i.test(msg + " " + (error.code || ""))) {
        await new Promise((r) => setTimeout(r, 450));
        return queryFleetComponents({ pn, sn, tail, ata, fleet, limit, offset }, retry - 1);
      }
      throw error;
    }

    return { total_count: Number(count || 0), limit, offset, items: data || [] };
  }

  async function queryFleetComponentSummary({ pn = "", sn = "", tail = "", ata = "", fleet = "ALL" } = {}) {
    if (state.mode === "offline") {
      return null;
    }
    return await callRpc("get_fleet_component_summary", {
      p_pn: String(pn || "").trim(),
      p_tail: normalizeTail(tail),
      p_ata: String(ata || "").trim(),
      p_sn: String(sn || "").trim(),
      p_ac_type: String(fleet || "ALL").trim().toUpperCase()
    });
  }

  function updateModePill() {
    const pill = $("mode-pill");
    pill.className = "mode-pill";
    if (state.mode === "local") {
      pill.textContent = "Yerel SQLite";
      pill.classList.add("mode-local");
    } else if (state.mode === "offline") {
      pill.textContent = `Offline (${fmtNum(state.offlineCount)})`;
      pill.classList.add("mode-offline");
    } else {
      pill.textContent = "Supabase Cloud";
      pill.classList.add("mode-cloud");
    }
    $("offline-badge-count").textContent = fmtNum(state.offlineCount);
    $("offline-toggle-mode-btn").textContent =
      state.mode === "offline" ? "Cloud Moda Dön" : "Çevrimdışı Moda Geç";
  }

  function updateSignMaskBtn() {
    const btn = $("sign-mask-btn");
    btn.textContent = state.maskSign ? "🔒 Sicil Maskeli" : "👁 Sicil Görünür";
    btn.classList.toggle("active-chip", !state.maskSign);
  }

  // ==================== Rendering Helpers ====================
  function renderResBars(container, list, total, clickable = false) {
    if (!list || !list.length) {
      container.innerHTML = `<div class="muted">Veri yok.</div>`;
      return;
    }
    const denom = total || list.reduce((s, x) => s + Number(x.count || 0), 0) || 1;
    container.innerHTML = list.map((item) => {
      const pct = Math.round((item.count / denom) * 1000) / 10;
      const label = RES_LABELS[item.cat] || item.cat;
      return `
        <div class="res-bar-item" ${clickable ? `data-res-cat="${esc(item.cat)}"` : ""}>
          <div class="res-bar-top">
            <span>${esc(label)}</span>
            <strong>${fmtNum(item.count)} (${pct}%)</strong>
          </div>
          <div class="res-bar-track">
            <div class="res-bar-fill res-${esc(item.cat)}" style="width:${Math.max(pct, 1.5)}%"></div>
          </div>
        </div>
      `;
    }).join("");

    if (clickable) {
      container.querySelectorAll("[data-res-cat]").forEach((el) => {
        el.addEventListener("click", () => {
          const cat = el.getAttribute("data-res-cat");
          state.filters.resCat = state.filters.resCat === cat ? "ALL" : cat;
          $("res-select").value = state.filters.resCat;
          state.filters.offset = 0;
          runSearchAndCompare();
        });
      });
    }
  }

  function renderWoCard(w) {
    const fleetCls = w.fleet === "737MAX" ? "badge-max" : "badge-ng";
    const statusCls = w.status === "Open" ? "badge-open" : "badge-closed";
    const cardState = w.status === "Open" ? "is-open" : "is-closed";
    const resLabel = RES_LABELS[w.resolution_cat] || w.resolution_cat;

    const refPills = [];
    (w.fim_refs || []).slice(0, 3).forEach((r) => refPills.push(`<button type="button" class="ref-pill ref-fim" data-qref="${esc(r)}">FIM ${esc(r)}</button>`));
    (w.fault_codes || []).slice(0, 3).forEach((r) => refPills.push(`<button type="button" class="ref-pill ref-fim" data-qref="${esc(r)}">FC ${esc(r)}</button>`));
    (w.mel_refs || []).slice(0, 2).forEach((r) => refPills.push(`<button type="button" class="ref-pill ref-mel" data-qref="${esc(r)}">MEL ${esc(r)}</button>`));
    (w.amm_refs || []).slice(0, 3).forEach((r) => refPills.push(`<button type="button" class="ref-pill ref-amm" data-qref="${esc(r)}">AMM ${esc(r)}</button>`));
    (w.part_numbers || []).slice(0, 2).forEach((r) => refPills.push(`<button type="button" class="ref-pill ref-pn" data-qref="${esc(r)}">P/N ${esc(r)}</button>`));

    return `
      <article class="wo-card ${cardState}" data-wo="${esc(w.wo_no)}">
        <div class="wo-head">
          <div class="wo-meta-left">
            <span class="wo-no" data-open-wo="${esc(w.wo_no)}">WO ${esc(w.wo_no)}</span>
            <span class="badge ${fleetCls}">${esc(w.fleet)}</span>
            <button type="button" class="badge badge-tail" data-jump-tail="${esc(w.aircraft)}" title="Uçak siciline git">TC-${esc(w.aircraft)}</button>
            <button type="button" class="badge badge-ata badge-ata-click" data-comp-tail="${esc(w.aircraft)}" data-comp-ata="${esc(w.ata_chapter || "")}" title="Bu uçakta ATA ${esc(w.ata_chapter || "")} altında takılı komponentleri göster">ATA ${esc(w.ata_full)}</button>
            <span class="badge ${statusCls}">${esc(w.status)}</span>
            <span class="badge ${w.is_nrc ? "badge-nrc" : "badge-line"}">${w.is_nrc ? "Base / NRC" : "Line / PIREP"}</span>
            ${w.is_mel ? `<span class="badge badge-mel">MEL/HIL</span>` : ""}
          </div>
          <div class="wo-meta-right">
            <span class="badge badge-res">${esc(resLabel)}</span>
            <span class="wo-date">${esc(w.open_date || "—")} ${esc(w.station || "")} · ${esc(maskTechSign(w.sign))}</span>
          </div>
        </div>
        <div class="wo-body-grid">
          <div class="wo-box">
            <div class="wo-box-label">Arıza / Bulgu (Defect / Finding)</div>
            <div class="wo-box-text">${esc(w.defect_summary || w.defect_text || "—")}</div>
          </div>
          <div class="wo-box action-box">
            <div class="wo-box-label">Nasıl Çözüldü? (Action / Rectification)</div>
            <div class="wo-box-text">${esc(w.action_summary || w.action_text || (w.status === "Open" ? "Henüz kapanış aksiyonu girilmemiş." : "Aksiyon metni yok."))}</div>
          </div>
        </div>
        <div class="wo-foot">
          <div class="refs-cloud">${refPills.join("")}</div>
          <div class="wo-foot-actions">
            <button type="button" class="btn btn-chip btn-xs" data-comp-tail="${esc(w.aircraft)}" data-comp-ata="${esc(w.ata_chapter || "")}" title="TC-${esc(w.aircraft)} uçağında ATA ${esc(w.ata_chapter || "")} altında takılı komponentler">🔩 Takılı Komponentler</button>
            <button type="button" class="btn btn-ghost btn-sm" data-open-wo="${esc(w.wo_no)}">Tüm Adımları Aç (${w.step_count || 1} adım / ${w.action_count || 0} aksiyon)</button>
          </div>
        </div>
      </article>
    `;
  }

  function wireWoCardEvents(container, itemsByWo) {
    container.querySelectorAll("[data-open-wo]").forEach((el) => {
      el.addEventListener("click", () => {
        const wo = itemsByWo.get(el.getAttribute("data-open-wo"));
        if (wo) openWoModal(wo);
      });
    });
    container.querySelectorAll("[data-jump-tail]").forEach((el) => {
      el.addEventListener("click", () => openAircraftDossier(el.getAttribute("data-jump-tail")));
    });
    container.querySelectorAll("[data-comp-tail]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        openComponentDrawer(el.getAttribute("data-comp-tail"), el.getAttribute("data-comp-ata") || "");
      });
    });
    container.querySelectorAll("[data-qref]").forEach((el) => {
      el.addEventListener("click", () => {
        const ref = el.getAttribute("data-qref");
        $("q-input").value = ref;
        state.filters.query = ref;
        state.filters.offset = 0;
        switchTab("search");
        runSearchAndCompare();
      });
    });
  }

  function openWoModal(w) {
    $("wo-modal-title").textContent = `WO ${w.wo_no} — TC-${w.aircraft} (${w.fleet})`;
    const compBtn = $("wo-modal-comp-btn");
    if (compBtn) {
      compBtn.classList.remove("hidden");
      compBtn.setAttribute("data-tail", w.aircraft || "");
      compBtn.setAttribute("data-ata", w.ata_chapter || "");
      compBtn.textContent = `🔩 TC-${w.aircraft} · ATA ${w.ata_chapter || "Tümü"} Komponentleri`;
    }
    $("wo-modal-meta").innerHTML = `
      <span class="badge ${w.fleet === "737MAX" ? "badge-max" : "badge-ng"}">${esc(w.fleet)}</span>
      <span class="badge badge-ata">ATA ${esc(w.ata_full)}</span>
      <span class="badge ${w.status === "Open" ? "badge-open" : "badge-closed"}">${esc(w.status)}</span>
      <span class="badge ${w.is_nrc ? "badge-nrc" : "badge-line"}">${w.is_nrc ? "Base / NRC" : "Line / PIREP"}</span>
      <span class="badge badge-res">${esc(RES_LABELS[w.resolution_cat] || w.resolution_cat)}</span>
      <span class="wo-date">${esc(w.open_date || "")} ${esc(w.open_time || "")} · İstasyon: ${esc(w.station || "—")} · Sign: ${esc(maskTechSign(w.sign))}</span>
    `;

    const steps = Array.isArray(w.steps_json) && w.steps_json.length ? w.steps_json : null;
    let html = "";

    // References bar
    const refGroups = [
      ["FIM", w.fim_refs, "ref-fim"],
      ["Fault Code", w.fault_codes, "ref-fim"],
      ["MEL", w.mel_refs, "ref-mel"],
      ["AMM", w.amm_refs, "ref-amm"],
      ["WDM", w.wdm_refs, "ref-amm"],
      ["SWPM", w.swpm_refs, "ref-amm"],
      ["SRM", w.srm_refs, "ref-amm"],
      ["P/N", w.part_numbers, "ref-pn"]
    ];
    const refChips = [];
    for (const [lbl, arr, cls] of refGroups) {
      for (const r of (arr || [])) {
        if (lbl === "P/N") {
          refChips.push(`<button type="button" class="ref-pill ${cls}" data-modal-pn="${esc(r)}" title="Bu P/N'in 85 uçaktaki efektivitesini sorgula">🔩 P/N: ${esc(r)}</button>`);
        } else {
          refChips.push(`<span class="ref-pill ${cls}">${esc(lbl)}: ${esc(r)}</span>`);
        }
      }
    }
    if (refChips.length) {
      html += `<div class="refs-cloud" style="margin-bottom:14px">${refChips.join("")}</div>`;
    }

    if (steps) {
      html += steps.map((st) => `
        <div class="step-block">
          <div class="step-head">
            <strong>STEP ${esc(st.step)} ${st.title ? "· " + esc(st.title) : ""}</strong>
            <span>Ekleyen: ${esc(maskTechSign(st.added_by))} · ${esc(st.added_at || "")}</span>
          </div>
          <div class="step-text">${esc(st.text || "—")}</div>
          ${(st.actions || []).map((a) => `
            <div class="action-block">
              <div class="action-head">ACTION ${esc(a.id)} · Uygulayan: ${esc(maskTechSign(a.performed_by))} · ${esc(a.performed_at || "")}</div>
              <div class="action-text">${esc(a.text || "—")}</div>
            </div>
          `).join("")}
        </div>
      `).join("");
    } else {
      html += `
        <div class="step-block">
          <div class="step-head"><strong>ARIZA / BULGU METNİ</strong></div>
          <div class="step-text">${esc(w.defect_text || "—")}</div>
          <div class="action-block">
            <div class="action-head">UYGULANAN ÇÖZÜM / AKSİYON</div>
            <div class="action-text">${esc(w.action_text || "—")}</div>
          </div>
        </div>
      `;
    }

    $("wo-modal-body").innerHTML = html;
    $("wo-modal-body").querySelectorAll("[data-modal-pn]").forEach((el) => {
      el.addEventListener("click", () => {
        const pn = el.getAttribute("data-modal-pn");
        $("wo-modal").classList.add("hidden");
        jumpToComponentSearch({ pn });
      });
    });
    $("wo-modal").classList.remove("hidden");
  }

  // ==================== Search & Comparison Controller ====================
  let searchSeq = 0;
  async function runSearchAndCompare() {
    const seq = ++searchSeq;
    $("search-loading").classList.remove("hidden");
    const f = state.filters;
    const commonParams = {
      p_query: f.query,
      p_fleet: f.fleet,
      p_aircraft: f.aircraft,
      p_ata: f.ata,
      p_status: f.status,
      p_scope: f.scope,
      p_only_mel: f.onlyMel,
      p_only_fim: f.onlyFim
    };

    try {
      const [searchSettled, cmpSettled] = await Promise.allSettled([
        callRpc("search_amos_workorders", {
          ...commonParams,
          p_res_cat: f.resCat,
          p_limit: PAGE_SIZE,
          p_offset: f.offset
        }),
        callRpc("get_amos_comparison", commonParams)
      ]);
      if (seq !== searchSeq) return;

      if (cmpSettled.status === "fulfilled") {
        state.lastComparison = cmpSettled.value || null;
        renderComparison();
      } else {
        console.error("Comparison error:", cmpSettled.reason);
        toast("Özet kıyaslama yavaş kaldı: " + (cmpSettled.reason?.message || cmpSettled.reason), 3500);
      }

      if (searchSettled.status === "fulfilled") {
        state.lastSearch = searchSettled.value || { total_count: 0, items: [] };
        renderSearchResults();
      } else {
        console.error("Search error:", searchSettled.reason);
        const errMsg = searchSettled.reason?.message || String(searchSettled.reason);
        $("results-count-label").textContent = "Sorgu alınamadı";
        $("wo-list").innerHTML = `
          <div class="card" style="text-align:center;padding:24px">
            <div style="color:var(--open-color);font-weight:700;margin-bottom:8px">Bağlantı veya sorgu zaman aşımı</div>
            <div class="muted" style="margin-bottom:12px">${esc(errMsg)}</div>
            <button type="button" class="btn btn-primary" id="retry-search-btn">Tekrar Dene</button>
          </div>
        `;
        const rb = $("retry-search-btn");
        if (rb) rb.addEventListener("click", () => runSearchAndCompare());
      }
    } finally {
      if (seq === searchSeq) $("search-loading").classList.add("hidden");
    }
  }

  function renderComparison() {
    const cmp = state.lastComparison;
    const area = $("comparison-area");
    if (!cmp) {
      area.classList.add("hidden");
      return;
    }
    area.classList.remove("hidden");

    const selAc = cmp.selected_aircraft;
    const acCard = $("aircraft-compare-card");
    if (selAc) {
      area.classList.add("split-active");
      acCard.classList.remove("hidden");
      $("ac-compare-title").textContent = `✈ TC-${selAc.aircraft}: Bu Uçakta Nasıl Çözüldü?`;
      $("ac-compare-sub").textContent = state.filters.query || state.filters.ata
        ? `Mevcut arıza/chapter filtresiyle eşleşen TC-${selAc.aircraft} kayıtları`
        : `TC-${selAc.aircraft} tüm eşleşen kayıtları`;

      const repAlert = selAc.total >= 3
        ? `<div class="mini-kpi alert"><strong>⚠ Tekrar (${selAc.total}x)</strong> Kronik kontrol önerilir</div>`
        : "";
      $("ac-compare-kpis").innerHTML = `
        <div class="mini-kpi"><strong>${fmtNum(selAc.total)}</strong> Eşleşen WO</div>
        <div class="mini-kpi"><strong>${fmtNum(selAc.closed)}</strong> Çözüldü</div>
        <div class="mini-kpi"><strong>${fmtNum(selAc.open)}</strong> Açık</div>
        ${repAlert}
      `;
      renderResBars($("ac-compare-res-bars"), selAc.resolution_breakdown, selAc.total, true);

      const items = selAc.items || [];
      const acMap = new Map(items.map((x) => [x.wo_no, x]));
      if (!items.length) {
        $("ac-compare-list").innerHTML = `<div class="muted">TC-${esc(selAc.aircraft)} uçağında bu arıza/chapter için geçmiş kayıt bulunamadı. Sağ panelden tüm filodaki çözümleri inceleyebilirsiniz.</div>`;
      } else {
        $("ac-compare-list").innerHTML = items.map((w) => `
          <div class="mini-wo-item" data-mini-wo="${esc(w.wo_no)}">
            <div class="mini-wo-top">
              <strong style="color:var(--accent);font-family:var(--mono)">WO ${esc(w.wo_no)}</strong>
              <span class="badge ${w.status === "Open" ? "badge-open" : "badge-closed"}">${esc(w.status)}</span>
              <span class="badge badge-ata">ATA ${esc(w.ata_full)}</span>
              <span class="wo-date">${esc(w.open_date || "")} ${esc(w.station || "")}</span>
            </div>
            <div class="mini-wo-def">${esc(w.defect_summary || "—")}</div>
            <div class="mini-wo-act">→ ${esc(w.action_summary || "Aksiyon yok")}</div>
          </div>
        `).join("");
        $("ac-compare-list").querySelectorAll("[data-mini-wo]").forEach((el) => {
          el.addEventListener("click", () => {
            const wo = acMap.get(el.getAttribute("data-mini-wo"));
            if (wo) openWoModal(wo);
          });
        });
      }
    } else {
      area.classList.remove("split-active");
      acCard.classList.add("hidden");
    }

    // Fleet Analytics Panel
    const fleetName = state.filters.fleet === "ALL" ? "Tüm Filo (737NG + 737MAX)" : `${state.filters.fleet} Filosu`;
    $("fleet-compare-title").textContent = `🌐 ${fleetName} — Çözüm Özeti`;
    $("fleet-compare-sub").textContent = `Toplam ${fmtNum(cmp.fleet_total)} WO (${fmtNum(cmp.fleet_closed)} kapalı, ${fmtNum(cmp.fleet_open)} açık)`;

    const sp = cmp.fleet_split || {};
    $("fleet-split-badges").innerHTML = `
      ${sp["737NG"] ? `<span class="badge badge-ng">737NG: ${fmtNum(sp["737NG"])}</span>` : ""}
      ${sp["737MAX"] ? `<span class="badge badge-max">737MAX: ${fmtNum(sp["737MAX"])}</span>` : ""}
    `;

    renderResBars($("fleet-res-bars"), cmp.resolution_breakdown, cmp.fleet_total, true);

    const refHtml = [];
    (cmp.top_fim || []).slice(0, 5).forEach((x) => refHtml.push(`<button type="button" class="ref-pill ref-fim" data-qref="${esc(x.ref)}">FIM ${esc(x.ref)}<span class="cnt">(${x.count})</span></button>`));
    (cmp.top_fault_codes || []).slice(0, 5).forEach((x) => refHtml.push(`<button type="button" class="ref-pill ref-fim" data-qref="${esc(x.ref)}">FC ${esc(x.ref)}<span class="cnt">(${x.count})</span></button>`));
    (cmp.top_amm || []).slice(0, 6).forEach((x) => refHtml.push(`<button type="button" class="ref-pill ref-amm" data-qref="${esc(x.ref)}">AMM ${esc(x.ref)}<span class="cnt">(${x.count})</span></button>`));
    (cmp.top_mel || []).slice(0, 4).forEach((x) => refHtml.push(`<button type="button" class="ref-pill ref-mel" data-qref="${esc(x.ref)}">MEL ${esc(x.ref)}<span class="cnt">(${x.count})</span></button>`));
    (cmp.top_pns || []).slice(0, 5).forEach((x) => refHtml.push(`<button type="button" class="ref-pill ref-pn" data-qref="${esc(x.ref)}">P/N ${esc(x.ref)}<span class="cnt">(${x.count})</span></button>`));
    $("fleet-top-refs").innerHTML = refHtml.length ? refHtml.join("") : `<span class="muted">Belirgin referans yok.</span>`;
    $("fleet-top-refs").querySelectorAll("[data-qref]").forEach((el) => {
      el.addEventListener("click", () => {
        const ref = el.getAttribute("data-qref");
        $("q-input").value = ref;
        state.filters.query = ref;
        state.filters.offset = 0;
        runSearchAndCompare();
      });
    });

    const tails = cmp.top_aircraft || [];
    $("fleet-top-tails").innerHTML = tails.length
      ? tails.map((t) => `
          <button type="button" class="ref-pill ${t.fleet === "737MAX" ? "ref-pn" : ""}" data-select-tail="${esc(t.aircraft)}">
            TC-${esc(t.aircraft)} <span class="cnt">(${t.count}${t.open_count ? `, ${t.open_count} açık` : ""})</span>
          </button>
        `).join("")
      : `<span class="muted">Kuyruk verisi yok.</span>`;
    $("fleet-top-tails").querySelectorAll("[data-select-tail]").forEach((el) => {
      el.addEventListener("click", () => {
        const ac = el.getAttribute("data-select-tail");
        state.filters.aircraft = ac;
        $("ac-select").value = ac;
        state.filters.offset = 0;
        runSearchAndCompare();
      });
    });
  }

  function renderSearchResults() {
    const res = state.lastSearch;
    const total = Number(res.total_count || 0);
    const items = res.items || [];
    const start = total ? state.filters.offset + 1 : 0;
    const end = Math.min(state.filters.offset + items.length, total);

    $("results-count-label").textContent =
      total
        ? `Gösterilen: ${fmtNum(start)}–${fmtNum(end)} / Toplam ${fmtNum(total)} İş Emri`
        : "Bu kriterlerle eşleşen AMOS kaydı bulunamadı.";

    const listEl = $("wo-list");
    if (!items.length) {
      listEl.innerHTML = `<div class="card muted" style="text-align:center;padding:30px">Eşleşen kayıt yok. Farklı bir anahtar kelime, ATA chapter veya filo filtresi deneyin.</div>`;
    } else {
      listEl.innerHTML = items.map(renderWoCard).join("");
      const byWo = new Map(items.map((x) => [x.wo_no, x]));
      wireWoCardEvents(listEl, byWo);
    }

    renderPagination(total);
  }

  function renderPagination(total) {
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const curPage = Math.floor(state.filters.offset / PAGE_SIZE) + 1;
    const html = total > PAGE_SIZE
      ? `
        <button type="button" class="btn btn-ghost btn-sm" data-page="${curPage - 1}" ${curPage <= 1 ? "disabled" : ""}>← Önceki</button>
        <span class="wo-date">Sayfa ${curPage} / ${totalPages}</span>
        <button type="button" class="btn btn-ghost btn-sm" data-page="${curPage + 1}" ${curPage >= totalPages ? "disabled" : ""}>Sonraki →</button>
      `
      : "";
    ["pagination-top", "pagination-bottom"].forEach((id) => {
      const box = $(id);
      box.innerHTML = html;
      box.querySelectorAll("[data-page]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const p = Number(btn.getAttribute("data-page"));
          state.filters.offset = Math.max(0, (p - 1) * PAGE_SIZE);
          runSearchAndCompare();
          window.scrollTo({ top: 0, behavior: "smooth" });
        });
      });
    });
  }

  // ==================== Aircraft Dossier Controller ====================
  async function openAircraftDossier(ac) {
    if (!ac) return;
    state.currentDossierAc = ac.toUpperCase();
    switchTab("dossier");
    $("dossier-ac-select").value = state.currentDossierAc;
    document.querySelectorAll("#dossier-tail-pills .tail-btn").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-tail") === state.currentDossierAc);
    });

    $("dossier-loading").classList.remove("hidden");
    $("dossier-content").classList.add("hidden");
    try {
      const data = await callRpc("get_amos_aircraft_dossier", { p_aircraft: state.currentDossierAc });
      state.lastDossier = data;
      renderDossier(data);
    } catch (err) {
      toast("Uçak sicili yüklenemedi: " + (err.message || err), 4000);
    } finally {
      $("dossier-loading").classList.add("hidden");
    }
  }

  function renderDossier(d) {
    if (!d || !d.total) {
      $("dossier-content").classList.add("hidden");
      toast("Bu kuyruk için kayıt bulunamadı.");
      return;
    }
    $("dossier-content").classList.remove("hidden");

    $("dossier-kpis").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Kuyruk / Filo</div>
        <div class="kpi-val" style="color:${d.fleet === "737MAX" ? "var(--max-color)" : "var(--ng-color)"}">TC-${esc(d.aircraft)}</div>
        <div class="kpi-sub">${esc(d.fleet)} · ${esc(d.first_date || "")} → ${esc(d.last_date || "")}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Toplam WO</div>
        <div class="kpi-val">${fmtNum(d.total)}</div>
        <div class="kpi-sub">Line: ${fmtNum(d.line_count)} · NRC: ${fmtNum(d.nrc_count)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Açık (Open) WO</div>
        <div class="kpi-val" style="color:${d.open ? "var(--open-color)" : "var(--closed-color)"}">${fmtNum(d.open)}</div>
        <div class="kpi-sub">Kapalı: ${fmtNum(d.closed)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">MEL / HIL / DIL</div>
        <div class="kpi-val" style="color:var(--mel-color)">${fmtNum(d.mel_count)}</div>
        <div class="kpi-sub">Erteleme / MEL referanslı</div>
      </div>
    `;

    // Chronic sub-ATAs
    const chList = d.chronic_sub_atas || [];
    $("dossier-chronic-list").innerHTML = chList.length
      ? chList.map((c) => {
          const ch2 = String(c.ata_sub || "").slice(0, 2);
          return `
            <div class="chronic-item" data-chronic-sub="${esc(c.ata_sub)}">
              <div class="chronic-top">
                <div>
                  <span class="badge badge-ata">ATA ${esc(c.ata_sub)}</span>
                  <strong style="margin-left:6px">${c.count} kez tekrar</strong>
                </div>
                <span class="wo-date">Değişim: ${c.replaced} · Reset/Test: ${c.reset_ops} · Son: ${esc(c.last_date || "")}</span>
              </div>
              <div class="chronic-actions">
                <div style="font-size:12.5px;flex:1">${esc(c.sample_defect || "—")}</div>
                <button type="button" class="btn btn-chip btn-xs" data-chronic-comp-ata="${esc(ch2)}" title="TC-${esc(d.aircraft)} uçağında ATA ${esc(ch2)} altında takılı komponentler">🔩 Takılı Komponentler</button>
              </div>
            </div>
          `;
        }).join("")
      : `<div class="muted">Bu uçakta Line/PIREP kapsamında 3+ tekrarlayan alt-ATA tespit edilmedi.</div>`;

    $("dossier-chronic-list").querySelectorAll("[data-chronic-comp-ata]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openComponentDrawer(d.aircraft, btn.getAttribute("data-chronic-comp-ata") || "");
      });
    });

    $("dossier-chronic-list").querySelectorAll("[data-chronic-sub]").forEach((el) => {
      el.addEventListener("click", () => {
        const sub = el.getAttribute("data-chronic-sub");
        state.filters.aircraft = d.aircraft;
        state.filters.ata = sub.slice(0, 2);
        state.filters.query = sub;
        state.filters.scope = "line";
        state.filters.offset = 0;
        syncFilterControls();
        switchTab("search");
        runSearchAndCompare();
      });
    });

    // ATA bars
    const atas = d.ata_breakdown || [];
    const maxAta = atas[0] ? atas[0].total : 1;
    $("dossier-ata-bars").innerHTML = atas.slice(0, 16).map((a) => {
      const pct = Math.round((a.total / maxAta) * 100);
      return `
        <div class="ata-bar-row" data-dossier-ata="${esc(a.ata)}">
          <div class="ata-bar-top">
            <span class="ata-bar-label"><strong>ATA ${esc(a.ata)}</strong> — ${esc(ATA_NAMES[a.ata] || "")}</span>
            <span class="ata-bar-right">
              <span class="wo-date">${fmtNum(a.total)} WO${a.open ? ` (${a.open} açık)` : ""}</span>
              <button type="button" class="btn btn-chip btn-xs" data-dossier-ata-comp="${esc(a.ata)}" title="TC-${esc(d.aircraft)} uçağında ATA ${esc(a.ata)} takılı komponentler">🔩</button>
            </span>
          </div>
          <div class="res-bar-track">
            <div class="res-bar-fill res-REPAIRED_SERVICED" style="width:${Math.max(pct, 2)}%"></div>
          </div>
        </div>
      `;
    }).join("");
    $("dossier-ata-bars").querySelectorAll("[data-dossier-ata-comp]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openComponentDrawer(d.aircraft, btn.getAttribute("data-dossier-ata-comp") || "");
      });
    });
    $("dossier-ata-bars").querySelectorAll("[data-dossier-ata]").forEach((el) => {
      el.addEventListener("click", () => {
        state.filters.aircraft = d.aircraft;
        state.filters.ata = el.getAttribute("data-dossier-ata");
        state.filters.query = "";
        state.filters.offset = 0;
        syncFilterControls();
        switchTab("search");
        runSearchAndCompare();
      });
    });

    // Open & Recent WO lists
    const opens = d.open_workorders || [];
    $("dossier-open-badge").textContent = fmtNum(opens.length);
    $("dossier-open-list").innerHTML = opens.length
      ? opens.map(renderWoCard).join("")
      : `<div class="muted">Bu uçakta açık iş emri yok.</div>`;
    wireWoCardEvents($("dossier-open-list"), new Map(opens.map((x) => [x.wo_no, x])));

    const recents = d.recent_workorders || [];
    $("dossier-recent-list").innerHTML = recents.map(renderWoCard).join("");
    wireWoCardEvents($("dossier-recent-list"), new Map(recents.map((x) => [x.wo_no, x])));
  }

  // ==================== Dashboard Controller ====================
  function applyDashboardData(d) {
    if (!d) return;
    state.dashboard = d;
    state.roster = d.aircraft_roster || [];
    populateSelectors(d);
    renderDashboard(d);

    const fc = d.fleet_counts || {};
    $("header-telemetry").textContent =
      `${fmtNum(d.total)} WO · 737NG: ${fmtNum(fc["737NG"])} · 737MAX: ${fmtNum(fc["737MAX"])} · ${state.roster.length} Uçak · ${fmtNum(d.open)} Açık`;
  }

  async function loadDashboard() {
    // Hydrate dropdowns immediately from localStorage cache so aircraft/ATA menus are NEVER empty
    if (state.mode === "cloud") {
      try {
        const cached = JSON.parse(localStorage.getItem(LS_KEYS.dashCache) || "null");
        if (cached && cached.aircraft_roster && cached.chapters) {
          applyDashboardData(cached);
        }
      } catch {}
    }

    try {
      const d = await callRpc("get_amos_dashboard_stats", {});
      applyDashboardData(d);
      if (state.mode === "cloud" && d && d.aircraft_roster && d.aircraft_roster.length) {
        try { localStorage.setItem(LS_KEYS.dashCache, JSON.stringify(d)); } catch {}
      }
    } catch (err) {
      console.error(err);
      if (!state.dashboard) {
        $("header-telemetry").textContent = "Bağlantı hatası — yenileyin";
      }
      toast("Özet istatistikler alınamadı: " + (err.message || err), 4000);
    }
  }

  function populateSelectors(d) {
    const roster = d.aircraft_roster || [];
    const maxList = roster.filter((x) => x.fleet === "737MAX");
    const ngList = roster.filter((x) => x.fleet === "737NG");

    const buildAcOpts = (includeAll) => `
      ${includeAll ? `<option value="">Tüm Filo (Kuyruk Seçilmedi)</option>` : ""}
      <optgroup label="737MAX (${maxList.length} Uçak)">
        ${maxList.map((a) => `<option value="${esc(a.aircraft)}">TC-${esc(a.aircraft)} (${fmtNum(a.total)} WO${a.open ? `, ${a.open} açık` : ""})</option>`).join("")}
      </optgroup>
      <optgroup label="737NG (${ngList.length} Uçak)">
        ${ngList.map((a) => `<option value="${esc(a.aircraft)}">TC-${esc(a.aircraft)} (${fmtNum(a.total)} WO${a.open ? `, ${a.open} açık` : ""})</option>`).join("")}
      </optgroup>
    `;

    $("ac-select").innerHTML = buildAcOpts(true);
    $("dossier-ac-select").innerHTML = buildAcOpts(false);

    // Fleet Component tail selector uses TC-XXX format matching fleet_components.tail
    const compTailOpts = `
      <option value="">Tüm Filo (${roster.length} Uçak)</option>
      <optgroup label="737MAX (${maxList.length} Uçak)">
        ${maxList.map((a) => `<option value="TC-${esc(a.aircraft)}">TC-${esc(a.aircraft)} (737MAX)</option>`).join("")}
      </optgroup>
      <optgroup label="737NG (${ngList.length} Uçak)">
        ${ngList.map((a) => `<option value="TC-${esc(a.aircraft)}">TC-${esc(a.aircraft)} (737NG)</option>`).join("")}
      </optgroup>
    `;
    const compTailSel = $("comp-tail-select");
    if (compTailSel) {
      const prevTail = compTailSel.value;
      compTailSel.innerHTML = compTailOpts;
      if (prevTail) compTailSel.value = prevTail;
    }

    // Quick tail pills in Dossier tab
    $("dossier-tail-pills").innerHTML = roster.map((a) => `
      <button type="button" class="tail-btn ${a.fleet === "737MAX" ? "is-max" : "is-ng"}" data-tail="${esc(a.aircraft)}">
        ${esc(a.aircraft)}${a.open ? `<span class="open-dot">•${a.open}</span>` : ""}
      </button>
    `).join("");
    $("dossier-tail-pills").querySelectorAll("[data-tail]").forEach((btn) => {
      btn.addEventListener("click", () => openAircraftDossier(btn.getAttribute("data-tail")));
    });

    // ATA dropdowns
    const chs = d.chapters || [];
    const ataOpts = `<option value="">Tüm Chapter'lar (${chs.length})</option>` + chs.map((c) =>
      `<option value="${esc(c.ata)}">ATA ${esc(c.ata)} — ${esc(ATA_NAMES[c.ata] || "Chapter " + c.ata)} (${fmtNum(c.total)})</option>`
    ).join("");
    $("ata-select").innerHTML = ataOpts;
    $("offline-ata-select").innerHTML = ataOpts;

    // Component ATA dropdown includes full ATA_NAMES list (including 25, 33, 35, 38 etc.)
    const allAtaCodes = Array.from(new Set([...Object.keys(ATA_NAMES), ...chs.map((c) => c.ata)])).sort();
    const compAtaOpts = `<option value="">Tüm ATA Chapter'lar (${allAtaCodes.length})</option>` + allAtaCodes.map((code) =>
      `<option value="${esc(code)}">ATA ${esc(code)} — ${esc(ATA_NAMES[code] || "Chapter " + code)}</option>`
    ).join("");
    if ($("comp-ata-select")) {
      const prevAta = $("comp-ata-select").value;
      $("comp-ata-select").innerHTML = compAtaOpts;
      if (prevAta) $("comp-ata-select").value = prevAta;
    }
    if ($("drawer-ata-select")) {
      const prevDrawAta = $("drawer-ata-select").value;
      $("drawer-ata-select").innerHTML = `<option value="">Tüm ATA'lar (Tüm Uçak)</option>` + allAtaCodes.map((code) =>
        `<option value="${esc(code)}">ATA ${esc(code)} — ${esc(ATA_NAMES[code] || "Chapter " + code)}</option>`
      ).join("");
      if (prevDrawAta) $("drawer-ata-select").value = prevDrawAta;
    }
  }

  function renderDashboard(d) {
    const fc = d.fleet_counts || {};
    $("dash-kpis").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Tekil İş Emri (WO)</div>
        <div class="kpi-val">${fmtNum(d.total)}</div>
        <div class="kpi-sub">Mükerrer MAX kayıtları ayıklanmış</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">737NG Filosu</div>
        <div class="kpi-val" style="color:var(--ng-color)">${fmtNum(fc["737NG"])}</div>
        <div class="kpi-sub">${state.roster.filter((x) => x.fleet === "737NG").length} kuyruk</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">737MAX Filosu</div>
        <div class="kpi-val" style="color:var(--max-color)">${fmtNum(fc["737MAX"])}</div>
        <div class="kpi-sub">${state.roster.filter((x) => x.fleet === "737MAX").length} kuyruk</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Line / PIREP vs NRC</div>
        <div class="kpi-val">${fmtNum(d.line_count)}</div>
        <div class="kpi-sub">Base / NRC: ${fmtNum(d.nrc_count)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Açık WO / MEL</div>
        <div class="kpi-val" style="color:var(--open-color)">${fmtNum(d.open)}</div>
        <div class="kpi-sub">MEL/HIL/DIL: ${fmtNum(d.mel_count)} · FIM/FC: ${fmtNum(d.fim_count)}</div>
      </div>
    `;

    const tbody = $("dash-chapter-table").querySelector("tbody");
    tbody.innerHTML = (d.chapters || []).map((c) => `
      <tr data-dash-ata="${esc(c.ata)}">
        <td><span class="badge badge-ata">ATA ${esc(c.ata)}</span></td>
        <td>${esc(ATA_NAMES[c.ata] || "—")}</td>
        <td class="num"><strong>${fmtNum(c.total)}</strong></td>
        <td class="num" style="color:var(--ng-color)">${fmtNum(c.ng)}</td>
        <td class="num" style="color:var(--max-color)">${fmtNum(c.max)}</td>
        <td class="num">${fmtNum(c.line)}</td>
        <td class="num">${fmtNum(c.mel)}</td>
        <td class="num" style="color:${c.open ? "var(--open-color)" : "inherit"}">${fmtNum(c.open)}</td>
        <td class="num"><button type="button" class="btn btn-chip btn-xs" data-dash-comp-ata="${esc(c.ata)}" title="Filo genelinde ATA ${esc(c.ata)} takılı komponentlerini aç">🔩</button></td>
      </tr>
    `).join("");
    tbody.querySelectorAll("[data-dash-comp-ata]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        jumpToComponentSearch({ ata: btn.getAttribute("data-dash-comp-ata") || "" });
      });
    });
    tbody.querySelectorAll("[data-dash-ata]").forEach((tr) => {
      tr.addEventListener("click", () => {
        state.filters.ata = tr.getAttribute("data-dash-ata");
        state.filters.query = "";
        state.filters.offset = 0;
        syncFilterControls();
        switchTab("search");
        runSearchAndCompare();
      });
    });

    renderResBars($("dash-res-bars"), d.resolution_breakdown, d.total, false);

    const sts = d.top_stations || [];
    const maxSt = sts[0] ? sts[0].count : 1;
    $("dash-stations").innerHTML = sts.map((s) => `
      <div>
        <div class="ata-bar-top">
          <strong>${esc(s.station)}</strong>
          <span class="wo-date">${fmtNum(s.count)} WO</span>
        </div>
        <div class="res-bar-track">
          <div class="res-bar-fill res-REPLACED" style="width:${Math.max(Math.round((s.count / maxSt) * 100), 2)}%"></div>
        </div>
      </div>
    `).join("");

    const m = d.meta || {};
    $("dash-meta").innerHTML = `
      <div><strong>Son Ayrıştırma:</strong> ${esc(m.generated_at || "Canlı")}</div>
      <div><strong>Kaynak Dosya:</strong> ${esc(m.file_count || "66")} AMOS .txt dosyası</div>
      <div><strong>Ayıklanan Mükerrer:</strong> ${fmtNum(m.duplicates_removed || 5427)} WO (ng/ içine karışan MAX)</div>
      <div><strong>Tarih Aralığı:</strong> ${esc(m.date_range ? `${m.date_range.min} → ${m.date_range.max}` : "—")}</div>
    `;
  }

  // ==================== 2-Stage Hybrid AI Engine (Flash-Lite Scan → Gemini 4 Synthesis) ====================
  const LEGACY_MODEL_RE = /^gemini-(?:1\.5|2\.0|2\.5)-/i;

  function getAiConfig() {
    let scanModel = localStorage.getItem(LS_KEYS.scanModel) || "gemini-3.5-flash-lite";
    let deepModel = localStorage.getItem(LS_KEYS.deepModel) || "gemini-4-hydrogen";
    if (LEGACY_MODEL_RE.test(scanModel)) {
      scanModel = "gemini-3.5-flash-lite";
      localStorage.setItem(LS_KEYS.scanModel, scanModel);
    }
    if (LEGACY_MODEL_RE.test(deepModel)) {
      deepModel = "gemini-4-hydrogen";
      localStorage.setItem(LS_KEYS.deepModel, deepModel);
    }
    return {
      key: localStorage.getItem(LS_KEYS.geminiKey) || "",
      scanModel,
      deepModel
    };
  }

  async function callGemini(model, apiKey, systemInstruction, userPrompt, jsonMode = false) {
    const endpoint = "https://generativelanguage.googleapis.com/v1/interactions";
    const sysText = jsonMode
      ? `${systemInstruction}\nReturn ONLY valid JSON without markdown code fences.`
      : systemInstruction;
    const body = {
      model,
      system_instruction: sysText,
      input: userPrompt,
      store: false
    };
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || `Gemini HTTP ${res.status}`;
      throw new Error(msg);
    }
    // Extract text from Interactions API v1 (supports both `steps` and `outputs` schemas)
    const chunks = [];
    if (Array.isArray(data.steps)) {
      for (const st of data.steps) {
        if (st && st.type === "model_output" && Array.isArray(st.content)) {
          for (const c of st.content) {
            if (c && c.type === "text" && c.text) chunks.push(c.text);
          }
        }
      }
    }
    if (!chunks.length && Array.isArray(data.outputs)) {
      for (const o of data.outputs) {
        if (!o) continue;
        if (o.type === "text" && o.text) chunks.push(o.text);
        else if (typeof o.text === "string" && o.text) chunks.push(o.text);
        else if (Array.isArray(o.content)) {
          for (const c of o.content) {
            if (c && c.text) chunks.push(c.text);
          }
        }
      }
    }
    if (chunks.length) return chunks.join("\n");
    if (typeof data.output_text === "string" && data.output_text) return data.output_text;
    throw new Error("Gemini boş yanıt döndürdü.");
  }

  function renderSimpleMarkdown(md) {
    let html = esc(md);
    html = html.replace(/^### (.+)$/gm, "<h4>$1</h4>");
    html = html.replace(/^## (.+)$/gm, "<h3>$1</h3>");
    html = html.replace(/^# (.+)$/gm, "<h3>$1</h3>");
    html = html.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
    html = html.replace(/^- (.+)$/gm, "<li>$1</li>");
    html = html.replace(/(<li>.*<\/li>\n?)+/g, (m) => `<ul>${m}</ul>`);
    html = html.replace(/\n\n/g, "<br><br>");
    return html;
  }

  function openAiModal(contextOverride = null) {
    const cfg = getAiConfig();
    const f = contextOverride || state.filters;
    $("ai-context-bar").innerHTML = `
      <strong>Bağlam:</strong>
      Filo: <code>${esc(f.fleet || "ALL")}</code> ·
      Uçak: <code>${esc(f.aircraft ? "TC-" + f.aircraft : "Tüm Filo")}</code> ·
      ATA: <code>${esc(f.ata || "Tümü")}</code> ·
      Sorgu: <code>${esc(f.query || "(yok)")}</code><br />
      <strong>Modeller:</strong> Tarama = <code>${esc(cfg.scanModel)}</code> → Karar/Analiz = <code>${esc(cfg.deepModel)}</code>
      ${cfg.key ? "" : ` · <span style="color:var(--open-color)"><strong>API anahtarı henüz girilmedi (⚙ AI / Ayarlar)</strong></span>`}
    `;
    ["ai-step-0", "ai-step-1", "ai-step-2"].forEach((id) => $(id).className = "ai-stage");
    $("ai-modal").classList.remove("hidden");
  }

  async function runHybridAiAnalysis() {
    const cfg = getAiConfig();
    if (!cfg.key) {
      toast("Önce ⚙ AI / Ayarlar menüsünden Gemini API anahtarınızı girin.", 3500);
      $("settings-modal").classList.remove("hidden");
      return;
    }

    const s0 = $("ai-step-0"), s1 = $("ai-step-1"), s2 = $("ai-step-2");
    const out = $("ai-output");
    const runBtn = $("ai-run-btn");
    const extra = $("ai-extra-prompt").value.trim();

    runBtn.disabled = true;
    $("ai-copy-btn").classList.add("hidden");
    s0.className = "ai-stage running";
    s1.className = "ai-stage";
    s2.className = "ai-stage";
    out.innerHTML = `<div class="loading-bar"><div class="spinner"></div><span>Aşama 0: İlgili AMOS kayıtları çekiliyor (siciller maskeleniyor)...</span></div>`;

    try {
      const f = state.filters;
      // Fetch up to 40 closed/relevant fleet WOs + selected aircraft WOs
      const [fleetRes, cmpRes] = await Promise.all([
        callRpc("search_amos_workorders", {
          p_query: f.query, p_fleet: f.fleet, p_aircraft: "", p_ata: f.ata,
          p_status: "ALL", p_scope: f.scope, p_only_mel: f.onlyMel, p_only_fim: f.onlyFim,
          p_res_cat: "ALL", p_limit: 40, p_offset: 0
        }),
        callRpc("get_amos_comparison", {
          p_query: f.query, p_fleet: f.fleet, p_aircraft: f.aircraft, p_ata: f.ata,
          p_status: "ALL", p_scope: f.scope, p_only_mel: f.onlyMel, p_only_fim: f.onlyFim
        })
      ]);

      const compactWo = (w) => ({
        wo: w.wo_no, ac: w.aircraft, fleet: w.fleet, ata: w.ata_full,
        date: w.open_date, status: w.status, nrc: w.is_nrc, res: w.resolution_cat,
        amm: w.amm_refs, fim: w.fim_refs, fc: w.fault_codes, mel: w.mel_refs, pn: w.part_numbers,
        defect: (w.defect_text || w.defect_summary || "").slice(0, 320),
        action: (w.action_text || w.action_summary || "").slice(0, 360)
      });

      const acItems = (cmpRes?.selected_aircraft?.items || []).slice(0, 15).map(compactWo);
      const fleetItems = (fleetRes?.items || []).slice(0, 35).map(compactWo);
      if (!acItems.length && !fleetItems.length) {
        throw new Error("Mevcut filtrelerle analiz edilecek AMOS kaydı bulunamadı.");
      }

      s0.className = "ai-stage done";
      s1.className = "ai-stage running";
      out.innerHTML = `<div class="loading-bar"><div class="spinner"></div><span>Aşama 1 (${esc(cfg.scanModel)}): ${acItems.length + fleetItems.length} WO taranıp kök-neden kümelerine ayrılıyor...</span></div>`;

      // Stage 1: Low-cost scanner & clusterer
      const scanSys = "You are a Boeing 737 maintenance data triage scanner. Given raw AMOS workorders (already anonymized), filter noise, cluster identical/related root causes and actual resolutions, preserve exact WO numbers, AMM/FIM/MEL/P/N codes, and output strictly valid JSON.";
      const scanPrompt = JSON.stringify({
        query: f.query,
        fleet: f.fleet,
        selected_aircraft: f.aircraft || null,
        ata: f.ata || null,
        fleet_stats: {
          total: cmpRes?.fleet_total,
          resolution_breakdown: cmpRes?.resolution_breakdown,
          top_amm: cmpRes?.top_amm,
          top_fim: cmpRes?.top_fim,
          top_fault_codes: cmpRes?.top_fault_codes,
          top_pns: cmpRes?.top_pns
        },
        selected_aircraft_wos: acItems,
        fleet_sample_wos: fleetItems,
        required_output_schema: {
          selected_aircraft_history: "summary of what happened on selected aircraft with WO numbers, or null",
          resolution_clusters: [{
            pattern_name: "string",
            count_in_sample: "number",
            likely_root_cause: "string",
            verified_fix: "string",
            cited_wos: ["wo_no"],
            refs: ["AMM/FIM/MEL/PN"],
            recurrence_or_reset_warning: "string"
          }],
          noisy_or_unrelated_count: "number"
        }
      });

      const stage1Json = await callGemini(cfg.scanModel, cfg.key, scanSys, scanPrompt, true);

      s1.className = "ai-stage done";
      s2.className = "ai-stage running";
      out.innerHTML = `<div class="loading-bar"><div class="spinner"></div><span>Aşama 2 (${esc(cfg.deepModel)}): Kök neden, kronik tekrar ve saha çözüm brifingi sentezleniyor...</span></div>`;

      // Stage 2: High-reasoning decision & synthesis
      const deepSys = [
        "Sen deneyimli bir Boeing 737NG/737MAX Lisanslı Hat/Üs Bakım Mühendisi ve arıza analiz uzmanısın.",
        "SANA VERİLEN AMOS KAYITLARI DIŞINDA HİÇBİR PARÇA NUMARASI, AMM/FIM GÖREVİ VEYA WO NUMARASI UYDURMA.",
        "Her teknik iddiayı mutlaka gerçek WO numarasıyla destekle (ör. `WO 20055784`).",
        "Türkçe yaz, havacılık teknik terimlerini (AMM, FIM, MEL, BITE, OFV, ACM, P/N vb.) özgün İngilizce biçimiyle koru.",
        "Başlıkları şu 4 net bölümde kur:",
        "## 1. Seçili Uçak Durumu & Tekrar Riski (seçili kuyruk varsa)",
        "## 2. Filo Genelinde Kanıtlanmış Çözümler (Olasılık Sırasıyla)",
        "## 3. Kritik Referanslar (FIM / AMM / MEL / P/N) & Reset/NFF Tuzakları",
        "## 4. Sahada Önerilen Kontrol Sırası"
      ].join("\n");

      const deepPrompt = `Filtre: Filo=${f.fleet}, Uçak=${f.aircraft || "Tümü"}, ATA=${f.ata || "Tümü"}, Sorgu="${f.query || ""}"\n${extra ? `Kullanıcı ek sorusu: ${extra}\n` : ""}\nAşama 1 Tarama ve Kümeleme Çıktısı:\n${stage1Json}`;

      const finalMd = await callGemini(cfg.deepModel, cfg.key, deepSys, deepPrompt, false);
      s2.className = "ai-stage done";
      state.lastAiMarkdown = finalMd;
      out.innerHTML = renderSimpleMarkdown(finalMd);
      $("ai-copy-btn").classList.remove("hidden");
    } catch (err) {
      console.error(err);
      if (s1.classList.contains("running")) s1.className = "ai-stage error";
      if (s2.classList.contains("running")) s2.className = "ai-stage error";
      if (s0.classList.contains("running")) s0.className = "ai-stage error";
      out.innerHTML = `<div class="auth-error">AI analiz hatası: ${esc(err.message || err)}</div>`;
    } finally {
      runBtn.disabled = false;
    }
  }

  // ==================== Offline Sync Downloader ====================
  async function downloadOfflineCache() {
    if (state.mode === "offline") {
      toast("İndirmek için önce Cloud veya Yerel moda geçin.");
      return;
    }
    const fleet = $("offline-fleet-select").value;
    const ata = $("offline-ata-select").value;
    const prog = $("offline-progress");
    const btn = $("offline-download-btn");
    btn.disabled = true;
    prog.classList.remove("hidden");
    prog.textContent = "İndirme başlatılıyor...";

    try {
      let offset = 0;
      const chunk = 1000;
      let totalDownloaded = 0;
      while (true) {
        let rows = [];
        if (state.mode === "cloud") {
          const { data, error } = await supa.rpc("get_amos_offline_chunk", {
            p_fleet: fleet, p_ata: ata, p_limit: chunk, p_offset: offset
          });
          if (error) throw error;
          rows = data || [];
        } else {
          // Local server fallback via search RPC
          const res = await callRpc("search_amos_workorders", {
            p_fleet: fleet, p_ata: ata, p_limit: 150, p_offset: offset
          });
          rows = res.items || [];
        }
        if (!rows.length) break;
        await idbPutBatch(rows);
        totalDownloaded += rows.length;
        offset += rows.length;
        prog.textContent = `İndirildi: ${fmtNum(totalDownloaded)} WO...`;
        if (rows.length < (state.mode === "cloud" ? chunk : 150)) break;
      }
      state.offlineCount = await idbCount();
      updateModePill();
      updateOfflineModalStatus();
      prog.textContent = `Tamamlandı! Toplam ${fmtNum(totalDownloaded)} WO indirildi (Önbellek: ${fmtNum(state.offlineCount)} WO).`;
      toast(`Çevrimdışı önbellek güncellendi (${fmtNum(state.offlineCount)} WO)`);
    } catch (err) {
      prog.textContent = "Hata: " + (err.message || err);
    } finally {
      btn.disabled = false;
    }
  }

  function updateOfflineModalStatus() {
    $("offline-status-box").innerHTML = `
      <div><strong>Aktif Mod:</strong> ${esc(state.mode.toUpperCase())}</div>
      <div><strong>Bu Cihazda Kayıtlı Çevrimdışı Kayıt:</strong> <strong>${fmtNum(state.offlineCount)}</strong> WO</div>
      <div class="muted">İpucu: 737MAX tümü (~8.800 WO) birkaç saniyede iner. İnternet kesildiğinde bu cihazdan doğrudan arama ve uçak sicili inceleyebilirsiniz.</div>
    `;
  }

  // ==================== CSV Export ====================
  function exportVisibleCsv() {
    const items = state.lastSearch.items || [];
    if (!items.length) {
      toast("Dışa aktarılacak kayıt yok.");
      return;
    }
    const cols = ["wo_no", "fleet", "aircraft", "status", "ata_full", "station", "open_date", "resolution_cat", "is_nrc", "is_mel", "defect_summary", "action_summary"];
    const q = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
    const lines = [cols.join(","), ...items.map((r) => cols.map((c) => q(r[c])).join(","))];
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `amos_export_${state.filters.aircraft || state.filters.fleet}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  }

  // ==================== Fleet Components & P/N Effectiveness Controller ====================
  let compSeq = 0;

  function syncCompControls() {
    const f = state.compFilters;
    $("comp-pn-input").value = f.pn;
    $("comp-pn-clear").classList.toggle("hidden", !f.pn);
    $("comp-sn-input").value = f.sn;
    $("comp-sn-clear").classList.toggle("hidden", !f.sn);
    $("comp-tail-select").value = f.tail;
    $("comp-ata-select").value = f.ata;
    $("comp-ata-sub-input").value = f.ataSub;
    document.querySelectorAll("#comp-fleet-segmented .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-comp-fleet") === f.fleet);
    });
  }

  function jumpToComponentSearch({ pn = "", sn = "", tail = "", ata = "", ataSub = "", fleet = "ALL" } = {}) {
    state.compFilters = {
      pn: String(pn || "").trim(),
      sn: String(sn || "").trim(),
      tail: normalizeTail(tail),
      ata: String(ata || "").trim(),
      ataSub: String(ataSub || "").trim(),
      fleet: String(fleet || "ALL").trim().toUpperCase(),
      offset: 0
    };
    syncCompControls();
    switchTab("components");
    runComponentSearch();
  }

  async function runComponentSearch() {
    const f = state.compFilters;
    const pn = f.pn.trim();
    const sn = f.sn.trim();
    const tail = normalizeTail(f.tail);
    const effectiveAta = f.ataSub.trim() || f.ata.trim();
    const hint = $("comp-hint-bar");

    const hasOtherFilter = Boolean(sn || tail || effectiveAta);

    if (pn.length > 0 && pn.length < 3 && !hasOtherFilter) {
      hint.classList.remove("hidden");
      hint.classList.add("is-warn");
      hint.innerHTML = `P/N efektivite sorgusu için <strong>en az 3 karakter</strong> yazın (şu an <code>${pn.length}/3</code>) veya yanına Uçak / ATA / S/N filtresi ekleyin.`;
      $("comp-summary-card").classList.add("hidden");
      $("comp-results-wrap").classList.add("hidden");
      return;
    }

    if (!pn && !hasOtherFilter) {
      hint.classList.remove("hidden", "is-warn");
      hint.innerHTML = `P/N efektivite sorgusu için <strong>en az 3 karakter</strong> yazın veya <strong>Uçak</strong>, <strong>ATA</strong> ya da <strong>S/N</strong> seçerek sorgulayın. Tüm aramalar sunucu taraflı çalışır.`;
      $("comp-summary-card").classList.add("hidden");
      $("comp-results-wrap").classList.add("hidden");
      return;
    }

    hint.classList.add("hidden");
    const seq = ++compSeq;
    $("comp-loading").classList.remove("hidden");

    const queryObj = {
      pn,
      sn,
      tail,
      ata: effectiveAta,
      fleet: f.fleet,
      limit: COMP_PAGE_SIZE,
      offset: f.offset
    };

    try {
      const [pageSettled, sumSettled] = await Promise.allSettled([
        queryFleetComponents(queryObj),
        queryFleetComponentSummary(queryObj)
      ]);
      if (seq !== compSeq) return;

      if (pageSettled.status === "rejected") {
        throw pageSettled.reason;
      }

      state.lastComp = pageSettled.value || { total_count: 0, items: [] };
      state.lastCompSummary = sumSettled.status === "fulfilled" ? sumSettled.value : null;

      renderCompSummary();
      renderCompTable();
    } catch (err) {
      if (seq !== compSeq) return;
      console.error("Component search error:", err);
      hint.classList.remove("hidden");
      hint.classList.add("is-warn");
      hint.textContent = "Komponent sorgusu alınamadı: " + (err.message || err);
      $("comp-summary-card").classList.add("hidden");
      $("comp-results-wrap").classList.add("hidden");
    } finally {
      if (seq === compSeq) $("comp-loading").classList.add("hidden");
    }
  }

  function renderCompSummary() {
    const sum = state.lastCompSummary;
    const totalFallback = Number(state.lastComp.total_count || 0);
    const totalQty = sum ? Number(sum.total_qty || 0) : totalFallback;
    const tailCount = sum ? Number(sum.tail_count || 0) : new Set((state.lastComp.items || []).map((x) => x.tail)).size;
    const distinctPns = sum ? Number(sum.distinct_pn_count || 0) : 0;
    const f = state.compFilters;
    const effAta = f.ataSub.trim() || f.ata.trim();

    const card = $("comp-summary-card");
    card.classList.remove("hidden");
    card.classList.toggle("is-empty", totalQty === 0);

    // Removable active filter chips so user always sees combined filters clearly
    const filterTags = [];
    if (f.pn.trim()) filterTags.push({ key: "pn", label: `P/N: ${f.pn.trim()}` });
    if (f.sn.trim()) filterTags.push({ key: "sn", label: `S/N: ${f.sn.trim()}` });
    if (f.tail) filterTags.push({ key: "tail", label: `Uçak: ${f.tail}` });
    if (effAta) filterTags.push({ key: "ata", label: `ATA: ${effAta}` });
    if (f.fleet !== "ALL") filterTags.push({ key: "fleet", label: `Filo: ${f.fleet}` });

    const afBar = $("comp-active-filters");
    if (filterTags.length > 0) {
      afBar.classList.remove("hidden");
      afBar.innerHTML = `<span class="active-filters-label">Aktif Filtre:</span>` + filterTags.map((tg) => `
        <button type="button" class="filter-tag" data-clear-comp-filter="${esc(tg.key)}" title="Bu filtreyi kaldır">
          <span>${esc(tg.label)}</span>
          <span class="tag-x">✕</span>
        </button>
      `).join("");
      afBar.querySelectorAll("[data-clear-comp-filter]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const k = btn.getAttribute("data-clear-comp-filter");
          if (k === "pn") state.compFilters.pn = "";
          else if (k === "sn") state.compFilters.sn = "";
          else if (k === "tail") state.compFilters.tail = "";
          else if (k === "ata") { state.compFilters.ata = ""; state.compFilters.ataSub = ""; }
          else if (k === "fleet") state.compFilters.fleet = "ALL";
          state.compFilters.offset = 0;
          syncCompControls();
          runComponentSearch();
        });
      });
    } else {
      afBar.classList.add("hidden");
    }

    // Clear aviation-native headline (especially when P/N is NOT installed on selected tail)
    let headline = "";
    if (totalQty > 0) {
      headline = `Toplam ${fmtNum(tailCount)} uçakta ${fmtNum(totalQty)} adet takılı`;
    } else if (f.tail && f.pn.trim()) {
      headline = `${f.tail} uçağında P/N "${f.pn.trim()}" takılı değil`;
    } else if (f.tail && f.sn.trim()) {
      headline = `${f.tail} uçağında S/N "${f.sn.trim()}" bulunamadı`;
    } else if (f.tail && effAta) {
      headline = `${f.tail} · ATA ${effAta} için aktif komponent bulunamadı`;
    } else {
      headline = "Eşleşen aktif komponent bulunamadı";
    }
    $("comp-summary-headline").textContent = headline;

    const parts = [];
    if (f.pn.trim()) parts.push(`P/N: "${f.pn.trim()}"`);
    if (f.sn.trim()) parts.push(`S/N: "${f.sn.trim()}"`);
    if (f.tail) parts.push(`Uçak: ${f.tail}`);
    if (effAta) parts.push(`ATA: ${effAta}`);
    if (f.fleet !== "ALL") parts.push(`Filo: ${f.fleet}`);
    if (distinctPns > 0) parts.push(`${fmtNum(distinctPns)} tekil P/N`);
    if (sum && sum.latest_updated) {
      parts.push(`AMOS Raporu: ${sum.latest_updated}`);
      $("comp-snapshot-badge").textContent = `85 Uçak · ${sum.latest_updated.slice(0, 26)}`;
    }
    $("comp-summary-sub").textContent = parts.join(" · ");

    const bf = (sum && sum.by_fleet) || {};
    const badges = [];
    if (bf["737NG"]) {
      badges.push(`<span class="badge badge-ng">737NG: ${fmtNum(bf["737NG"].tails)} uçak / ${fmtNum(bf["737NG"].qty)} adet</span>`);
    }
    if (bf["737MAX"]) {
      badges.push(`<span class="badge badge-max">737MAX: ${fmtNum(bf["737MAX"].tails)} uçak / ${fmtNum(bf["737MAX"].qty)} adet</span>`);
    }
    $("comp-summary-badges").innerHTML = badges.join("");

    // Smart 1-click recovery buttons when zero results match
    const emptyBox = $("comp-empty-actions");
    if (totalQty === 0) {
      const actions = [];
      const pnTrim = f.pn.trim();
      const dashMatch = pnTrim.match(/^(.{3,})-[A-Za-z0-9]+$/);
      if (dashMatch) {
        const basePn = dashMatch[1];
        actions.push(`<button type="button" class="btn btn-primary btn-sm" data-empty-act="base-pn" data-base-pn="${esc(basePn)}">🔎 Taban P/N ile dene (${esc(basePn)} — tüm dash'ler)</button>`);
      }
      if (f.tail && (pnTrim || f.sn.trim())) {
        actions.push(`<button type="button" class="btn btn-chip btn-sm" data-empty-act="clear-pn-sn">✈ P/N'i temizle, sadece ${esc(f.tail)} komponentlerini göster</button>`);
      }
      if (f.tail && pnTrim) {
        actions.push(`<button type="button" class="btn btn-chip btn-sm" data-empty-act="clear-tail">🌐 "${esc(pnTrim)}" tüm 85 uçakta nerede takılı?</button>`);
      }
      if (f.fleet !== "ALL") {
        actions.push(`<button type="button" class="btn btn-ghost btn-sm" data-empty-act="clear-fleet">Tüm Filolarda Ara (737NG + 737MAX)</button>`);
      }

      if (actions.length) {
        emptyBox.classList.remove("hidden");
        emptyBox.innerHTML = actions.join("");
        emptyBox.querySelectorAll("[data-empty-act]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const act = btn.getAttribute("data-empty-act");
            if (act === "base-pn") {
              state.compFilters.pn = btn.getAttribute("data-base-pn") || "";
            } else if (act === "clear-pn-sn") {
              state.compFilters.pn = "";
              state.compFilters.sn = "";
            } else if (act === "clear-tail") {
              state.compFilters.tail = "";
            } else if (act === "clear-fleet") {
              state.compFilters.fleet = "ALL";
            }
            state.compFilters.offset = 0;
            syncCompControls();
            runComponentSearch();
          });
        });
      } else {
        emptyBox.classList.add("hidden");
      }
    } else {
      emptyBox.classList.add("hidden");
    }

    const tails = (sum && Array.isArray(sum.tails)) ? sum.tails : [];
    const chipsWrap = $("comp-tail-chips-wrap");
    if (tails.length > 0 && !f.tail) {
      chipsWrap.classList.remove("hidden");
      $("comp-tail-chips").innerHTML = tails.map((t) => {
        const isMax = String(t.ac_type || "").toUpperCase().includes("MAX");
        return `
          <button type="button" class="tail-btn ${isMax ? "is-max" : "is-ng"}" data-comp-chip-tail="${esc(t.tail)}" title="${esc(t.tail)} (${esc(t.ac_type)}) — ${t.qty} adet">
            ${esc(t.tail)} <span style="opacity:0.75">(${t.qty})</span>
          </button>
        `;
      }).join("");
      $("comp-tail-chips").querySelectorAll("[data-comp-chip-tail]").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.compFilters.tail = btn.getAttribute("data-comp-chip-tail") || "";
          state.compFilters.offset = 0;
          syncCompControls();
          runComponentSearch();
        });
      });
    } else {
      chipsWrap.classList.add("hidden");
    }
  }

  function renderCompTable() {
    const res = state.lastComp;
    const total = Number(res.total_count || 0);
    const items = res.items || [];
    $("comp-results-wrap").classList.remove("hidden");

    const start = total ? state.compFilters.offset + 1 : 0;
    const end = Math.min(state.compFilters.offset + items.length, total);
    $("comp-results-count").textContent = total
      ? `Gösterilen: ${fmtNum(start)}–${fmtNum(end)} / Toplam ${fmtNum(total)} Komponent`
      : "Kayıt bulunamadı.";

    const tbody = $("comp-tbody");
    if (!items.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="muted" style="text-align:center;padding:24px">Seçili kriterlerle eşleşen aktif komponent bulunamadı.</td></tr>`;
    } else {
      tbody.innerHTML = items.map((r) => {
        const fl = compFleetLabel(r.ac_type);
        const flCls = fl === "737MAX" ? "badge-max" : "badge-ng";
        const stCls = compStatusBadgeClass(r.status);
        const shortTail = stripTc(r.tail);
        return `
          <tr>
            <td>
              <button type="button" class="badge badge-tail" data-comp-dossier="${esc(shortTail)}" title="Uçak sicilini aç">${esc(r.tail)}</button>
            </td>
            <td><span class="badge ${flCls}">${esc(fl)}</span></td>
            <td>
              <div class="comp-pn-cell">
                <button type="button" class="ref-pill ref-pn" data-comp-filter-pn="${esc(r.pn)}" title="Bu P/N'in 85 uçaktaki efektivitesini gör">${esc(r.pn)}</button>
                <button type="button" class="btn btn-ghost btn-xs" data-comp-search-wo="${esc(r.pn)}" title="Bu P/N'i AMOS arıza kayıtlarında ara">WO</button>
              </div>
            </td>
            <td>${esc(r.desc || "—")}</td>
            <td>
              ${r.sn ? `<button type="button" class="ref-pill" data-comp-filter-sn="${esc(r.sn)}" title="Bu S/N'i filoda ara">${esc(r.sn)}</button>` : `<span class="muted">—</span>`}
            </td>
            <td>
              <button type="button" class="badge badge-ata badge-ata-click" data-comp-filter-ata="${esc(r.ata_chapter || r.ata || "")}" title="ATA filtresine ekle">ATA ${esc(r.ata || "—")}</button>
            </td>
            <td>
              <div class="comp-pos-code">${esc(r.pos || "ADDITIONAL")}</div>
              ${r.pos_desc ? `<div class="comp-pos-desc">${esc(r.pos_desc)}</div>` : ""}
            </td>
            <td><span class="badge ${stCls}">${esc(r.status || "—")}</span></td>
          </tr>
        `;
      }).join("");

      tbody.querySelectorAll("[data-comp-dossier]").forEach((el) => {
        el.addEventListener("click", () => openAircraftDossier(el.getAttribute("data-comp-dossier")));
      });
      tbody.querySelectorAll("[data-comp-filter-pn]").forEach((el) => {
        el.addEventListener("click", () => {
          jumpToComponentSearch({ pn: el.getAttribute("data-comp-filter-pn") || "" });
        });
      });
      tbody.querySelectorAll("[data-comp-search-wo]").forEach((el) => {
        el.addEventListener("click", () => {
          const pn = el.getAttribute("data-comp-search-wo") || "";
          state.filters.query = pn;
          state.filters.offset = 0;
          syncFilterControls();
          switchTab("search");
          runSearchAndCompare();
        });
      });
      tbody.querySelectorAll("[data-comp-filter-sn]").forEach((el) => {
        el.addEventListener("click", () => {
          jumpToComponentSearch({ sn: el.getAttribute("data-comp-filter-sn") || "" });
        });
      });
      tbody.querySelectorAll("[data-comp-filter-ata]").forEach((el) => {
        el.addEventListener("click", () => {
          const ataVal = el.getAttribute("data-comp-filter-ata") || "";
          if (ataVal.length === 2) {
            state.compFilters.ata = ataVal;
            state.compFilters.ataSub = "";
          } else {
            state.compFilters.ataSub = ataVal;
          }
          state.compFilters.offset = 0;
          syncCompControls();
          runComponentSearch();
        });
      });
    }

    renderCompPagination(total);
  }

  function renderCompPagination(total) {
    const totalPages = Math.max(1, Math.ceil(total / COMP_PAGE_SIZE));
    const curPage = Math.floor(state.compFilters.offset / COMP_PAGE_SIZE) + 1;
    const html = total > COMP_PAGE_SIZE
      ? `
        <button type="button" class="btn btn-ghost btn-sm" data-comp-page="${curPage - 1}" ${curPage <= 1 ? "disabled" : ""}>← Önceki</button>
        <span class="wo-date">Sayfa ${curPage} / ${totalPages}</span>
        <button type="button" class="btn btn-ghost btn-sm" data-comp-page="${curPage + 1}" ${curPage >= totalPages ? "disabled" : ""}>Sonraki →</button>
      `
      : "";
    ["comp-pagination-top", "comp-pagination-bottom"].forEach((id) => {
      const box = $(id);
      box.innerHTML = html;
      box.querySelectorAll("[data-comp-page]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const p = Number(btn.getAttribute("data-comp-page"));
          state.compFilters.offset = Math.max(0, (p - 1) * COMP_PAGE_SIZE);
          runComponentSearch();
          window.scrollTo({ top: 0, behavior: "smooth" });
        });
      });
    });
  }

  function exportCompCsv() {
    const items = state.lastComp.items || [];
    if (!items.length) {
      toast("Dışa aktarılacak komponent kaydı yok.");
      return;
    }
    const cols = ["tail", "ac_type", "pn", "desc", "sn", "ata", "pos", "pos_desc", "status", "updated"];
    const q = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
    const lines = [cols.join(","), ...items.map((r) => cols.map((c) => q(r[c])).join(","))];
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `fleet_components_${state.compFilters.pn || state.compFilters.tail || "export"}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  }

  // ==================== Installed Components Side Drawer (Cross-Integration) ====================
  let drawerSeq = 0;

  async function openComponentDrawer(aircraftOrTail, ata = "") {
    const tail = normalizeTail(aircraftOrTail);
    if (!tail) {
      toast("Önce bir uçak kuyruğu seçin.");
      return;
    }
    // Extract 2-digit ATA chapter when a full sub-ATA like 21-51-00 is passed so both '21' and '21-51-00' rows appear
    const rawAta = String(ata || "").trim();
    const ataChapter = /^\d{2}/.test(rawAta) ? rawAta.slice(0, 2) : rawAta;

    state.drawerComp = {
      tail,
      ata: ataChapter,
      q: "",
      offset: 0,
      total: 0,
      items: []
    };

    $("drawer-comp-title").textContent = `🔩 Uçaktaki Takılı Komponentler — ${tail}`;
    $("drawer-ata-select").value = ataChapter;
    $("drawer-q-input").value = "";
    $("comp-drawer-modal").classList.remove("hidden");

    await fetchDrawerComponents(false);
  }

  async function fetchDrawerComponents(append = false) {
    const d = state.drawerComp;
    const seq = ++drawerSeq;
    const body = $("drawer-comp-body");
    const limit = 60;

    if (!append) {
      d.offset = 0;
      d.items = [];
      body.innerHTML = `<div class="loading-bar"><div class="spinner"></div><span>${esc(d.tail)} takılı komponentleri yükleniyor...</span></div>`;
    }

    const qText = d.q.trim();
    const ataLabel = d.ata ? `ATA ${d.ata}${ATA_NAMES[d.ata] ? " · " + ATA_NAMES[d.ata] : ""}` : "Tüm ATA'lar";
    $("drawer-comp-meta").innerHTML = `
      <span class="badge badge-tail">${esc(d.tail)}</span>
      <span class="badge badge-ata">${esc(ataLabel)}</span>
      <span class="wo-date">Sorgulanıyor...</span>
    `;

    try {
      // Allow quick in-drawer filter to match P/N or S/N via parallel or smart heuristic
      let res;
      if (qText) {
        const [byPn, bySn] = await Promise.all([
          queryFleetComponents({ tail: d.tail, ata: d.ata, pn: qText, limit, offset: d.offset }),
          queryFleetComponents({ tail: d.tail, ata: d.ata, sn: qText, limit, offset: d.offset })
        ]);
        const seen = new Set();
        const merged = [];
        for (const r of [...(byPn.items || []), ...(bySn.items || [])]) {
          if (!seen.has(r.id)) {
            seen.add(r.id);
            merged.push(r);
          }
        }
        res = { total_count: Math.max(byPn.total_count || 0, bySn.total_count || 0, merged.length), items: merged };
      } else {
        res = await queryFleetComponents({ tail: d.tail, ata: d.ata, limit, offset: d.offset });
      }
      if (seq !== drawerSeq) return;

      d.total = Number(res.total_count || 0);
      d.items = append ? [...d.items, ...(res.items || [])] : (res.items || []);
      d.offset = d.items.length;

      const fl = d.items[0] ? compFleetLabel(d.items[0].ac_type) : "";
      $("drawer-comp-meta").innerHTML = `
        <span class="badge badge-tail">${esc(d.tail)}</span>
        ${fl ? `<span class="badge ${fl === "737MAX" ? "badge-max" : "badge-ng"}">${esc(fl)}</span>` : ""}
        <span class="badge badge-ata">${esc(ataLabel)}</span>
        <span class="badge badge-status-ok">${fmtNum(d.total)} adet takılı</span>
      `;

      renderDrawerComponents();
    } catch (err) {
      if (seq !== drawerSeq) return;
      body.innerHTML = `<div class="auth-error">Komponent listesi alınamadı: ${esc(err.message || err)}</div>`;
    }
  }

  function renderDrawerComponents() {
    const d = state.drawerComp;
    const body = $("drawer-comp-body");
    if (!d.items.length) {
      body.innerHTML = `
        <div class="meta-box" style="text-align:center;padding:24px">
          <div><strong>${esc(d.tail)}</strong> uçağında bu filtreyle eşleşen aktif komponent bulunamadı.</div>
          <div class="muted" style="margin-top:6px">Yukarıdaki ATA menüsünden "Tüm ATA'lar" seçerek uçağın tüm konfigürasyonunu görebilirsiniz.</div>
        </div>
      `;
      return;
    }

    const cards = d.items.map((r) => `
      <div class="drawer-comp-card">
        <div class="drawer-comp-head">
          <div class="comp-pn-cell">
            <strong style="font-family:var(--mono);color:var(--max-color);font-size:13.5px">P/N ${esc(r.pn)}</strong>
            <span class="badge badge-ata">ATA ${esc(r.ata || "—")}</span>
            <span class="badge ${compStatusBadgeClass(r.status)}">${esc(r.status || "—")}</span>
          </div>
          <div class="header-btn-group">
            <button type="button" class="btn btn-chip btn-xs" data-drawer-eff-pn="${esc(r.pn)}" title="Bu P/N 85 uçaktan hangilerinde takılı?">Efektivite (85 Uçak)</button>
            <button type="button" class="btn btn-ghost btn-xs" data-drawer-wo-pn="${esc(r.pn)}" title="Bu P/N'i AMOS arızalarında ara">WO Ara</button>
          </div>
        </div>
        <div class="drawer-comp-desc">${esc(r.desc || "—")}</div>
        <div class="drawer-comp-grid">
          <span>S/N: ${r.sn ? `<button type="button" class="ref-pill" style="padding:1px 6px" data-drawer-sn="${esc(r.sn)}">${esc(r.sn)}</button>` : "<code>—</code>"}</span>
          <span>Pozisyon: <code>${esc(r.pos || "ADDITIONAL")}</code>${r.pos_desc ? ` · ${esc(r.pos_desc)}` : ""}</span>
        </div>
      </div>
    `).join("");

    const moreBtn = d.items.length < d.total && !d.q.trim()
      ? `<div style="text-align:center;margin-top:12px"><button id="drawer-load-more-btn" type="button" class="btn btn-ghost">Daha Fazla Yükle (${fmtNum(d.items.length)} / ${fmtNum(d.total)})</button></div>`
      : "";

    body.innerHTML = `<div class="drawer-comp-list">${cards}</div>${moreBtn}`;

    body.querySelectorAll("[data-drawer-eff-pn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("comp-drawer-modal").classList.add("hidden");
        jumpToComponentSearch({ pn: btn.getAttribute("data-drawer-eff-pn") || "" });
      });
    });
    body.querySelectorAll("[data-drawer-wo-pn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pn = btn.getAttribute("data-drawer-wo-pn") || "";
        $("comp-drawer-modal").classList.add("hidden");
        state.filters.query = pn;
        state.filters.offset = 0;
        syncFilterControls();
        switchTab("search");
        runSearchAndCompare();
      });
    });
    body.querySelectorAll("[data-drawer-sn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("comp-drawer-modal").classList.add("hidden");
        jumpToComponentSearch({ sn: btn.getAttribute("data-drawer-sn") || "" });
      });
    });
    const more = $("drawer-load-more-btn");
    if (more) {
      more.addEventListener("click", () => fetchDrawerComponents(true));
    }
  }

  // ==================== UI & Tab Wiring ====================
  function switchTab(tab) {
    state.activeTab = tab;
    document.querySelectorAll(".tab-btn").forEach((b) => {
      const on = b.getAttribute("data-tab") === tab;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.querySelectorAll(".tab-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `tab-${tab}`);
    });
    if (tab === "dossier" && !state.currentDossierAc && state.roster.length) {
      openAircraftDossier(state.filters.aircraft || state.roster[0].aircraft);
    }
  }

  function syncFilterControls() {
    const f = state.filters;
    $("q-input").value = f.query;
    $("q-clear-btn").classList.toggle("hidden", !f.query);
    $("ac-select").value = f.aircraft;
    $("ata-select").value = f.ata;
    $("status-select").value = f.status;
    $("res-select").value = f.resCat;
    $("only-mel-cb").checked = f.onlyMel;
    $("only-fim-cb").checked = f.onlyFim;
    document.querySelectorAll("#fleet-segmented .seg-btn").forEach((b) => b.classList.toggle("active", b.getAttribute("data-fleet") === f.fleet));
    document.querySelectorAll("#scope-segmented .seg-btn").forEach((b) => b.classList.toggle("active", b.getAttribute("data-scope") === f.scope));
  }

  function wireEvents() {
    // Tabs
    document.querySelectorAll(".tab-btn").forEach((b) => {
      b.addEventListener("click", () => switchTab(b.getAttribute("data-tab")));
    });

    // Search input
    let debounce = null;
    $("q-input").addEventListener("input", (e) => {
      state.filters.query = e.target.value;
      $("q-clear-btn").classList.toggle("hidden", !state.filters.query);
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        state.filters.offset = 0;
        runSearchAndCompare();
      }, 360);
    });
    $("q-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        clearTimeout(debounce);
        state.filters.offset = 0;
        runSearchAndCompare();
      }
    });
    $("q-clear-btn").addEventListener("click", () => {
      state.filters.query = "";
      state.filters.offset = 0;
      syncFilterControls();
      runSearchAndCompare();
    });
    $("q-search-btn").addEventListener("click", () => {
      state.filters.query = $("q-input").value;
      state.filters.offset = 0;
      runSearchAndCompare();
    });

    // Fleet segmented
    document.querySelectorAll("#fleet-segmented .seg-btn").forEach((b) => {
      b.addEventListener("click", () => {
        state.filters.fleet = b.getAttribute("data-fleet");
        state.filters.offset = 0;
        syncFilterControls();
        runSearchAndCompare();
      });
    });

    // Scope segmented
    document.querySelectorAll("#scope-segmented .seg-btn").forEach((b) => {
      b.addEventListener("click", () => {
        state.filters.scope = b.getAttribute("data-scope");
        state.filters.offset = 0;
        syncFilterControls();
        runSearchAndCompare();
      });
    });

    // Dropdowns & checkboxes
    $("ac-select").addEventListener("change", (e) => {
      state.filters.aircraft = e.target.value;
      state.filters.offset = 0;
      runSearchAndCompare();
    });
    $("ata-select").addEventListener("change", (e) => {
      state.filters.ata = e.target.value;
      state.filters.offset = 0;
      runSearchAndCompare();
    });
    $("status-select").addEventListener("change", (e) => {
      state.filters.status = e.target.value;
      state.filters.offset = 0;
      runSearchAndCompare();
    });
    $("res-select").addEventListener("change", (e) => {
      state.filters.resCat = e.target.value;
      state.filters.offset = 0;
      runSearchAndCompare();
    });
    $("only-mel-cb").addEventListener("change", (e) => {
      state.filters.onlyMel = e.target.checked;
      state.filters.offset = 0;
      runSearchAndCompare();
    });
    $("only-fim-cb").addEventListener("change", (e) => {
      state.filters.onlyFim = e.target.checked;
      state.filters.offset = 0;
      runSearchAndCompare();
    });

    // Quick examples
    document.querySelectorAll(".example-chip").forEach((b) => {
      b.addEventListener("click", () => {
        state.filters.query = b.getAttribute("data-q") || "";
        state.filters.ata = b.getAttribute("data-ata") || "";
        state.filters.offset = 0;
        syncFilterControls();
        runSearchAndCompare();
      });
    });

    $("reset-filters-btn").addEventListener("click", () => {
      state.filters = {
        query: "", fleet: "ALL", aircraft: "", ata: "",
        status: "ALL", scope: "all", onlyMel: false, onlyFim: false, resCat: "ALL", offset: 0
      };
      syncFilterControls();
      runSearchAndCompare();
    });

    $("open-dossier-from-compare").addEventListener("click", () => {
      if (state.filters.aircraft) openAircraftDossier(state.filters.aircraft);
    });
    $("open-comp-from-compare").addEventListener("click", () => {
      if (state.filters.aircraft) openComponentDrawer(state.filters.aircraft, state.filters.ata || "");
    });
    $("wo-modal-comp-btn").addEventListener("click", () => {
      const btn = $("wo-modal-comp-btn");
      const tail = btn.getAttribute("data-tail");
      const ata = btn.getAttribute("data-ata") || "";
      if (tail) openComponentDrawer(tail, ata);
    });

    $("export-csv-btn").addEventListener("click", exportVisibleCsv);

    // Dossier controls
    $("dossier-ac-select").addEventListener("change", (e) => openAircraftDossier(e.target.value));
    $("dossier-comp-btn").addEventListener("click", () => {
      if (state.currentDossierAc) openComponentDrawer(state.currentDossierAc, "");
    });

    // Fleet Components tab controls
    let compDebounce = null;
    const scheduleCompSearch = (delay = 360) => {
      clearTimeout(compDebounce);
      compDebounce = setTimeout(() => {
        state.compFilters.offset = 0;
        runComponentSearch();
      }, delay);
    };

    $("comp-pn-input").addEventListener("input", (e) => {
      state.compFilters.pn = e.target.value;
      $("comp-pn-clear").classList.toggle("hidden", !state.compFilters.pn);
      scheduleCompSearch(380);
    });
    $("comp-pn-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        clearTimeout(compDebounce);
        state.compFilters.offset = 0;
        runComponentSearch();
      }
    });
    $("comp-pn-clear").addEventListener("click", () => {
      state.compFilters.pn = "";
      state.compFilters.offset = 0;
      syncCompControls();
      runComponentSearch();
    });

    $("comp-sn-input").addEventListener("input", (e) => {
      state.compFilters.sn = e.target.value;
      $("comp-sn-clear").classList.toggle("hidden", !state.compFilters.sn);
      scheduleCompSearch(380);
    });
    $("comp-sn-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        clearTimeout(compDebounce);
        state.compFilters.offset = 0;
        runComponentSearch();
      }
    });
    $("comp-sn-clear").addEventListener("click", () => {
      state.compFilters.sn = "";
      state.compFilters.offset = 0;
      syncCompControls();
      runComponentSearch();
    });

    document.querySelectorAll("#comp-fleet-segmented .seg-btn").forEach((b) => {
      b.addEventListener("click", () => {
        state.compFilters.fleet = b.getAttribute("data-comp-fleet") || "ALL";
        state.compFilters.offset = 0;
        syncCompControls();
        runComponentSearch();
      });
    });

    $("comp-tail-select").addEventListener("change", (e) => {
      state.compFilters.tail = e.target.value;
      state.compFilters.offset = 0;
      runComponentSearch();
    });
    $("comp-ata-select").addEventListener("change", (e) => {
      state.compFilters.ata = e.target.value;
      state.compFilters.ataSub = "";
      $("comp-ata-sub-input").value = "";
      state.compFilters.offset = 0;
      runComponentSearch();
    });
    $("comp-ata-sub-input").addEventListener("input", (e) => {
      state.compFilters.ataSub = e.target.value;
      scheduleCompSearch(380);
    });
    $("comp-ata-sub-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        clearTimeout(compDebounce);
        state.compFilters.offset = 0;
        runComponentSearch();
      }
    });

    $("comp-search-btn").addEventListener("click", () => {
      clearTimeout(compDebounce);
      state.compFilters.pn = $("comp-pn-input").value;
      state.compFilters.sn = $("comp-sn-input").value;
      state.compFilters.ataSub = $("comp-ata-sub-input").value;
      state.compFilters.offset = 0;
      runComponentSearch();
    });
    $("comp-reset-btn").addEventListener("click", () => {
      clearTimeout(compDebounce);
      state.compFilters = { pn: "", sn: "", tail: "", ata: "", ataSub: "", fleet: "ALL", offset: 0 };
      syncCompControls();
      runComponentSearch();
    });
    $("comp-export-csv-btn").addEventListener("click", exportCompCsv);

    document.querySelectorAll(".comp-example").forEach((btn) => {
      btn.addEventListener("click", () => {
        jumpToComponentSearch({
          pn: btn.getAttribute("data-comp-pn") || "",
          sn: btn.getAttribute("data-comp-sn") || ""
        });
      });
    });

    // Installed Components Drawer controls
    $("drawer-ata-select").addEventListener("change", (e) => {
      state.drawerComp.ata = e.target.value;
      fetchDrawerComponents(false);
    });
    let drawerDebounce = null;
    $("drawer-q-input").addEventListener("input", (e) => {
      state.drawerComp.q = e.target.value;
      clearTimeout(drawerDebounce);
      drawerDebounce = setTimeout(() => fetchDrawerComponents(false), 320);
    });
    $("drawer-open-full-btn").addEventListener("click", () => {
      const d = state.drawerComp;
      $("comp-drawer-modal").classList.add("hidden");
      jumpToComponentSearch({ tail: d.tail, ata: d.ata, pn: d.q.trim() });
    });
    $("dossier-view-all-btn").addEventListener("click", () => {
      state.filters.aircraft = state.currentDossierAc;
      state.filters.query = "";
      state.filters.ata = "";
      state.filters.offset = 0;
      syncFilterControls();
      switchTab("search");
      runSearchAndCompare();
    });
    $("dossier-ai-btn").addEventListener("click", () => {
      state.filters.aircraft = state.currentDossierAc;
      syncFilterControls();
      openAiModal();
    });

    // Sign mask toggle
    $("sign-mask-btn").addEventListener("click", () => {
      state.maskSign = !state.maskSign;
      localStorage.setItem(LS_KEYS.maskSign, String(state.maskSign));
      updateSignMaskBtn();
      renderSearchResults();
      if (state.lastDossier) renderDossier(state.lastDossier);
    });

    // Theme toggle
    $("theme-toggle-btn").addEventListener("click", () => {
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      localStorage.setItem(LS_KEYS.theme, next);
      $("theme-toggle-btn").textContent = next === "dark" ? "☀" : "🌙";
    });

    // AI Modal
    $("ai-analyze-btn").addEventListener("click", () => openAiModal());
    $("ai-run-btn").addEventListener("click", runHybridAiAnalysis);
    $("ai-copy-btn").addEventListener("click", () => {
      navigator.clipboard.writeText(state.lastAiMarkdown || "");
      toast("AI brifingi panoya kopyalandı.");
    });

    // Offline Modal
    $("offline-sync-btn").addEventListener("click", () => {
      updateOfflineModalStatus();
      $("offline-modal").classList.remove("hidden");
    });
    $("offline-download-btn").addEventListener("click", downloadOfflineCache);
    $("offline-toggle-mode-btn").addEventListener("click", async () => {
      if (state.mode === "offline") {
        state.mode = supa && state.user ? "cloud" : "local";
      } else {
        if (state.offlineCount === 0) {
          toast("Önce en az bir filo/chapter indirin.");
          return;
        }
        state.mode = "offline";
      }
      updateModePill();
      updateOfflineModalStatus();
      $("offline-modal").classList.add("hidden");
      await loadDashboard();
      await runSearchAndCompare();
    });
    $("offline-clear-btn").addEventListener("click", async () => {
      await idbClear();
      state.offlineCount = 0;
      updateModePill();
      updateOfflineModalStatus();
      toast("Çevrimdışı önbellek temizlendi.");
    });

    // Settings Modal
    $("ai-settings-btn").addEventListener("click", () => {
      const cfg = getAiConfig();
      $("cfg-gemini-key").value = cfg.key;
      $("cfg-scan-model").value = cfg.scanModel;
      $("cfg-deep-model").value = cfg.deepModel;
      $("pwd-change-section").classList.toggle("hidden", !(supa && state.user));
      $("cfg-new-pwd").value = "";
      $("cfg-new-pwd2").value = "";
      $("settings-modal").classList.remove("hidden");
    });
    $("cfg-pwd-save-btn").addEventListener("click", async () => {
      const p1 = $("cfg-new-pwd").value;
      const p2 = $("cfg-new-pwd2").value;
      if (p1.length < 8) {
        toast("Yeni şifre en az 8 karakter olmalı.", 3000);
        return;
      }
      if (p1 !== p2) {
        toast("Şifreler eşleşmiyor.", 3000);
        return;
      }
      const btn = $("cfg-pwd-save-btn");
      btn.disabled = true;
      try {
        const { error } = await supa.auth.updateUser({ password: p1 });
        if (error) throw error;
        $("cfg-new-pwd").value = "";
        $("cfg-new-pwd2").value = "";
        toast("Şifreniz başarıyla güncellendi!", 3500);
      } catch (err) {
        toast("Şifre güncellenemedi: " + (err.message || err), 4000);
      } finally {
        btn.disabled = false;
      }
    });
    $("cfg-save-btn").addEventListener("click", () => {
      localStorage.setItem(LS_KEYS.geminiKey, $("cfg-gemini-key").value.trim());
      localStorage.setItem(LS_KEYS.scanModel, $("cfg-scan-model").value.trim() || "gemini-3.5-flash-lite");
      localStorage.setItem(LS_KEYS.deepModel, $("cfg-deep-model").value.trim() || "gemini-4-hydrogen");
      $("settings-modal").classList.add("hidden");
      toast("AI model ayarları kaydedildi.");
    });
    $("cfg-clear-key-btn").addEventListener("click", () => {
      localStorage.removeItem(LS_KEYS.geminiKey);
      $("cfg-gemini-key").value = "";
      toast("API anahtarı cihazdan silindi.");
    });

    // Auth Login & Logout
    $("auth-login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = $("auth-error");
      errBox.classList.add("hidden");
      $("auth-submit-btn").disabled = true;
      try {
        const { data, error } = await supa.auth.signInWithPassword({
          email: $("auth-email").value.trim(),
          password: $("auth-password").value
        });
        if (error) throw error;
        state.user = data.user;
        state.mode = "cloud";
        $("auth-gate").classList.add("hidden");
        $("sign-out-btn").classList.remove("hidden");
        updateModePill();
        await loadDashboard();
        await runSearchAndCompare();
      } catch (err) {
        errBox.textContent = err.message || "Giriş başarısız.";
        errBox.classList.remove("hidden");
      } finally {
        $("auth-submit-btn").disabled = false;
      }
    });

    $("auth-use-offline-btn").addEventListener("click", async () => {
      state.mode = "offline";
      $("auth-gate").classList.add("hidden");
      updateModePill();
      await loadDashboard();
      await runSearchAndCompare();
    });

    $("sign-out-btn").addEventListener("click", async () => {
      if (supa) await supa.auth.signOut();
      state.user = null;
      $("sign-out-btn").classList.add("hidden");
      $("auth-gate").classList.remove("hidden");
    });

    // Generic modal close
    document.querySelectorAll("[data-close-modal]").forEach((el) => {
      el.addEventListener("click", () => $(el.getAttribute("data-close-modal")).classList.add("hidden"));
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        document.querySelectorAll(".modal").forEach((m) => m.classList.add("hidden"));
      }
    });
  }

  // ==================== Bootstrap ====================
  async function checkLocalCompanion() {
    if (location.hostname !== "127.0.0.1" && location.hostname !== "localhost") {
      return false;
    }
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 700);
      const res = await fetch("/api/health", { signal: ctrl.signal });
      clearTimeout(t);
      if (res.ok) {
        const j = await res.json();
        return Boolean(j && j.ok && j.db_exists);
      }
    } catch {}
    return false;
  }

  async function init() {
    // Theme & sign mask
    const savedTheme = localStorage.getItem(LS_KEYS.theme) || "dark";
    document.documentElement.setAttribute("data-theme", savedTheme);
    $("theme-toggle-btn").textContent = savedTheme === "dark" ? "☀" : "🌙";
    updateSignMaskBtn();
    wireEvents();

    // Service Worker registration
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    state.offlineCount = await idbCount();

    // 1. Try local SQLite companion server first (zero login when running on PC!)
    if (await checkLocalCompanion()) {
      state.mode = "local";
      updateModePill();
      await loadDashboard();
      await runSearchAndCompare();
      return;
    }

    // 2. Cloud Supabase mode (verify/refresh session so stale tokens don't hang)
    if (window.supabase && window.supabase.createClient) {
      supa = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
      const { data } = await supa.auth.getSession();
      if (data && data.session && data.session.user) {
        // Validate token freshness; refresh silently if near expiry
        const exp = data.session.expires_at || 0;
        if (exp && exp * 1000 < Date.now() + 60000) {
          const { data: refreshed } = await supa.auth.refreshSession();
          if (!refreshed || !refreshed.session) {
            state.user = null;
          } else {
            state.user = refreshed.session.user;
          }
        } else {
          state.user = data.session.user;
        }
        if (state.user) {
          state.mode = "cloud";
          $("sign-out-btn").classList.remove("hidden");
          updateModePill();
          await Promise.allSettled([loadDashboard(), runSearchAndCompare()]);
          return;
        }
      }
    }

    // 3. Not signed in yet: show Auth Gate (and offer Offline Cache if available)
    if (state.offlineCount > 0) {
      $("auth-offline-count").textContent = fmtNum(state.offlineCount);
      $("auth-use-offline-btn").classList.remove("hidden");
    }
    updateModePill();
    $("auth-gate").classList.remove("hidden");
  }

  document.addEventListener("DOMContentLoaded", init);
})();
