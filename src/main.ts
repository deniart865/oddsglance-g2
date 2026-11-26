// OddsGlance — Polymarket paper trading at a glance for Even G2.
//
// Read: live top markets with implied odds, one screen, no phone needed.
// Write: tap a market -> pick a side -> pick a paper stake -> one-tap
// confirm. Virtual $100 bankroll, zero real funds (paper only).
//
// Layout (576x288): header text container + OS list container. The list
// handles ring/temple scrolling natively; a tap reports the selected
// index. Double-tap anywhere exits (root-level check, before routing).

import {
  waitForEvenAppBridge,
  TextContainerProperty,
  ListContainerProperty,
  ListItemContainerProperty,
  CreateStartUpPageContainer,
  RebuildPageContainer,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
import { fetchTopMarkets, fetchMarket, type Market } from './api'
import {
  PaperStore,
  STAKE_PRESETS,
  fmtMoney,
  fmtSigned,
  fmtPct,
  fmtVolume,
  trunc,
} from './store'

const W = 576
const H = 288
const HEADER_H = 88

type Screen =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'markets' }
  | { kind: 'detail'; market: Market }
  | { kind: 'stake'; market: Market; side: 0 | 1 }
  | { kind: 'confirm'; market: Market; side: 0 | 1; stake: number }
  | { kind: 'placed'; text: string }
  | { kind: 'portfolio' }
  | { kind: 'close'; index: number }

const bridge = await waitForEvenAppBridge()
const store = new PaperStore()
await store.init(bridge)

let screen: Screen = { kind: 'loading' }
let markets: Market[] = []
let livePrices = new Map<string, [number, number]>() // marketId -> prices
let started = false

// ---------- rendering ----------

function headerText(content: string): TextContainerProperty {
  return new TextContainerProperty({
    xPosition: 0,
    yPosition: 0,
    width: W,
    height: HEADER_H,
    borderWidth: 0,
    borderColor: 5,
    paddingLength: 4,
    containerID: 1,
    containerName: 'header',
    content: trunc(content, 800),
    isEventCapture: 0,
  })
}

function listBox(items: string[]): ListContainerProperty {
  return new ListContainerProperty({
    xPosition: 0,
    yPosition: HEADER_H,
    width: W,
    height: H - HEADER_H,
    borderWidth: 0,
    borderColor: 5,
    borderRadius: 0,
    paddingLength: 4,
    containerID: 2,
    containerName: 'menu',
    itemContainer: new ListItemContainerProperty({
      itemCount: items.length,
      itemWidth: W - 8,
      isItemSelectBorderEn: 1,
      itemName: items.map(s => trunc(s, 52)),
    }),
    isEventCapture: 1,
  })
}

function fullText(content: string): TextContainerProperty {
  return new TextContainerProperty({
    xPosition: 0,
    yPosition: 0,
    width: W,
    height: H,
    borderWidth: 0,
    borderColor: 5,
    paddingLength: 4,
    containerID: 1,
    containerName: 'main',
    content: trunc(content, 800),
    isEventCapture: 1,
  })
}

async function show(next: Screen): Promise<void> {
  screen = next
  const view = render(next)
  if (!started) {
    started = true
    await bridge.createStartUpPageContainer(
      new CreateStartUpPageContainer({
        containerTotalNum: view.total,
        textObject: view.texts,
        listObject: view.lists,
      }),
    )
  } else {
    await bridge.rebuildPageContainer(
      new RebuildPageContainer({
        containerTotalNum: view.total,
        textObject: view.texts,
        listObject: view.lists,
      }),
    )
  }
}

interface View {
  total: number
  texts: TextContainerProperty[]
  lists: ListContainerProperty[]
}

function render(s: Screen): View {
  switch (s.kind) {
    case 'loading':
      return { total: 1, texts: [fullText('OddsGlance\n\nLoading live markets…')], lists: [] }
    case 'error':
      return {
        total: 1,
        texts: [fullText(`OddsGlance\n\n${s.message}\n\nTap to retry · double-tap to exit.`)],
        lists: [],
      }
    case 'markets': {
      const items = markets.map(m => `${fmtPct(m.prices[0])}  ${m.question}`)
      const n = store.state.positions.length
      items.push(`Portfolio (${n}) · bankroll ${fmtMoney(store.state.bankroll)}`)
      items.push('Refresh')
      return {
        total: 2,
        texts: [
          headerText(
            `OddsGlance · Top markets (24h vol)\nBankroll ${fmtMoney(store.state.bankroll)} · scroll + tap`,
          ),
        ],
        lists: [listBox(items)],
      }
    }
    case 'detail': {
      const m = s.market
      return {
        total: 2,
        texts: [
          headerText(
            `${trunc(m.question, 96)}\n${m.outcomes[0]} ${fmtPct(m.prices[0])} · ${m.outcomes[1]} ${fmtPct(m.prices[1])} · vol ${fmtVolume(m.volume24hr)}`,
          ),
        ],
        lists: [
          listBox([`Bet ${m.outcomes[0]}`, `Bet ${m.outcomes[1]}`, 'Back']),
        ],
      }
    }
    case 'stake': {
      const m = s.market
      const affordable = STAKE_PRESETS.filter(v => v <= store.state.bankroll)
      const items = affordable.map(v => `${fmtMoney(v)} paper`)
      items.push('Back')
      return {
        total: 2,
        texts: [
          headerText(
            `Bet ${m.outcomes[s.side]} @ ${fmtPct(m.prices[s.side])}\nBankroll ${fmtMoney(store.state.bankroll)} · pick a stake`,
          ),
        ],
        lists: [listBox(items)],
      }
    }
    case 'confirm': {
      const m = s.market
      const price = m.prices[s.side]
      const payout = s.stake / price
      return {
        total: 2,
        texts: [
          headerText(
            `Paper bet: ${fmtMoney(s.stake)} on ${m.outcomes[s.side]} @ ${fmtPct(price)}\nPays ${fmtMoney(payout)} if ${m.outcomes[s.side]} wins`,
          ),
        ],
        lists: [listBox(['Confirm paper bet', 'Cancel'])],
      }
    }
    case 'placed':
      return {
        total: 2,
        texts: [headerText(s.text)],
        lists: [listBox(['Portfolio', 'Markets'])],
      }
    case 'portfolio': {
      const { positions, bankroll } = store.state
      let totalPnl = 0
      const items = positions.map(p => {
        const live = livePrices.get(p.marketId)?.[p.side] ?? p.entryPrice
        const pnl = store.pnlAt(p, live)
        totalPnl += pnl
        return `${p.sideName} ${fmtMoney(p.stake)} · ${fmtSigned(pnl)} · ${trunc(p.question, 24)}`
      })
      items.push('Markets', 'Refresh prices', 'Reset paper bankroll')
      return {
        total: 2,
        texts: [
          headerText(
            `Portfolio · bankroll ${fmtMoney(bankroll)}\nOpen PnL ${fmtSigned(totalPnl)} · tap a position to close`,
          ),
        ],
        lists: [listBox(items)],
      }
    }
    case 'close': {
      const p = store.state.positions[s.index]
      if (!p) return render({ kind: 'portfolio' })
      const live = livePrices.get(p.marketId)?.[p.side] ?? p.entryPrice
      const value = store.valueAt(p, live)
      const pnl = store.pnlAt(p, live)
      return {
        total: 2,
        texts: [
          headerText(
            `Close ${p.sideName} ${fmtMoney(p.stake)} @ ${fmtPct(p.entryPrice)}?\nWorth ${fmtMoney(value)} now (PnL ${fmtSigned(pnl)})`,
          ),
        ],
        lists: [listBox(['Close now', 'Keep position'])],
      }
    }
  }
}

// ---------- data ----------

async function loadMarkets(): Promise<void> {
  await show({ kind: 'loading' })
  try {
    markets = await fetchTopMarkets(10)
    for (const m of markets) livePrices.set(m.id, m.prices)
    await show({ kind: 'markets' })
  } catch {
    await show({
      kind: 'error',
      message: "Couldn't load live markets. Check the phone connection.",
    })
  }
}

async function refreshPortfolioPrices(): Promise<void> {
  const ids = [...new Set(store.state.positions.map(p => p.marketId))]
  await Promise.all(
    ids.map(async id => {
      const m = await fetchMarket(id)
      if (m) livePrices.set(id, m.prices)
    }),
  )
}

async function openPortfolio(): Promise<void> {
  await show({ kind: 'loading' })
  await refreshPortfolioPrices()
  await show({ kind: 'portfolio' })
}

// ---------- actions ----------

async function onListSelect(index: number): Promise<void> {
  const s = screen
  switch (s.kind) {
    case 'markets': {
      if (index < markets.length) {
        await show({ kind: 'detail', market: markets[index] })
      } else if (index === markets.length) {
        await openPortfolio()
      } else {
        await loadMarkets()
      }
      return
    }
    case 'detail': {
      if (index === 0 || index === 1) {
        await show({ kind: 'stake', market: s.market, side: index as 0 | 1 })
      } else {
        await show({ kind: 'markets' })
      }
      return
    }
    case 'stake': {
      const affordable = STAKE_PRESETS.filter(v => v <= store.state.bankroll)
      if (index < affordable.length) {
        await show({ kind: 'confirm', market: s.market, side: s.side, stake: affordable[index] })
      } else {
        await show({ kind: 'detail', market: s.market })
      }
      return
    }
    case 'confirm': {
      if (index === 0) {
        const pos = store.placeBet(s.market, s.side, s.stake)
        if (pos) {
          await show({
            kind: 'placed',
            text: `Bet placed!\n${fmtMoney(pos.stake)} on ${pos.sideName} @ ${fmtPct(pos.entryPrice)} · ${pos.shares.toFixed(2)} shares`,
          })
        } else {
          await show({ kind: 'error', message: 'Bet rejected (stake above bankroll).' })
        }
      } else {
        await show({ kind: 'detail', market: s.market })
      }
      return
    }
    case 'placed': {
      if (index === 0) await openPortfolio()
      else await show({ kind: 'markets' })
      return
    }
    case 'portfolio': {
      const n = store.state.positions.length
      if (index < n) {
        await show({ kind: 'close', index })
      } else if (index === n) {
        await show({ kind: 'markets' })
      } else if (index === n + 1) {
        await openPortfolio()
      } else {
        store.reset()
        await show({
          kind: 'placed',
          text: `Paper bankroll reset to ${fmtMoney(store.state.bankroll)}.`,
        })
      }
      return
    }
    case 'close': {
      if (index === 0) {
        const p = store.state.positions[s.index]
        const live = (p && livePrices.get(p.marketId)?.[p.side]) ?? p?.entryPrice ?? 0
        const proceeds = store.closePosition(s.index, live)
        await show({
          kind: 'placed',
          text: `Position closed.\nCredited ${fmtMoney(proceeds)} · bankroll ${fmtMoney(store.state.bankroll)}`,
        })
      } else {
        await show({ kind: 'portfolio' })
      }
      return
    }
    default:
      return
  }
}

// ---------- events ----------

// CLICK_EVENT is 0 and protobuf omits zero-value fields, so a tap arrives
// with `eventType === undefined`. Resolve the default INSIDE the envelope
// check (see template notes) so scroll/exit frames never fire the tap path.
function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!envelope) return null
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}

const unsubscribe = bridge.onEvenHubEvent(event => {
  const sysType = eventTypeOf(event.sysEvent)
  const textType = eventTypeOf(event.textEvent)
  const listType = eventTypeOf(event.listEvent)

  // Double-tap exits from any screen, any envelope.
  if (
    sysType === OsEventTypeList.DOUBLE_CLICK_EVENT ||
    textType === OsEventTypeList.DOUBLE_CLICK_EVENT ||
    listType === OsEventTypeList.DOUBLE_CLICK_EVENT
  ) {
    bridge.shutDownPageContainer(1)
    return
  }

  if (sysType === OsEventTypeList.SYSTEM_EXIT_EVENT || sysType === OsEventTypeList.ABNORMAL_EXIT_EVENT) {
    unsubscribe()
    return
  }

  // Coming back to the foreground: refresh live odds quietly.
  if (sysType === OsEventTypeList.FOREGROUND_ENTER_EVENT) {
    if (screen.kind === 'markets') void loadMarkets()
    else if (screen.kind === 'portfolio') void openPortfolio()
    return
  }

  // List selection (the main interaction).
  if (event.listEvent && listType === OsEventTypeList.CLICK_EVENT) {
    const idx = event.listEvent.currentSelectItemIndex ?? 0
    void onListSelect(idx)
    return
  }

  // Tap on a full-text screen (error retry).
  if (textType === OsEventTypeList.CLICK_EVENT && screen.kind === 'error') {
    void loadMarkets()
  }
})

// Gentle auto-refresh while browsing markets.
setInterval(() => {
  if (screen.kind === 'markets') void loadMarkets()
}, 60_000)

await loadMarkets()
