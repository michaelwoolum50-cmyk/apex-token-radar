# apex-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/michaelwoolum50-cmyk/apex-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/michaelwoolum50-cmyk/apex-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Pre-token launch radar accounting for all 758 protocols in the DefiLlama snapshot across five audited lanes (40 watchlist + 138 early pre-token ranked, 416 live-token market peers kept apart, 20 above-floor parent sub-protocols, 144 structural exclusions). Implied values are fitted empirically with a 5-factor differential-ridge Huber-IRLS size curve (TVL, chain footprint, shrunk age & 7d growth, Empirical-Bayes sector multiples — 3.07x 10-fold CV and 2.87x walk-forward vs 4.46x / 4.63x starter), paired with calibrated peer token-launch odds (0.780 CV / 0.743 WF AUC), 160-run peer-resample bootstrap rank intervals, and TVL-tiered ($1k/$2.5k/$5k) costed pro-rata farm plans.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=13rxayz6&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
