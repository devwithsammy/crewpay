/**
 * Gets a fresh clone ready to run. Safe to repeat: it keeps whatever is already in .env.
 *   npm run setup            asks for an OpenRouter key (optional), then prepares everything else
 *   npm run setup -- --yes   asks nothing; uses .env, OPENROUTER_API_KEY from the shell, or demo mode
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import mongoose from 'mongoose';
import { readValue, writeValue } from './env-file';
import { checkKey, modelProblem } from './openrouter';

const FILE = '.env';
const FREE_MODEL = 'openrouter/free';
const interactive = Boolean(process.stdin.isTTY) && !process.argv.includes('--yes');

let text = readFileSync(existsSync(FILE) ? FILE : '.env.example', 'utf8');
const get = (key: string) => readValue(text, key);
const set = (key: string, value: string) => {
  text = writeValue(text, key, value);
  writeFileSync(FILE, text, { mode: 0o600 });
};

let hidden = false;
const output = new Writable({ write(chunk, _encoding, done) { if (!hidden) process.stdout.write(chunk); done(); } });
const prompt = interactive ? createInterface({ input: process.stdin, output, terminal: true }) : null;
prompt?.on('SIGINT', () => { console.log('\nStopped. Run `npm run setup` to continue.'); process.exit(130); });
async function ask(question: string, { secret = false } = {}) {
  if (!prompt) return '';
  process.stdout.write(question);
  hidden = secret;
  const answer = (await prompt.question('')).trim();
  hidden = false;
  if (secret) process.stdout.write('\n');
  return answer;
}
const heading = (title: string) => console.log(`\n${title}`);
const run = (command: string) => spawnSync(command, { shell: true, stdio: 'inherit' }).status === 0;

async function setupAi() {
  heading('AI agent');
  const saved = get('OPENROUTER_API_KEY');
  const fromShell = process.env.OPENROUTER_API_KEY?.trim() ?? '';
  console.log(saved ? `  A key is already saved (ends in ${saved.slice(-4)}).` : '  One OpenRouter key gives you models from many providers. Get one at https://openrouter.ai/keys\n  Without a key the app runs in demo mode: a script answers instead of an AI model.');

  let key = saved || fromShell;
  let freeTier = false;
  for (;;) {
    const typed = await ask(saved ? '  New key, or Enter to keep it: ' : '  Paste your key (hidden), or Enter to skip: ', { secret: true });
    const candidate = typed || key;
    if (!candidate) { console.log('  Demo mode. Run `npm run setup` again whenever you have a key.'); return; }
    const check = await checkKey(candidate);
    if (check.state === 'rejected') {
      console.log('  OpenRouter rejected that key.');
      // The saved key may be the bad one, so stop offering it as the default.
      if (interactive) { key = ''; continue; }
      if (candidate !== saved) return;
    } else if (check.state === 'unreachable') console.log(`  Could not check the key now (${check.detail}). Saving it anyway.`);
    else { freeTier = check.freeTier; console.log('  The key works.'); }
    key = candidate;
    break;
  }
  if (key !== saved) set('OPENROUTER_API_KEY', key);
  if (!interactive) return;

  const current = get('OPENROUTER_MODEL');
  // A key with no credits can only use free models.
  const suggested = freeTier && key !== saved ? FREE_MODEL : current;
  if (freeTier) console.log(`  This account has not bought credits, so only free models will work. ${FREE_MODEL} picks one for you.`);
  for (;;) {
    const model = await ask(`  Model [${suggested}]: `) || suggested;
    const problem = await modelProblem(model);
    if (problem) { console.log(`  ${problem}`); if (model !== suggested) continue; }
    if (model !== current) set('OPENROUTER_MODEL', model);
    return;
  }
}

const mongoAnswers = async (uri: string) => {
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 4000 });
    return true;
  } catch {
    return false;
  } finally {
    await mongoose.disconnect();
  }
};

async function setupDatabase() {
  heading('MongoDB');
  const uri = get('MONGODB_URI');
  const local = /\/\/(127\.0\.0\.1|localhost)[:/]/.test(uri);
  if (await mongoAnswers(uri)) return console.log('  Connected.');
  if (local) {
    console.log('  Nothing is running locally. Starting it with Docker…');
    if (run('docker compose up -d mongo')) {
      for (let attempt = 0; attempt < 10; attempt++) if (await mongoAnswers(uri)) return console.log('  Connected.');
    }
  }
  console.log(`  Could not connect to MongoDB. ${local ? 'Start Docker Desktop, or use a free cluster from https://www.mongodb.com/atlas.' : 'Check MONGODB_URI, and that the cluster allows your IP address.'}`);
  for (;;) {
    const typed = await ask('  Paste a connection string (hidden), or Enter to stop: ', { secret: true });
    if (!typed) throw new Error('CrewPay needs MongoDB. Your other settings are saved. Run `npm run setup` again when it is ready.');
    if (!await mongoAnswers(typed)) { console.log('  That did not connect.'); continue; }
    set('MONGODB_URI', typed);
    return console.log('  Connected.');
  }
}

async function setupDemoData() {
  heading('Demo data');
  if ((get('STELLAR_NETWORK') || 'testnet') !== 'testnet') return console.log('  Skipped: this is only automatic on Stellar Testnet.');
  const answer = await ask('  Create Testnet wallets and a sample company? [Y/n]: ');
  if (/^n/i.test(answer)) return;
  if (!run('npm run --silent stellar:setup')) console.log('\n  Stellar Testnet setup did not finish. Continuing without wallets. Try `npm run stellar:setup`, then `npm run seed -- --reset`.');
  console.log('');
  if (!run('npm run --silent seed')) throw new Error('The sample company could not be created. See the message above.');
}

try {
  console.log('Setting up CrewPay');
  if (get('JWT_SECRET').length < 32) set('JWT_SECRET', randomBytes(48).toString('base64url'));
  await setupAi();
  await setupDatabase();
  await setupDemoData();
  console.log('\nReady. Start it with `npm run dev`, then open http://localhost:3000');
} catch (error) {
  console.error(`\n${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  prompt?.close();
}
