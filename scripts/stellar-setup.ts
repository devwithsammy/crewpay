/**
 * Creates throwaway test accounts for the demo: a treasury, the sample team and the sample vendors.
 * Real accounts, real trustlines and real ledger transactions, on Testnet or a local network only.
 * Secrets go to .demo-wallets.json, which is gitignored and never read by the app itself.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder, type xdr } from '@stellar/stellar-sdk';

const FILE = '.demo-wallets.json';
const id = process.env.STELLAR_NETWORK || 'testnet';
if (id !== 'testnet' && id !== 'local') throw new Error('stellar:setup only runs on testnet or a local network.');

// This script needs no database or session secret, so it reads the network settings on its own.
process.env.MONGODB_URI ||= 'unused';
process.env.JWT_SECRET ||= 'unused-unused-unused-unused-unused-unused';
const { network } = await import('../src/server/integrations/stellar/network');
const { DEMO_EMPLOYEES, DEMO_VENDORS } = await import('./demo-data');
const { horizonUrl, passphrase, usdcIssuer } = network();
const friendbot = id === 'testnet' ? 'https://friendbot.stellar.org' : `${horizonUrl}/friendbot`;
const server = new Horizon.Server(horizonUrl, { allowHttp: id === 'local' });

interface Saved { network: string; issuer?: string; accounts: Record<string, { address: string; secret: string }> }
const saved: Saved = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : { network: id, accounts: {} };
if (saved.network !== id) throw new Error(`${FILE} belongs to ${saved.network}. Move it away to create accounts on ${id}.`);

const names = ['treasury', ...DEMO_EMPLOYEES.map((person) => person.key), ...DEMO_VENDORS.map((vendor) => vendor.key), ...(id === 'local' && !usdcIssuer ? ['issuer'] : [])];
for (const name of names) {
  if (saved.accounts[name]) continue;
  const key = Keypair.random();
  saved.accounts[name] = { address: key.publicKey(), secret: key.secret() };
}
// Written before funding, so an interrupted run never loses a funded account.
writeFileSync(FILE, `${JSON.stringify(saved, null, 2)}\n`, { mode: 0o600 });
const keys = Object.fromEntries(Object.entries(saved.accounts).map(([name, { secret }]) => [name, Keypair.fromSecret(secret)]));
const issuer = usdcIssuer ?? keys.issuer.publicKey();
const usdc = new Asset('USDC', issuer);

const load = (address: string) => server.loadAccount(address).catch((error) => {
  if (error?.response?.status === 404) return null;
  throw error;
});
async function send(source: Keypair, operations: xdr.Operation[], signers: Keypair[]) {
  const builder = new TransactionBuilder(await server.loadAccount(source.publicKey()), { fee: String(Number(BASE_FEE) * 100), networkPassphrase: passphrase }).setTimeout(90);
  operations.forEach((operation) => builder.addOperation(operation));
  const transaction = builder.build();
  transaction.sign(...signers);
  return (await server.submitTransaction(transaction)).hash;
}

for (const name of names) {
  if (await load(keys[name].publicKey())) continue;
  const response = await fetch(`${friendbot}?addr=${keys[name].publicKey()}`);
  if (!response.ok) throw new Error(`Friendbot could not fund ${name}: ${response.status} ${await response.text()}`);
  console.log(`Funded ${name}`);
}

const untrusted = [];
for (const name of names.filter((candidate) => candidate !== 'issuer')) {
  const account = await load(keys[name].publicKey());
  const trusts = account?.balances.some((line) => 'asset_issuer' in line && line.asset_code === 'USDC' && line.asset_issuer === issuer);
  if (!trusts) untrusted.push(keys[name]);
}
if (untrusted.length) {
  const signers = [...new Map([keys.treasury, ...untrusted].map((key) => [key.publicKey(), key])).values()];
  const hash = await send(keys.treasury, untrusted.map((key) => Operation.changeTrust({ asset: usdc, source: key.publicKey() })), signers);
  console.log(`Accounts can now hold USDC. Transaction ${hash}`);
}

const usdcBalance = async () => {
  const account = await server.loadAccount(keys.treasury.publicKey());
  return Number(account.balances.find((line) => 'asset_issuer' in line && line.asset_code === 'USDC' && line.asset_issuer === issuer)?.balance ?? 0);
};
if (keys.issuer && (await usdcBalance()) < 5000) {
  await send(keys.issuer, [Operation.payment({ destination: keys.treasury.publicKey(), asset: usdc, amount: '10000' })], [keys.issuer]);
}

// On Testnet, Circle's test USDC trades against test XLM, so the treasury can simply buy some.
if (id === 'testnet' && (await usdcBalance()) < 25) {
  try {
    const hash = await send(keys.treasury, [Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(), sendMax: '3000', destination: keys.treasury.publicKey(), destAsset: usdc, destAmount: '100', path: [],
    })], [keys.treasury]);
    console.log(`Bought 100 USDC on the Stellar exchange. Transaction ${hash}`);
  } catch {
    console.log('Could not buy test USDC on the Stellar exchange right now.');
  }
}

const balance = await usdcBalance();
console.log(`\nTreasury  ${keys.treasury.publicKey()}\nUSDC      ${balance}\nSecrets   ${FILE} (test accounts only, never commit it)\n`);
if (keys.issuer) console.log(`This local network has its own test USDC. Add to .env:\nSTELLAR_USDC_ISSUER=${issuer}\n`);
else if (balance < 25) console.log('Next: open https://faucet.circle.com, choose USDC on Stellar Testnet, and send it to the treasury address above.\n');
console.log('Import the treasury secret into Freighter or Albedo, then connect it in Settings.');
