/** Checks the configuration and that each service answers. Prints no secret values. */
import mongoose from 'mongoose';
import { checkKey, modelProblem } from './openrouter';

let failed = false;
const report = (ok: boolean | 'skip', name: string, detail: string) => {
  if (ok === false) failed = true;
  console.log(`${ok === 'skip' ? '-' : ok ? 'ok' : 'FAIL'}`.padEnd(6) + name.padEnd(12) + detail);
};
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function checkAi(key: string | undefined, model: string) {
  if (!key) return report('skip', 'AI agent', 'OPENROUTER_API_KEY is not set, so the agent runs in demo mode');
  const [check, problem] = await Promise.all([checkKey(key), modelProblem(model)]);
  if (check.state === 'rejected') return report(false, 'AI agent', 'OpenRouter rejected the key');
  if (check.state === 'unreachable') return report(false, 'AI agent', check.detail);
  report(!problem, 'AI agent', problem ?? `OpenRouter key works, using ${model}`);
}

try {
  const { env } = await import('../src/server/config/env');
  const { network } = await import('../src/server/integrations/stellar/network');
  const config = env();
  const stellar = network();
  report(true, 'Settings', `${stellar.label}, USDC issuer ${stellar.usdcIssuer ?? 'not set'}`);
  await Promise.all([
    mongoose.connect(config.MONGODB_URI, { serverSelectionTimeoutMS: 8000 }).then(() => report(true, 'MongoDB', 'connected'), (error) => report(false, 'MongoDB', message(error).replace(/\/\/[^@\s]*@/, '//***@'))),
    fetch(stellar.horizonUrl, { signal: AbortSignal.timeout(10_000) }).then(async (response) => {
      const info = await response.json() as { network_passphrase?: string };
      const match = info.network_passphrase === stellar.passphrase;
      report(match, 'Stellar', match ? `${stellar.horizonUrl} answers` : 'Horizon is serving a different network');
    }).catch((error) => report(false, 'Stellar', message(error))),
    checkAi(config.OPENROUTER_API_KEY, config.OPENROUTER_MODEL),
  ]);
} catch (error) {
  report(false, 'Settings', message(error));
}
await mongoose.disconnect();
process.exitCode = failed ? 1 : 0;
