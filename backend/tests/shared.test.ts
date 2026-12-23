import { describe, expect, it } from 'vitest';
import { formatMoney, fromStroops, isValidAmount, sumAmounts, toStroops } from '@crewpay/shared/money';
import { currentPeriod, isoWeek, isValidPeriod, periodLabel } from '@crewpay/shared/period';
import { can, canApprove, outstandingApprovals } from '@crewpay/shared/permissions';

describe('money', () => {
  it('is exact where floats are not', () => {
    expect(sumAmounts(['0.1', '0.2'])).toBe('0.30');
    expect(sumAmounts(Array(3).fill('0.0000001'))).toBe('0.0000003');
    expect(fromStroops(toStroops('922337203685.4775807'))).toBe('922337203685.4775807');
  });
  it('rejects anything Stellar could not carry', () => {
    for (const bad of ['-1', '1e3', '1,000', '1.12345678', '', ' ', 'NaN', '922337203685.4775808', '٣']) expect(isValidAmount(bad), bad).toBe(false);
  });
  it('formats for people', () => {
    expect(formatMoney('1234567.5', 'USDC')).toBe('1,234,567.50 USDC');
    expect(formatMoney('-1200.00')).toBe('-1,200.00');
  });
});

describe('periods', () => {
  it('uses ISO weeks across year boundaries', () => {
    expect(isoWeek(new Date('2027-01-01T00:00:00Z'))).toBe('2026-W53');
    expect(isoWeek(new Date('2024-12-30T00:00:00Z'))).toBe('2025-W01');
  });
  it('labels and validates', () => {
    expect(currentPeriod('monthly', new Date('2026-12-23T10:00:00Z'))).toBe('2026-12');
    expect(periodLabel('monthly', '2026-12')).toBe('December 2026');
    expect(isValidPeriod('monthly', '2026-13')).toBe(false);
  });
});

describe('roles', () => {
  it('keeps duties apart', () => {
    expect(can('admin', 'payments:create')).toBe(true);
    expect(can('admin', 'payments:execute')).toBe(false);
    expect(can('approver', 'payments:create')).toBe(false);
    expect(can('member', 'finance:view')).toBe(false);
    expect(canApprove('admin', 'single')).toBe(false);
  });
  it('evaluates each approval policy', () => {
    expect(outstandingApprovals('single', [])).toHaveLength(1);
    expect(outstandingApprovals('single', ['approver'])).toHaveLength(0);
    expect(outstandingApprovals('two', ['owner'])).toHaveLength(1);
    expect(outstandingApprovals('two', ['owner', 'approver'])).toHaveLength(0);
    expect(outstandingApprovals('owner', ['approver'])).toHaveLength(1);
    expect(outstandingApprovals('admin_and_owner', ['admin'])).toEqual(['an owner']);
    expect(outstandingApprovals('admin_and_owner', ['admin', 'owner'])).toHaveLength(0);
  });
});
