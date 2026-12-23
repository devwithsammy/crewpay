# CrewPay

**Your team's finance department, powered by Stellar.**

CrewPay runs payroll, pays vendors, tracks invoices and reports spending for small teams. You can use the screens, or tell the AI agent what you need: "Pay everyone their salaries for this month." The agent prepares the work. A person approves it and signs in their own wallet. CrewPay then checks the Stellar ledger before it calls anything paid.

```
instruction → preview → approval → signature in your wallet → ledger check → receipts
```

## What it does

| Area | Details |
|---|---|
| Organizations | Several workspaces per person, invitations by link, four roles (owner, admin, approver, member) enforced on the server |
| Team | Employees and contractors, pay amount, schedule and currency, wallet, notes, payment history |
| Payroll | Fills in everyone's pay, bonuses and deductions, wallet and balance checks, up to 100 payments per transaction, partial-failure handling and retry |
| Invoices | Vendors, PDF or photo upload, automatic reading (needs an OpenRouter key), overdue tracking, payment |
| Approvals | One approval, two approvals, owner only, or admin and owner |
| Stellar | USDC and XLM, Testnet by default, Freighter, Albedo, or copy-and-paste signing with any wallet |
| Receipts | One per recipient, PDF, print, share link that can be turned off |
| Reports | Filters, charts, CSV and PDF, with ledger-confirmed amounts separated from manual and sample ones |
| Activity log | Append-only through the application |

## How to run

You need Node.js 22.9 or later, and either Docker (running) or a free [MongoDB Atlas](https://www.mongodb.com/atlas) cluster.

```bash
git clone https://github.com/devwithsammy/crewpay.git
cd crewpay
npm install
npm run demo      # sets everything up, then starts the API and http://localhost:3000
```

No API key is needed. `npm run demo` writes `backend/.env`, starts MongoDB in Docker, creates funded Stellar Testnet wallets, adds a sample company and **prints the login**. It takes a minute or two.

Then sign in at <http://localhost:3000> with either demo account:

| Account | Email | Password |
|---|---|---|
| Owner | `owner@demo.crewpay.example` | `Test@1234` |
| Employee | `amara@demo.crewpay.example` | `Test@1234` |

The owner sees everything and can approve payments. The employee sees only their own pay and receipts. If you set a different `DEMO_PASSWORD`, use that instead.

To use a real AI model, or an Atlas database, run the guided version instead:

```bash
npm run setup     # asks for an OpenRouter key and checks it; press Enter to skip
npm run dev
```

Run every command from the top folder. `npm run dev` starts both halves: the API on port 4000 and the web app on port 3000. To start one on its own, use `npm run dev -w backend` or `npm run dev -w frontend`.

You can run `npm run setup` again at any time. It keeps what is already in `backend/.env`. `npm run check:env` tests each connection.

### Run the production version

`npm run demo` starts the development version. For faster pages, stop it and run the built version. It uses the same settings and data, so run `npm run demo` or `npm run setup` once first.

```bash
npm run build
npm start         # http://localhost:3000
```

### API documentation

With the app running, open <http://localhost:4000/docs>. Sign in there with `POST /auth/login`, then try any endpoint. The same description is at <http://localhost:4000/openapi.json>, ready to import into Postman or Bruno.

Request formats come from the validators the API itself uses, and `npm test` fails when a route is not documented. To document a new route, add it to `backend/src/docs/openapi.ts`.

### What is real and what is mocked

| Part | Without an OpenRouter key (demo mode) | With a key |
|---|---|---|
| AI agent | **Mocked.** A script matches a few example requests by keyword and calls the real tools. It says when it does not understand | Any OpenRouter model that supports tools |
| Invoice reading | **Mocked.** Recognises only [`sample-invoice.pdf`](frontend/public/sample-invoice.pdf) | Reads PDFs and photos |
| Payroll, approvals, roles, receipts, reports | Real | Real |
| Stellar wallets, balances, payments, ledger checks | Real, on Testnet | Real, on Testnet |
| Past spending in the sample company | Sample data, labelled in the app | Same |

The app shows a notice on the agent page whenever demo mode is on.

### Choosing a model

[OpenRouter](https://openrouter.ai) gives access to models from many providers with one key. Set `OPENROUTER_MODEL` to any [model that supports tools](https://openrouter.ai/models?supported_parameters=tools), for example `anthropic/claude-opus-5.6` (default) or `google/gemini-helium`. `openrouter/free` costs nothing, but it picks a different free model each time, so answers vary and there is a daily limit.

### Environment variables

The backend reads `backend/.env`:

| Variable | Needed | Purpose |
|---|---|---|
| `MONGODB_URI` | Yes | Database connection string |
| `JWT_SECRET` | Yes | Signs sessions. 32 characters or more |
| `OPENROUTER_API_KEY` | No | Turns on the real AI agent and invoice reading. Without it, demo mode |
| `OPENROUTER_MODEL` | No | Any OpenRouter model that supports tools |
| `PORT` | No | Port the API listens on. Default 4000 |
| `APP_URL` | When deployed | Public address of the frontend, used in invitation links and for secure cookies |
| `STELLAR_NETWORK` | No | `testnet` (default), `public` or `local` |
| `STELLAR_ALLOW_MAINNET` | For Mainnet | Must be exactly `true`, or the app refuses to use `public` |
| `STELLAR_HORIZON_URL` | No | Your own Horizon server |
| `STELLAR_USDC_ISSUER` | Only for `local` | Defaults to Circle's issuer on Testnet and Mainnet |
| `STELLAR_MAX_FEE_PER_OP` | No | Fee ceiling per payment, in stroops |
| `DEMO_PASSWORD` | No | Password for the demo accounts. Default `Test@1234`. Choose your own before seeding a public site. After changing it, run `npm run seed -- --reset` |

The frontend has one setting, in `frontend/.env.local`. It is read when Next.js starts and when it builds:

| Variable | Needed | Purpose |
|---|---|---|
| `API_URL` | When deployed | Where the API runs. Default `http://127.0.0.1:4000` |

The wallet signing key is not on either list because the server never has one.

## Demo on Stellar Testnet

`npm run demo` and `npm run setup` both prepare this. To repeat the steps on their own: `npm run stellar:setup` funds throwaway accounts, adds USDC trustlines and buys 100 test USDC, and `npm run seed -- --reset` recreates the sample company and prints new logins.

1. Check that setup printed a USDC balance. If it could not buy any, open <https://faucet.circle.com>, choose USDC on Stellar Testnet, and send it to the treasury address. The sample payroll needs about 20 USDC.
2. Copy the treasury `secret` from `backend/.demo-wallets.json` into Freighter (set to Test Net) or Albedo. These accounts are for testing only, and the file is ignored by git.
3. Sign in as the demo owner. In **Settings**, connect the treasury wallet. The balance is read from the ledger.
4. In **AI Agent**, choose "Pay everyone their salaries for this month". This works in demo mode too.
5. Check the names, amounts, wallets and fee, then approve.
6. Sign in your wallet. CrewPay submits the transaction and waits until the ledger shows it.
7. Open the transaction on Stellar Expert from the payment page.
8. Open a receipt, download the PDF, and share the link.
9. See **Overview**, **Expenses** and **Reports** update.
10. In **Invoices**, request payment for a sample invoice and repeat the approval.
11. Sign in as the demo employee to see only their own payments and receipts.
12. Open **Settings → Activity log** to see who did what.

Sample history is stored as `sample`, labelled in the app and in reports, and has no transaction hash or receipt. `npm run seed -- --reset` deletes and recreates the demo organization only.

### Offline, with a private Stellar network

```bash
docker compose --profile local-network up -d
# in backend/.env: STELLAR_NETWORK=local
npm run stellar:setup   # also issues test USDC and prints STELLAR_USDC_ISSUER for backend/.env
npm run seed
```

Wallet apps cannot reach a private network. Choose **Another wallet** and sign the copied transaction yourself.

## Deploy

The two halves deploy separately, from the same repository. Create a MongoDB Atlas cluster first and allow connections from the backend's host.

**Backend**, on any host that keeps a Node.js process running (Render, Railway, Fly.io, a VPS):

1. Root directory: the top of the repository. Build: `npm install --include=dev && npm run build -w backend`. Start: `npm start -w backend`.
2. Set `MONGODB_URI`, `JWT_SECRET`, `NODE_ENV=production`, `APP_URL` (the frontend's address, with `https://`) and, for a real AI model, `OPENROUTER_API_KEY`.

**Frontend**, on Vercel or any Node.js host:

1. On Vercel, set the root directory to `frontend` and keep files outside it included, because it uses `shared`.
2. Set `API_URL` to the backend's address, then deploy. Changing it later needs a new build.

If you want the demo data, run `npm run seed` from your machine with the same `MONGODB_URI`.

For Mainnet, set `STELLAR_NETWORK=public` and `STELLAR_ALLOW_MAINNET=true`. Have the code reviewed and test with small amounts first: Mainnet has not been tested.

## How it is built

Three npm workspaces, installed together with one `npm install`:

```
frontend           Next.js web app
  src/app          pages
  src/components   interface
backend            Express REST API, at /api/v1
  src/server.ts    starts the server; app.ts builds the Express app
  src/routes       addresses, input checks, and which service answers
  src/middleware   sessions, organization membership, cross-site protection, uploads, errors
  src/services     rules and permissions; every call carries the caller's organization and role
  src/repositories every query is scoped to one organization
  src/agent        the tools the model may use, its instructions, and the loop
  src/integrations stellar, ai (OpenRouter and the demo script), pdf
  src/docs         the API documentation at /docs
  src/contract.ts  the types the frontend may import, and nothing else
  scripts          setup, demo data, checks
shared             money, permissions, periods and constants used on both sides
```

The browser only talks to the frontend, which forwards `/api/v1/*` to the backend. Session cookies stay first-party and the API needs no CORS.

### How a payment stays correct

- **Money is never a floating-point number.** Amounts are decimal strings and integer stroops. USDC and XLM are never added together.
- **USDC means one issuer.** Assets are matched on code and issuer, so a look-alike "USDC" is refused.
- **The hash is stored before you sign.** The server submits only a transaction that matches the hash it prepared and carries a valid signature.
- **Confirmed means found on the ledger.** Success is recorded after a separate lookup, never from the submission response alone.
- **No double payments.** A payroll period or invoice can have one live payment. A replacement transaction is built only when the earlier one can no longer reach the ledger. Unique database indexes back this up.
- **Approvals are tied to content.** Each one records a digest of the recipients and amounts that person saw.
- **Wallets are proven.** Connecting one needs a signature on a single-use challenge that cannot move money.

### What the agent can and cannot do

The agent has a fixed set of tools, filtered by the user's role, and permission is checked again on every call. It can look things up, prepare drafts and send them for approval. No tool can approve, sign or send, and it never sees a key. Its payment cards are live records from the database, not text written by the model.

## Tests

```bash
npm run typecheck && npm run lint
npm test                               # 51 tests; needs MongoDB
npm run test:network                   # 10 end-to-end payment tests on the local network
NETWORK_TEST=testnet npm run test:network   # the same tests on public Testnet, about 2 minutes
```

`test:network` uses real accounts, signatures and ledger lookups. It covers double clicks, a wrong signer, altered transactions, partial failure and retry, look-alike assets, a wallet that submits by itself, insufficient funds and batches over 100 people.

## Verified transactions

Made through CrewPay's own screens on public Stellar Testnet, with Circle's test USDC. Follow a link to check it. Stellar resets Testnet from time to time, which erases old transactions.

| What | Amount | Hash |
|---|---|---|
| December payroll, 5 people in one transaction | 20.75 USDC | [`5e3f46db…e3ee24cb`](https://stellar.expert/explorer/testnet/tx/5e3f46db48b95feefca22b8c935b8522873d98dbae7b9326d2da4579e3ee24cb) |
| Vendor invoice LS-7730 | 1.25 USDC | [`092df59c…863cd2d4`](https://stellar.expert/explorer/testnet/tx/092df59c2a440292baf349a651d8e709dd12bc3704806cf57ec19b63863cd2d4) |

## Limits

- **Mainnet** can be configured but has not been tested.
- **Wallets:** signing is verified with copy-and-paste. Freighter and Albedo use their official libraries but have not been tried with the real wallets.
- **Agent:** the loop, tools and permissions are tested with a scripted model, and the OpenRouter client against a fake server. It has not yet been run against live OpenRouter models.
- **Invitations** are links you send yourself. CrewPay does not send email, and there is no password reset yet.
- **Recipients** need a funded account, plus a USDC trustline for USDC. CrewPay checks this first and tells you who is not ready.
- **Payroll** does not work out taxes and does not run on a schedule. Someone starts each run.
- **Multi-signature** treasury accounts that need several wallet signatures are not supported.
- **Uploads** are kept in MongoDB, up to 4 MB each.
- **The activity log** is append-only through the app. Someone with direct database access could still change it.

## License

MIT
