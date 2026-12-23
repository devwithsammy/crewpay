const TRANSACTION: Record<string, string> = {
  tx_bad_seq: 'Another transaction from this wallet went through first. Prepare the payment again.',
  tx_too_late: 'The signing window closed before the payment reached the network. Prepare it again.',
  tx_bad_auth: 'The wallet signature was not accepted. Check that you signed with the treasury wallet.',
  tx_bad_auth_extra: 'The transaction carried a signature the network did not expect.',
  tx_insufficient_balance: 'The wallet does not hold enough XLM to cover the network fee.',
  tx_insufficient_fee: 'The network is busy and the fee was too low. Try submitting again.',
  tx_no_source_account: 'The paying wallet does not exist on this network.',
  tx_failed: 'The network rejected this payment. No money moved.',
};

const OPERATION: Record<string, string> = {
  op_underfunded: 'The wallet did not hold enough funds.',
  op_no_destination: 'The recipient wallet has not been activated.',
  op_no_trust: 'The recipient wallet is not set up to receive this asset.',
  op_line_full: 'The recipient wallet cannot hold this much of the asset.',
  op_not_authorized: 'The recipient is not authorized to hold this asset.',
  op_src_no_trust: 'The paying wallet is not set up for this asset.',
  op_src_not_authorized: 'The paying wallet is not authorized to send this asset.',
};

export const describeTransactionCode = (code: string) => TRANSACTION[code] ?? `The network returned ${code}.`;
export const describeOperationCode = (code: string) => OPERATION[code] ?? `The network returned ${code}.`;
