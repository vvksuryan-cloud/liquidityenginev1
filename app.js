/* =====================================================================
   LIQUIDITY ENGINE — application logic
   Source of truth: "Corporate Liquidity Management — Master Blueprint"
   (§ references) and the "Liquidity Engine Workbook" (sheet references).
   Every rule, formula and default below is traceable to those documents.
   Where the source is silent, the engine raises an ASSUMPTION flag —
   it never invents business logic.
   ===================================================================== */
(function () {
  "use strict";

  /* =====================================================================
     1. BUSINESS RULES CONFIGURATION  (central, reviewable layer)
     ===================================================================== */
  const RULES = {
    meta: {
      app: "Liquidity Engine",
      version: "1.0.0",
      sources: "Master Blueprint (Word) + Liquidity Engine Workbook (Excel), combined edition",
      disclaimer:
        "All monetary figures are illustrative examples or indicative ranges / public-tariff proxies for modelling only — not quotes from any institution. Validate against live RFP/RFI responses and current rates before commercial use.",
    },

    /* ---- Five design axes (Blueprint §2.2 / Workbook · Design Axes) ---- */
    axes: [
      { id: "entityModel", name: "Entity model", options: ["Single entity", "Multi-entity", "In-house bank"] },
      { id: "geography", name: "Geography", options: ["Domestic", "Regional", "Cross-border"] },
      { id: "currencyScope", name: "Currency", options: ["Single currency", "Multicurrency", "Cross-currency (real FX)"] },
      { id: "bankTopology", name: "Bank topology", options: ["Single-bank", "Multibank", "Third-party overlay"] },
      { id: "timing", name: "Timing", options: ["End-of-day", "Intraday", "Seven-day", "Real-time"] },
    ],

    /* ---- Country rulepack (Workbook · Country Rulepack, verbatim) ----
       Statuses: Allowed | With-structure | With-approval | Prohibited   */
    jurisdictions: [
      { id: "us", name: "United States", pack: { physicalSweep: "Allowed", singleNP: "Prohibited", mcnp: "Prohibited", crossBorderPool: "With-structure", virtualAccounts: "Allowed" }, note: "NP not permitted - ZBA + ECR substitute" },
      { id: "uk", name: "United Kingdom", pack: { physicalSweep: "Allowed", singleNP: "Allowed", mcnp: "Allowed", crossBorderPool: "Allowed", virtualAccounts: "Allowed" }, note: "Common MCNP hub" },
      { id: "nl", name: "Netherlands", pack: { physicalSweep: "Allowed", singleNP: "Allowed", mcnp: "Allowed", crossBorderPool: "Allowed", virtualAccounts: "Allowed" }, note: "Common concentration/MCNP hub" },
      { id: "sg", name: "Singapore", pack: { physicalSweep: "Allowed", singleNP: "Allowed", mcnp: "Allowed", crossBorderPool: "Allowed", virtualAccounts: "Allowed" }, note: "APAC hub" },
      { id: "hk", name: "Hong Kong", pack: { physicalSweep: "Allowed", singleNP: "Allowed", mcnp: "Allowed", crossBorderPool: "Allowed", virtualAccounts: "Allowed" }, note: "APAC hub" },
      { id: "cn", name: "China", pack: { physicalSweep: "Allowed", singleNP: "With-approval", mcnp: "With-approval", crossBorderPool: "With-approval", virtualAccounts: "Allowed" }, note: "Entrustment-loan / approved cross-border; RMB cross-border pool" },
      { id: "in", name: "India", pack: { physicalSweep: "With-structure", singleNP: "With-approval", mcnp: "Prohibited", crossBorderPool: "With-approval", virtualAccounts: "With-structure" }, note: "Much more restrictive (AFP)" },
      { id: "ez", name: "Eurozone", pack: { physicalSweep: "Allowed", singleNP: "Allowed", mcnp: "Allowed", crossBorderPool: "Allowed", virtualAccounts: "Allowed" }, note: "Right of set-off / cross-guarantees apply" },
      { id: "au", name: "Australia", pack: { physicalSweep: "Allowed", singleNP: "Allowed", mcnp: "Allowed", crossBorderPool: "Allowed", virtualAccounts: "Allowed" }, note: "ANZ interest-optimisation common" },
    ],

    /* ---- Module catalogue (Workbook · Product Catalogue; Blueprint §4) ----
       structureType maps each module to a rulepack column.
       Mapping note (see Methodology): cross-border concentration is checked
       against the "Cross-border pool" rulepack column.                      */
    modules: [
      // Physical sweeping (BC-1, BC-2)
      { id: "zba", name: "Zero-balance sweep (ZBA)", group: "Physical sweeping", desc: "Child swept to exactly zero each cycle, two-way.", structureType: "physicalSweep", bc: "BC-1" },
      { id: "target", name: "Target balancing", group: "Physical sweeping", desc: "Excess above a retained target moves; shortfalls funded back.", structureType: "physicalSweep", bc: "BC-1" },
      { id: "threshold", name: "Threshold sweep", group: "Physical sweeping", desc: "Sweep fires only above a ceiling trigger.", structureType: "physicalSweep", bc: "BC-2" },
      { id: "collar", name: "Collar / range balancing", group: "Physical sweeping", desc: "Keep balance inside a floor-ceiling band; fewer events.", structureType: "physicalSweep", bc: "BC-2" },
      { id: "autoReverse", name: "Auto-reverse sweep", group: "Physical sweeping", desc: "Header refunds the child up to target on shortfall.", structureType: "physicalSweep", bc: "BC-1" },
      // Concentration & overlays (BC-3, 7, 8, 9)
      { id: "physicalPool", name: "Multi-entity physical pool + IC loans", group: "Concentration & overlays", desc: "Physical pool creating an intercompany-loan ledger.", structureType: "physicalSweep", bc: "BC-3", autoAttach: ["icLoanLedger"] },
      { id: "crossBorderConc", name: "Cross-border concentration", group: "Concentration & overlays", desc: "Repatriate one currency from many countries to a hub.", structureType: "crossBorderPool", bc: "BC-7" },
      { id: "crossCcySweep", name: "Cross-currency sweep (real FX)", group: "Concentration & overlays", desc: "Physical move plus FX conversion at an agreed margin.", structureType: "physicalSweep", bc: "BC-8" },
      { id: "mbcc", name: "Multibank sweep (MBCC)", group: "Concentration & overlays", desc: "Pull third-party-bank balances in via MT101 / API.", structureType: null, bc: "BC-9", precondition: "mbccConsent" },
      // Notional pooling (BC-4, 5, 6)
      { id: "singleNP", name: "Single-currency notional pool", group: "Notional pooling", desc: "Offset balances for interest; no funds move.", structureType: "singleNP", bc: "BC-4", precondition: "crossGuarantees", autoAttach: ["interestMethod", "mmfSweep", "vam"] },
      { id: "mcnp", name: "Multi-currency notional pool (MCNP)", group: "Notional pooling", desc: "Offset across currencies via a base currency; no physical FX.", structureType: "mcnp", bc: "BC-6", precondition: "crossGuarantees", autoAttach: ["interestMethod", "mmfSweep", "vam"] },
      { id: "interestMethod", name: "Interest method layer", group: "Notional pooling", desc: "Allocation / reallocation / enhancement of the pool benefit.", structureType: null, bc: "BC-5" },
      // Structural (BC-10)
      { id: "vam", name: "Virtual accounts (VAM)", group: "Structural", desc: "Virtual sub-ledgers on one physical account.", structureType: "virtualAccounts", bc: "BC-10" },
      { id: "ihb", name: "In-house bank (IHB)", group: "Structural", desc: "Treasury as internal bank; subsidiaries as virtual accounts.", structureType: "virtualAccounts", bc: "BC-10", autoAttach: ["vam"] },
      { id: "poboCobo", name: "POBO / COBO", group: "Structural", desc: "Payments / collections on behalf of, via virtual accounts.", structureType: "virtualAccounts", bc: "BC-10", autoAttach: ["vam", "ihb"] },
      { id: "icLoanLedger", name: "Intercompany-loan ledger", group: "Structural", desc: "IC rate, tenor and postings for physical pools.", structureType: null, bc: "BC-3" },
      { id: "netting", name: "Netting", group: "Structural", desc: "Centralised payment / collection / netting cycle.", structureType: null, bc: "BC-13", assumption: "Per-item netting pricing is relationship-driven (China proxy CNY 50/item exists) - Assumption Required for other markets." },
      // Yield & timing (BC-11, 12) + ECR substitute (Numerical Models Block F)
      { id: "mmfSweep", name: "Investment / MMF sweep", group: "Yield & timing", desc: "Sweep surplus to money-market funds or term deposits.", structureType: null, bc: "BC-11", precondition: "investMandate" },
      { id: "realtime", name: "Real-time / intraday funding", group: "Yield & timing", desc: "Just-in-time liquidity sharing across the day.", structureType: null, bc: "BC-12" },
      { id: "alerting", name: "Alerting & limits", group: "Yield & timing", desc: "Thresholds, alerts and intraday limit hierarchies.", structureType: null, bc: "BC-12", assumption: "Premium digital pricing is relationship-driven - Assumption Required." },
      { id: "ecr", name: "ECR fee-offset (US substitute)", group: "Yield & timing", desc: "Soft-dollar earnings credit offsets service fees where NP is prohibited.", structureType: null, bc: "Block F" },
    ],

    interestMethods: ["Allocation (pro-rata to participants)", "Reallocation (via central treasury)", "Enhancement (tiered preferential rates)"],

    preconditions: {
      crossGuarantees: { label: "Cross-guarantees & right of set-off executed by all pool participants", source: "BC-4 / Blueprint §3 - mandatory before a notional pool can go live" },
      mbccConsent: { label: "Third-party bank connectivity & consent in place (MT101 / API)", source: "Catalogue gate - MBCC" },
      investMandate: { label: "Investment mandate on file for fund placements", source: "Catalogue gate - Investment sweep" },
    },

    /* ---- Economics inputs (Workbook · Revenue Calculator + Numerical Models) ----
       Defaults are the workbook's illustrative values.                       */
    econFields: [
      // Core spread & netting — always active
      { id: "bal", label: "Concentrated / average deposit balance", group: "core", unit: "USD", def: 50000000, min: 0, help: "Spread engine - drives NII." },
      { id: "ccr", label: "Client credit rate", group: "core", unit: "% p.a.", def: 4.0, min: 0, max: 100 },
      { id: "ftp", label: "Bank FTP / reinvestment rate", group: "core", unit: "% p.a.", def: 4.5, min: 0, max: 100 },
      { id: "gdebit", label: "Gross debit balance (pre-netting)", group: "core", unit: "USD", def: 4500000, min: 0, help: "Netting / overdraft-avoidance benefit." },
      { id: "odr", label: "Overdraft / debit rate", group: "core", unit: "% p.a.", def: 8.0, min: 0, max: 100 },
      // Topology fees — always active (VA fields need vam)
      { id: "nstr", label: "Number of structures", group: "topology", unit: "", def: 3, min: 0, int: true },
      { id: "fstr", label: "Monthly fee per structure", group: "topology", unit: "USD", def: 1000, min: 0 },
      { id: "nacc", label: "Participant accounts", group: "topology", unit: "", def: 25, min: 0, int: true },
      { id: "facc", label: "Monthly fee per account", group: "topology", unit: "USD", def: 25, min: 0 },
      { id: "nvam", label: "Active virtual accounts", group: "topology", unit: "", def: 50, min: 0, int: true, needs: "vam" },
      { id: "fvam", label: "Monthly fee per virtual account", group: "topology", unit: "USD", def: 3, min: 0, needs: "vam" },
      // Activity — always active
      { id: "nswp", label: "Sweeps per year", group: "activity", unit: "", def: 750, min: 0, int: true },
      { id: "fswp", label: "Fee per sweep leg", group: "activity", unit: "USD", def: 3, min: 0 },
      // FX & MCNP
      { id: "fxnot", label: "Annual FX conversion notional", group: "fx", unit: "USD", def: 30000000, min: 0, needs: "crossCcySweep" },
      { id: "fxbps", label: "FX margin", group: "fx", unit: "bps", def: 20, min: 0, max: 1000, needs: "crossCcySweep" },
      { id: "covbal", label: "MCNP covered balance", group: "fx", unit: "USD", def: 3810000, min: 0, needs: "mcnp", help: "Lesser of aggregate credits / debits in base currency." },
      { id: "covbps", label: "MCNP covered margin", group: "fx", unit: "bps", def: 35, min: 0, max: 1000, needs: "mcnp" },
      // Investment
      { id: "mmfbal", label: "MMF / investment balance", group: "invest", unit: "USD", def: 7000000, min: 0, needs: "mmfSweep" },
      { id: "mmfbps", label: "MMF platform fee", group: "invest", unit: "bps", def: 8, min: 0, max: 1000, needs: "mmfSweep" },
      { id: "mmfup", label: "MMF yield uplift vs idle", group: "invest", unit: "% p.a.", def: 4.1, min: 0, max: 100, needs: "mmfSweep" },
      // ECR (US substitute) — Numerical Models Block F
      { id: "acb", label: "Average collected balance", group: "ecr", unit: "USD", def: 10000000, min: 0, needs: "ecr" },
      { id: "res", label: "Reserve requirement", group: "ecr", unit: "%", def: 10, min: 0, max: 100, needs: "ecr" },
      { id: "ecrRate", label: "Earnings credit rate", group: "ecr", unit: "% p.a.", def: 2.0, min: 0, max: 100, needs: "ecr" },
      { id: "ecrDays", label: "Days in period", group: "ecr", unit: "days", def: 30, min: 1, max: 366, int: true, needs: "ecr" },
      { id: "ecrFees", label: "Service fees incurred (period)", group: "ecr", unit: "USD", def: 12000, min: 0, needs: "ecr" },
      // Intraday — Numerical Models Block E
      { id: "gap", label: "Intraday funding gap", group: "intraday", unit: "USD", def: 8000000, min: 0, needs: "realtime" },
      { id: "dor", label: "Daylight overdraft rate", group: "intraday", unit: "% p.a.", def: 7.0, min: 0, max: 100, needs: "realtime" },
      { id: "hours", label: "Gap duration", group: "intraday", unit: "hours", def: 6, min: 1, max: 24, needs: "realtime" },
      { id: "bizDays", label: "Business days / year", group: "intraday", unit: "days", def: 250, min: 1, max: 366, int: true, needs: "realtime" },
      { id: "coverage", label: "Share of gap covered by pool", group: "intraday", unit: "%", def: 50, min: 0, max: 100, needs: "realtime" },
      // FX break-even tool — Numerical Models Block C
      { id: "beAmt", label: "Amount to convert", group: "breakeven", unit: "EUR", def: 5000000, min: 0, needs: "crossCcySweep" },
      { id: "beMid", label: "Mid EUR/USD", group: "breakeven", unit: "rate", def: 1.08, min: 0.0001, needs: "crossCcySweep" },
      { id: "beBps", label: "FX margin each way", group: "breakeven", unit: "bps", def: 20, min: 0, max: 1000, needs: "crossCcySweep" },
      { id: "beCarry", label: "Daily carry advantage rate", group: "breakeven", unit: "% p.a.", def: 2.5, min: 0, max: 100, needs: "crossCcySweep" },
      // China entrustment proxy — BC-3 (SC China public tariff proxy)
      { id: "icAmt", label: "Average outstanding entrustment amount", group: "china", unit: "CNY", def: 15000000, min: 0, needs: "icLoanLedger" },
      { id: "icDays", label: "Days outstanding in period", group: "china", unit: "days", def: 30, min: 1, max: 366, int: true, needs: "icLoanLedger" },
    ],

    econGroups: [
      { id: "core", name: "Spread & netting", tag: "always on", open: true },
      { id: "topology", name: "Topology fees", tag: "always on", open: true },
      { id: "activity", name: "Activity fees", tag: "always on", open: false },
      { id: "fx", name: "FX & MCNP", tag: "needs cross-ccy sweep / MCNP", open: false },
      { id: "invest", name: "Investment sweep", tag: "needs MMF sweep", open: false },
      { id: "ecr", name: "ECR fee-offset (US)", tag: "needs ECR substitute", open: false },
      { id: "intraday", name: "Intraday / just-in-time", tag: "needs real-time module", open: false },
      { id: "breakeven", name: "FX break-even tool", tag: "needs cross-ccy sweep", open: false },
      { id: "china", name: "China entrustment commission (proxy)", tag: "needs IC-loan ledger + China", open: false },
    ],

    /* ---- Scoring (Workbook · Engine Scoring, verbatim weights) ---- */
    scoring: {
      weights: { liquidity: 0.35, regulatory: 0.2, operational: 0.2, revenue: 0.25 },
      defaults: { liquidity: 78, regulatory: 60, operational: 70, revenue: 82 },
      labels: {
        liquidity: "Liquidity score",
        regulatory: "Regulatory complexity (simplicity-adjusted)",
        operational: "Operational simplicity",
        revenue: "Revenue score",
      },
    },

    /* ---- Fee catalogue reference (Workbook · Fee Catalogue) — display only ---- */
    feeCatalogue: [
      ["1 · Onboarding", "Structure setup / implementation", "One-off per structure", "$1,000-$25,000+", "SC China CNY 20,000/structure; SC Qatar QAR 500"],
      ["2 · Topology rent", "Monthly structure maintenance", "Per structure / month", "$200-$2,000", "SC China CNY 3,000/month"],
      ["2 · Topology rent", "Per-participant account fee", "Per account / month", "$10-$50", "SC Qatar QAR 35/account/month"],
      ["2 · Topology rent", "Virtual-account agreement", "Per VA / month", "$1-$5", "SC China CNY 1,000 setup + CNY 1,000/month"],
      ["2 · Topology rent", "Multibank reporting", "Setup + per account", "-", "SC Qatar QAR 200 + QAR 50/account/month"],
      ["3 · Activity", "Domestic sweep fee", "Per sweep leg", "$1.50-$5.00", "JPM Toronto 71.50 / 55.00 monthly sweep"],
      ["3 · Activity", "Cross-border sweep fee", "Per leg", "$5-$25", "relationship"],
      ["3 · Activity", "MBCC item", "Per MT101/940 item", "$10-$30", "relationship"],
      ["3 · Activity", "IC-loan / entrustment commission", "On outstanding amount", "-", "SC China 0.3%/360 on outstanding"],
      ["3 · Activity", "Centralised payment / collection / netting", "Per item", "-", "SC China CNY 50/item"],
      ["3 · Activity", "FX conversion", "bps on notional", "10-50 bps", "GS FX cost stack"],
      ["4 · Balance economics", "Deposit spread (NII)", "On balance", "FTP - client rate", "relationship"],
      ["4 · Balance economics", "MCNP covered-balance margin", "bps on offset", "25-50 bps", "relationship"],
      ["4 · Balance economics", "ECR fee-offset", "Soft-dollar credit", "~ T-bill rate", "Citi ECR / US account analysis"],
      ["4 · Balance economics", "MMF / investment revenue share", "bps on AUM", "5-10 bps", "relationship"],
      ["5 · Premium digital", "APIs / analytics / forecasting / SLAs", "Subscription", "SaaS-like", "Trovata ~$24k/yr; Atlar tiered"],
    ],

    glossary: [
      ["ZBA / target / threshold / collar", "Sweep rules: zero the child / leave a target / trigger above a ceiling / keep within a floor-ceiling band."],
      ["Notional pooling / MCNP", "Virtual offset of balances for interest (no movement); MCNP offsets across currencies via a base currency, no physical FX."],
      ["VAM / IHB / POBO-COBO", "Virtual account management / in-house bank / payments & collections on behalf of."],
      ["MBCC", "Multibank cash concentration - pulling third-party-bank balances into the lead bank."],
      ["Entrustment loan", "China intercompany-loan construct used to operationalise physical pools."],
      ["ECR", "Earnings credit rate - soft-dollar credit on balances offsetting service fees (US)."],
      ["Covered-balance margin", "Premium charged on the offset (lesser of aggregate credits/debits) in an MCNP."],
      ["Break-even hold period", "Minimum hold for a cross-currency conversion to beat its FX round-trip cost."],
      ["Country rulepack", "Per-jurisdiction status: Allowed / With-structure / With-approval / Prohibited."],
      ["NII / FTP", "Net interest income; funds-transfer price - the internal value of a deposit."],
    ],
  };

  /* =====================================================================
     2. STATE & PERSISTENCE
     ===================================================================== */
  const LS_KEY = "liquidityEngine.v1";

  const state = {
    route: "overview",
    theme: "light",
    userInputs: defaultInputs(),
    calculationResults: null,
    validationErrors: {},
    scenarios: [],
    compareIds: [],
    auditTrail: [],
  };

  function defaultInputs() {
    const econ = {};
    RULES.econFields.forEach(function (f) { econ[f.id] = f.def; });
    return {
      jurisdictions: ["uk", "nl"],
      axes: { entityModel: "Multi-entity", geography: "Cross-border", currencyScope: "Multicurrency", bankTopology: "Single-bank", timing: "End-of-day" },
      modules: { zba: true, target: true }, // moduleId -> true (manual) | "auto"
      interestMethod: RULES.interestMethods[0],
      preconditions: { crossGuarantees: false, mbccConsent: false, investMandate: false },
      econ: econ,
      scores: Object.assign({}, RULES.scoring.defaults),
    };
  }

  function persist() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({
        theme: state.theme,
        userInputs: state.userInputs,
        scenarios: state.scenarios,
        auditTrail: state.auditTrail.slice(0, 40),
      }));
    } catch (e) { /* storage unavailable — app continues in-memory */ }
  }

  function restore() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved.theme) state.theme = saved.theme;
      if (Array.isArray(saved.scenarios)) state.scenarios = saved.scenarios;
      if (Array.isArray(saved.auditTrail)) state.auditTrail = saved.auditTrail;
      if (saved.userInputs) state.userInputs = mergeInputs(defaultInputs(), saved.userInputs);
    } catch (e) { /* corrupt storage — start fresh */ }
  }

  function mergeInputs(base, saved) {
    const out = JSON.parse(JSON.stringify(base));
    if (Array.isArray(saved.jurisdictions)) out.jurisdictions = saved.jurisdictions.filter(function (j) { return RULES.jurisdictions.some(function (r) { return r.id === j; }); });
    if (saved.axes) Object.keys(out.axes).forEach(function (k) { if (saved.axes[k]) out.axes[k] = saved.axes[k]; });
    if (saved.modules) out.modules = saved.modules;
    if (saved.interestMethod) out.interestMethod = saved.interestMethod;
    if (saved.preconditions) Object.assign(out.preconditions, saved.preconditions);
    if (saved.econ) Object.keys(out.econ).forEach(function (k) { if (typeof saved.econ[k] === "number" && isFinite(saved.econ[k])) out.econ[k] = saved.econ[k]; });
    if (saved.scores) Object.assign(out.scores, saved.scores);
    return out;
  }

  function audit(action) {
    state.auditTrail.unshift({ t: new Date().toISOString(), action: action });
    if (state.auditTrail.length > 50) state.auditTrail.length = 50;
    persist();
  }

  /* =====================================================================
     3. FORMAT HELPERS
     ===================================================================== */
  const fmt = {
    usd: function (v) { return v < 0 ? "(" + fmt.usd(-v) + ")" : "$" + Math.round(v).toLocaleString("en-US"); },
    cny: function (v) { return "CNY " + Math.round(v).toLocaleString("en-US"); },
    num: function (v, d) { d = d || 0; return Number(v).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }); },
    pct: function (v, d) { return fmt.num(v, d === undefined ? 2 : d) + "%"; },
    date: function (iso) { return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }); },
  };
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  /* =====================================================================
     4. VALIDATION ENGINE
     ===================================================================== */
  function enabledModules() {
    return new Set(Object.keys(state.userInputs.modules).filter(function (k) { return state.userInputs.modules[k]; }));
  }

  function activeFieldIds() {
    const mods = enabledModules();
    const set = new Set();
    RULES.econFields.forEach(function (f) {
      if (!f.needs) { set.add(f.id); return; }
      if (f.needs === "icLoanLedger") { if (mods.has("icLoanLedger") && state.userInputs.jurisdictions.indexOf("cn") >= 0) set.add(f.id); return; }
      if (mods.has(f.needs)) set.add(f.id);
    });
    return set;
  }

  function validate() {
    const errs = {};
    const u = state.userInputs;
    if (!u.jurisdictions.length) errs.jurisdictions = "Select at least one jurisdiction - the rulepacks need a market to check.";

    const active = activeFieldIds();
    RULES.econFields.forEach(function (f) {
      if (!active.has(f.id)) return;
      const v = u.econ[f.id];
      if (v === "" || v === null || v === undefined || (typeof v === "number" && isNaN(v))) { errs[f.id] = "Enter a number."; return; }
      if (v < (f.min !== undefined ? f.min : 0)) errs[f.id] = "Must be at least " + (f.min !== undefined ? f.min : 0) + ". Negative values aren't allowed here.";
      else if (f.max !== undefined && v > f.max) errs[f.id] = "Must be " + f.max + " or less.";
      else if (f.int && !Number.isInteger(v)) errs[f.id] = "Whole numbers only.";
    });

    // Pre-condition gates (catalogue gates — blocking, per Blueprint §9.2 Eligibility layer)
    const mods = enabledModules();
    RULES.modules.forEach(function (m) {
      if (m.precondition && mods.has(m.id) && !u.preconditions[m.precondition]) {
        errs["pre_" + m.precondition] = RULES.preconditions[m.precondition].label + " - required before \u201C" + m.name + "\u201D can run (" + RULES.preconditions[m.precondition].source + ").";
      }
    });

    // Rulepack: any Prohibited status for an enabled module blocks the run
    eligibility().blocks.forEach(function (b, i) { errs["block_" + i] = b.text; });

    state.validationErrors = errs;
    return errs;
  }

  function softWarnings() {
    const u = state.userInputs, w = [];
    if (u.econ.ftp < u.econ.ccr) w.push("FTP is below the client credit rate - the deposit spread (NII) is negative. Allowed, but check the pricing intent.");
    if (u.econ.odr < u.econ.ccr) w.push("Overdraft rate is below the credit rate - the netting benefit will be negative. Unusual; check inputs.");
    return w;
  }

  /* =====================================================================
     5. ELIGIBILITY ENGINE  (Blueprint §9.2/§9.3 + Country Rulepack)
     ===================================================================== */
  function eligibility() {
    const u = state.userInputs;
    const mods = enabledModules();
    const blocks = [], flags = [], infos = [], stamps = {};

    const sel = RULES.jurisdictions.filter(function (j) { return u.jurisdictions.indexOf(j.id) >= 0; });
    const rank = { "Allowed": 0, "With-structure": 1, "With-approval": 2, "Prohibited": 3 };

    RULES.modules.forEach(function (m) {
      if (!m.structureType) return;
      let worst = "Allowed";
      sel.forEach(function (j) {
        const st = j.pack[m.structureType];
        if (rank[st] > rank[worst]) worst = st;
        if (mods.has(m.id)) {
          if (st === "Prohibited") blocks.push({ module: m.id, text: m.name + " is Prohibited in " + j.name + " (rulepack: " + j.note + "). Remove the module or deselect " + j.name + "." });
          else if (st === "With-approval") flags.push(m.name + " in " + j.name + ": With-approval - local regulatory approval needed before go-live.");
          else if (st === "With-structure") flags.push(m.name + " in " + j.name + ": With-structure - needs a specialist local framework.");
        }
      });
      stamps[m.id] = sel.length ? worst : "-";
    });

    const usSelected = u.jurisdictions.indexOf("us") >= 0;
    if (usSelected && (mods.has("singleNP") || mods.has("mcnp"))) {
      infos.push("United States blocks notional pooling. The engine offers the ECR fee-offset substitute - it has been auto-attached in the catalogue (rulepack note: ZBA + ECR substitute).");
    }
    if (u.jurisdictions.indexOf("cn") >= 0 && mods.has("physicalPool")) {
      infos.push("China physical pool is operationalised via the entrustment-loan framework - the IC-loan ledger is attached and the SC-China commission proxy (0.3%/360) is priced (BC-3).");
    }
    if (mods.has("crossCcySweep")) {
      infos.push("Convertible-currency gate for cross-currency sweeps is not in the rulepack table - verify locally. Recorded as an assumption.");
    }
    if (mods.has("realtime") && u.axes.timing === "End-of-day") {
      infos.push("Real-time funding is enabled but the timing axis is End-of-day - consider Intraday or Real-time (BC-12: timing is a product).");
    }
    if (mods.has("icLoanLedger") && !mods.has("physicalPool")) {
      infos.push("The IC-loan ledger usually attaches to a multi-entity physical pool (BC-3).");
    }
    return { blocks: blocks, flags: flags, infos: infos, stamps: stamps };
  }

  /* Auto-assembly (Blueprint §9.3): enabling a module attaches its compatible suite. */
  function setModule(id, on, manual) {
    const u = state.userInputs;
    const def = RULES.modules.find(function (m) { return m.id === id; });
    if (!def) return;
    if (on) {
      u.modules[id] = manual ? true : "auto";
      (def.autoAttach || []).forEach(function (a) { if (!u.modules[a]) setModule(a, true, false); });
      if ((id === "singleNP" || id === "mcnp") && u.jurisdictions.indexOf("us") >= 0 && !u.modules.ecr) u.modules.ecr = "auto";
    } else {
      delete u.modules[id];
    }
  }

  /* =====================================================================
     6. CALCULATION ENGINE  (pure functions; each line carries a trace)
     Formulas verbatim from Workbook · Revenue Calculator and Numerical
     Models blocks C, E, F.
     ===================================================================== */
  function line(id, label, value, formula, inputs, explain, source) {
    return { id: id, label: label, value: value, formula: formula, inputs: inputs, explain: explain, source: source };
  }

  function computeAll() {
    const u = state.userInputs;
    const e = u.econ;
    const mods = enabledModules();
    const assumptions = [];
    const p = function (x) { return x / 100; };

    /* ---- Bank revenue lines (Workbook · Revenue Calculator) ---- */
    const rev = [];
    rev.push(line("nii", "Net interest income (deposit spread)", e.bal * (p(e.ftp) - p(e.ccr)),
      "balance x (FTP - client rate)",
      [["Balance", fmt.usd(e.bal)], ["FTP", fmt.pct(e.ftp)], ["Client rate", fmt.pct(e.ccr)]],
      "The bank earns the gap between the internal value of the concentrated deposit and the rate paid to the client.",
      "Workbook · Revenue Calculator; Blueprint §8.3"));
    rev.push(line("strFee", "Structure maintenance fees", e.nstr * e.fstr * 12,
      "structures x monthly fee x 12",
      [["Structures", e.nstr], ["Fee/month", fmt.usd(e.fstr)]],
      "Recurring topology rent per liquidity structure.",
      "Workbook · Revenue Calculator; Fee tier 2"));
    rev.push(line("accFee", "Participant account fees", e.nacc * e.facc * 12,
      "accounts x monthly fee x 12",
      [["Accounts", e.nacc], ["Fee/month", fmt.usd(e.facc)]],
      "Per-account topology rent across the participant estate.",
      "Workbook · Revenue Calculator; Fee tier 2"));
    if (mods.has("vam")) rev.push(line("vamFee", "Virtual-account subscription", e.nvam * e.fvam * 12,
      "virtual accounts x monthly fee x 12",
      [["Virtual accounts", e.nvam], ["Fee/month", fmt.usd(e.fvam)]],
      "VAM trades fee-per-account for balance capture and lock-in (BC-10).",
      "Workbook · Revenue Calculator; BC-10"));
    rev.push(line("swpFee", "Sweep / activity fees", e.nswp * e.fswp,
      "sweeps per year x fee per leg",
      [["Sweeps/yr", e.nswp], ["Fee/leg", fmt.usd(e.fswp)]],
      "Chargeable sweep events across the year.",
      "Workbook · Revenue Calculator; Fee tier 3"));
    if (mods.has("crossCcySweep")) rev.push(line("fxRev", "FX margin", e.fxnot * e.fxbps / 10000,
      "FX notional x margin (bps) / 10,000",
      [["Notional/yr", fmt.usd(e.fxnot)], ["Margin", e.fxbps + " bps"]],
      "The largest per-event revenue line in cross-currency liquidity (BC-8).",
      "Workbook · Revenue Calculator; BC-8"));
    if (mods.has("mcnp")) rev.push(line("covRev", "MCNP covered-balance margin", e.covbal * e.covbps / 10000,
      "covered balance x margin (bps) / 10,000",
      [["Covered balance", fmt.usd(e.covbal)], ["Margin", e.covbps + " bps"]],
      "Premium on the cross-currency offset - the lesser of aggregate credits/debits (BC-6).",
      "Workbook · Revenue Calculator; Numerical Models B"));
    if (mods.has("mmfSweep")) rev.push(line("mmfRev", "MMF / investment platform fee", e.mmfbal * e.mmfbps / 10000,
      "MMF balance x platform fee (bps) / 10,000",
      [["MMF balance", fmt.usd(e.mmfbal)], ["Fee", e.mmfbps + " bps"]],
      "Capital-light fund-platform economics on the surplus the bank helped concentrate (BC-11).",
      "Workbook · Revenue Calculator; BC-11"));

    let chinaIC = null;
    if (mods.has("icLoanLedger") && u.jurisdictions.indexOf("cn") >= 0) {
      const monthly = e.icAmt * 0.003 * e.icDays / 360;
      chinaIC = line("icRev", "Entrustment commission (China proxy, annualised)", monthly * 12,
        "outstanding x 0.3% x days / 360, x 12 periods",
        [["Outstanding", fmt.cny(e.icAmt)], ["Days/period", e.icDays]],
        "Public-tariff proxy: SC China transaction commission of 0.3%/360 on the accumulated outstanding entrustment amount (BC-3). Shown in CNY.",
        "Workbook · Fee Catalogue; BC-3");
      assumptions.push("Entrustment commission uses the SC-China public-tariff proxy (0.3%/360), annualised on the entered period - a proxy, not a quote.");
    }
    const totalRevenue = rev.reduce(function (s, l) { return s + l.value; }, 0); // CNY proxy reported separately

    /* ---- Client benefit lines ---- */
    const ben = [];
    ben.push(line("netBen", "Netting / overdraft-avoidance benefit", e.gdebit * (p(e.odr) - p(e.ccr)),
      "gross debit x (overdraft rate - credit rate)",
      [["Gross debit", fmt.usd(e.gdebit)], ["OD rate", fmt.pct(e.odr)], ["Credit rate", fmt.pct(e.ccr)]],
      "Deficits funded internally at the credit rate instead of externally at the overdraft rate (BC-1/BC-4).",
      "Workbook · Revenue Calculator"));
    if (mods.has("mmfSweep")) ben.push(line("upBen", "Investment yield uplift", e.mmfbal * p(e.mmfup),
      "MMF balance x yield uplift",
      [["MMF balance", fmt.usd(e.mmfbal)], ["Uplift", fmt.pct(e.mmfup)]],
      "Surplus earns the MMF yield instead of the idle DDA rate (BC-11).",
      "Workbook · Revenue Calculator"));
    let intraday = null;
    if (mods.has("realtime")) {
      const daily = e.gap * p(e.dor) * e.hours / 24 / 360;
      const annual = daily * e.bizDays;
      const saving = annual * p(e.coverage);
      intraday = { daily: daily, annual: annual, saving: saving };
      ben.push(line("intraBen", "Intraday funding saving", saving,
        "gap x rate x hours/24/360 x business days x coverage",
        [["Gap", fmt.usd(e.gap)], ["Rate", fmt.pct(e.dor)], ["Hours", e.hours], ["Days", e.bizDays], ["Coverage", fmt.pct(e.coverage, 0)]],
        "Daylight-overdraft cost avoided on the share of the gap covered from pooled balances (BC-12).",
        "Workbook · Numerical Models E"));
    }
    const totalBenefit = ben.reduce(function (s, l) { return s + l.value; }, 0);

    /* ---- Special blocks ---- */
    let ecr = null;
    if (mods.has("ecr")) {
      const investable = e.acb * (1 - p(e.res));
      const credit = investable * p(e.ecrRate) * e.ecrDays / 360;
      ecr = { investable: investable, credit: credit, netFees: Math.max(e.ecrFees - credit, 0) };
    }
    let breakeven = null;
    if (mods.has("crossCcySweep")) {
      const midUSD = e.beAmt * e.beMid;
      const clientRate = e.beMid * (1 - e.beBps / 10000);
      const delivered = e.beAmt * clientRate;
      const roundTrip = midUSD * e.beBps / 10000 * 2;
      const dailyCarry = midUSD * p(e.beCarry) / 360;
      breakeven = { midUSD: midUSD, clientRate: clientRate, delivered: delivered, roundTrip: roundTrip, dailyCarry: dailyCarry, days: dailyCarry > 0 ? roundTrip / dailyCarry : 0 };
    }

    /* ---- Classifications ---- */
    const quadrant = classifyQuadrant(u);
    const model = classifyModel(u, mods);

    /* ---- Scores (Workbook · Engine Scoring weights, verbatim) ---- */
    const w = RULES.scoring.weights, s = u.scores;
    const composite = s.liquidity * w.liquidity + s.regulatory * w.regulatory + s.operational * w.operational + s.revenue * w.revenue;

    /* ---- Module-level assumption flags ---- */
    RULES.modules.forEach(function (m) { if (mods.has(m.id) && m.assumption) assumptions.push(m.assumption); });
    if (mods.has("crossCcySweep")) assumptions.push("Convertible-currency eligibility for the cross-currency sweep is not covered by the rulepack table - verify with local counsel.");

    return {
      ranAt: new Date().toISOString(),
      revenueLines: rev, totalRevenue: totalRevenue, chinaIC: chinaIC,
      benefitLines: ben, totalBenefit: totalBenefit,
      ecr: ecr, breakeven: breakeven, intraday: intraday,
      quadrant: quadrant, model: model,
      scores: Object.assign({}, s, { composite: composite }),
      eligibility: eligibility(),
      warnings: softWarnings(),
      assumptions: assumptions,
      modules: Array.from(mods),
    };
  }

  /* Quadrant classification — Blueprint §2.5 */
  function classifyQuadrant(u) {
    const ccy = u.axes.currencyScope === "Single currency" ? "Same currency" : "Multi-currency";
    const geo = u.axes.geography === "Domestic" ? "Same geography" : "Cross-border";
    return ccy + " · " + geo;
  }

  /* Monetisation model classifier — Blueprint §8.6 (three models, verbatim categories) */
  function classifyModel(u, mods) {
    const dataControl = ["vam", "ihb", "poboCobo", "realtime", "alerting"].some(function (m) { return mods.has(m); });
    if (dataControl) return "Data-and-control model";
    const complexity = u.axes.geography !== "Domestic" || u.axes.currencyScope !== "Single currency" || u.axes.bankTopology !== "Single-bank" || mods.has("physicalPool") || mods.has("crossBorderConc") || mods.has("mcnp");
    return complexity ? "Complexity model" : "Core liquidity model";
  }

  /* Heuristic score suggestion — clearly labelled ASSUMPTION (not a blueprint rule). */
  function suggestScores() {
    const mods = enabledModules();
    const elig = eligibility();
    const u = state.userInputs;
    const n = mods.size;
    return {
      liquidity: Math.min(100, 40 + 6 * n),
      regulatory: Math.max(20, 100 - 12 * elig.flags.length - (u.axes.geography === "Cross-border" ? 10 : 0)),
      operational: Math.max(20, 100 - 4 * n - (u.axes.bankTopology !== "Single-bank" ? 10 : 0)),
      revenue: state.calculationResults ? Math.max(10, Math.min(100, Math.round(state.calculationResults.totalRevenue / 6000))) : RULES.scoring.defaults.revenue,
    };
  }

  /* =====================================================================
     7. RENDERING
     ===================================================================== */
  function $(sel) { return document.querySelector(sel); }
  function $$(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }

  /* ---------- Router ---------- */
  const ROUTES = ["overview", "dashboard", "build", "results", "scenarios", "reports", "methodology"];
  const TITLES = { overview: "Liquidity Engine", dashboard: "Dashboard", build: "Build", results: "Results", scenarios: "Scenarios", reports: "Report & export", methodology: "Methodology" };

  function go(route) {
    if (ROUTES.indexOf(route) < 0) route = "overview";
    state.route = route;
    $$(".view").forEach(function (v) { v.hidden = v.id !== "view-" + route; });
    $$("#sideNav .nav-item").forEach(function (b) {
      if (b.dataset.route === route) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    $$(".bottombar .bb-item").forEach(function (b) {
      if (b.dataset.route === route) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    $("#topbarTitle").textContent = TITLES[route];
    if (route === "dashboard") renderDashboard();
    if (route === "results") renderResults();
    if (route === "scenarios") renderScenarios();
    if (route === "reports") renderReport();
    if (route === "methodology") renderMethodology();
    window.scrollTo({ top: 0 });
    $("#main").focus({ preventScroll: true });
  }

  /* ---------- Toasts ---------- */
  function toast(msg, kind) {
    const el = document.createElement("div");
    el.className = "toast " + (kind || "ok");
    el.textContent = msg;
    $("#toasts").appendChild(el);
    setTimeout(function () { el.remove(); }, 3400);
  }

  /* ---------- BUILD view ---------- */
  function renderBuildStatic() {
    // Jurisdiction chips
    $("#jurisChips").innerHTML = RULES.jurisdictions.map(function (j) {
      return '<button type="button" class="chip" data-juris="' + j.id + '" aria-pressed="' + (state.userInputs.jurisdictions.indexOf(j.id) >= 0) + '" title="' + esc(j.note) + '">' + esc(j.name) + "</button>";
    }).join("");
    // Axes rail (signature gameboard element)
    $("#axesRail").innerHTML = RULES.axes.map(function (ax) {
      return '<div class="axis" role="group" aria-label="' + esc(ax.name) + '"><div class="axis-name">' + esc(ax.name) + '</div><div class="axis-opts">' +
        ax.options.map(function (o) {
          return '<button type="button" class="axis-opt" data-axis="' + ax.id + '" data-val="' + esc(o) + '" aria-pressed="' + (state.userInputs.axes[ax.id] === o) + '">' + esc(o) + "</button>";
        }).join("") + "</div></div>";
    }).join("");
    // Module catalogue
    const groups = [];
    RULES.modules.forEach(function (m) { if (groups.indexOf(m.group) < 0) groups.push(m.group); });
    $("#moduleGroups").innerHTML = groups.map(function (g) {
      return '<div class="mod-group"><div class="mod-group-name">' + esc(g) + '</div><div class="mod-grid">' +
        RULES.modules.filter(function (m) { return m.group === g; }).map(moduleCardHTML).join("") + "</div></div>";
    }).join("");
    // Economics accordions
    $("#econGroups").innerHTML = RULES.econGroups.map(function (g) {
      const fields = RULES.econFields.filter(function (f) { return f.group === g.id; });
      return '<div class="acc" data-open="' + g.open + '" data-group="' + g.id + '">' +
        '<button type="button" class="acc-head" aria-expanded="' + g.open + '"><span>' + esc(g.name) + '</span><span class="acc-tag">' + esc(g.tag) + "</span>" +
        '<svg class="acc-caret" width="16" height="16" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>' +
        '<div class="acc-body">' + fields.map(fieldHTML).join("") + "</div></div>";
    }).join("");
    // Interest method select appended to the FX/notional group context (Build card 2 footer)
    // Score sliders
    const w = RULES.scoring.weights;
    $("#scoreSliders").innerHTML = Object.keys(RULES.scoring.labels).map(function (k) {
      return '<div class="slider-row">' +
        '<label class="field-label" for="score-' + k + '">' + esc(RULES.scoring.labels[k]) + ' <span class="weight-tag">weight ' + Math.round(w[k] * 100) + "%</span></label>" +
        '<span class="slider-val num" id="scoreval-' + k + '">' + state.userInputs.scores[k] + "</span>" +
        '<input type="range" id="score-' + k + '" min="0" max="100" step="1" value="' + state.userInputs.scores[k] + '" data-score="' + k + '" />' +
        "</div>";
    }).join("");
    bindBuildEvents();
    refreshBuildDynamic();
  }

  function moduleCardHTML(m) {
    const v = state.userInputs.modules[m.id];
    const on = !!v, auto = v === "auto";
    let inner = "";
    if (m.id === "interestMethod") {
      inner = '<select data-imethod aria-label="Interest method" ' + (on ? "" : "disabled") + ' style="margin-top:6px;font-size:0.78rem;padding:6px 8px">' +
        RULES.interestMethods.map(function (o) { return "<option" + (state.userInputs.interestMethod === o ? " selected" : "") + ">" + esc(o) + "</option>"; }).join("") + "</select>";
    }
    return '<button type="button" class="module" data-module="' + m.id + '" aria-pressed="' + on + '">' +
      '<span class="module-check" aria-hidden="true"></span>' +
      '<span class="module-name">' + esc(m.name) + (auto ? '<span class="auto-chip">auto</span>' : "") + "</span>" +
      '<span class="module-desc">' + esc(m.desc) + ' <span class="muted">· ' + m.bc + "</span></span>" +
      '<span class="module-stamps" data-stamps="' + m.id + '"></span>' + inner +
      "</button>";
  }

  function fieldHTML(f) {
    const v = state.userInputs.econ[f.id];
    return '<label class="field" data-field="' + f.id + '">' +
      '<span class="field-label">' + esc(f.label) + "</span>" +
      '<span class="unit-wrap"><input type="number" inputmode="decimal" id="in-' + f.id + '" value="' + v + '" step="any" data-econ="' + f.id + '"' +
      (f.help ? ' aria-describedby="help-' + f.id + '"' : "") + ' /><span class="unit">' + esc(f.unit) + "</span></span>" +
      (f.help ? '<span class="field-help" id="help-' + f.id + '">' + esc(f.help) + "</span>" : "") +
      '<span class="field-error" id="err-' + f.id + '" role="alert" hidden></span>' +
      "</label>";
  }

  function bindBuildEvents() {
    $("#jurisChips").onclick = function (ev) {
      const b = ev.target.closest("[data-juris]"); if (!b) return;
      const id = b.dataset.juris;
      const arr = state.userInputs.jurisdictions;
      const i = arr.indexOf(id);
      if (i >= 0) arr.splice(i, 1); else arr.push(id);
      b.setAttribute("aria-pressed", String(i < 0));
      onInputsChanged();
    };
    $("#axesRail").onclick = function (ev) {
      const b = ev.target.closest("[data-axis]"); if (!b) return;
      state.userInputs.axes[b.dataset.axis] = b.dataset.val;
      $$('[data-axis="' + b.dataset.axis + '"]').forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      onInputsChanged();
    };
    $("#moduleGroups").onclick = function (ev) {
      if (ev.target.closest("[data-imethod]")) return; // let the select work
      const b = ev.target.closest("[data-module]"); if (!b) return;
      const id = b.dataset.module;
      setModule(id, !state.userInputs.modules[id], true);
      refreshModuleCards();
      onInputsChanged();
    };
    $("#moduleGroups").onchange = function (ev) {
      const s = ev.target.closest("[data-imethod]"); if (!s) return;
      state.userInputs.interestMethod = s.value;
      persist();
    };
    $("#econGroups").onclick = function (ev) {
      const h = ev.target.closest(".acc-head"); if (!h) return;
      const acc = h.closest(".acc");
      const open = acc.dataset.open !== "true";
      acc.dataset.open = String(open);
      h.setAttribute("aria-expanded", String(open));
    };
    $("#econGroups").oninput = function (ev) {
      const inp = ev.target.closest("[data-econ]"); if (!inp) return;
      const id = inp.dataset.econ;
      state.userInputs.econ[id] = inp.value === "" ? NaN : Number(inp.value);
      persist();
      validate();
      showFieldError(id);
    };
    $("#scoreSliders").oninput = function (ev) {
      const s = ev.target.closest("[data-score]"); if (!s) return;
      state.userInputs.scores[s.dataset.score] = Number(s.value);
      $("#scoreval-" + s.dataset.score).textContent = s.value;
      persist();
    };
    $("#suggestScores").onclick = function () {
      const sug = suggestScores();
      Object.keys(sug).forEach(function (k) {
        state.userInputs.scores[k] = sug[k];
        const sl = $("#score-" + k);
        if (sl) { sl.value = sug[k]; $("#scoreval-" + k).textContent = sug[k]; }
      });
      audit("Applied heuristic score suggestion (assumption)");
      toast("Heuristic scores applied - recorded as an assumption.");
      persist();
    };
  }

  function refreshModuleCards() {
    $$("[data-module]").forEach(function (card) {
      const mid = card.dataset.module;
      const v = state.userInputs.modules[mid];
      card.setAttribute("aria-pressed", String(!!v));
      const nameEl = card.querySelector(".module-name");
      const chip = nameEl.querySelector(".auto-chip");
      if (chip) chip.remove();
      if (v === "auto") nameEl.insertAdjacentHTML("beforeend", '<span class="auto-chip">auto</span>');
      const sel = card.querySelector("[data-imethod]");
      if (sel) sel.disabled = !v;
    });
  }

  function showFieldError(id) {
    const el = $("#err-" + id), inp = $("#in-" + id);
    if (!el || !inp) return;
    const msg = state.validationErrors[id];
    el.hidden = !msg;
    el.textContent = msg || "";
    inp.setAttribute("aria-invalid", msg ? "true" : "false");
  }

  function onInputsChanged() {
    persist();
    refreshBuildDynamic();
  }

  /* Auto-substitute (order-independent): if the US is in scope while a notional
     pool is enabled, attach the ECR substitute regardless of selection order
     (rulepack note: "NP not permitted - ZBA + ECR substitute"). */
  function applyAutoSubstitutes() {
    const u = state.userInputs;
    if (u.jurisdictions.indexOf("us") >= 0 && (u.modules.singleNP || u.modules.mcnp) && !u.modules.ecr) {
      u.modules.ecr = "auto";
      refreshModuleCards();
    }
  }

  /* Dynamic parts of Build: quadrant badge, rule stamps, rule feed, pre-conditions */
  function refreshBuildDynamic() {
    applyAutoSubstitutes();
    const u = state.userInputs;
    $("#quadrantBadge").textContent = classifyQuadrant(u);
    $("#modelBadge").textContent = classifyModel(u, enabledModules());

    const elig = eligibility();
    RULES.modules.forEach(function (m) {
      const holder = document.querySelector('[data-stamps="' + m.id + '"]');
      if (!holder) return;
      if (!m.structureType) {
        holder.innerHTML = m.precondition ? '<span class="stamp stamp-muted">gate: pre-condition</span>' : "";
        return;
      }
      const st = elig.stamps[m.id];
      const cls = st === "Allowed" ? "stamp-ok" : st === "Prohibited" ? "stamp-danger" : st === "-" ? "stamp-muted" : "stamp-warn";
      holder.innerHTML = '<span class="stamp ' + cls + '">' + esc(st) + "</span>";
      const card = document.querySelector('[data-module="' + m.id + '"]');
      if (card) card.dataset.blocked = String(st === "Prohibited" && !!u.modules[m.id]);
    });

    const mods = enabledModules();
    const pres = [];
    RULES.modules.forEach(function (m) { if (m.precondition && mods.has(m.id) && pres.indexOf(m.precondition) < 0) pres.push(m.precondition); });
    let html = "";
    elig.blocks.forEach(function (b) { html += '<div class="rule-note danger"><strong>Blocked.</strong>&nbsp;' + esc(b.text) + "</div>"; });
    elig.flags.forEach(function (f) { html += '<div class="rule-note warn"><strong>Flag.</strong>&nbsp;' + esc(f) + "</div>"; });
    elig.infos.forEach(function (i) { html += '<div class="rule-note info">' + esc(i) + "</div>"; });
    if (pres.length) {
      html += '<div class="rule-note ok" style="display:block"><strong>Pre-conditions required before run:</strong><div style="margin-top:8px;display:grid;gap:6px">' +
        pres.map(function (pid) {
          return '<label class="compare-check"><input type="checkbox" data-pre="' + pid + '" ' + (u.preconditions[pid] ? "checked" : "") + "/> " + esc(RULES.preconditions[pid].label) + "</label>";
        }).join("") + "</div></div>";
    }
    if (!html) html = '<div class="rule-note ok"><strong>All clear.</strong>&nbsp;No rulepack blocks or flags for the current selection.</div>';
    $("#ruleFeed").innerHTML = html;
    $$("#ruleFeed [data-pre]").forEach(function (cb) {
      cb.addEventListener("change", function () {
        state.userInputs.preconditions[cb.dataset.pre] = cb.checked;
        persist();
      });
    });
    const je = $("#err-jurisdictions");
    je.hidden = u.jurisdictions.length > 0;
    je.textContent = u.jurisdictions.length ? "" : "Select at least one jurisdiction.";
  }

  /* ---------- RUN ---------- */
  function runEngine() {
    const errs = validate();
    RULES.econFields.forEach(function (f) { showFieldError(f.id); });
    const keys = Object.keys(errs);
    if (keys.length) {
      refreshBuildDynamic();
      toast("Fix " + keys.length + " issue" + (keys.length > 1 ? "s" : "") + " before running - see the highlighted notes.", "err");
      const firstField = keys.filter(function (k) { return $("#in-" + k); })[0];
      if (firstField) $("#in-" + firstField).focus();
      go("build");
      return false;
    }
    state.calculationResults = computeAll();
    audit("Engine run - revenue " + fmt.usd(state.calculationResults.totalRevenue) + ", benefit " + fmt.usd(state.calculationResults.totalBenefit));
    renderRunbarMeters();
    toast("Engine run complete. Results updated.");
    go("results");
    return true;
  }

  function renderRunbarMeters() {
    const r = state.calculationResults;
    if (!r) {
      $("#runbarMeters").innerHTML = '<span class="meter-pill muted">Run the engine to price this structure</span>';
      return;
    }
    $("#runbarMeters").innerHTML =
      '<span class="meter-pill rev">Bank revenue ' + fmt.usd(r.totalRevenue) + "/yr</span>" +
      '<span class="meter-pill ben">Client benefit ' + fmt.usd(r.totalBenefit) + "/yr</span>" +
      '<span class="meter-pill">Score ' + fmt.num(r.scores.composite, 1) + "</span>";
  }

  /* ---------- DASHBOARD ---------- */
  function renderDashboard() {
    const r = state.calculationResults;
    const body = $("#dashboardBody");
    if (!r) {
      body.innerHTML = '<div class="empty"><h3>No run yet</h3><p>Configure a structure in the builder and run the engine - the dashboard summarises the live result.</p>' +
        '<button class="btn btn-primary" data-goto="build">Open builder</button></div>';
      return;
    }
    const e = r.eligibility;
    body.innerHTML =
      '<div class="kpis">' +
      '<div class="kpi"><div class="kpi-label">Bank revenue</div><div class="kpi-value rev">' + fmt.usd(r.totalRevenue) + '</div><div class="kpi-sub">per annum · ' + r.revenueLines.length + " lines</div></div>" +
      '<div class="kpi"><div class="kpi-label">Client benefit</div><div class="kpi-value ben">' + fmt.usd(r.totalBenefit) + '</div><div class="kpi-sub">modelled lines</div></div>' +
      '<div class="kpi"><div class="kpi-label">Composite score</div><div class="kpi-value">' + fmt.num(r.scores.composite, 1) + '</div><div class="kpi-sub">weights 35/20/20/25</div></div>' +
      '<div class="kpi"><div class="kpi-label">Monetisation model</div><div class="kpi-value" style="font-size:1.05rem">' + esc(r.model) + '</div><div class="kpi-sub">' + esc(r.quadrant) + "</div></div>" +
      "</div>" +
      '<div class="grid-2">' +
      '<div class="card chart-card"><h3 class="card-title">Revenue mix</h3>' + barChartSVG(r.revenueLines.map(function (l) { return [l.label, l.value]; })) + "</div>" +
      '<div class="card"><h3 class="card-title">Workflow status</h3>' +
      '<p><span class="badge ' + (e.blocks.length ? "badge-danger" : "badge-ok") + '">' + e.blocks.length + " blocks</span> " +
      '<span class="badge ' + (e.flags.length ? "badge-warn" : "badge-ok") + '">' + e.flags.length + " approval flags</span> " +
      '<span class="badge ' + (r.assumptions.length ? "badge-warn" : "badge-ok") + '">' + r.assumptions.length + " assumptions</span> " +
      '<span class="badge badge-info">' + r.modules.length + " modules</span></p>" +
      '<h3 class="card-title" style="margin-top:14px">Recent activity</h3>' +
      (state.auditTrail.slice(0, 5).map(function (a) {
        return '<p style="margin:0 0 6px;font-size:0.82rem"><span class="muted">' + fmt.date(a.t) + "</span> - " + esc(a.action) + "</p>";
      }).join("") || '<p class="muted">No activity yet.</p>') +
      "</div></div>";
  }

  /* ---------- RESULTS ---------- */
  function renderResults() {
    const r = state.calculationResults;
    const body = $("#resultsBody");
    if (!r) {
      body.innerHTML = '<div class="empty"><h3>Nothing to show yet</h3><p>Run the engine from the builder - every result line arrives with its formula, inputs and blueprint source.</p>' +
        '<button class="btn btn-primary" data-goto="build">Open builder</button></div>';
      return;
    }
    const w = r.warnings.map(function (x) { return '<div class="note-box note-warn">Warning - ' + esc(x) + "</div>"; }).join("");
    const flags = r.eligibility.flags.map(function (x) { return '<div class="note-box note-warn">Approval flag - ' + esc(x) + "</div>"; }).join("");
    const assum = r.assumptions.length
      ? '<div class="card"><h3 class="card-title">Assumptions recorded</h3>' + r.assumptions.map(function (a) { return '<div class="note-box note-warn" style="margin:8px 0">Assumption - ' + esc(a) + "</div>"; }).join("") + "</div>"
      : "";

    body.innerHTML =
      '<div class="kpis">' +
      '<div class="kpi"><div class="kpi-label">Total bank revenue</div><div class="kpi-value rev">' + fmt.usd(r.totalRevenue) + '</div><div class="kpi-sub">p.a. · ' + esc(r.model) + "</div></div>" +
      '<div class="kpi"><div class="kpi-label">Total client benefit</div><div class="kpi-value ben">' + fmt.usd(r.totalBenefit) + '</div><div class="kpi-sub">p.a. · modelled lines</div></div>' +
      '<div class="kpi"><div class="kpi-label">Composite score</div><div class="kpi-value">' + fmt.num(r.scores.composite, 1) + '</div><div class="kpi-sub">L ' + r.scores.liquidity + " · R " + r.scores.regulatory + " · O " + r.scores.operational + " · $ " + r.scores.revenue + "</div></div>" +
      '<div class="kpi"><div class="kpi-label">Quadrant</div><div class="kpi-value" style="font-size:1rem">' + esc(r.quadrant) + '</div><div class="kpi-sub">' + r.modules.length + " modules enabled</div></div>" +
      "</div>" + w + flags +
      '<div class="card"><h3 class="card-title">Bank revenue - line by line</h3>' + linesTable(r.revenueLines, r.totalRevenue, "TOTAL BANK REVENUE", "rev") +
      (r.chinaIC ? '<div class="note-box note-info" style="margin-top:12px"><strong>' + esc(r.chinaIC.label) + ": " + fmt.cny(r.chinaIC.value) + "</strong> - reported separately in CNY (proxy), not summed into the USD total. " + traceHTML(r.chinaIC) + "</div>" : "") +
      "</div>" +
      '<div class="card"><h3 class="card-title">Client benefit - line by line</h3>' + linesTable(r.benefitLines, r.totalBenefit, "TOTAL CLIENT BENEFIT (modelled lines)", "ben") +
      '<p class="muted" style="font-size:0.8rem;margin-top:10px">Client benefit also includes FX avoided, buffer reduction and account-fee/ops savings (Workbook note) - model them via the relevant modules.</p></div>' +
      '<div class="grid-2">' +
      (r.ecr ? specialCard("ECR fee-offset (Block F)", [
        ["Investable balance", fmt.usd(r.ecr.investable), "collected x (1 - reserve)"],
        ["Earnings credit (period)", fmt.usd(r.ecr.credit), "investable x ECR x days/360"],
        ["Net fees after offset", fmt.usd(r.ecr.netFees), "max(fees - credit, 0)"],
      ]) : "") +
      (r.breakeven ? specialCard("Cross-currency break-even (Block C)", [
        ["Mid-market value", fmt.usd(r.breakeven.midUSD), "amount x mid"],
        ["USD delivered (after margin)", fmt.usd(r.breakeven.delivered), "amount x mid x (1 - bps/10,000)"],
        ["Round-trip FX cost", fmt.usd(r.breakeven.roundTrip), "mid value x bps/10,000 x 2"],
        ["Break-even hold", fmt.num(r.breakeven.days, 1) + " days", "round-trip / daily carry"],
      ]) : "") +
      (r.intraday ? specialCard("Intraday gap economics (Block E)", [
        ["Daily intraday cost", fmt.usd(r.intraday.daily), "gap x rate x hours/24/360"],
        ["Annual intraday cost", fmt.usd(r.intraday.annual), "daily x business days"],
        ["Saving at coverage", fmt.usd(r.intraday.saving), "annual x coverage"],
      ]) : "") +
      '<div class="card chart-card"><h3 class="card-title">Composite score</h3><div class="dial-wrap">' + dialSVG(r.scores.composite) +
      '<div class="dial-legend">' +
      "<span>Liquidity <strong class=\"num\">" + r.scores.liquidity + "</strong> x 35%</span>" +
      "<span>Regulatory <strong class=\"num\">" + r.scores.regulatory + "</strong> x 20%</span>" +
      "<span>Operational <strong class=\"num\">" + r.scores.operational + "</strong> x 20%</span>" +
      "<span>Revenue <strong class=\"num\">" + r.scores.revenue + "</strong> x 25%</span>" +
      "</div></div></div>" +
      "</div>" + assum;
  }

  function linesTable(lines, total, totalLabel, kind) {
    return '<div class="table-wrap"><table>' +
      '<thead><tr><th style="width:46%">Line</th><th class="num">Value (p.a.)</th></tr></thead><tbody>' +
      lines.map(function (l) { return "<tr><td><strong>" + esc(l.label) + "</strong>" + traceHTML(l) + '</td><td class="num money">' + fmt.usd(l.value) + "</td></tr>"; }).join("") +
      '<tr class="total"><td>' + esc(totalLabel) + '</td><td class="num money ' + (kind === "ben" ? "ben-total" : "") + '">' + fmt.usd(total) + "</td></tr>" +
      "</tbody></table></div>";
  }

  function traceHTML(l) {
    return '<details class="line"><summary>show working</summary><div class="trace">' +
      '<span class="formula">' + esc(l.formula) + "</span>" +
      "<span>Inputs: " + l.inputs.map(function (kv) { return esc(kv[0]) + ' = <strong class="num">' + esc(String(kv[1])) + "</strong>"; }).join(" · ") + "</span><br/>" +
      "<span>" + esc(l.explain) + "</span><br/>" +
      '<span class="trace-src">Source: ' + esc(l.source) + "</span></div></details>";
  }

  function specialCard(title, rows) {
    return '<div class="card"><h3 class="card-title">' + esc(title) + '</h3><div class="table-wrap"><table><tbody>' +
      rows.map(function (row) {
        return "<tr><td>" + esc(row[0]) + '<div class="trace" style="margin-top:4px"><span class="formula">' + esc(row[2]) + '</span></div></td><td class="num money"><strong>' + esc(row[1]) + "</strong></td></tr>";
      }).join("") + "</tbody></table></div></div>";
  }

  /* ---------- SVG charts (no libraries) ---------- */
  function barChartSVG(pairs) {
    if (!pairs.length) return "";
    const max = Math.max.apply(null, pairs.map(function (p) { return p[1]; }).concat([1]));
    const rowH = 30, w = 560, labelW = 215;
    const h = pairs.length * rowH + 6;
    const bars = pairs.map(function (p, i) {
      const label = p[0], v = p[1];
      const bw = Math.max(2, (v / max) * (w - labelW - 95));
      const y = i * rowH + 6;
      return '<text x="0" y="' + (y + 13) + '" class="bar-label">' + esc(label.length > 30 ? label.slice(0, 29) + "…" : label) + "</text>" +
        '<rect x="' + labelW + '" y="' + y + '" width="' + bw + '" height="17" rx="4" fill="var(--action)" opacity="0.85"/>' +
        '<text x="' + (labelW + bw + 8) + '" y="' + (y + 13) + '" class="bar-val">' + fmt.usd(v) + "</text>";
    }).join("");
    return '<svg viewBox="0 0 ' + w + " " + h + '" role="img" aria-label="Bar chart of values">' + bars + "</svg>";
  }

  function dialSVG(score) {
    const pct = Math.max(0, Math.min(100, score)) / 100;
    const r = 52, c = 2 * Math.PI * r;
    return '<svg width="140" height="140" viewBox="0 0 140 140" role="img" aria-label="Composite score ' + fmt.num(score, 1) + ' out of 100">' +
      '<g transform="rotate(135 70 70)">' +
      '<circle cx="70" cy="70" r="' + r + '" fill="none" stroke="var(--line)" stroke-width="12" stroke-dasharray="' + (c * 0.75) + " " + c + '" stroke-linecap="round"/>' +
      '<circle cx="70" cy="70" r="' + r + '" fill="none" stroke="var(--action)" stroke-width="12" stroke-dasharray="' + (c * 0.75 * pct) + " " + c + '" stroke-linecap="round"/>' +
      "</g>" +
      '<text x="70" y="74" text-anchor="middle" style="font:700 26px -apple-system,Segoe UI,Roboto,sans-serif;fill:var(--ink)">' + fmt.num(score, 1) + "</text>" +
      '<text x="70" y="92" text-anchor="middle" class="bar-label">of 100</text></svg>';
  }

  /* ---------- SCENARIOS ---------- */
  function renderScenarios() {
    const list = $("#scenarioList");
    if (!state.scenarios.length) {
      list.innerHTML = '<div class="empty"><h3>No scenarios saved</h3><p>Run the engine, then save the configuration here to compare structures side by side. Everything stays in your browser.</p>' +
        '<button class="btn btn-primary" data-goto="build">Open builder</button></div>';
      $("#scenarioCompare").innerHTML = "";
      return;
    }
    list.innerHTML = state.scenarios.map(function (s) {
      const checked = state.compareIds.indexOf(s.id) >= 0;
      const disabled = state.compareIds.length >= 3 && !checked;
      return '<div class="card scenario-card">' +
        '<label class="compare-check"><input type="checkbox" data-cmp="' + s.id + '" ' + (checked ? "checked" : "") + (disabled ? " disabled" : "") + "/> Compare</label>" +
        '<div class="scenario-meta"><div class="scenario-name">' + esc(s.name) + '</div><div class="scenario-date">' + fmt.date(s.savedAt) + " · " + esc(s.results.quadrant) + " · " + s.results.modules.length + " modules</div></div>" +
        '<div class="scenario-figs">' +
        '<span>Revenue <strong style="color:var(--action)">' + fmt.usd(s.results.totalRevenue) + "</strong></span>" +
        '<span>Benefit <strong style="color:var(--benefit)">' + fmt.usd(s.results.totalBenefit) + "</strong></span>" +
        "<span>Score <strong>" + fmt.num(s.results.scores.composite, 1) + "</strong></span></div>" +
        '<div class="scenario-actions">' +
        '<button class="btn btn-ghost btn-sm" data-load="' + s.id + '">Load</button>' +
        '<button class="btn btn-secondary btn-sm" data-dup="' + s.id + '">Duplicate</button>' +
        '<button class="btn btn-secondary btn-sm" data-sjson="' + s.id + '">JSON</button>' +
        '<button class="btn btn-danger-ghost btn-sm" data-del="' + s.id + '">Delete</button>' +
        "</div></div>";
    }).join("");
    bindScenarioEvents();
    renderCompare();
  }

  function bindScenarioEvents() {
    $$("#scenarioList [data-cmp]").forEach(function (cb) {
      cb.addEventListener("change", function () {
        const id = cb.dataset.cmp;
        if (cb.checked) { if (state.compareIds.length < 3) state.compareIds.push(id); }
        else state.compareIds = state.compareIds.filter(function (x) { return x !== id; });
        renderScenarios();
      });
    });
    $$("#scenarioList [data-load]").forEach(function (b) {
      b.addEventListener("click", function () {
        const s = state.scenarios.find(function (x) { return x.id === b.dataset.load; });
        state.userInputs = mergeInputs(defaultInputs(), s.inputs);
        state.calculationResults = s.results;
        audit('Loaded scenario "' + s.name + '"');
        renderBuildStatic();
        renderRunbarMeters();
        toast('Loaded "' + s.name + '".');
        go("build");
      });
    });
    $$("#scenarioList [data-dup]").forEach(function (b) {
      b.addEventListener("click", function () {
        const s = state.scenarios.find(function (x) { return x.id === b.dataset.dup; });
        const copy = JSON.parse(JSON.stringify(s));
        copy.id = "sc_" + Date.now();
        copy.name = s.name + " (copy)";
        copy.savedAt = new Date().toISOString();
        state.scenarios.unshift(copy);
        audit('Duplicated scenario "' + s.name + '"');
        persist(); renderScenarios(); toast("Scenario duplicated.");
      });
    });
    $$("#scenarioList [data-del]").forEach(function (b) {
      b.addEventListener("click", function () {
        const s = state.scenarios.find(function (x) { return x.id === b.dataset.del; });
        state.scenarios = state.scenarios.filter(function (x) { return x.id !== s.id; });
        state.compareIds = state.compareIds.filter(function (x) { return x !== s.id; });
        audit('Deleted scenario "' + s.name + '"');
        persist(); renderScenarios(); toast("Scenario deleted.");
      });
    });
    $$("#scenarioList [data-sjson]").forEach(function (b) {
      b.addEventListener("click", function () {
        const s = state.scenarios.find(function (x) { return x.id === b.dataset.sjson; });
        download(slug(s.name) + ".json", JSON.stringify(s, null, 2), "application/json");
        audit('Exported scenario JSON "' + s.name + '"');
      });
    });
  }

  function renderCompare() {
    const box = $("#scenarioCompare");
    const sel = state.scenarios.filter(function (s) { return state.compareIds.indexOf(s.id) >= 0; });
    if (sel.length < 2) {
      box.innerHTML = sel.length === 1 ? '<p class="muted">Select one more scenario to compare.</p>' : "";
      return;
    }
    const rows = [
      ["Quadrant", function (s) { return esc(s.results.quadrant); }],
      ["Monetisation model", function (s) { return esc(s.results.model); }],
      ["Modules enabled", function (s) { return s.results.modules.length; }],
      ["Bank revenue (p.a.)", function (s) { return fmt.usd(s.results.totalRevenue); }],
      ["Client benefit (p.a.)", function (s) { return fmt.usd(s.results.totalBenefit); }],
      ["Composite score", function (s) { return fmt.num(s.results.scores.composite, 1); }],
      ["Approval flags", function (s) { return s.results.eligibility.flags.length; }],
      ["Assumptions", function (s) { return s.results.assumptions.length; }],
    ];
    const bars = sel.map(function (s) { return [s.name + " - revenue", s.results.totalRevenue]; })
      .concat(sel.map(function (s) { return [s.name + " - benefit", s.results.totalBenefit]; }));
    box.innerHTML = '<div class="card"><h3 class="card-title">Comparison</h3>' +
      '<div class="table-wrap"><table>' +
      "<thead><tr><th>Metric</th>" + sel.map(function (s) { return '<th class="num">' + esc(s.name) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      rows.map(function (row) { return "<tr><td>" + row[0] + "</td>" + sel.map(function (s) { return '<td class="num">' + row[1](s) + "</td>"; }).join("") + "</tr>"; }).join("") +
      "</tbody></table></div>" +
      '<div style="margin-top:14px" class="chart-card">' + barChartSVG(bars) + "</div></div>";
  }

  /* =====================================================================
     8. REPORTS & EXPORTS
     ===================================================================== */
  function plainTable(rows) {
    return '<div class="table-wrap"><table><tbody>' +
      rows.map(function (row, i) {
        const total = i === rows.length - 1;
        return "<tr" + (total ? ' class="total"' : "") + "><td>" + esc(row[0]) + '</td><td class="num money">' + row[1] + "</td></tr>";
      }).join("") + "</tbody></table></div>";
  }

  /* Executive summary — built ONLY from inputs and computed results. */
  function execSummary() {
    const r = state.calculationResults, u = state.userInputs;
    if (!r) return "";
    const juris = u.jurisdictions.map(function (id) { return RULES.jurisdictions.find(function (j) { return j.id === id; }).name; }).join(", ");
    const top = r.revenueLines.slice().sort(function (a, b) { return b.value - a.value; })[0];
    return "This configuration spans " + juris + " (" + r.quadrant.toLowerCase() + ") with " + r.modules.length +
      " catalogue modules enabled and classifies as a " + r.model + ". The engine prices total bank revenue at " +
      fmt.usd(r.totalRevenue) + " per annum - the largest line is " + top.label.toLowerCase() + " at " + fmt.usd(top.value) +
      " - against modelled client benefit of " + fmt.usd(r.totalBenefit) + " per annum. The composite engine score is " +
      fmt.num(r.scores.composite, 1) + " of 100. " +
      (r.eligibility.flags.length ? r.eligibility.flags.length + " regulatory approval flag(s) apply and " : "No regulatory approval flags apply and ") +
      r.assumptions.length + " assumption(s) are recorded. All figures are illustrative for modelling only.";
  }

  function renderReport() {
    const r = state.calculationResults;
    const box = $("#reportBody");
    if (!r) {
      box.innerHTML = '<div class="empty"><h3>No results to report</h3><p>Run the engine first - the report builds itself from your inputs and the computed lines only.</p>' +
        '<button class="btn btn-primary no-print" data-goto="build">Open builder</button></div>';
      return;
    }
    const u = state.userInputs;
    const juris = u.jurisdictions.map(function (id) { return RULES.jurisdictions.find(function (j) { return j.id === id; }).name; }).join(", ");
    box.innerHTML =
      '<div class="card report-page">' +
      '<div class="report-head"><h2>Liquidity structure - executive report</h2>' +
      '<div class="rep-meta">Generated ' + fmt.date(r.ranAt) + " · " + esc(RULES.meta.sources) + "</div></div>" +
      "<h3>Configuration</h3>" +
      "<p><strong>Jurisdictions:</strong> " + esc(juris) + " · <strong>Quadrant:</strong> " + esc(r.quadrant) + " · <strong>Monetisation model:</strong> " + esc(r.model) + "</p>" +
      "<p><strong>Axes:</strong> " + RULES.axes.map(function (a) { return a.name + ": " + esc(u.axes[a.id]); }).join(" · ") + "</p>" +
      "<p><strong>Modules (" + r.modules.length + "):</strong> " + r.modules.map(function (id) {
        const m = RULES.modules.find(function (x) { return x.id === id; });
        return esc(m ? m.name : id);
      }).join("; ") + "</p>" +
      (r.modules.indexOf("interestMethod") >= 0 ? "<p><strong>Interest method:</strong> " + esc(u.interestMethod) + "</p>" : "") +
      "<h3>Executive summary</h3><p>" + esc(execSummary()) + "</p>" +
      "<h3>Bank revenue (p.a.)</h3>" +
      plainTable(r.revenueLines.map(function (l) { return [l.label, fmt.usd(l.value)]; }).concat([["TOTAL BANK REVENUE", fmt.usd(r.totalRevenue)]])) +
      (r.chinaIC ? '<p class="muted">Plus ' + esc(r.chinaIC.label) + ": <strong>" + fmt.cny(r.chinaIC.value) + "</strong> (reported separately).</p>" : "") +
      "<h3>Client benefit (p.a.)</h3>" +
      plainTable(r.benefitLines.map(function (l) { return [l.label, fmt.usd(l.value)]; }).concat([["TOTAL CLIENT BENEFIT (modelled lines)", fmt.usd(r.totalBenefit)]])) +
      (r.eligibility.flags.length ? "<h3>Regulatory flags</h3>" + r.eligibility.flags.map(function (f) { return "<p>- " + esc(f) + "</p>"; }).join("") : "") +
      (r.warnings.length ? "<h3>Warnings</h3>" + r.warnings.map(function (f) { return "<p>- " + esc(f) + "</p>"; }).join("") : "") +
      (r.assumptions.length ? "<h3>Assumptions</h3>" + r.assumptions.map(function (f) { return "<p>- " + esc(f) + "</p>"; }).join("") : "") +
      "<h3>Scores</h3><p>Liquidity " + r.scores.liquidity + " (35%) · Regulatory " + r.scores.regulatory + " (20%) · Operational " + r.scores.operational + " (20%) · Revenue " + r.scores.revenue + " (25%) - <strong>composite " + fmt.num(r.scores.composite, 1) + " / 100</strong></p>" +
      '<p class="muted" style="font-size:0.78rem;margin-top:18px">' + esc(RULES.meta.disclaimer) + "</p>" +
      "</div>";
  }

  /* ---------- CSV / JSON / clipboard / download ---------- */
  function csvCell(v) { return '"' + String(v).replace(/"/g, '""') + '"'; }

  function exportCSV() {
    const r = state.calculationResults;
    if (!r) { toast("Run the engine first - there is nothing to export yet.", "err"); return; }
    const u = state.userInputs;
    const rows = [["Section", "Item", "Value", "Formula / detail", "Source"]];
    rows.push(["Meta", "Generated", r.ranAt, "", RULES.meta.sources]);
    rows.push(["Meta", "Quadrant", r.quadrant, "", "Blueprint §2.5"]);
    rows.push(["Meta", "Monetisation model", r.model, "", "Blueprint §8.6"]);
    rows.push(["Meta", "Jurisdictions", u.jurisdictions.map(function (id) { return RULES.jurisdictions.find(function (j) { return j.id === id; }).name; }).join("; "), "", "Country Rulepack"]);
    RULES.axes.forEach(function (a) { rows.push(["Axes", a.name, u.axes[a.id], "", "Design Axes"]); });
    rows.push(["Modules", "Enabled", r.modules.join("; "), "", "Product Catalogue"]);
    const active = activeFieldIds();
    RULES.econFields.forEach(function (f) {
      if (active.has(f.id)) rows.push(["Inputs", f.label + (f.unit ? " (" + f.unit + ")" : ""), u.econ[f.id], "", "Revenue Calculator defaults"]);
    });
    r.revenueLines.forEach(function (l) { rows.push(["Bank revenue", l.label, Math.round(l.value), l.formula, l.source]); });
    rows.push(["Bank revenue", "TOTAL BANK REVENUE", Math.round(r.totalRevenue), "sum of lines", "Revenue Calculator"]);
    if (r.chinaIC) rows.push(["Bank revenue (separate)", r.chinaIC.label + " (CNY)", Math.round(r.chinaIC.value), r.chinaIC.formula, r.chinaIC.source]);
    r.benefitLines.forEach(function (l) { rows.push(["Client benefit", l.label, Math.round(l.value), l.formula, l.source]); });
    rows.push(["Client benefit", "TOTAL CLIENT BENEFIT", Math.round(r.totalBenefit), "sum of lines", "Revenue Calculator"]);
    if (r.ecr) {
      rows.push(["ECR", "Investable balance", Math.round(r.ecr.investable), "collected x (1 - reserve)", "Numerical Models F"]);
      rows.push(["ECR", "Earnings credit (period)", Math.round(r.ecr.credit), "investable x ECR x days/360", "Numerical Models F"]);
      rows.push(["ECR", "Net fees after offset", Math.round(r.ecr.netFees), "max(fees - credit, 0)", "Numerical Models F"]);
    }
    if (r.breakeven) {
      rows.push(["Break-even", "Round-trip FX cost", Math.round(r.breakeven.roundTrip), "mid value x bps/10,000 x 2", "Numerical Models C"]);
      rows.push(["Break-even", "Break-even hold (days)", r.breakeven.days.toFixed(1), "round-trip / daily carry", "Numerical Models C"]);
    }
    if (r.intraday) rows.push(["Intraday", "Saving at coverage", Math.round(r.intraday.saving), "gap x rate x hours/24/360 x days x coverage", "Numerical Models E"]);
    ["liquidity", "regulatory", "operational", "revenue"].forEach(function (k) {
      rows.push(["Scores", RULES.scoring.labels[k], r.scores[k], "weight " + RULES.scoring.weights[k], "Engine Scoring"]);
    });
    rows.push(["Scores", "Composite", r.scores.composite.toFixed(1), "weighted sum", "Engine Scoring"]);
    r.assumptions.forEach(function (a) { rows.push(["Assumptions", "Assumption", a, "", ""]); });
    rows.push(["Disclaimer", "", RULES.meta.disclaimer, "", ""]);
    const csv = rows.map(function (row) { return row.map(csvCell).join(","); }).join("\r\n");
    download("liquidity-engine-results.csv", csv, "text/csv");
    audit("Exported results CSV");
    toast("CSV downloaded.");
  }

  function exportJSON() {
    const r = state.calculationResults;
    if (!r) { toast("Run the engine first - there is nothing to export yet.", "err"); return; }
    const payload = { meta: RULES.meta, inputs: state.userInputs, results: r };
    download("liquidity-engine-results.json", JSON.stringify(payload, null, 2), "application/json");
    audit("Exported results JSON");
    toast("JSON downloaded.");
  }

  function copySummary() {
    const r = state.calculationResults;
    if (!r) { toast("Run the engine first - there is nothing to copy yet.", "err"); return; }
    const text = "LIQUIDITY ENGINE - EXECUTIVE SUMMARY\n" + execSummary() + "\n\nBank revenue: " + fmt.usd(r.totalRevenue) +
      " p.a. | Client benefit: " + fmt.usd(r.totalBenefit) + " p.a. | Composite score: " + fmt.num(r.scores.composite, 1) + "/100\n" + RULES.meta.disclaimer;
    const done = function () { toast("Summary copied to clipboard."); audit("Copied executive summary"); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    } else { fallbackCopy(text); done(); }
  }

  function fallbackCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); } catch (e) { /* best effort */ }
    ta.remove();
  }

  function download(name, content, mime) {
    const blob = new Blob([content], { type: mime + ";charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 500);
  }

  function slug(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "scenario"; }

  /* =====================================================================
     9. METHODOLOGY VIEW
     ===================================================================== */
  function renderMethodology() {
    const box = $("#methodologyBody");
    if (box.dataset.rendered) return;
    box.dataset.rendered = "1";
    const formulas = [
      ["Net interest income", "balance x (FTP - client rate)", "Revenue Calculator; Blueprint §8.3"],
      ["Structure / account / VA fees", "count x monthly fee x 12", "Revenue Calculator; Fee tier 2"],
      ["Sweep fees", "sweeps per year x fee per leg", "Revenue Calculator; Fee tier 3"],
      ["FX margin", "notional x bps / 10,000", "Revenue Calculator; BC-8"],
      ["MCNP covered margin", "covered balance x bps / 10,000", "Revenue Calculator; Numerical Models B"],
      ["MMF platform fee", "balance x bps / 10,000", "Revenue Calculator; BC-11"],
      ["Netting benefit", "gross debit x (overdraft - credit rate)", "Revenue Calculator"],
      ["MMF yield uplift", "balance x uplift", "Revenue Calculator"],
      ["ECR credit", "collected x (1 - reserve) x ECR x days/360; net fees = max(fees - credit, 0)", "Numerical Models F"],
      ["Intraday saving", "gap x rate x hours/24/360 x business days x coverage", "Numerical Models E"],
      ["FX break-even hold", "(mid value x bps/10,000 x 2) / (mid value x carry/360)", "Numerical Models C"],
      ["Entrustment commission (China proxy)", "outstanding x 0.3% x days/360, annualised", "Fee Catalogue; BC-3"],
      ["Composite score", "0.35 L + 0.20 R + 0.20 O + 0.25 $", "Engine Scoring"],
    ];
    box.innerHTML =
      '<div class="card"><h3 class="card-title">How to use this application</h3><ol class="steps">' +
      "<li><strong>Build.</strong> Pick jurisdictions, set the five axes, toggle modules. Pools auto-attach their compatible suite; the US auto-offers the ECR substitute when pooling is blocked.</li>" +
      "<li><strong>Check the rule feed.</strong> Stamps show the worst rulepack status across your selected markets. Blocks must be resolved; flags travel into the results.</li>" +
      "<li><strong>Enter economics.</strong> Defaults are the workbook's illustrative values - every figure is editable.</li>" +
      "<li><strong>Run, review, save.</strong> Each result line shows its working. Save scenarios, compare up to three, export CSV/JSON, print the report.</li>" +
      "</ol></div>" +
      '<div class="card"><h3 class="card-title">Formulas implemented (verbatim from the workbook)</h3><div class="table-wrap"><table>' +
      "<thead><tr><th>Calculation</th><th>Formula</th><th>Source</th></tr></thead><tbody>" +
      formulas.map(function (f) { return "<tr><td>" + esc(f[0]) + '</td><td><span class="formula">' + esc(f[1]) + "</span></td><td>" + esc(f[2]) + "</td></tr>"; }).join("") +
      "</tbody></table></div></div>" +
      '<div class="card"><h3 class="card-title">Country rulepack (verbatim)</h3><div class="table-wrap"><table>' +
      "<thead><tr><th>Jurisdiction</th><th>Physical sweep</th><th>Single-ccy NP</th><th>Multi-ccy NP</th><th>Cross-border pool</th><th>Virtual accounts</th><th>Note</th></tr></thead><tbody>" +
      RULES.jurisdictions.map(function (j) {
        return "<tr><td><strong>" + esc(j.name) + "</strong></td><td>" + j.pack.physicalSweep + "</td><td>" + j.pack.singleNP + "</td><td>" + j.pack.mcnp + "</td><td>" + j.pack.crossBorderPool + "</td><td>" + j.pack.virtualAccounts + "</td><td>" + esc(j.note) + "</td></tr>";
      }).join("") + "</tbody></table></div>" +
      '<p class="muted" style="font-size:0.8rem;margin-top:8px">Engine mapping note: cross-border concentration is validated against the "Cross-border pool" rulepack column; ZBA/target/threshold/collar/auto-reverse, the physical pool and the cross-currency sweep are validated against "Physical sweep"; VAM/IHB/POBO-COBO against "Virtual accounts".</p></div>' +
      '<div class="card"><h3 class="card-title">Fee catalogue reference (five tiers)</h3><div class="table-wrap"><table>' +
      "<thead><tr><th>Tier</th><th>Fee line</th><th>Basis</th><th>Indicative range</th><th>Public-tariff proxy</th></tr></thead><tbody>" +
      RULES.feeCatalogue.map(function (f) { return "<tr>" + f.map(function (c) { return "<td>" + esc(c) + "</td>"; }).join("") + "</tr>"; }).join("") +
      "</tbody></table></div></div>" +
      '<div class="card"><h3 class="card-title">Assumptions & limitations</h3>' +
      '<div class="note-box note-warn">The heuristic score suggestion is an app convenience, not a blueprint rule - using it records an assumption.</div>' +
      '<div class="note-box note-warn">Convertible-currency gates for cross-currency sweeps are not in the rulepack table - flagged whenever the module is enabled.</div>' +
      '<div class="note-box note-warn">Netting and premium-digital modules have no universal public tariff - the engine flags Assumption Required instead of pricing them.</div>' +
      '<div class="note-box note-warn">The China entrustment commission is a public-tariff proxy (SC China, 0.3%/360), reported separately in CNY.</div>' +
      '<div class="note-box note-info">Date-based validations are not applicable: the source material defines no date-driven rules (all economics are per-annum or per-period).</div>' +
      '<div class="note-box note-info">Pricing is relationship-negotiated in practice; the engine supports per-field overrides for exactly that reason.</div>' +
      '<div class="note-box note-danger">' + esc(RULES.meta.disclaimer) + "</div></div>" +
      '<div class="card"><h3 class="card-title">Glossary</h3><div class="table-wrap"><table><tbody>' +
      RULES.glossary.map(function (g) { return "<tr><td style=\"width:34%\"><strong>" + esc(g[0]) + "</strong></td><td>" + esc(g[1]) + "</td></tr>"; }).join("") +
      "</tbody></table></div></div>";
  }

  /* =====================================================================
     10. SCENARIO SAVE / RESET / CLEAR
     ===================================================================== */
  function openSaveModal() {
    if (!state.calculationResults) {
      // Run first so a scenario always carries results; abort if validation fails.
      if (!runEngine()) return;
    }
    $("#saveModal").hidden = false;
    $("#modalBackdrop").hidden = false;
    $("#scenarioNameInput").value = "";
    $("#err-scenarioName").hidden = true;
    $("#scenarioNameInput").focus();
  }
  function closeSaveModal() {
    $("#saveModal").hidden = true;
    $("#modalBackdrop").hidden = true;
  }
  function confirmSave() {
    const name = $("#scenarioNameInput").value.trim();
    const err = $("#err-scenarioName");
    if (!name) {
      err.textContent = "Give the scenario a name so you can find it later.";
      err.hidden = false;
      $("#scenarioNameInput").setAttribute("aria-invalid", "true");
      return;
    }
    state.scenarios.unshift({
      id: "sc_" + Date.now(),
      name: name,
      savedAt: new Date().toISOString(),
      inputs: JSON.parse(JSON.stringify(state.userInputs)),
      results: state.calculationResults,
    });
    audit('Saved scenario "' + name + '"');
    persist();
    closeSaveModal();
    toast('Scenario "' + name + '" saved.');
  }

  function resetInputs() {
    if (!window.confirm("Reset all inputs to the workbook defaults? Saved scenarios are kept.")) return;
    state.userInputs = defaultInputs();
    state.calculationResults = null;
    audit("Inputs reset to defaults");
    persist();
    renderBuildStatic();
    renderRunbarMeters();
    toast("Inputs reset to defaults.");
  }

  function clearAllData() {
    if (!window.confirm("Clear ALL local data - inputs, scenarios and activity history? This cannot be undone.")) return;
    try { localStorage.removeItem(LS_KEY); } catch (e) { /* ignore */ }
    state.userInputs = defaultInputs();
    state.scenarios = [];
    state.compareIds = [];
    state.auditTrail = [];
    state.calculationResults = null;
    renderBuildStatic();
    renderRunbarMeters();
    renderScenarios();
    toast("All local data cleared.");
  }

  /* =====================================================================
     11. THEME & GLOBAL EVENTS
     ===================================================================== */
  function applyTheme() {
    document.documentElement.dataset.theme = state.theme;
    const dark = state.theme === "dark";
    $("#themeLabel").textContent = dark ? "Light mode" : "Dark mode";
    $("#themeToggle").setAttribute("aria-pressed", String(dark));
  }
  function toggleTheme() {
    state.theme = state.theme === "dark" ? "light" : "dark";
    applyTheme();
    persist();
  }

  function bindGlobal() {
    // Navigation
    $("#sideNav").addEventListener("click", function (ev) {
      const b = ev.target.closest("[data-route]");
      if (b) go(b.dataset.route);
    });
    $$(".bottombar .bb-item").forEach(function (b) {
      b.addEventListener("click", function () {
        if (b.id === "moreBtn") { openSheet(); return; }
        go(b.dataset.route);
      });
    });
    // "go to" buttons anywhere
    document.addEventListener("click", function (ev) {
      const b = ev.target.closest("[data-goto]");
      if (b) go(b.dataset.goto);
    });
    // Mobile more-sheet
    function openSheet() { $("#moreSheet").hidden = false; $("#moreSheetBackdrop").hidden = false; }
    function closeSheet() { $("#moreSheet").hidden = true; $("#moreSheetBackdrop").hidden = true; }
    $("#moreSheetBackdrop").addEventListener("click", closeSheet);
    $("#moreCancel").addEventListener("click", closeSheet);
    $$("#moreSheet [data-route]").forEach(function (b) {
      b.addEventListener("click", function () { closeSheet(); go(b.dataset.route); });
    });
    // Theme
    $("#themeToggle").addEventListener("click", toggleTheme);
    $("#themeToggleM").addEventListener("click", toggleTheme);
    // Build actions (delegated so every Run / Save / Reset button works — header + sticky bar)
    document.addEventListener("click", function (ev) {
      const b = ev.target.closest("[data-action]");
      if (!b) return;
      if (b.dataset.action === "run") runEngine();
      else if (b.dataset.action === "reset") resetInputs();
      else if (b.dataset.action === "save") openSaveModal();
    });
    // Save modal
    $("#saveCancel").addEventListener("click", closeSaveModal);
    $("#saveConfirm").addEventListener("click", confirmSave);
    $("#modalBackdrop").addEventListener("click", closeSaveModal);
    $("#scenarioNameInput").addEventListener("keydown", function (ev) { if (ev.key === "Enter") confirmSave(); });
    // Scenarios
    $("#clearDataBtn").addEventListener("click", clearAllData);
    // Reports
    $("#copySummaryBtn").addEventListener("click", copySummary);
    $("#exportCsvBtn").addEventListener("click", exportCSV);
    $("#exportJsonBtn").addEventListener("click", exportJSON);
    $("#printBtn").addEventListener("click", function () {
      if (!state.calculationResults) { toast("Run the engine first - there is nothing to print yet.", "err"); return; }
      window.print();
    });
    // Escape closes overlays
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") {
        closeSaveModal();
        closeSheet();
      }
    });
  }

  /* =====================================================================
     12. INIT
     ===================================================================== */
  function init() {
    restore();
    applyTheme();
    renderBuildStatic();
    renderRunbarMeters();
    bindGlobal();
    go("overview");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
