# Trading & Financial Metrics Reference (`TRADING_METRICS.md`)

This document is the canonical specification for every financial, risk, and statistical metric calculated across **Open Trade Sandbox** (Backtesting Engine, Paper Trading DEMO, and AI Strategy Research Lab).

All calculations MUST match these formulas, denominators, rounding rules, and edge-case policies. Any deviation is considered a correctness bug.

---

## 1. Accounting Model & Core Invariants

Open Trade Sandbox models **linear USDT-margined perpetual futures** with **isolated-margin approximation**:

- **Initial Capital ($C_0$):** Starting USDT balance (e.g., `$100.00`).
- **Cash Balance ($B_t$):** Realized USDT balance after all closed trade PnLs, trading fees, and funding payments.
- **Unrealized PnL ($U_t$):**
  - For LONG: $U_t = (P_{\text{mark}} - P_{\text{entry}}) \times Q$
  - For SHORT: $U_t = (P_{\text{entry}} - P_{\text{mark}}) \times Q$
- **Equity ($E_t$):**
  $$E_t = B_t + U_t$$
- **Accounting Invariant (Conservation of Value):**
  $$B_{\text{final}} = C_0 + \sum_{k=1}^{N} \text{GrossPnL}_k - \sum_{k=1}^{N} \text{Fees}_k - \sum_{k=1}^{N} \text{Funding}_k$$
  (In Paper Trading, this is additionally enforced by the append-only ledger invariant: $\sum \text{ledger.amount} \equiv B_t$.)
- **Isolated Liquidation Approximation:**
  - Maintenance Margin Rate (MMR) is approximated as a flat `0.5%` (`0.005`) single-tier rate, with liquidation distance $\max(0.005,\; 1/\text{leverage} - 0.005)$.
  - Maximum loss on a liquidated position is capped at its allocated isolated margin (`marginUsed`), protecting unallocated free cash.
  - **Disclosure:** Because real exchanges use tiered MMR brackets, insurance funds, and mark-price indices, all liquidation figures MUST be labeled as an **approximation** in reports.

---

## 2. Trade-Level Definitions

For each closed trade $k \in \{1, \dots, N\}$:

- **Gross PnL ($\text{GrossPnL}_k$):** Price-only profit/loss before fees and funding.
  - LONG: $(P_{\text{exit}} - P_{\text{entry}}) \times Q_k$
  - SHORT: $(P_{\text{entry}} - P_{\text{exit}}) \times Q_k$
- **Trading Fees ($\text{Fees}_k$):** $\text{EntryFee}_k + \text{ExitFee}_k$
  - Market / Stop-Loss entries & exits: `takerFeeBps` + adverse `slippageBps`.
  - Take-Profit limit exits: `makerFeeBps` + `0` adverse slippage.
- **Funding ($\text{Funding}_k$):** Sum of signed funding cashflows while position $k$ was open (positive = cost paid, negative = rebate received).
- **Net PnL ($\text{NetPnL}_k$):**
  $$\text{NetPnL}_k = \text{GrossPnL}_k - \text{Fees}_k - \text{Funding}_k$$
- **Trade Classification:**
  - Winning trade: $\text{NetPnL}_k > 0$
  - Losing trade: $\text{NetPnL}_k < 0$
  - Break-even trade: $\text{NetPnL}_k = 0$ (excluded from `Gross Profit` and `Gross Loss`; counted in `Total Trades` denominator for Win Rate and Expectancy).

---

## 3. Portfolio & Statistical Metrics

| Metric | Formula | Units / Basis | Edge Cases (`N = 0`, `GrossLoss = 0`, etc.) |
|---|---|---|---|
| **Net Profit** | $E_{\text{final}} - C_0$ | USDT (net of fees & funding) | `0` when $N = 0$ |
| **Gross Profit** | $\sum_{\text{NetPnL}_k > 0} \text{NetPnL}_k$ | USDT (net winners sum) | `0` when no winning trades |
| **Gross Loss** | $\left|\sum_{\text{NetPnL}_k < 0} \text{NetPnL}_k\right|$ | USDT (positive magnitude) | `0` when no losing trades |
| **Total Return (%)** | $\frac{E_{\text{final}} - C_0}{C_0} \times 100$ | `%` of $C_0$ | `0` if $C_0 \le 0$ |
| **Win Rate (%)** | $\frac{N_{\text{win}}}{N} \times 100$ | `%` of total trades $N$ | `0` when $N = 0$ |
| **Profit Factor** | $\frac{\text{Gross Profit}}{\text{Gross Loss}}$ | Ratio | `null` ($\infty$) if $\text{GrossLoss} = 0$ and $\text{GrossProfit} > 0$; `0` if both are `0` |
| **Average Win** | $\frac{\text{Gross Profit}}{N_{\text{win}}}$ | USDT / winning trade | `0` when $N_{\text{win}} = 0$ |
| **Average Loss** | $-\frac{\text{Gross Loss}}{N_{\text{loss}}}$ | USDT / losing trade (negative) | `0` when $N_{\text{loss}} = 0$ |
| **Expectancy** | $\frac{1}{N}\sum_{k=1}^{N} \text{NetPnL}_k$ | USDT / trade | `0` when $N = 0$ |
| **Max Drawdown (Abs)** | $\max_{t}\left(\max_{s \le t} E_s - E_t\right)$ | USDT (mark-to-market **Equity**) | `0` when equity never declines |
| **Relative Drawdown (%)** | $\max_{t}\left(\frac{\max_{s \le t} E_s - E_t}{\max_{s \le t} E_s} \times 100\right)$ | `%` of running peak **Equity** | `0` if peak equity $\le 0$ |
| **Recovery Factor** | $\frac{\text{Net Profit}}{\text{Max Drawdown (Abs)}}$ | Ratio | `null` if $\text{MaxDrawdown} = 0$ and $\text{NetProfit} > 0$; `0` if $\text{NetProfit} \le 0$ and $\text{MaxDrawdown} = 0$ |
| **Sharpe Ratio** | $\frac{\bar{r}}{\sigma_r} \sqrt{M_{\text{tf}}}$ | Annualized (365-day crypto) | `null` if $< 3$ bars, $\sigma_r \le 10^{-10}$, or $N < 5$ (insufficient sample) |
| **Sortino Ratio** | $\frac{\bar{r}}{\sigma_{\text{down}}} \sqrt{M_{\text{tf}}}$ | Annualized (downside dev $< 0$) | `null` if $< 3$ bars, $\sigma_{\text{down}} \le 10^{-10}$, or $N < 5$ |
| **Consecutive Wins** | Longest contiguous streak of $\text{NetPnL}_k > 0$ | Integer count | `0` when $N = 0$ |
| **Consecutive Losses** | Longest contiguous streak of $\text{NetPnL}_k < 0$ | Integer count | `0` when $N = 0$ |

### Annualization & Return Basis for Sharpe / Sortino
- Per-bar equity return: $r_i = \frac{E_i - E_{i-1}}{E_{i-1}}$ for every bar where $E_{i-1} > 0$.
- Risk-free rate $R_f = 0$ (standard for short-horizon crypto perpetual strategies; explicitly documented).
- Bars per year (24/7/365 crypto markets):
  $$M_{\text{tf}} = \frac{365 \times 24 \times 3600 \times 1000}{\text{TIMEFRAME\_MS}[\text{tf}]}$$
  Examples: `1h` $\rightarrow 8\,760$, `15m` $\rightarrow 35\,040$, `1d` $\rightarrow 365$.
- Downside deviation (for Sortino):
  $$\sigma_{\text{down}} = \sqrt{\frac{1}{n}\sum_{i=1}^{n} \min(0, r_i)^2}$$
- **Sample Size Guard:** Whenever $N < 30$ trades, reports MUST display a statistical reliability warning; Sharpe and Sortino MUST return `null` when $N < 5$ to avoid misleading astronomical ratios from 1–2 lucky trades.

---

## 4. Worked Numerical Example

Suppose $C_0 = 100$ USDT, 3 closed trades with Net PnL: `[+10, -4, +6]`:
- **Net Profit:** $+10 - 4 + 6 = +12$ USDT (`+12.00%`)
- **Gross Profit:** $10 + 6 = 16$ USDT
- **Gross Loss:** $|-4| = 4$ USDT
- **Win Rate:** $2 / 3 \times 100 = 66.67\%$
- **Profit Factor:** $16 / 4 = 4.00$
- **Average Win:** $16 / 2 = +8.00$ USDT
- **Average Loss:** $-4 / 1 = -4.00$ USDT
- **Expectancy:** $12 / 3 = +4.00$ USDT / trade
- **Consecutive Wins:** `1`, **Consecutive Losses:** `1`
- If equity path was `100 → 110 → 106 → 112`:
  - **Max Drawdown (Abs):** $110 - 106 = 4.00$ USDT
  - **Relative Drawdown (%):** $(4 / 110) \times 100 = 3.64\%$
  - **Recovery Factor:** $12 / 4 = 3.00$

---

## 5. Verification Plan

Every metric above MUST have deterministic unit tests in `apps/server/src/modules/backtesting/engine.test.ts` covering:
1. Exact numerical match against the worked example above.
2. Zero trades ($N = 0$).
3. All winning trades ($\text{GrossLoss} = 0 \implies \text{ProfitFactor} = \text{null}$).
4. All losing trades ($\text{GrossProfit} = 0 \implies \text{ProfitFactor} = 0$).
5. Break-even trade ($\text{NetPnL} = 0$).
6. Accounting invariant check: `finalEquity === initialCapital + sum(grossPnl) - totalFees - totalFunding`.
