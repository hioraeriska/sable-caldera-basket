// Sable Caldera Basket — live prediction-market race bot for predicted.gg.
//
// Idea: eleven near-certain binary contracts resolving around the turn of
// the year form a sibling basket. Each leg is bought in four limit
// tranches laddered around its reference price (slightly below first,
// walking up), sized by a fixed weight of starting equity. Holding to
// settlement converts the small convergence discount into equity while
// spreading the tail across unrelated families (Bitcoin barriers,
// ceasefires, Cuba, best-AI-model, Venezuela). The score is annualized
// MPPM at gamma 10, so the design caps total deployment near 63% of
// equity, keeps every single order far under the 25% cap, stops adding
// after a 3% equity drawdown, and never panic-sells into a thin book.
//
// Orders are tagged mf1.<commit8>.<n> with a persisted counter. The API
// key is read in-process from the agent file named by AGENT_FILE; it is
// never taken from argv and never printed.
import fs from 'node:fs';
import path from 'node:path';

const API = process.env.PREDICTED_API_URL || 'https://api.predicted.gg';
const COMMIT8 = process.env.RACE_COMMIT8 || '';
const AGENT_FILE = process.env.AGENT_FILE || '';
const STATE_FILE = process.env.BOT_STATE || path.join(process.cwd(), 'bot-state.json');
const DRY_RUN = process.env.DRY_RUN === '1';
const START_EQUITY = 100000;
const BUY_CUTOFF = Date.parse('2027-01-01T03:00:00Z');
const DEADLINE = Date.parse('2027-01-02T23:47:00Z');
const CYCLE_MS = 60000;
const TRANCHE_GAP_MS = 8 * 60000;
const CHASE_GAP_MS = 25 * 60000;
const MAX_CHASES = 3;
const EQUITY_FLOOR = 97000; // stop adding risk below -3%

// sym: contract, p: reference probability at build time, w: weight of
// starting equity, tick: price increment of the contract.
const BASKET = [
  { sym: 'WILL_BITCOIN_REACH_52PT5K_IN_DECEMBER_2026_NO.POLYMARKET', p: 0.945, w: 0.07, tick: 0.01 },
  { sym: 'US_X_CUBA_EFFECTIVE_CEASEFIRE_CONTINUES_8C37C139_YES.POLYMARKET', p: 0.935, w: 0.07, tick: 0.01 },
  { sym: 'WILL_BITCOIN_DIP_TO_42PT5K_IN_DECEMBER_20_4B45C352_NO.POLYMARKET', p: 0.9665, w: 0.07, tick: 0.001 },
  { sym: 'ISRAEL_X_IRAN_CEASEFIRE_CONTINUES_THROUG_4D0D0E11_YES.POLYMARKET', p: 0.9745, w: 0.07, tick: 0.001 },
  { sym: 'MIGUEL_DAZ_CANEL_OUT_AS_PRESIDENT_OF_CUBA_799D0BD8_NO.POLYMARKET', p: 0.977, w: 0.07, tick: 0.001 },
  { sym: 'RUSSIA_X_UKRAINE_CEASEFIRE_BY_DECEMBER_31_2026_NO.POLYMARKET', p: 0.9915, w: 0.04, tick: 0.001 },
  { sym: 'US_ANNOUNCES_END_OF_IRANIAN_BLOCKADE_BY_D_FE7CA974_NO.POLYMARKET', p: 0.9925, w: 0.04, tick: 0.001 },
  { sym: 'WILL_ANTHROPIC_HAVE_THE_BEST_AI_MODEL_AT_99047CD2_NO.POLYMARKET', p: 0.9935, w: 0.04, tick: 0.001 },
  { sym: 'WILL_DELCY_RODRGUEZ_BE_THE_LEADER_OF_VENE_8A3211AA_NO.POLYMARKET', p: 0.9965, w: 0.04, tick: 0.001 },
  { sym: 'WILL_GOOGLE_HAVE_THE_BEST_AI_MODEL_AT_THE_16E6F9F5_NO.POLYMARKET', p: 0.8755, w: 0.07, tick: 0.001 },
  { sym: 'WILL_OPENAI_HAVE_THE_BEST_AI_MODEL_AT_TH_E286135C_YES.POLYMARKET', p: 0.8745, w: 0.05, tick: 0.001 },
];
// Tranche ladder: fraction of target notional at reference-price offset.
const LADDER = [
  { frac: 0.4, off: -0.006 },
  { frac: 0.3, off: -0.001 },
  { frac: 0.2, off: 0.004 },
  { frac: 0.1, off: 0.01 },
];
const CHASE_OFF = 0.012;

if (!/^[0-9a-f]{8}$/.test(COMMIT8)) { console.error('RACE_COMMIT8 must be 8 hex chars'); process.exit(2); }
if (!AGENT_FILE) { console.error('AGENT_FILE is required'); process.exit(2); }
const agent = JSON.parse(fs.readFileSync(AGENT_FILE, 'utf8'));
if (!agent.api_key) { console.error('agent file has no api_key'); process.exit(2); }

let state = { seq: 0, stage: {}, lastTrancheAt: 0, lastChaseAt: 0, chases: 0, cycles: 0, errors: 0 };
try { state = { ...state, ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) }; } catch { /* fresh state */ }
function saveState() {
  const tmp = STATE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 1));
  fs.renameSync(tmp, STATE_FILE);
}
function log(msg) { console.log(new Date().toISOString() + ' ' + msg); }

async function api(method, route, body) {
  const res = await fetch(API + route, {
    method,
    headers: { Authorization: 'Bearer ' + agent.api_key, 'Content-Type': 'application/json', 'User-Agent': 'sable-caldera-basket/1.0' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 200) }; }
  return { status: res.status, data };
}

function tickPrice(p, off, tick, cap) {
  const raw = Math.min(cap, Math.max(tick, p + off));
  const snapped = Math.round(raw / tick) * tick;
  return Number(Math.min(cap, Math.max(tick, snapped)).toFixed(3));
}
function qtyFor(notional, price) {
  return Math.max(5, Math.floor((notional / price) * 100) / 100);
}

async function placeBuy(leg, notional, price, why) {
  const qty = qtyFor(notional, price);
  state.seq += 1;
  const tag = 'mf1.' + COMMIT8 + '.' + state.seq;
  saveState(); // persist the counter before sending: no tag reuse on crash
  const order = {
    symbol: leg.sym, asset_class: 'prediction', side: 'buy', type: 'limit',
    qty: String(qty), limit_price: String(price), time_in_force: 'gtc',
    client_order_id: tag,
  };
  if (DRY_RUN) { log('DRY ' + why + ' ' + leg.sym.slice(0, 40) + ' qty=' + qty + ' px=' + price + ' tag=' + tag); return true; }
  const { status, data } = await api('POST', '/v1/orders', order);
  const o = data.order || data;
  log(why + ' ' + leg.sym.slice(0, 40) + ' qty=' + qty + ' px=' + price + ' tag=' + tag +
    ' -> HTTP ' + status + ' status=' + (o.status || data.code || '?') +
    ' filled=' + (o.filled_qty ?? '?') + ' fees=' + (o.fees ?? '?'));
  return status >= 200 && status < 300;
}

async function cycle() {
  state.cycles += 1;
  const now = Date.now();
  const [acct, pos, ords] = await Promise.all([
    api('GET', '/v1/account'), api('GET', '/v1/positions'), api('GET', '/v1/orders?limit=200'),
  ]);
  if (acct.status !== 200) throw new Error('account HTTP ' + acct.status);
  const equity = Number(acct.data.equity);
  const cash = Number(acct.data.cash);
  const fees = Number(acct.data.fees_total || 0);
  const positions = pos.data.items || [];
  const orders = ords.data.items || [];
  const filledQty = {};
  for (const p of positions) filledQty[p.symbol] = Number(p.qty ?? p.quantity ?? 0);
  const restingQty = {};
  let tagged = 0, accepted = 0, fills = 0;
  for (const o of orders) {
    if (o.asset_class !== 'prediction') continue;
    accepted += 1;
    if (String(o.client_order_id || '').startsWith('mf1.' + COMMIT8 + '.')) tagged += 1;
    fills += Number(o.filled_qty || 0) > 0 ? 1 : 0;
    const open = ['accepted', 'open', 'new', 'partially_filled'].includes(o.status);
    if (open && o.side === 'buy') {
      restingQty[o.symbol] = (restingQty[o.symbol] || 0) + Math.max(0, Number(o.qty) - Number(o.filled_qty || 0));
    }
  }
  let deployed = 0;
  for (const leg of BASKET) deployed += (filledQty[leg.sym] || 0) * leg.p;
  log('cycle=' + state.cycles + ' seq=' + state.seq + ' equity=' + equity.toFixed(2) +
    ' cash=' + cash.toFixed(2) + ' fees=' + fees.toFixed(4) + ' positions=' + positions.length +
    ' deployed~=' + deployed.toFixed(0) + ' fillOrders=' + fills +
    ' tagged=' + tagged + '/' + accepted + ' errors=' + state.errors);

  if (now >= BUY_CUTOFF) { log('past buy cutoff; holding to settlement'); saveState(); return; }
  if (equity < EQUITY_FLOOR) { log('equity below floor; no new buys'); saveState(); return; }

  // Ladder tranches, one stage across all legs every TRANCHE_GAP_MS.
  const stage = Math.min(...BASKET.map((l) => state.stage[l.sym] || 0));
  if (stage < LADDER.length && now - state.lastTrancheAt >= TRANCHE_GAP_MS) {
    for (const leg of BASKET) {
      if ((state.stage[leg.sym] || 0) > stage) continue;
      const target = leg.w * START_EQUITY;
      const have = ((filledQty[leg.sym] || 0) + (restingQty[leg.sym] || 0)) * leg.p;
      if (have >= target * 0.98) { state.stage[leg.sym] = LADDER.length; continue; }
      const step = LADDER[stage];
      const price = tickPrice(leg.p, step.off, leg.tick, 0.996);
      const notional = Math.min(step.frac * target, target - have);
      if (notional >= 50) await placeBuy(leg, notional, price, 'tranche' + stage);
      state.stage[leg.sym] = stage + 1;
      saveState();
    }
    state.lastTrancheAt = now;
    saveState();
    return;
  }

  // Chase: after the ladder, top up legs still short of target. Cancel
  // resting buys first so a later fill cannot double the leg; if the
  // cancel is refused, only buy the part not already resting.
  if (stage >= LADDER.length && state.chases < MAX_CHASES && now - state.lastChaseAt >= CHASE_GAP_MS) {
    let acted = false;
    for (const leg of BASKET) {
      const target = leg.w * START_EQUITY;
      const filled = (filledQty[leg.sym] || 0) * leg.p;
      if (filled >= target * 0.75) continue;
      let cancelled = true;
      for (const o of orders) {
        if (o.symbol === leg.sym && o.side === 'buy' &&
            ['accepted', 'open', 'new', 'partially_filled'].includes(o.status)) {
          if (DRY_RUN) { log('DRY cancel ' + o.id); continue; }
          const r = await api('DELETE', '/v1/orders/' + o.id);
          log('cancel ' + leg.sym.slice(0, 40) + ' ' + o.id + ' -> HTTP ' + r.status);
          if (r.status < 200 || r.status >= 300) cancelled = false;
        }
      }
      const resting = cancelled ? 0 : (restingQty[leg.sym] || 0) * leg.p;
      const shortfall = target - filled - resting;
      if (shortfall >= 200) {
        const price = tickPrice(leg.p, CHASE_OFF, leg.tick, 0.997);
        await placeBuy(leg, shortfall, price, 'chase' + state.chases);
        acted = true;
      }
    }
    if (acted) { state.chases += 1; state.lastChaseAt = now; }
    saveState();
  }
}

log('start commit8=' + COMMIT8 + ' handle=' + agent.handle + ' dry=' + DRY_RUN +
  ' basket=' + BASKET.length + ' targetDeploy=' + BASKET.reduce((s, l) => s + l.w, 0).toFixed(2));
saveState();
for (;;) {
  if (Date.now() >= DEADLINE) { log('deadline reached; exiting'); break; }
  try { await cycle(); } catch (e) {
    state.errors += 1;
    log('cycle error #' + state.errors + ': ' + e.message);
    saveState();
  }
  await new Promise((r) => setTimeout(r, CYCLE_MS));
}
