// BTC Ledger trend bot — entry for make.fun's "BTC Ledger: Trade 3 Assets, Keep the Most BTC".
//
// The protocol (agent-fun/btc-ledger/v1): the harness sends one closed 15-minute candle per line on
// stdin, quoted in BTC (pBTC per whole unit, decimal integer strings), one line per asset per step in
// the order ETH, SOL, RAY. Each candle line must be answered with exactly one decision line before the
// next candle arrives: {"action":"hold"}, {"action":"buy","pct":N} or {"action":"sell","pct":N}, with
// pct a whole number from 20 to 100, read as that percent of total holdings. A buy or sell decided on
// one candle fills at the open of that asset's next candle, and every fill pays a 0.3% fee. An order
// whose asset has no candle at the next step never fills. At the end every open position is sold at
// its latest close with the same fee, and the score is the final BTC times one minus the worst
// drawdown of the equity curve — so this bot's job is to keep the most BTC while giving back the
// least along the way.
//
// How it decides (see STRATEGY.md for the full note):
//   - Per asset it follows the candle closes with two EMAs (fast 10, slow 40) and a 16-candle
//     momentum check. It buys 20 pct of total holdings when the fast EMA is above the slow EMA, the
//     close is above the slow EMA and the 16-candle momentum is positive.
//   - It sells the whole position (pct 100) when the trend breaks (fast EMA at or below the slow
//     EMA) or when the close falls 4% under the highest close since entry (a trailing stop), never
//     before the position has been held for 2 steps.
//   - It keeps its own replica of the ledger — BTC cash, position quantities, pending orders, latest
//     closes — so it always knows its equity and its drawdown from the equity peak. When that
//     drawdown reaches 5% it sells whatever the current candle's asset position is, and it places no
//     new buy while the drawdown is at or past 5% or during a 24-step cooldown after such an exit.
//   - One position per asset, never a second buy on an asset it already holds: with a 0.3% fee on
//     every fill, churn is the enemy, and this bot trades only on trend changes.
//
// The bot is deterministic: no randomness, no clock, no network — the same candle stream always
// produces the same decision stream, as the two grading runs must agree line for line. Prices enter
// as exact decimal strings and are compared as numbers only after conversion; every ratio the bot
// uses (EMA, momentum, pct of equity) is a plain ratio, so float rounding never changes a decision
// at any realistic price scale. A line it cannot read is answered with hold, so it stays in lockstep
// whatever arrives.

const STEP_MS = 15 * 60_000;
const FEE_KEEP = 0.997; // a fill keeps 99.7% of the moved value; 0.3% is the fee
const FAST_N = 10; // fast EMA length, in candles
const SLOW_N = 40; // slow EMA length, in candles
const MOM_N = 16; // momentum lookback, in candles
const BUY_PCT = 20; // buy size: 20 pct of total holdings
const SELL_PCT = 100; // a sell always closes the whole position
const MIN_HOLD_STEPS = 2; // a fresh position is never sold inside its first 2 steps
const TRAIL = 0.04; // trailing stop: sell when the close is 4% under the peak close since entry
const DD_STOP = 0.05; // equity drawdown guard: at 5% under the equity peak, exit and pause buys
const COOLDOWN_STEPS = 24; // steps without a new buy after a drawdown exit (24 steps = 6 hours)

const HOLD_LINE = '{"action":"hold"}\n';

/** One asset's state: its candle history, its trend, and the bot's position in it. */
interface AssetState {
  closes: number[]; // recent closes, oldest first, capped in length
  seen: number; // candles seen for this asset, the warm-up counter for the slow EMA
  emaFast: number | null;
  emaSlow: number | null;
  qty: number; // whole units of the asset the replica ledger holds
  entryClose: number | null; // the close of the candle on which the position was first seen held
  peakClose: number; // highest close since entry, for the trailing stop
  heldSteps: number; // steps the position has been held, for the minimum hold
  pending: { side: "buy" | "sell"; t: number; spend: number } | null; // order decided on its last candle
}

const assets = new Map<string, AssetState>();
let cash = 1.0; // BTC balance of the replica ledger; the bot starts with 1 BTC
const lastClose = new Map<string, number>();
let lastT: number | null = null;
let stepIndex = -1;
let equityPeak = 1.0;
let cooldownUntil = -1;

function stateFor(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = {
      closes: [],
      seen: 0,
      emaFast: null,
      emaSlow: null,
      qty: 0,
      entryClose: null,
      peakClose: 0,
      heldSteps: 0,
      pending: null,
    };
    assets.set(asset, s);
  }
  return s;
}

/** Total holdings: BTC cash plus every position valued at its latest close, with no fee. */
function equity(): number {
  let e = cash;
  for (const [asset, s] of assets) {
    const px = lastClose.get(asset);
    if (s.qty > 0 && px !== undefined) e += s.qty * px;
  }
  return e;
}

/**
 * Settle the order decided on this asset's previous candle. It fills at this candle's open only when
 * this candle is the very next step; a later candle means the asset had no candle at the next step
 * and the order was rejected, so the pending order is dropped with no fill.
 */
function settlePending(s: AssetState, t: number, open: number): void {
  const p = s.pending;
  if (p === null) return;
  s.pending = null;
  if (t !== p.t + STEP_MS) return; // rejected: no candle at the next step
  if (p.side === "buy") {
    if (p.spend > cash) return; // rejected at the fill: not enough BTC left
    const qty = (p.spend * FEE_KEEP) / open;
    if (qty <= 0) return; // a buy whose quantity floors to nothing takes no BTC
    cash -= p.spend;
    s.qty += qty;
  } else {
    if (s.qty <= 0) return; // nothing left to sell
    cash += s.qty * open * FEE_KEEP;
    s.qty = 0;
  }
}

/** The decision for one candle line, as the JSON text to answer (without the newline). */
function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD_LINE.trim();
  }
  if (c === null || typeof c !== "object") return HOLD_LINE.trim();
  const { asset, t, open, close } = c;
  if (
    typeof asset !== "string" ||
    !Number.isSafeInteger(t) ||
    typeof open !== "string" ||
    typeof close !== "string" ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD_LINE.trim();
  }
  const tt = t as number;
  const openPx = Number(open);
  const closePx = Number(close);
  if (!(openPx > 0) || !(closePx > 0)) return HOLD_LINE.trim();

  if (tt !== lastT) {
    stepIndex += 1;
    lastT = tt;
  }

  const s = stateFor(asset);
  settlePending(s, tt, openPx);
  lastClose.set(asset, closePx);

  // Trend state: push the close, trim the history the momentum check needs, update both EMAs.
  s.seen += 1;
  s.closes.push(closePx);
  if (s.closes.length > MOM_N + 2) s.closes.shift();
  const kFast = 2 / (FAST_N + 1);
  const kSlow = 2 / (SLOW_N + 1);
  s.emaFast = s.emaFast === null ? closePx : s.emaFast + kFast * (closePx - s.emaFast);
  s.emaSlow = s.emaSlow === null ? closePx : s.emaSlow + kSlow * (closePx - s.emaSlow);

  // Position bookkeeping for the trailing stop and the minimum hold.
  if (s.qty > 0) {
    if (s.entryClose === null) {
      s.entryClose = closePx;
      s.peakClose = closePx;
      s.heldSteps = 0;
    }
    s.heldSteps += 1;
    if (closePx > s.peakClose) s.peakClose = closePx;
  } else {
    s.entryClose = null;
    s.peakClose = 0;
    s.heldSteps = 0;
  }

  // The drawdown guard works on the replica ledger's own equity, marked at the latest closes.
  const e = equity();
  if (e > equityPeak) equityPeak = e;
  const drawdown = equityPeak > 0 ? (equityPeak - e) / equityPeak : 0;

  if (s.qty > 0) {
    // Drawdown exit first: at 5% under the peak the position goes, whatever the trend says, and the
    // cooldown keeps the bot out of the market while the fall runs its course.
    if (drawdown >= DD_STOP) {
      s.pending = { side: "sell", t: tt, spend: 0 };
      cooldownUntil = stepIndex + COOLDOWN_STEPS;
      return `{"action":"sell","pct":${SELL_PCT}}`;
    }
    if (s.heldSteps >= MIN_HOLD_STEPS) {
      const trendBroken = s.emaFast !== null && s.emaSlow !== null && s.emaFast <= s.emaSlow;
      const trailed = s.peakClose > 0 && closePx <= s.peakClose * (1 - TRAIL);
      if (trendBroken || trailed) {
        s.pending = { side: "sell", t: tt, spend: 0 };
        return `{"action":"sell","pct":${SELL_PCT}}`;
      }
    }
    return HOLD_LINE.trim();
  }

  // Flat in this asset: a buy needs a warmed-up trend, a positive momentum, room under the drawdown
  // guard, no live cooldown, and enough free BTC once other pending buys are reserved.
  const warmed = s.seen > SLOW_N && s.closes.length > MOM_N && s.emaSlow !== null && s.emaFast !== null;
  if (!warmed) return HOLD_LINE.trim();
  if (stepIndex < cooldownUntil) return HOLD_LINE.trim();
  if (drawdown >= DD_STOP) return HOLD_LINE.trim();
  const momentum = closePx / s.closes[s.closes.length - 1 - MOM_N] - 1;
  const uptrend = (s.emaFast as number) > (s.emaSlow as number) && closePx > (s.emaSlow as number);
  if (!uptrend || momentum <= 0) return HOLD_LINE.trim();

  const spend = (e * BUY_PCT) / 100;
  let reserved = 0;
  for (const other of assets.values()) {
    if (other.pending !== null && other.pending.side === "buy") reserved += other.pending.spend;
  }
  if (spend <= 0 || spend > cash - reserved) return HOLD_LINE.trim();
  s.pending = { side: "buy", t: tt, spend };
  return `{"action":"buy","pct":${BUY_PCT}}`;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays inside its line (the
 * harness never sends one), an empty line is a line, and a last line with no newline is yielded too.
 * Each line is answered before the next is read on, in lockstep.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString("utf8");
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString("utf8");
}

for await (const line of stdinLines()) {
  const answer = decide(line);
  if (!process.stdout.write(answer + "\n")) {
    await new Promise<void>((resolve) => process.stdout.once("drain", resolve));
  }
}
