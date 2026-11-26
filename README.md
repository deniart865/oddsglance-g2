# OddsGlance — Polymarket paper trading at a glance for Even G2

**Heads Up Hackathon (Even Realities × TVM Ventures × Daos Hub) · Track 02 — Crypto & DeFi**

OddsGlance puts live Polymarket odds on your glasses and lets you act on
them in seconds: scroll the top markets by 24h volume, tap one, pick a
side, pick a paper stake, confirm with one tap. Your virtual $100
bankroll and open positions live on the glasses too, with live PnL
recomputed from current odds. **Paper only — no wallet, no real funds,
nothing at risk.**

## Why glasses?

Prediction-market odds are glanceable information: one number that
matters, changing through the day. Checking them normally means pulling
out a phone, opening an app, and scrolling. OddsGlance is built for the
G2's strengths — a 576×288 monochrome display and ring/temple input:

- **Read:** top live markets with implied probabilities, one screen.
- **Write:** a complete paper position in four taps (market → side →
  stake → confirm), then close it from the portfolio screen at the live
  price.
- **Safe by design:** virtual bankroll only. No keys, no custody, no
  financial advice — a practice ground for reading markets.

## How it works

```
Even G2 (Even Hub SDK containers)
        │  bridge events (list select / tap / double-tap exit)
        ▼
WebView app (Vite + TypeScript)  ──fetch──►  Proxy backend (Node, zero-dep)
        │                                        │ 30s cache, trimmed JSON
        └──── fallback: Gamma direct ────────────┴──► gamma-api.polymarket.com
```

- **Data:** Polymarket Gamma API (public, no key). Binary markets only,
  ranked by 24h volume, dead markets (price ≈ 0 or 1) filtered out.
- **Backend:** `server/proxy.mjs` — a zero-dependency Node HTTP server
  that caches and trims Gamma responses. The app tries the proxy first
  and falls back to Gamma directly (Gamma serves CORS `*`, and
  `gamma-api.polymarket.com` is in the `app.json` network whitelist).
  No API keys anywhere.
- **Paper engine:** stake → shares at the live implied price
  (`shares = stake / price`); portfolio value and PnL recomputed from
  fresh odds on every visit; closing credits the live value back to the
  bankroll. State persists via the Even App bridge local storage.
- **UX:** OS list container with native ring scrolling and selection
  border; header shows bankroll + context; double-tap exits from any
  screen; odds auto-refresh every 60s and on foreground return.

## Run it

```bash
npm install

# 1) proxy backend (terminal A)
npm run server            # http://localhost:8787

# 2) app dev server (terminal B) — /api is proxied to :8787 in dev
npm run dev               # http://localhost:5173

# 3a) simulator
npm run simulate

# 3b) real glasses: QR sideload with the Even Hub companion app
npx evenhub qr --url http://<your-lan-ip>:5173
```

Production build + Even Hub package:

```bash
npm run build             # dist/
npm run pack              # build + .ehpk
```

Deploying the proxy: run `server/proxy.mjs` on any Node host, build the
app with `VITE_API_BASE=https://your-proxy-origin`, and add that origin
to the `network` whitelist in `app.json`.

## Project layout

| Path | Purpose |
| --- | --- |
| `src/main.ts` | UI state machine (markets → detail → stake → confirm → portfolio), SDK containers + event routing |
| `src/api.ts` | Gamma data layer: proxy-first fetch, direct fallback, normalization |
| `src/store.ts` | Paper bankroll/positions/PnL + bridge-storage persistence |
| `server/proxy.mjs` | Zero-dependency proxy/cache backend |
| `app.json` | Even Hub manifest (network permission + Gamma whitelist) |

## Notes

- Built during the hackathon window on the official
  `even-realities/evenhub-templates` minimal template; all app logic,
  the proxy backend, and this README are new work for the event.
- Money safety: paper trading only — no real-money trading, no wallet
  connection, no holding of funds, no financial advice.
- Odds shown are Polymarket's implied probabilities from the public
  Gamma API; they are market prices, not predictions by this app.
