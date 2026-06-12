# Liquidity Engine — Web Application

A premium, mobile-first simulator for corporate liquidity management, built strictly from the
**Corporate Liquidity Management Master Blueprint** (Word) and the **Liquidity Engine Workbook** (Excel).

Configure a structure across the five design axes, let the country rulepacks validate it, auto-attach the
compatible module suite, and price both sides of the relationship — client benefit and bank revenue — with
every formula traceable to its source.

---

## Deploy to Netlify (drag & drop)

1. Go to <https://app.netlify.com/drop>.
2. Drag **this entire folder** (the one containing `index.html`) onto the page.
3. Netlify publishes it instantly — no build step, no environment variables, no backend.

**Which folder?** The folder that directly contains `index.html`, `styles.css`, `app.js`,
`netlify.toml` and `assets/`. Do not drag a parent folder that wraps it.

## Run locally

Just open `index.html` in any modern browser (double-click it). Everything is plain
HTML/CSS/JS — no server, no `npm install`, no build.

## Verify the deployment worked

- The Overview page loads with the hero and "Launch simulator" button.
- Build → toggle **Multi-currency notional pool (MCNP)**: the interest method, MMF sweep and VAM
  modules attach automatically with an `auto` chip.
- Add **United States** to jurisdictions with MCNP enabled: a red **Blocked** note appears and the
  ECR substitute attaches.
- Tick the pre-condition checkboxes, press **Run engine**: Results shows line-by-line tables with
  "show working" traces.
- Save a scenario, refresh the page: it persists (localStorage).
- Reports → Export CSV / JSON download; Print opens the print dialog; Copy summary fills the clipboard.

---

## File structure

```
/index.html      App shell: navigation, all seven views, modal, sheet, toasts
/styles.css      Design system: tokens, light/dark, layout, components, print styles
/app.js          RULES config + state + validation + eligibility + calculation + rendering + exports
/assets/favicon.svg
/netlify.toml    Publish dir, SPA fallback, security & cache headers
/README.md
```

## Rule traceability (requirement → code)

| Source | Where it lives in code |
|---|---|
| Five design axes (Blueprint §2.2) | `RULES.axes` |
| Country rulepack, 9 jurisdictions (Workbook · Country Rulepack, verbatim) | `RULES.jurisdictions` |
| 20-block product catalogue + gates (Workbook · Product Catalogue) | `RULES.modules` |
| Auto-assembly: pool ⇒ interest method + MMF + VAM; US ⇒ ECR substitute (Blueprint §9.3) | `setModule()` |
| Eligibility statuses → blocks / flags (Blueprint §9.2) | `eligibility()` |
| Revenue & benefit formulas (Workbook · Revenue Calculator) | `computeAll()` — each line carries formula, inputs, explanation, source |
| ECR Block F, Intraday Block E, Break-even Block C (Workbook · Numerical Models) | `computeAll()` special blocks |
| China entrustment commission 0.3%/360 (SC China proxy, BC-3) | `computeAll()` `chinaIC` — reported separately in CNY |
| Quadrant classification (Blueprint §2.5) | `classifyQuadrant()` |
| Monetisation model classifier (Blueprint §8.6) | `classifyModel()` |
| Scoring weights 35/20/20/25 (Workbook · Engine Scoring) | `RULES.scoring`, composite in `computeAll()` |
| Fee catalogue & glossary (display reference) | `RULES.feeCatalogue`, `RULES.glossary` (Methodology view) |

Default input values are the workbook's illustrative Revenue Calculator figures
(e.g. $50m balance, 4.00% client rate, 4.50% FTP → NII $250,000).

## Data & privacy

All state (inputs, scenarios, activity log, theme) lives in `localStorage` under the key
`liquidityEngine.v1`. Nothing is transmitted anywhere. "Clear all local data" on the Scenarios
page wipes it.

## Testing checklist

**Functional** — run engine with defaults (revenue $295,750 core lines; with MCNP+MMF+VAM+FX modules
enabled and defaults it reconciles to the workbook's $376,485 / $467,000); save / load / duplicate /
delete scenarios; compare 2–3; CSV, JSON, copy, print.

**Validation** — empty jurisdiction set blocks run; negative numbers rejected; percentages capped at 100;
whole-number fields reject decimals; NP without cross-guarantees blocks; MBCC without consent blocks;
US + NP shows a Blocked note with the ECR substitute; FTP < client rate raises a warning (not a block).

**Mobile** — bottom tab bar navigates; "More" sheet opens Overview / Reports / Methodology; cards stack;
tables scroll horizontally; run bar stays above the tab bar.

**Edge cases** — zero balances produce $0 lines, no errors; clearing a field shows "Enter a number";
break-even shows 0 days when carry is 0 (guarded division); localStorage unavailable → app still runs
in-memory.

**Netlify** — drop the folder; open the URL; check the console is clean; hard-refresh; test a deep
link (SPA fallback returns the app).

## Known limitations & open questions

- **Pricing is relationship-negotiated** in the real market; public figures are proxies. Every field is
  editable for exactly that reason, and the disclaimer travels into every export.
- **Heuristic score suggestion** is an app convenience, clearly labelled an assumption — the blueprint
  defines the weights and that scores are user-assessed, not how to derive them.
- **Convertible-currency gates** for cross-currency sweeps are not in the rulepack table; the engine
  flags this as an assumption whenever the module is enabled.
- **Netting / premium-digital pricing** has no universal public tariff — flagged "Assumption Required"
  rather than priced.
- **Date-based validations** are not applicable: the source material defines no date-driven rules
  (all economics are per-annum or per-period).
- The rulepack covers the **9 jurisdictions** in the workbook; additional markets need new rule packs
  (the config layer is built for that).

---

*All monetary figures are illustrative examples or indicative ranges / public-tariff proxies for
modelling only — not quotes from any institution.*
