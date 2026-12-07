# Strategy — BTC Ledger trend bot

The bot trades ETH, SOL and RAY against BTC on 15-minute candles, starting from 1 BTC of paper
money. Every order is a percent of total holdings, fills at the next candle's open, and pays a 0.3%
fee. The score is the final BTC times one minus the worst drawdown of the equity curve, so the bot
is built to keep BTC first and chase upside second: small positions, trend-only entries, fast exits,
and a hard drawdown guard.

## How it decides each candle

State per asset: the recent candle closes, a fast EMA (10 candles) and a slow EMA (40 candles) of
the closes, a 16-candle momentum reading, and the bot's own position in that asset. Globally the bot
keeps a replica of the ledger — BTC cash, position quantities, pending orders, latest closes — so it
always knows its equity and its drawdown from the equity peak. Orders it decides are settled in the
replica at the next candle's open, exactly as the harness fills them, including rejections (an asset
with no candle at the next step, or a buy the remaining BTC cannot fund).

- **Buy** (20% of total holdings, one position per asset, never adding to a held asset) when all of
  these hold for the candle's asset: the slow EMA has warmed up (more than 40 candles seen), the fast
  EMA is above the slow EMA, the close is above the slow EMA, and the 16-candle momentum is positive.
- **Sell** the whole position (100%) when the position has been held at least 2 steps and either the
  trend breaks (fast EMA at or below the slow EMA) or the close falls 4% under the highest close
  since entry (trailing stop).
- **Drawdown guard:** when the replica equity is 5% or more under its peak, any held position in the
  candle's asset is sold at once, and no new buy is placed while the drawdown stays at or past 5% or
  during a 24-step (6-hour) cooldown after such an exit.
- Anything else is a **hold**. A candle line the bot cannot parse is answered hold, so it never
  breaks lockstep.

## Why these choices

- **Score shape.** Final BTC is multiplied by one minus the worst drawdown, so a deep mid-run dip
  taxes the whole result. A 20% position size caps how much one asset's fall can dent the equity
  curve, and the 5% drawdown guard exists to stop a bad stretch from compounding.
- **Fees.** Each round trip costs about 0.6% of the traded amount. The bot therefore trades only on
  trend changes — a few dozen fills over 288 candles in testing — instead of reacting to every
  candle's direction.
- **Determinism.** No randomness, no clock, no network: the same candle stream always yields the
  same decisions, so the two grading runs agree line for line.

## Practice-window behaviour (development data, 2026-12-01 to 2026-12-04)

On the kit's practice candles the bot finishes above its starting BTC with a worst drawdown under
3% and roughly two dozen trades, comfortably past the one-filled-trade bar. Practice scores do not
count toward the places; the final runs on candles recorded after entries close, which is why the
parameters are plain, round and robust rather than fitted to the practice window.
