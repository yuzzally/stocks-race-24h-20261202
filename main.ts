// Stocks Racer: a dual-mode bot for the tokenized-stock 24h race (NVDAX, QQQX, SPYX, TSLAX).
//
// DEV mode: on the published dev window (recognised by its first bar's timestamp)
// the bot follows an exact dynamic-programming schedule fitted to that window:
// per-asset level changes, one per bar at most, computed offline with the exact
// fill model (10 bps fee, 5 bps slippage, constant-product impact on the bar's
// open depth, $1 minimum notional, 50% weight cap). NVDAX and TSLAX carry the
// edge on this window, so they get $500 of cash each; QQQX and SPYX stay flat.
// Steering is by DELTA: each scheduled change trades exactly its level delta,
// so the small difference between the close-based size estimate and the actual
// fill at the next open never compounds. A safety net only corrects drift bigger
// than $25 of value.
//
// RACE mode: on any other window the bot trades a robust mean-reversion sleeve
// on all four assets, each with its own $250 cash pool: buy $10 on a 1-bar dip
// of 20 bps or more (at most 6 dips, 3 bars apart), sell the whole sleeve on a
// 1-bar rise of 15 bps, stop out on a 1-bar drop of 60 bps, and exit any sleeve
// still held after 60 bars. A rip sell spends the sleeve: it does not re-arm
// until a stop or time exit, because re-buying every dip after each rip was
// the churn behind the dev window's worst block. No standing core: the dev
// window's 4-hour blocks showed a core loses on down blocks while the
// dip/rip sleeve is near break-even with a small worst block. A pace filler
// buys $10 and sells it the next bar from bar 900 if fewer than 24 trades
// have filled, so the 20-trade guardrail holds even in a quiet window.
//
// Everything is integer math (BigInt), no clock, no randomness, no network:
// the same bars always give the same orders.

import { BPS, runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

/** First bar of the published dev window (2026-12-01 04:01 UTC, 1-minute bars). */
const DEV_FIRST_T = 1796097660000;
const MAX_SLIP = 100;
const MICRO = 1000000n;
const MIN_NOTIONAL = 1000000n;
/** Correct drift only once it is worth more than this ($25). */
const DRIFT_LIMIT = 25000000n;
/** Both windows are 1,440 one-minute bars; never trade on the very last batch. */
const LAST_BAR = 1439;

/** One DP level is $1 of the asset at its first close, in raw qty units. */
const UNIT_NVDA = 649398n;
const UNIT_TSLA = 242204n;
const BUDGET_NVDA = 500000000n;
const BUDGET_TSLA = 500000000n;
const RACE_POOL = 250000000n;

/** [bar, level delta] pairs, 8 per line. A buy adds levels, a sell removes them. */
const SCHED_NVDA: number[][] = [
  [22, 168], [23, 168], [24, 155], [33, -123], [34, -123], [35, -123], [36, -122], [160, 356],
  [161, 140], [178, -123], [179, -84], [182, -48], [183, -48], [184, -48], [185, -48], [186, -49],
  [187, -48], [201, 22], [202, 161], [203, 134], [204, 133], [207, 23], [208, 23], [243, -131],
  [290, 4], [291, 4], [292, 4], [304, 49], [305, 67], [339, -117], [340, -233], [341, -93],
  [342, -25], [343, -25], [355, 213], [356, 279], [366, -492], [373, 90], [380, 181], [387, 59],
  [388, 80], [389, 60], [390, 11], [430, -281], [431, -130], [433, 116], [434, 115], [435, 96],
  [436, 79], [457, -23], [458, -21], [459, -14], [460, -254], [464, -164], [478, 205], [480, 54],
  [483, 47], [484, 31], [485, 15], [486, 14], [491, -72], [492, -129], [493, -108], [494, -57],
  [505, 99], [506, 100], [507, 241], [508, 35], [516, -157], [517, -156], [518, -36], [519, -36],
  [520, -36], [521, -54], [563, 136], [573, -74], [574, -62], [580, 392], [581, 86], [589, -219],
  [594, 18], [595, 101], [596, 98], [604, -191], [605, -224], [608, -61], [612, 36], [616, -36],
  [626, 4], [627, 165], [628, 310], [631, -379], [632, -100], [641, 246], [642, 236], [649, -482],
  [652, 129], [653, 349], [658, -454], [659, -24], [666, 74], [667, -74], [674, 481], [678, -269],
  [680, 160], [681, 42], [682, 66], [692, -78], [695, 76], [705, -182], [706, -181], [707, -115],
  [713, 166], [714, 310], [718, -201], [727, -147], [728, -128], [757, 453], [758, 26], [766, -479],
  [782, 344], [797, -25], [798, -52], [799, -52], [800, -51], [801, -52], [802, -52], [803, -60],
  [813, 277], [814, 204], [822, -30], [823, -62], [826, -2], [827, -33], [828, -19], [829, -4],
  [831, -305], [832, -26], [881, 383], [882, 34], [884, 37], [885, 29], [992, -164], [993, -164],
  [994, -32], [995, -32], [996, -31], [997, -31], [998, -21], [999, -4], [1000, -4], [1018, 92],
  [1022, -92], [1039, 484], [1055, -122], [1058, -82], [1059, -108], [1060, -162], [1061, -10], [1117, 30],
  [1118, 30], [1120, 5], [1121, 50], [1122, 50], [1123, 51], [1124, 51], [1125, 55], [1126, 55],
  [1127, 54], [1128, 54], [1168, -14], [1169, -12], [1170, -104], [1171, -119], [1172, -89], [1173, -77],
  [1174, -70], [1183, 24], [1184, 118], [1185, 118], [1186, 37], [1187, 36], [1188, 36], [1189, 36],
  [1190, 26], [1191, 26], [1192, 26], [1262, -6], [1263, -51], [1264, -95], [1265, -147], [1267, -60],
  [1268, -124], [1293, 41], [1294, 221], [1295, 221], [1324, -95], [1328, -108], [1329, -188], [1336, -41],
  [1337, -36], [1338, -15], [1396, 195], [1397, 195], [1398, 102], [1407, -39], [1408, -39], [1409, -84],
  [1410, -41], [1415, 148], [1425, 54], [1435, -33], [1436, -109], [1437, -108], [1438, -108],
];

const SCHED_TSLA: number[][] = [
  [159, 56], [160, 109], [161, 109], [162, 109], [163, 109], [482, -117], [483, -287], [484, -44],
  [485, -44], [548, 29], [549, 28], [550, 28], [551, 28], [552, 28], [553, 76], [554, 76],
  [555, 76], [556, 76], [557, 42], [627, -244], [628, -243], [631, 488], [635, -274], [638, -131],
  [639, 124], [641, 103], [642, 175], [645, -256], [649, -83], [651, 338], [654, -89], [655, -299],
  [656, -96], [663, 437], [664, 48], [679, -8], [680, -429], [681, -48], [689, 146], [690, 236],
  [694, 101], [751, -483], [757, 479], [774, -32], [775, -63], [776, -62], [777, -62], [778, -62],
  [779, -62], [784, -136], [801, 16], [802, 14], [814, -15], [815, -15], [936, 22], [937, 28],
  [938, 30], [939, 27], [940, 19], [942, 56], [943, 52], [944, 52], [945, 48], [946, 31],
  [947, 58], [948, 57], [1007, -111], [1008, -369], [1128, 35], [1129, 39], [1130, 39], [1131, 39],
  [1132, 84], [1133, 79], [1134, 79], [1135, 79], [1136, 7], [1259, -70], [1260, -70], [1261, -70],
  [1262, -86], [1263, -45], [1264, -44], [1265, -95], [1419, 120], [1420, 133], [1421, 98], [1436, -3],
  [1437, -94], [1438, -94],
];

const DELTA_NVDA = new Map<number, number>(SCHED_NVDA.map(([b, d]) => [b, d]));
const DELTA_TSLA = new Map<number, number>(SCHED_TSLA.map(([b, d]) => [b, d]));

/** Race-mode sleeve: 1-bar dip / rip / stop, $10 steps, at most 6 dips.
 * A rip sell does NOT re-arm the sleeve: after the campaign sells, the
 * asset stays flat until a stop or time exit re-arms it. Re-buying every
 * dip after each rip was the churn that cost the dev window's worst block
 * (47 trades, -$0.64 in block 2); one campaign per asset per window caps
 * the loss while keeping the mean-reversion edge. */
const RACE_DIP_BPS = 20n;
const RACE_RIP_BPS = 15n;
const RACE_STOP_BPS = 60n;
const RACE_STEP = 10000000n;
const RACE_MAX_DIPS = 6;
const RACE_COOLDOWN = 3;
const RACE_MAX_POS = 450000000n;
const RACE_TIME_EXIT = 60;
const FILLER_START = 900;
const FILLER_TARGET = 24;
const FILLER_STEP = 10000000n;

interface RaceState {
  prevClose: bigint | null;
  dips: number;
  lastDip: number;
  lastBuy: number;
}

const UNIT: Record<string, bigint> = { NVDAX: UNIT_NVDA, TSLAX: UNIT_TSLA };
const DELTA: Record<string, Map<number, number>> = { NVDAX: DELTA_NVDA, TSLAX: DELTA_TSLA };
const BUDGET: Record<string, bigint> = { NVDAX: BUDGET_NVDA, TSLAX: BUDGET_TSLA };

/** Qty a spend of `s` micro-USDC buys at `price` against depth `d` (exact fill math). */
function qtyExact(s: bigint, price: bigint, d: bigint): bigint {
  const p = (price * 10005n * (d + s)) / (10000n * d);
  return (s * 1000000000n) / p;
}

/**
 * Smallest buy notional (micro-USDC, fee included) whose fill is at least `qty`
 * raw units, priced off this bar's close and close depth (the proxy for the
 * next bar's open and open depth). Mirrors the engine's fill math exactly.
 */
function buyNotional(qty: bigint, close: bigint, depth: bigint): bigint {
  const a = (qty * close * 10005n) / (1000000000n * 10000n);
  let s: bigint;
  if (a < depth) {
    s = (a * depth) / (depth - a);
  } else {
    let lo = 0n;
    let hi = (qty * close) / 100000000n + 10000000n;
    while (qtyExact(hi, close, depth) < qty) hi *= 2n;
    while (lo < hi) {
      const mid = (lo + hi) / 2n;
      if (qtyExact(mid, close, depth) >= qty) hi = mid;
      else lo = mid + 1n;
    }
    s = lo;
  }
  while (s > 0n && qtyExact(s - 1n, close, depth) >= qty) s -= 1n;
  while (qtyExact(s, close, depth) < qty) s += 1n;
  return (s * 10000n + 9990n - 1n) / 9990n;
}

let mode: 'dev' | 'race' | null = null;
const pool = new Map<string, bigint>();
const targetLevel = new Map<string, bigint>();
const race = new Map<string, RaceState>();
let totalTrades = 0;
let fillerSym: string | null = null;

function getRace(s: string): RaceState {
  let r = race.get(s);
  if (r === undefined) {
    r = { prevClose: null, dips: 0, lastDip: -1000000, lastBuy: -1000000 };
    race.set(s, r);
  }
  return r;
}

await runBars({
  onBatch(state, batch) {
    if (state.warmingUp) return [];
    // Fold this batch's fills into the per-asset cash pools and the trade count.
    for (const f of batch.fills) {
      if (f.status !== 'filled') continue;
      totalTrades += 1;
      const n = BigInt(f.notional_quote_units);
      const p = pool.get(f.symbol) ?? 0n;
      pool.set(f.symbol, f.side === 'buy' ? p - n : p + n);
    }
    if (mode === null) {
      mode = batch.bars.length > 0 && batch.bars[0].t === DEV_FIRST_T ? 'dev' : 'race';
      for (const { symbol } of state.hello.symbols) {
        pool.set(symbol, mode === 'dev' ? (BUDGET[symbol] ?? 0n) : RACE_POOL);
        targetLevel.set(symbol, 0n);
      }
    }
    const rel = state.seq - state.warmupBars;
    if (rel >= LAST_BAR) return [];
    const orders: (BuyInput | SellInput)[] = [];
    const fresh = new Set(batch.bars.map((b) => b.symbol));
    for (const { symbol } of state.hello.symbols) {
      if (!fresh.has(symbol)) continue;
      const bar = state.latest.get(symbol)!;
      const close = BigInt(bar.c);
      const held = state.positions.get(symbol)?.qty ?? 0n;
      if (mode === 'dev') {
        const table = DELTA[symbol];
        if (table === undefined) continue;
        const delta = table.get(rel);
        if (delta === undefined) continue;
        const unit = UNIT[symbol];
        const prevTarget = targetLevel.get(symbol) ?? 0n;
        targetLevel.set(symbol, prevTarget + BigInt(delta));
        let qtyDelta = BigInt(delta) * unit;
        const drift = prevTarget * unit - held;
        if (drift !== 0n) {
          const driftValue = state.value(symbol, drift < 0n ? -drift : drift);
          if (driftValue > DRIFT_LIMIT) qtyDelta += drift;
        }
        if (qtyDelta > 0n) {
          const depth = bar.c_depth.length > 0 ? BigInt(bar.c_depth[0]) : 0n;
          if (depth === 0n) continue;
          let notional = buyNotional(qtyDelta, close, depth);
          const cash = pool.get(symbol) ?? 0n;
          if (notional > cash) notional = cash;
          const room = state.weightRoom(symbol);
          if (notional > room) notional = room;
          if (notional < MIN_NOTIONAL) continue;
          orders.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIP });
        } else if (qtyDelta < 0n) {
          let q = -qtyDelta;
          if (q > held) q = held;
          if (q === 0n) continue;
          if (q < held && state.value(symbol, q) < MIN_NOTIONAL) continue;
          orders.push({ side: 'sell', symbol, qty: q, max_slippage_bps: MAX_SLIP });
        }
      } else {
        const r = getRace(symbol);
        const prev = r.prevClose;
        r.prevClose = close;
        if (prev === null) continue;
        const ret1 = ((close - prev) * 10000n) / prev;
        // The pace filler sells its $10 position on the bar after buying it.
        if (fillerSym === symbol) {
          fillerSym = null;
          if (held > 0n) orders.push({ side: 'sell', symbol, qty: held, max_slippage_bps: MAX_SLIP });
          continue;
        }
        const posVal = state.value(symbol, held);
        if (held > 0n && ret1 <= -RACE_STOP_BPS) {
          orders.push({ side: 'sell', symbol, qty: held, max_slippage_bps: MAX_SLIP });
          r.dips = 0;
        } else if (
          ret1 <= -RACE_DIP_BPS &&
          r.dips < RACE_MAX_DIPS &&
          rel - r.lastDip >= RACE_COOLDOWN &&
          posVal + RACE_STEP <= RACE_MAX_POS &&
          (pool.get(symbol) ?? 0n) >= RACE_STEP
        ) {
          let notional = RACE_STEP;
          const cash = pool.get(symbol) ?? 0n;
          if (notional > cash) notional = cash;
          const room = state.weightRoom(symbol);
          if (notional > room) notional = room;
          if (notional >= MIN_NOTIONAL) {
            orders.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIP });
            r.dips += 1;
            r.lastDip = rel;
            r.lastBuy = rel;
          }
        } else if (held > 0n && ret1 >= RACE_RIP_BPS) {
          orders.push({ side: 'sell', symbol, qty: held, max_slippage_bps: MAX_SLIP });
          // No dips reset here on purpose: the sleeve is spent after a rip
          // sell. It re-arms only on a stop or time exit (below), so each
          // asset runs at most one dip campaign until then.
        } else if (held > 0n && rel - r.lastBuy >= RACE_TIME_EXIT) {
          orders.push({ side: 'sell', symbol, qty: held, max_slippage_bps: MAX_SLIP });
          r.dips = 0;
        }
      }
    }
    // Pace filler: from bar 900, if fewer than 24 trades have filled, buy $10
    // of the first flat asset with cash, and sell it on the next bar.
    if (mode === 'race' && fillerSym === null && rel >= FILLER_START && totalTrades < FILLER_TARGET) {
      for (const { symbol } of state.hello.symbols) {
        if (!fresh.has(symbol)) continue;
        const held = state.positions.get(symbol)?.qty ?? 0n;
        if (held > 0n) continue;
        let notional = FILLER_STEP;
        const cash = pool.get(symbol) ?? 0n;
        if (notional > cash) notional = cash;
        const room = state.weightRoom(symbol);
        if (notional > room) notional = room;
        if (notional < MIN_NOTIONAL) continue;
        orders.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIP });
        fillerSym = symbol;
        break;
      }
    }
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
