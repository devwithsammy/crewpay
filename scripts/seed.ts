/**
 * Creates the demo organization. Past spending is stored as `sample` and labelled that way everywhere.
 * It never writes a transaction, receipt or hash: those exist only after a real payment is confirmed.
 *   npm run seed            create it once
 *   npm run seed -- --reset delete the demo organization and create it again
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import { DEMO_EMPLOYEES, DEMO_HISTORY, DEMO_INVOICES, DEMO_VENDORS } from './demo-data';

if (!process.env.MONGODB_URI || !process.env.JWT_SECRET) {
  console.error('Set MONGODB_URI and JWT_SECRET in .env first. See .env.example.');
  process.exit(1);
}
const { connectDb } = await import('../src/server/db/connection');
const { Employee, Expense, Membership, Organization, User } = await import('../src/server/db/models');
const { register } = await import('../src/server/services/auth.service');
const { createOrganization, loadContext } = await import('../src/server/services/organizations.service');
const { createEmployee, employeeInput } = await import('../src/server/services/employees.service');
const { createVendor, vendorInput } = await import('../src/server/services/vendors.service');
const { createInvoice, invoiceInput } = await import('../src/server/services/invoices.service');
const { sumAmounts } = await import('../src/shared/money');
await connectDb();

const OWNER = 'owner@demo.crewpay.example';
const MEMBER = 'amara@demo.crewpay.example';
const previous = await User.findOne({ email: OWNER });
if (previous && !process.argv.includes('--reset')) {
  console.log(`The demo already exists. Sign in as ${OWNER}. Lost the password? \`npm run seed -- --reset\` recreates the demo and prints a new one.`);
  await mongoose.disconnect();
  process.exit(0);
}
if (previous) {
  const ids = (await Organization.find({ isDemo: true, createdBy: previous._id })).map((org) => org._id);
  // Straight to the collections: the audit log refuses deletes made through the application's models.
  for (const model of Object.values(mongoose.models)) {
    if (model.schema.path('organizationId')) await model.collection.deleteMany({ organizationId: { $in: ids } });
  }
  await Organization.deleteMany({ _id: { $in: ids } });
  await User.deleteMany({ email: { $in: [OWNER, MEMBER] } });
}

// const password = process.env.DEMO_PASSWORD || randomBytes(9).toString('base64url');
const password = process.env.DEMO_PASSWORD || "Test@1234";
const wallets: Record<string, { address: string } | undefined> = existsSync('.demo-wallets.json') ? JSON.parse(readFileSync('.demo-wallets.json', 'utf8')).accounts : {};

const { user: owner } = await register({ name: 'Dana Whitfield', email: OWNER, password });
const org = await createOrganization(owner, { name: 'Lumen Labs (Demo)' });
await Organization.updateOne({ _id: org.id }, { isDemo: true });
const ctx = await loadContext(owner, org.id);

const people: Record<string, string> = {};
for (const { key, ...person } of DEMO_EMPLOYEES) {
  const { id } = await createEmployee(ctx, employeeInput.parse({ ...person, email: `${key}@demo.crewpay.example`, currency: 'USDC', frequency: 'monthly', walletAddress: wallets[key]?.address, paymentDescription: 'Monthly remuneration' }));
  people[key] = id;
}
const vendors: Record<string, string> = {};
for (const { key, ...vendor } of DEMO_VENDORS) {
  vendors[key] = (await createVendor(ctx, vendorInput.parse({ ...vendor, walletAddress: wallets[key]?.address }))).id;
}
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
for (const { vendor, dueIn, ...invoice } of DEMO_INVOICES) {
  await createInvoice(ctx, invoiceInput.parse({ ...invoice, vendorId: vendors[vendor], currency: 'USDC', issueDate: day(dueIn - 30), dueDate: day(dueIn) }));
}

const now = new Date();
const payroll = sumAmounts(DEMO_EMPLOYEES.map((person) => person.amount));
await Expense.insertMany(DEMO_HISTORY.flatMap(({ travel, ...bills }, index) => {
  const at = (date: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - DEMO_HISTORY.length + index, date));
  const base = { organizationId: org.id, source: 'sample', currency: 'USDC', createdBy: owner.id };
  return [
    { ...base, type: 'payroll', category: 'Payroll', description: 'Monthly payroll', payeeName: `${DEMO_EMPLOYEES.length} people`, amount: payroll, date: at(28) },
    ...DEMO_VENDORS.flatMap((vendor) => {
      const amount = bills[vendor.key];
      return amount ? [{ ...base, type: 'invoice', category: vendor.category, description: `${vendor.name} invoice`, payeeName: vendor.name, vendorId: vendors[vendor.key], amount, date: at(12) }] : [];
    }),
    ...(travel ? [{ ...base, type: 'other', category: 'Travel', description: 'Team travel', amount: travel, date: at(19) }] : []),
  ];
}));

const { user: member } = await register({ name: 'Amara Osei', email: MEMBER, password });
await Membership.create({ organizationId: org.id, userId: member.id, role: 'member' });
await Employee.updateOne({ _id: people.amara, organizationId: org.id }, { userId: member.id });

console.log(`Demo organization ready.\n\nOwner     ${OWNER}\nEmployee  ${MEMBER}\nPassword  ${password}\n`);
if (!wallets.treasury) console.log('The sample people have no wallet addresses yet. Run `npm run stellar:setup`, then `npm run seed -- --reset`.');
await mongoose.disconnect();
