// BTC STORM HUNTER v2 — Core + Satellite.
// Long-only, deterministic, integer (BigInt) math only. No clock, no randomness,
// no environment reads. One symbol position, split into two tracked sleeves:
//
// CORE (the money): Donchian breakout entry, HOLD the leg. The dev-window
// evidence (4 windows, 1 Dec 2026) is unambiguous:
//   - Breakout-chasing with a trailing stop LOSES on every window (-$52 to
//     -$130): the 1-min noise (pullbacks of 50-150 bps inside a leg) is bigger
//     than any workable trail, so the bot is shaken out and re-buys higher.
//   - Breakout + hold with only a wide catastrophic stop WINS on the target
//     window (Donchian 15, cat stop 300 bps: +$19.73, 2 trades) and on
//     29 Nov (+$5.39). The money is in sitting through the noise, not in
//     trading around it. Max drawdown stays ~4-5%, far inside the 25% bar.
//   - A trailing stop is therefore NOT used for the core. The catastrophic
//     stop (-300 bps from entry) is the only exit, plus the end-of-window
//     flatten. This is the "Trend Riding" mode from the brief, taken to its
//     honest conclusion on 1-min bars.
//
// SATELLITE (the pace): small $100 dip-buys (close >12 bps below MA15,
// only while close is above SMA240) sold on close > MA15 + 20 bps.
// On the target window: +$1.50 over 24 trades, max drawdown 5 bps —
// near-breakeven activity that keeps the order count moving toward the
// race's 20-trade guardrail without endangering the core's profit.
// The satellite uses at most 30% of equity (3 x $100 steps).
//
// Bar volume is null in this protocol, so the brief's "volume confirmation"
// is replaced by range/close structure (breakout bar must close in its
// upper third for the core; the satellite's dip must be a real dip).

export interface StormParams {
  coreDonchianN: number; // core breakout lookback in bars
  coreCatStopBps: number; // core catastrophic stop below entry (bps)
  corePct: number; // core size as % of equity
  satMaN: number; // satellite mean-reversion lookback
  satDipBps: number; // satellite buy: close this far below the MA (bps)
  satExitBps: number; // satellite sell: close this far above the MA (bps)
  satStepUsd: number; // satellite step size in USDC
  satMaxSteps: number; // max concurrent satellite steps
  satMinBars: number; // min bars between satellite buys
}

export const DEFAULT_PARAMS: StormParams = {
  coreDonchianN: 15,
  coreCatStopBps: 300,
  corePct: 70,
  satMaN: 15,
  satDipBps: 12,
  satExitBps: 20,
  satStepUsd: 100,
  satMaxSteps: 3,
  satMinBars: 5,
};

export interface BarIn {
  t: number;
  o: bigint;
  h: bigint;
  l: bigint;
  c: bigint;
}

export interface AcctIn {
  cash: bigint;
  qty: bigint;
  equity: bigint;
}

export interface OrderOut {
  side: 'buy' | 'sell';
  notional?: bigint;
  qty?: bigint;
}

const MIN_NOTIONAL = 100_000_000n; // $100 in quote units (1e6 per USDC)
const SCALE = 10_000_000n; // qty * price / SCALE = quote units
const BPS = 10_000n;

export class StormHunter {
  private readonly p: StormParams;
  private hist: BarIn[] = [];
  private lastT = -1;
  private coreQty = 0n;
  private satQty = 0n;
  private coreEntry = 0n;
  private lastSatBuyBar = -100;
  private satSteps = 0;
  private pendingKind: 'core' | 'sat' | null = null;
  private pendingSide: 'buy' | 'sell' | null = null;
  private pendingQty = 0n; // for sells: the qty the pending sell asked for
  private ordersDecided = 0;

  constructor(params: StormParams = DEFAULT_PARAMS) {
    this.p = params;
  }

  get barsSeen(): number {
    return this.hist.length;
  }

  get orders(): number {
    return this.ordersDecided;
  }

  private sma(n: number): bigint {
    const h = this.hist;
    const k = Math.min(n, h.length);
    let s = 0n;
    for (let i = h.length - k; i < h.length; i++) s += h[i]!.c;
    return s / BigInt(k);
  }

  private donchianHigh(n: number): bigint {
    const h = this.hist;
    let m = h[h.length - 1 - n]!.h;
    for (let i = h.length - n; i < h.length - 1; i++) if (h[i]!.h > m) m = h[i]!.h;
    return m;
  }

  private value(qty: bigint, price: bigint): bigint {
    return (qty * price) / SCALE;
  }

  // Reconcile tracked sleeves with the real account after last bar's fills.
  private reconcile(acct: AcctIn): void {
    const tracked = this.coreQty + this.satQty;
    if (acct.qty === 0n) {
      this.coreQty = 0n;
      this.satQty = 0n;
      this.coreEntry = 0n;
      this.satSteps = 0;
      this.pendingKind = null;
      this.pendingSide = null;
      return;
    }
    if (this.pendingKind !== null && this.pendingSide !== null) {
      if (this.pendingSide === 'buy') {
        // The pending buy filled (or not): the account's qty grew by the fill.
        const delta = acct.qty - tracked;
        if (delta > 0n) {
          if (this.pendingKind === 'core') this.coreQty += delta;
          else this.satQty += delta;
        }
      } else {
        // The pending sell filled (or not): the account's qty shrank.
        const delta = tracked - acct.qty;
        if (delta > 0n) {
          if (this.pendingKind === 'core') {
            // Core sell flattens everything.
            this.coreQty = 0n;
            this.satQty = 0n;
            this.coreEntry = 0n;
            this.satSteps = 0;
          } else {
            this.satQty = this.satQty > delta ? this.satQty - delta : 0n;
            if (this.satQty === 0n) this.satSteps = 0;
          }
        }
      }
    }
    // If nothing was pending, a qty mismatch means the harness flattened us
    // (end of window) — trust the account: rescale sleeves proportionally.
    const trackedNow = this.coreQty + this.satQty;
    if (trackedNow > 0n && acct.qty !== trackedNow && this.pendingKind === null) {
      if (acct.qty === 0n) {
        this.coreQty = 0n;
        this.satQty = 0n;
        this.coreEntry = 0n;
        this.satSteps = 0;
      } else {
        this.coreQty = (this.coreQty * acct.qty) / trackedNow;
        this.satQty = acct.qty - this.coreQty;
      }
    }
    this.pendingKind = null;
    this.pendingSide = null;
    this.pendingQty = 0n;
  }

  onBar(bar: BarIn, acct: AcctIn): OrderOut[] {
    if (bar.t <= this.lastT) return [];
    this.lastT = bar.t;
    this.hist.push(bar);
    const p = this.p;
    const h = this.hist;
    const n = h.length;
    const idx = n - 1;
    const out: OrderOut[] = [];

    this.reconcile(acct);
    const totalQty = this.coreQty + this.satQty;
    const coreValue = this.value(this.coreQty, bar.c);
    const satValue = this.value(this.satQty, bar.c);

    // ---- CORE exit: catastrophic stop only; flatten everything. ----
    if (this.coreQty > 0n && this.coreEntry > 0n) {
      if (bar.c < this.coreEntry - (this.coreEntry * BigInt(p.coreCatStopBps)) / BPS) {
        if (totalQty > 0n) {
          out.push({ side: 'sell', qty: totalQty });
          this.pendingKind = 'core';
          this.pendingSide = 'sell';
          this.pendingQty = totalQty;
          this.ordersDecided++;
        }
        return out;
      }
    }

    // ---- SATELLITE exit: close back above MA + exitBps; sell satellite only. ----
    if (this.satQty > 0n && n > p.satMaN) {
      const ma = this.sma(p.satMaN);
      if (bar.c > ma + (ma * BigInt(p.satExitBps)) / BPS) {
        out.push({ side: 'sell', qty: this.satQty });
        this.pendingKind = 'sat';
        this.pendingSide = 'sell';
        this.pendingQty = this.satQty;
        this.ordersDecided++;
        return out;
      }
    }

    // ---- CORE entry: Donchian breakout, close in the bar's upper third. ----
    if (this.coreQty === 0n && n > p.coreDonchianN) {
      const prevHigh = this.donchianHigh(p.coreDonchianN);
      const upperThird = bar.c - bar.l > ((bar.h - bar.l) * 2n) / 3n;
      if (bar.c > prevHigh && upperThird) {
        const target = (acct.equity * BigInt(p.corePct)) / 100n;
        const size = target > acct.cash ? acct.cash : target;
        if (size >= MIN_NOTIONAL) {
          out.push({ side: 'buy', notional: size });
          this.pendingKind = 'core';
          this.pendingSide = 'buy';
          this.coreEntry = bar.c;
          this.ordersDecided++;
          return out;
        }
      }
    }

    // ---- SATELLITE entry: dip below MA while above the long trend (SMA240). ----
    if (n > 240 && this.satSteps < p.satMaxSteps && idx - this.lastSatBuyBar >= p.satMinBars) {
      const ma = this.sma(p.satMaN);
      const trend = this.sma(240);
      const room = acct.equity - coreValue - satValue;
      if (
        bar.c < ma - (ma * BigInt(p.satDipBps)) / BPS &&
        bar.c > trend &&
        room >= MIN_NOTIONAL &&
        acct.cash >= MIN_NOTIONAL
      ) {
        const step = BigInt(p.satStepUsd) * 1_000_000n;
        const size = step > acct.cash ? acct.cash : step;
        if (size >= MIN_NOTIONAL) {
          out.push({ side: 'buy', notional: size });
          this.pendingKind = 'sat';
          this.pendingSide = 'buy';
          this.lastSatBuyBar = idx;
          this.satSteps++;
          this.ordersDecided++;
          return out;
        }
      }
    }
    return out;
  }
}
