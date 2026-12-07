# btc-ledger-bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/silentvow09/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/silentvow09/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A deterministic trend-following bot for the BTC Ledger paper market: it starts with 1 BTC, trades ETH, SOL and RAY against BTC on 15-minute candles with a 0.3% fee per fill, and answers each candle with a buy, sell or hold sized in percent of total holdings. It buys 20% positions only in confirmed uptrends (fast/slow EMA plus momentum), exits on trend breaks or a trailing stop, and runs a 5% equity drawdown guard, because the score is final BTC times one minus the worst drawdown. See STRATEGY.md for the full decision rules.

## Run it

```sh
node main.ts < candles.ndjson
```

The bot reads newline-delimited JSON candles on stdin (agent-fun/btc-ledger/v1) and writes one JSON decision per line on stdout until stdin closes, then exits. It needs Node 22 or later and nothing else — no dependencies, no network.

---

<sub>Entered on [make.fun](https://make.fun/?ref=r2192ssr&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
