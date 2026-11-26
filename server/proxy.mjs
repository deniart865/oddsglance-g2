// OddsGlance proxy backend — zero-dependency Node HTTP server.
//
// Why it exists (per Even Hub guidance): the app never calls third-party
// APIs with keys from the bundle. Gamma is public/keyless, but routing
// through this backend still buys: CORS control, a 30s cache (glasses
// polling stays cheap), and a trimmed payload sized for a 576x288 UI.
//
//   GET /api/markets      -> { markets: [ {id, question, outcomes:[a,b],
//                              prices:[p0,p1], volume24hr, endDate} ] }
//   GET /api/market/:id   -> { market: {...} } or 404
//   GET /health           -> { ok: true }
//
// Run:  node server/proxy.mjs        (PORT env, default 8787)
// Deploy anywhere Node runs; set VITE_API_BASE to its origin at build
// time and add that origin to the app.json network whitelist.

import { createServer } from 'node:http'

const PORT = Number(process.env.PORT ?? 8787)
const GAMMA = 'https://gamma-api.polymarket.com'
const CACHE_MS = 30_000

let cache = { at: 0, body: null }

function parseJsonArray(raw) {
  if (Array.isArray(raw)) return raw.map(String)
  if (typeof raw === 'string') {
    try {
      const v = JSON.parse(raw)
      return Array.isArray(v) ? v.map(String) : []
    } catch {
      return []
    }
  }
  return []
}

function normalize(raw) {
  if (!raw || typeof raw !== 'object') return null
  const outcomes = parseJsonArray(raw.outcomes)
  const prices = parseJsonArray(raw.outcomePrices).map(Number)
  if (outcomes.length !== 2 || prices.length !== 2) return null
  if (raw.closed === true || raw.active === false) return null
  if (!prices.every(p => Number.isFinite(p) && p > 0.005 && p < 0.995)) return null
  return {
    id: String(raw.id),
    question: String(raw.question ?? ''),
    outcomes: [outcomes[0], outcomes[1]],
    prices: [prices[0], prices[1]],
    volume24hr: Number(raw.volume24hr ?? raw.volumeNum ?? 0),
    endDate: String(raw.endDate ?? ''),
  }
}

async function gamma(path) {
  const res = await fetch(`${GAMMA}${path}`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) throw new Error(`gamma HTTP ${res.status}`)
  return res.json()
}

async function topMarkets() {
  if (cache.body && Date.now() - cache.at < CACHE_MS) return cache.body
  const raw = await gamma(
    '/markets?active=true&closed=false&order=volume24hr&ascending=false&limit=40',
  )
  const markets = (Array.isArray(raw) ? raw : []).map(normalize).filter(Boolean).slice(0, 12)
  cache = { at: Date.now(), body: { markets } }
  return cache.body
}

function send(res, status, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(status, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, OPTIONS',
    'cache-control': 'public, max-age=15',
  })
  res.end(body)
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (req.method === 'OPTIONS') return send(res, 204, {})
    if (url.pathname === '/health') return send(res, 200, { ok: true })
    if (url.pathname === '/api/markets') return send(res, 200, await topMarkets())
    const m = url.pathname.match(/^\/api\/market\/(.+)$/)
    if (m) {
      const raw = await gamma(`/markets/${encodeURIComponent(m[1])}`)
      const market = normalize(raw)
      return market ? send(res, 200, { market }) : send(res, 404, { error: 'not found' })
    }
    return send(res, 404, { error: 'unknown route' })
  } catch (err) {
    return send(res, 502, { error: String(err?.message ?? err) })
  }
})

server.listen(PORT, () => {
  console.log(`oddsglance proxy listening on :${PORT}`)
})
