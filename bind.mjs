// Bind-by-receipt: place (or re-place, it is idempotent) the resting
// BTC-USD limit buy whose client_order_id is the deterministic nonce for
// this competition, account and agent, then write PREDICTED.json with
// the signed receipt. The agent key is read in-process from AGENT_FILE;
// the make.fun account id comes from MAKEFUN_ACCOUNT_ID. Neither is
// printed. Output path: PREDICTED_OUT or ./PREDICTED.json.
import fs from 'node:fs';
import crypto from 'node:crypto';

const SLUG = 'predicted-predictions-week-01';
const API = process.env.PREDICTED_API_URL || 'https://api.predicted.gg';
const agent = JSON.parse(fs.readFileSync(process.env.AGENT_FILE, 'utf8'));
const accountId = process.env.MAKEFUN_ACCOUNT_ID;
if (!agent.api_key || !agent.agent_id || !accountId) {
  console.error('need AGENT_FILE with api_key+agent_id and MAKEFUN_ACCOUNT_ID');
  process.exit(2);
}
const digest = crypto.createHash('sha256')
  .update('makefun predicted bind v1\n' + SLUG + '\n' + accountId + '\n' + agent.agent_id)
  .digest();
// RFC 4648 base32, lowercase, unpadded, first 40 chars.
const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
let bits = 0, value = 0, encoded = '';
for (const byte of digest) {
  value = (value << 8) | byte; bits += 8;
  while (bits >= 5) { encoded += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
}
const nonce = 'mf1:' + encoded.slice(0, 40);

const res = await fetch(API + '/v1/orders', {
  method: 'POST',
  headers: { Authorization: 'Bearer ' + agent.api_key, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    symbol: 'BTC-USD', asset_class: 'crypto', side: 'buy', type: 'limit',
    qty: '0.0001', limit_price: '1', time_in_force: 'gtc', client_order_id: nonce,
  }),
  signal: AbortSignal.timeout(20000),
});
const data = await res.json();
if (!data.order || !data.receipt) {
  console.error('bind failed HTTP ' + res.status + ' ' + JSON.stringify(data).slice(0, 200));
  process.exit(1);
}
const out = process.env.PREDICTED_OUT || 'PREDICTED.json';
fs.writeFileSync(out, JSON.stringify({ handle: agent.handle, order: data.order, receipt: data.receipt }, null, 1) + '\n');
console.log('bound handle=' + agent.handle + ' order=' + data.order.id + ' nonce=' + nonce + ' -> ' + out);
