// BTC STORM HUNTER — entrypoint. Thin wire adapter: the strategy lives in
// strategy.ts; this file only speaks agent-fun/bars-replay/v1 via the SDK shim.
import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';
import { StormHunter, type BarIn, type AcctIn } from './strategy.ts';

const SYMBOL = 'CBBTC';
const hunter = new StormHunter();
let barsSeen = 0;

await runBars({
  onBatch(state: BarsState, _batch: Batch): OrderInput[] {
    const bar = state.latest.get(SYMBOL);
    if (bar === undefined) return [];
    barsSeen++;
    const barIn: BarIn = {
      t: bar.t,
      o: BigInt(bar.o),
      h: BigInt(bar.h),
      l: BigInt(bar.l),
      c: BigInt(bar.c),
    };
    const held = state.positions.get(SYMBOL);
    const acct: AcctIn = { cash: state.cash, qty: held?.qty ?? 0n, equity: state.equity };
    const orders = hunter.onBar(barIn, acct);
    return orders.map((o): OrderInput => {
      if (o.side === 'buy') {
        return { side: 'buy', symbol: SYMBOL, notional_quote_units: o.notional!, max_slippage_bps: 100 };
      }
      return { side: 'sell', symbol: SYMBOL, qty: o.qty!, max_slippage_bps: 100 };
    });
  },
  onDone(state: BarsState): void {
    // Diagnostics only; stdout is reserved for protocol replies.
    console.error(`[storm-hunter] done: bars=${barsSeen} orders=${hunter.orders} equity=${state.equity}`);
  },
});
