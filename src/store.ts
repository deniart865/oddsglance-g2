// OddsGlance paper-trading store.
//
// Virtual bankroll ($100) + paper positions. NO real money anywhere:
// positions are priced off live Polymarket odds, settled in paper dollars.
// Persisted through the Even App bridge local storage when available.

import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import type { Market } from './api'

export interface Position {
  marketId: string
  question: string
  side: 0 | 1
  sideName: string
  stake: number // paper dollars in
  entryPrice: number // implied probability at entry
  shares: number // stake / entryPrice
  openedAt: number // epoch ms
}

export interface PaperState {
  bankroll: number
  positions: Position[]
}

const STORAGE_KEY = 'oddsglance.v1'
export const STARTING_BANKROLL = 100
export const STAKE_PRESETS = [5, 10, 25]

export class PaperStore {
  state: PaperState = { bankroll: STARTING_BANKROLL, positions: [] }
  private bridge: EvenAppBridge | null = null

  async init(bridge: EvenAppBridge): Promise<void> {
    this.bridge = bridge
    try {
      const raw = await bridge.getLocalStorage(STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (typeof parsed?.bankroll === 'number' && Array.isArray(parsed?.positions)) {
          this.state = parsed as PaperState
        }
      }
    } catch {
      // storage unavailable (e.g. simulator without storage) — run in-memory
    }
  }

  private async persist(): Promise<void> {
    if (!this.bridge) return
    try {
      await this.bridge.setLocalStorage(STORAGE_KEY, JSON.stringify(this.state))
    } catch {
      // in-memory only; state still works for the session
    }
  }

  /** Place a paper bet. Returns the position, or null if unaffordable. */
  placeBet(market: Market, side: 0 | 1, stake: number): Position | null {
    const price = market.prices[side]
    if (!(price > 0 && price < 1) || stake <= 0 || stake > this.state.bankroll) return null
    const pos: Position = {
      marketId: market.id,
      question: market.question,
      side,
      sideName: market.outcomes[side],
      stake,
      entryPrice: price,
      shares: stake / price,
      openedAt: Date.now(),
    }
    this.state.bankroll = round2(this.state.bankroll - stake)
    this.state.positions.push(pos)
    void this.persist()
    return pos
  }

  /** Current paper value of a position at the given live price. */
  valueAt(pos: Position, livePrice: number): number {
    return pos.shares * livePrice
  }

  pnlAt(pos: Position, livePrice: number): number {
    return this.valueAt(pos, livePrice) - pos.stake
  }

  /** Close a position at the live price; returns proceeds credited. */
  closePosition(index: number, livePrice: number): number {
    const pos = this.state.positions[index]
    if (!pos) return 0
    const proceeds = round2(this.valueAt(pos, livePrice))
    this.state.bankroll = round2(this.state.bankroll + proceeds)
    this.state.positions.splice(index, 1)
    void this.persist()
    return proceeds
  }

  reset(): void {
    this.state = { bankroll: STARTING_BANKROLL, positions: [] }
    void this.persist()
  }
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export function fmtMoney(n: number): string {
  const sign = n < 0 ? '-' : ''
  return `${sign}$${Math.abs(n).toFixed(2)}`
}

export function fmtSigned(n: number): string {
  return `${n >= 0 ? '+' : '-'}${fmtMoney(Math.abs(n)).replace('-', '')}`
}

export function fmtPct(p: number): string {
  return `${Math.round(p * 100)}%`
}

export function fmtVolume(v: number): string {
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`
  if (v >= 1_000) return `$${(v / 1_000).toFixed(0)}k`
  return `$${v.toFixed(0)}`
}

export function fmtDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export function trunc(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`
}
