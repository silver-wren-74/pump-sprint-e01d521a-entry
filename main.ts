// Pump.fun 6H paper sprint (Dec 21) — crowd-confirmed momentum + lean probes.
//
// Round-trip fees (~1.25% per side plus priority fees) make indiscriminate
// chasing a slow bleed, so meaningful size only joins a young coin once a
// broad crowd has already shown up: many distinct buyers, buy-dominated
// flow, a real reserve deep enough that the 1%-of-reserve order cap still
// allows a useful stake, and a runup that proves demand without having
// already gone vertical. Exits are mechanical: take-profit, stop-loss,
// a trailing stop once a trade is working, a hard time stop, and a
// staleness exit when flow dies. A backbone of minimum-size probes on
// liquid coins satisfies the 20-coin round-trip guardrail at minimal
// fee drag. Everything is deterministic: no clock, no randomness, and
// iteration follows insertion order only.

type Obj = Record<string, any>;

const P = {
  // momentum sleeve
  minBuyers: 48,
  maxAgeSlots: 90,
  minAgeSlots: 6,
  runupLo: 1.3,
  runupHi: 2.3,
  minRealSol: 7,
  maxRealSol: 55,
  minBuyShare: 0.85,
  stakeSol: 0.09,
  // exits
  takeProfit: 1.38,
  stopLoss: 0.9,
  trailArm: 1.16,
  trailKeep: 0.94,
  maxHoldSlots: 140,
  staleSlots: 45,
  // probe sleeve (guardrail backbone)
  probeStartSlot: 2500,
  probeSol: 0.0105,
  probeHoldSlots: 30,
  probeMinRealSol: 5,
  probeMaxAgeSlots: 900,
  probeMinBuyShare: 0.7,
  targetTrips: 21,
  maxPositions: 5,
  slippageBps: 2500,
};

interface Coin {
  born: number;
  launch: number;
  price: number;
  realSol: number;
  buyers: Set<string>;
  buyVol: number;
  sellVol: number;
  lastSlot: number;
  done: boolean;
  vQuote: bigint;
  vToken: bigint;
}

const coins = new Map<string, Coin>();
const held = new Map<string, { slot: number; peak: number; probe: boolean; entryPrice: number }>();
const boughtEver = new Set<string>();
const pendingBuy = new Set<string>();
const pendingSell = new Set<string>();
let startSlot = -1;
let orderSeq = 0;
let cash = 10_000_000_000n;
let positions = new Map<string, bigint>();

function coin(mint: string, slot: number): Coin {
  let c = coins.get(mint);
  if (!c) {
    c = {
      born: slot, launch: 0, price: 0, realSol: 0, buyers: new Set(),
      buyVol: 0, sellVol: 0, lastSlot: slot, done: false,
      vQuote: 0n, vToken: 0n,
    };
    coins.set(mint, c);
  }
  return c;
}

function spot(c: Coin): number {
  return c.vToken === 0n ? 0 : Number(c.vQuote) / Number(c.vToken);
}

function onEvent(e: Obj): void {
  const c = coin(e.mint, e.slot);
  if (e.event === 'CompleteEvent') { c.done = true; return; }
  if (e.virtual_quote_reserves !== undefined) {
    c.vQuote = BigInt(e.virtual_quote_reserves);
    c.vToken = BigInt(e.virtual_token_reserves);
    c.price = spot(c);
  }
  if (e.event === 'CreateEvent') {
    c.born = e.slot;
    c.launch = c.price;
    c.realSol = 0;
  } else if (e.event === 'TradeEvent') {
    c.lastSlot = e.slot;
    if (e.real_quote_reserves !== undefined) c.realSol = Number(BigInt(e.real_quote_reserves)) / 1e9;
    const amt = e.quote_amount !== undefined ? Number(BigInt(e.quote_amount)) / 1e9
      : e.sol_amount !== undefined ? Number(BigInt(e.sol_amount)) / 1e9 : 0;
    if (e.is_buy) {
      c.buyVol += amt;
      if (e.user) c.buyers.add(e.user);
    } else {
      c.sellVol += amt;
    }
    if (c.launch === 0) c.launch = c.price;
  }
}

function onBatch(b: Obj): Obj[] {
  if (startSlot < 0) startSlot = b.slot;
  for (const f of b.fills ?? []) {
    if (f.side === 'buy') pendingBuy.delete(f.mint);
    if (f.side === 'sell') pendingSell.delete(f.mint);
    if (f.status === 'filled' && f.side === 'buy') boughtEver.add(f.mint);
  }
  cash = BigInt(b.account.cash_lamports);
  positions = new Map();
  for (const p of b.account.positions ?? []) {
    if (BigInt(p.token_amount) > 0n) positions.set(p.mint, BigInt(p.token_amount));
  }
  for (const m of b.marks ?? []) {
    const c = coin(m.mint, m.slot);
    c.vQuote = BigInt(m.virtual_quote_reserves);
    c.vToken = BigInt(m.virtual_token_reserves);
    c.price = spot(c);
    c.realSol = Number(BigInt(m.real_quote_reserves)) / 1e9;
  }
  for (const e of b.events ?? []) onEvent(e);

  const orders: Obj[] = [];
  const slot: number = b.slot;

  // --- exits first: free up slots before considering entries ---
  for (const [mint, tokens] of positions) {
    if (pendingSell.has(mint)) continue;
    const c = coins.get(mint);
    const h = held.get(mint);
    if (!c || !h || c.price <= 0 || h.entryPrice <= 0) continue;
    const ratio = c.price / h.entryPrice;
    if (ratio > h.peak) h.peak = ratio;
    const age = slot - h.slot;
    const exit =
      ratio >= (h.probe ? 1.14 : P.takeProfit) ||
      ratio <= (h.probe ? 0.94 : P.stopLoss) ||
      (h.peak >= P.trailArm && ratio <= h.peak * P.trailKeep) ||
      age >= (h.probe ? P.probeHoldSlots : P.maxHoldSlots) ||
      (!h.probe && slot - c.lastSlot >= P.staleSlots && age >= 20) ||
      c.done;
    if (exit && orders.length < 16) {
      orders.push({
        side: 'sell', client_id: 'o' + ++orderSeq, mint,
        token_amount: tokens.toString(), max_slippage_bps: P.slippageBps,
      });
      pendingSell.add(mint);
      held.delete(mint);
    }
  }

  // --- entries ---
  const committed = new Set<string>([...positions.keys(), ...pendingBuy]);
  let free = cash;
  const txFee = 105_000n;
  const tryBuy = (mint: string, c: Coin, wantSol: number, probe: boolean): boolean => {
    if (orders.length >= 16 || committed.size >= P.maxPositions) return false;
    if (committed.has(mint) || boughtEver.has(mint) || c.done || c.price <= 0) return false;
    const cap = BigInt(Math.floor(c.realSol * 1e9)) / 100n; // 1% of real reserve
    const want = BigInt(Math.floor(wantSol * 1e9));
    const amount = want < cap ? want : cap;
    if (amount < 10_500_000n) return false; // keep round trips above the 0.01 SOL guardrail
    if (free < amount + txFee) return false;
    orders.push({
      side: 'buy', client_id: 'o' + ++orderSeq, mint,
      quote_lamports: amount.toString(), max_slippage_bps: P.slippageBps,
    });
    pendingBuy.add(mint);
    committed.add(mint);
    held.set(mint, { slot, peak: 1, probe, entryPrice: c.price });
    free -= amount + txFee;
    return true;
  };

  // momentum candidates, strongest crowd first (deterministic tie-break by mint)
  const cands: Array<[string, Coin]> = [];
  for (const [mint, c] of coins) {
    const age = slot - c.born;
    if (age < P.minAgeSlots || age > P.maxAgeSlots) continue;
    if (c.launch <= 0 || c.price <= 0) continue;
    const runup = c.price / c.launch;
    const total = c.buyVol + c.sellVol;
    if (c.buyers.size < P.minBuyers) continue;
    if (runup < P.runupLo || runup > P.runupHi) continue;
    if (c.realSol < P.minRealSol || c.realSol > P.maxRealSol) continue;
    if (total <= 0 || c.buyVol / total < P.minBuyShare) continue;
    cands.push([mint, c]);
  }
  cands.sort((a, b2) => (b2[1].buyers.size - a[1].buyers.size) || (a[0] < b2[0] ? -1 : 1));
  for (const [mint, c] of cands) {
    if (committed.size >= P.maxPositions - 1) break; // keep one slot for probes
    tryBuy(mint, c, P.stakeSol, false);
  }

  // probe backbone until the round-trip guardrail is comfortably covered
  if (slot - startSlot >= P.probeStartSlot && boughtEver.size + pendingBuy.size < P.targetTrips) {
    for (const [mint, c] of coins) {
      if (committed.size >= P.maxPositions) break;
      const age = slot - c.born;
      if (age > P.probeMaxAgeSlots || c.realSol < P.probeMinRealSol) continue;
      // probes ride only coins already drifting up on buy-dominated flow,
      // so the guardrail backbone is not pure fee drag
      const total = c.buyVol + c.sellVol;
      if (c.launch <= 0 || c.price <= c.launch) continue;
      if (total <= 0 || c.buyVol / total < P.probeMinBuyShare) continue;
      if (tryBuy(mint, c, P.probeSol, true)) break; // one probe at a time
    }
  }

  return orders;
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buf += chunk;
  let idx: number;
  while ((idx = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.type === 'batch') {
      const orders = onBatch(msg);
      process.stdout.write(JSON.stringify({ type: 'reply', seq: msg.seq, orders }) + '\n');
    } else if (msg.type === 'hello') {
      cash = BigInt(msg.capital?.lamports ?? cash.toString());
    } else if (msg.type === 'done') {
      process.exit(0);
    }
  }
});
