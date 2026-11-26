// OddsGlance data layer: Polymarket Gamma API (public, no key).
//
// Fetch strategy, in order:
//   1. Own proxy backend  GET {API_BASE}/api/markets   (normalized + cached)
//   2. Gamma API direct   GET https://gamma-api.polymarket.com/markets?...
//      (Gamma sends `access-control-allow-origin: *`, and gamma-api is in
//       the app.json network whitelist, so the direct path is a valid
//       fallback when no proxy is deployed.)
// Both paths normalize to the same Market shape.

export interface Market {
  id: string
  question: string
  outcomes: [string, string] // binary markets only
  prices: [number, number] // implied probability 0..1 per outcome
  volume24hr: number
  endDate: string // ISO
}

const GAMMA = 'https://gamma-api.polymarket.com'
const API_BASE: string = (import.meta.env.VITE_API_BASE as string | undefined) ?? ''

function parseJsonArray(raw: unknown): string[] {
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

/** Normalize one raw Gamma market. Returns null for non-binary / dead markets. */
export function normalizeMarket(raw: any): Market | null {
  if (!raw || typeof raw !== 'object') return null
  // Already-normalized shape (from our proxy backend).
  if (Array.isArray(raw.outcomes) && Array.isArray(raw.prices)) {
    const prices = raw.prices.map(Number)
    if (raw.outcomes.length !== 2 || prices.length !== 2) return null
    if (!prices.every((p: number) => Number.isFinite(p) && p > 0.005 && p < 0.995)) return null
    return {
      id: String(raw.id),
      question: String(raw.question ?? ''),
      outcomes: [String(raw.outcomes[0]), String(raw.outcomes[1])],
      prices: [prices[0], prices[1]],
      volume24hr: Number(raw.volume24hr ?? 0),
      endDate: String(raw.endDate ?? ''),
    }
  }
  // Raw Gamma shape.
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

async function fetchJson(url: string, timeoutMs = 8000): Promise<any> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: ctrl.signal })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

/** Top live binary markets by 24h volume. */
export async function fetchTopMarkets(limit = 10): Promise<Market[]> {
  // 1) Own proxy backend.
  try {
    const data = await fetchJson(`${API_BASE}/api/markets`)
    const list = (Array.isArray(data) ? data : data?.markets ?? [])
      .map(normalizeMarket)
      .filter((m: Market | null): m is Market => m !== null)
    if (list.length > 0) return list.slice(0, limit)
    throw new Error('proxy returned no markets')
  } catch {
    // fall through to direct Gamma
  }
  // 2) Gamma direct.
  const raw = await fetchJson(
    `${GAMMA}/markets?active=true&closed=false&order=volume24hr&ascending=false&limit=40`,
  )
  const list = (Array.isArray(raw) ? raw : [])
    .map(normalizeMarket)
    .filter((m: Market | null): m is Market => m !== null)
  if (list.length === 0) throw new Error('no live binary markets')
  return list.slice(0, limit)
}

/** One market by id (for portfolio price refresh). Null if gone/unusable. */
export async function fetchMarket(id: string): Promise<Market | null> {
  try {
    const data = await fetchJson(`${API_BASE}/api/market/${encodeURIComponent(id)}`)
    const m = normalizeMarket(data?.market ?? data)
    if (m) return m
    throw new Error('proxy miss')
  } catch {
    // fall through
  }
  try {
    const raw = await fetchJson(`${GAMMA}/markets/${encodeURIComponent(id)}`)
    return normalizeMarket(raw)
  } catch {
    return null
  }
}
