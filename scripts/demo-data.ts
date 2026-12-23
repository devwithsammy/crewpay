/** Sample people and bills. Pay is small so that a faucet drip of test USDC covers it. */
export const DEMO_EMPLOYEES = [
  { key: 'amara', fullName: 'Amara Osei', jobTitle: 'Lead engineer', department: 'Engineering', employmentType: 'employee', amount: '4.50' },
  { key: 'john', fullName: 'John Mercer', jobTitle: 'Product designer', department: 'Design', employmentType: 'contractor', amount: '3.80' },
  { key: 'lucia', fullName: 'Lucía Fernández', jobTitle: 'Backend engineer', department: 'Engineering', employmentType: 'employee', amount: '4.20' },
  { key: 'kenji', fullName: 'Kenji Watanabe', jobTitle: 'Growth marketer', department: 'Marketing', employmentType: 'employee', amount: '3.50' },
  { key: 'priya', fullName: 'Priya Raman', jobTitle: 'Operations manager', department: 'Operations', employmentType: 'employee', amount: '3.75' },
] as const;

export const DEMO_VENDORS = [
  { key: 'northwind', name: 'Northwind Hosting', category: 'Infrastructure', email: 'billing@northwind.example' },
  { key: 'papertrail', name: 'Papertrail Studio', category: 'Marketing', email: 'accounts@papertrail.example' },
  { key: 'ledgerly', name: 'Ledgerly Software', category: 'Software', email: 'invoices@ledgerly.example' },
] as const;

/** dueIn is days from the day the demo is seeded. */
export const DEMO_INVOICES = [
  { vendor: 'northwind', invoiceNumber: 'NW-2041', amount: '2.40', dueIn: 9, category: 'Infrastructure', description: 'Cloud hosting, monthly plan' },
  { vendor: 'papertrail', invoiceNumber: 'PS-118', amount: '3.10', dueIn: -4, category: 'Marketing', description: 'Launch page illustrations' },
  { vendor: 'ledgerly', invoiceNumber: 'LS-7730', amount: '1.25', dueIn: 21, category: 'Software', description: 'Accounting software, 5 seats' },
] as const;

/** Past spending per month, oldest first. Recorded as sample data, with no transaction hash. */
export const DEMO_HISTORY = [
  { northwind: '2.10', papertrail: null, ledgerly: '1.25', travel: null },
  { northwind: '2.10', papertrail: '1.80', ledgerly: '1.25', travel: '2.60' },
  { northwind: '2.25', papertrail: null, ledgerly: '1.25', travel: null },
  { northwind: '2.25', papertrail: '2.90', ledgerly: '1.25', travel: null },
  { northwind: '2.40', papertrail: null, ledgerly: '1.25', travel: '1.95' },
] as const;
