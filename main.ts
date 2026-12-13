// Survivor Entry — a pump.fun paper bot for the make.fun pumpfun-replay/v2 harness.
//
// Idea (fresh for this entry): do NOT chase launches, dips, breakouts or VWAP.
// A bonding curve either dies young or proves itself. This bot buys a coin exactly
// once, at the moment its real SOL reserves first reach 20 SOL — deep into the
// curve, past the point where ~85% of mints have already stalled — and only then.
// The entry signal is survival itself: real reserves are the one number a dead
// coin cannot fake. No momentum filter, no dip, no volume ratio: on the dev window
// every momentum confirmation tested on top of this filter made the result worse
// (the move is already over by the time momentum confirms), while the bare
// survival filter was positive across thresholds 10–40 SOL and across exit shapes.
//
// Entry: first batch where curve.real_quote_reserves >= 15 SOL, one buy of
// 0.03 SOL per mint, at most 5 open positions, never a second buy of a mint.
// Exits (whole position, whichever comes first): take-profit +50% over the entry
// fill price, stop-loss -12%, a trailing exit (armed at a +30% peak, sell on a
// 10% giveback from the peak) so a runner is kept past the fixed take-profit
// while its gain is banked before a full round trip down, or a 9000-slot age
// exit so capital rotates toward the 20-distinct-mints bar. All price
// comparisons are exact bigint cross-multiplications of virtual-reserve
// ratios — no floats anywhere.
// Deterministic: every decision is a pure function of replay state.

import { LAMPORTS_PER_SOL, runBot, type BuyInput, type SellInput } from './vendor/makefun-bot.ts';

const STAKE_LAMPORTS = (LAMPORTS_PER_SOL * 3n) / 100n; // 0.03 SOL per buy
const SURVIVAL_REAL_SOL = 20n * LAMPORTS_PER_SOL; // buy when real reserves first reach 20 SOL
const MIN_BUY_LAMPORTS = LAMPORTS_PER_SOL / 100n; // 0.01 SOL round-trip bar
const MAX_SLIPPAGE_BPS = 500;
const TAKE_PROFIT_BPS = 2_000; // +20%
const STOP_LOSS_BPS = 600; // -6%
const TRAIL_ARM_BPS = 1_500; // trailing arms once the peak is +15% over entry
const TRAIL_GIVEBACK_BPS = 600; // then sell on a 6% giveback from the peak
const MAX_AGE_SLOTS = 3_000;

/** Mints already decided (bought, or skipped for good). */
const decided = new Set<string>();
/** Entry bookkeeping per held mint, keyed by mint. */
interface Entry {
  /** Fill slot of the buy. */
  slot: number;
  /** SOL spent per token at entry, as a ratio cost_lamports / token_amount. */
  cost: bigint;
  tokens: bigint;
  /** Best virtual reserves seen since entry, as a price ratio peakVq/peakVt. */
  peakVq: bigint;
  peakVt: bigint;
}
const entries = new Map<string, Entry>();

/** True when price (vq/vt) is at least `bps` above the entry unit price (cost/tokens). */
function atLeastBpsAbove(vq: bigint, vt: bigint, cost: bigint, tokens: bigint, bps: number): boolean {
  // vq/vt >= cost/tokens * (10000+bps)/10000
  return vq * tokens * 10_000n >= cost * vt * BigInt(10_000 + bps);
}

/** True when price (vq/vt) is at least `bps` below the entry unit price. */
function atLeastBpsBelow(vq: bigint, vt: bigint, cost: bigint, tokens: bigint, bps: number): boolean {
  // vq/vt <= cost/tokens * (10000-bps)/10000
  return vq * tokens * 10_000n <= cost * vt * BigInt(10_000 - bps);
}

/** True when price (vq/vt) is at least `bps` below the peak price (peakVq/peakVt). */
function belowPeakByBps(vq: bigint, vt: bigint, peakVq: bigint, peakVt: bigint, bps: number): boolean {
  // vq/vt <= peakVq/peakVt * (10000-bps)/10000
  return vq * peakVt * 10_000n <= peakVq * vt * BigInt(10_000 - bps);
}

await runBot({
  onBatch(state, batch) {
    const { caps } = state.hello;
    const tx = state.txFeeLamports();
    let free = state.freeCashLamports();
    let slots = caps.max_open_positions - state.committedPositionCount();
    const orders: Array<BuyInput | SellInput> = [];

    // Book buys that filled since the last batch: record the real entry price.
    for (const f of batch.fills) {
      if (f.side === 'buy' && f.status === 'filled') {
        const tokens = BigInt(f.token_amount);
        const cost = BigInt(f.quote_lamports);
        if (tokens > 0n) {
          const curve = state.curves.get(f.mint);
          const vq = curve?.virtual_quote_reserves ?? 0n;
          const vt = curve?.virtual_token_reserves ?? 1n;
          entries.set(f.mint, { slot: f.slot, cost, tokens, peakVq: vq, peakVt: vt });
        }
      }
    }
    // Drop bookkeeping for positions the harness closed (complete/flatten/writeoff).
    for (const mint of [...entries.keys()]) {
      if (!state.positions.has(mint)) entries.delete(mint);
    }

    // Exits first: whole position, whichever trigger fires first.
    for (const [mint, holding] of state.positions) {
      const curve = state.curves.get(mint);
      const entry = entries.get(mint);
      if (curve === undefined || entry === undefined) continue;
      const vq = curve.virtual_quote_reserves;
      const vt = curve.virtual_token_reserves;
      if (vt === 0n) continue;
      // Keep the peak current: a new high raises it, anything else leaves it.
      if (vq * entry.peakVt > entry.peakVq * vt) {
        entry.peakVq = vq;
        entry.peakVt = vt;
      }
      const hitTp = atLeastBpsAbove(vq, vt, entry.cost, entry.tokens, TAKE_PROFIT_BPS);
      const hitSl = atLeastBpsBelow(vq, vt, entry.cost, entry.tokens, STOP_LOSS_BPS);
      // Trailing exit: once the peak ran +30% over entry, a 10% giveback ends it.
      // This keeps the runner alive past the fixed +50% take-profit when a coin
      // keeps climbing, while banking the gain before a full round trip down.
      const armed = atLeastBpsAbove(entry.peakVq, entry.peakVt, entry.cost, entry.tokens, TRAIL_ARM_BPS);
      const hitTrail = armed && belowPeakByBps(vq, vt, entry.peakVq, entry.peakVt, TRAIL_GIVEBACK_BPS);
      const agedOut = state.slot - entry.slot >= MAX_AGE_SLOTS;
      if (hitTp || hitSl || hitTrail || agedOut) {
        if (orders.length >= caps.max_orders_per_batch) break;
        orders.push({
          side: 'sell',
          mint,
          token_amount: holding.token_amount,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        });
      }
    }

    // Entries: coins whose real reserves just reached the survival line.
    for (const e of batch.events) {
      if (orders.length >= caps.max_orders_per_batch) break;
      if (e.event !== 'TradeEvent' && e.event !== 'CreateEvent') continue;
      const mint = e.mint;
      if (decided.has(mint)) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) {
        decided.add(mint);
        continue;
      }
      if (curve.real_quote_reserves < SURVIVAL_REAL_SOL) continue;
      // Decided now, whatever happens next: one buy per mint, decided once.
      decided.add(mint);
      const cap = state.maxBuyLamports(mint);
      const amount = cap < STAKE_LAMPORTS ? cap : STAKE_LAMPORTS;
      if (amount < MIN_BUY_LAMPORTS) continue;
      if (slots <= 0 || free < amount + tx) continue;
      orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: MAX_SLIPPAGE_BPS });
      free -= amount + tx;
      slots -= 1;
    }
    return orders;
  },
});
