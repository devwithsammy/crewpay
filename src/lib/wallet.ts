'use client';

export type WalletProvider = 'freighter' | 'albedo' | 'manual';
export const WALLET_NAMES: Record<WalletProvider, string> = { freighter: 'Freighter', albedo: 'Albedo', manual: 'Another wallet' };
export interface SignRequest { xdr: string; networkPassphrase: string; address: string }

const reason = (error: unknown, fallback: string) => {
  const message = (error as { message?: unknown } | undefined)?.message;
  return new Error(typeof message === 'string' && message ? message : fallback);
};
const albedoNetwork = (passphrase: string) => {
  if (passphrase.startsWith('Test SDF Network')) return 'testnet';
  if (passphrase.startsWith('Public Global')) return 'public';
  throw new Error('Albedo works on Stellar Testnet and Mainnet only.');
};

/** Asks the wallet which account to use. Secret keys stay in the wallet. */
export async function requestAddress(provider: 'freighter' | 'albedo', networkPassphrase: string): Promise<string> {
  if (provider === 'albedo') {
    albedoNetwork(networkPassphrase);
    const { default: albedo } = await import('@albedo-link/intent');
    return (await albedo.publicKey({}).catch((error) => { throw reason(error, 'Albedo did not share an address.'); })).pubkey;
  }
  const freighter = await import('@stellar/freighter-api');
  if (!(await freighter.isConnected()).isConnected) throw new Error('Freighter was not found in this browser. Install it from freighter.app, or choose another way to connect.');
  const access = await freighter.requestAccess();
  if (access.error || !access.address) throw reason(access.error, 'Freighter did not share an address.');
  const details = await freighter.getNetworkDetails();
  if (details.networkPassphrase !== networkPassphrase) throw new Error(`Freighter is on a different network (${details.network || 'unknown'}). Switch it, then try again.`);
  return access.address;
}

export async function signWithWallet(provider: 'freighter' | 'albedo', { xdr, networkPassphrase, address }: SignRequest): Promise<string> {
  if (provider === 'albedo') {
    const { default: albedo } = await import('@albedo-link/intent');
    const result = await albedo.tx({ xdr, pubkey: address, network: albedoNetwork(networkPassphrase), submit: false })
      .catch((error) => { throw reason(error, 'The transaction was not signed.'); });
    return result.signed_envelope_xdr;
  }
  const freighter = await import('@stellar/freighter-api');
  const result = await freighter.signTransaction(xdr, { networkPassphrase, address });
  if (result.error || !result.signedTxXdr) throw reason(result.error, 'The transaction was not signed.');
  return result.signedTxXdr;
}
