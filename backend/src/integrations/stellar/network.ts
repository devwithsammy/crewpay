import { Asset, Networks, StrKey } from '@stellar/stellar-sdk';
import type { Currency } from '@crewpay/shared/constants';
import { env } from '../../config/env';

export interface NetworkConfig {
  id: 'testnet' | 'public' | 'local';
  label: string;
  passphrase: string;
  horizonUrl: string;
  /** The only USDC that counts. Assets are matched on code AND issuer, never on the ticker. */
  usdcIssuer: string | null;
  explorer: string | null;
}

// Circle's published issuers: https://developers.circle.com/stablecoins/usdc-contract-addresses
const DEFAULTS: Record<NetworkConfig['id'], Omit<NetworkConfig, 'id'>> = {
  testnet: {
    label: 'Stellar Testnet',
    passphrase: Networks.TESTNET,
    horizonUrl: 'https://horizon-testnet.stellar.org',
    usdcIssuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
    explorer: 'https://stellar.expert/explorer/testnet',
  },
  public: {
    label: 'Stellar Mainnet',
    passphrase: Networks.PUBLIC,
    horizonUrl: 'https://horizon.stellar.org',
    usdcIssuer: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
    explorer: 'https://stellar.expert/explorer/public',
  },
  local: {
    label: 'Local Stellar network',
    passphrase: Networks.STANDALONE,
    horizonUrl: 'http://localhost:8000',
    usdcIssuer: null,
    explorer: null,
  },
};

export function network(): NetworkConfig {
  const config = env();
  const id = config.STELLAR_NETWORK;
  if (id === 'public' && config.STELLAR_ALLOW_MAINNET !== 'true') {
    throw new Error('STELLAR_NETWORK=public moves real money. Set STELLAR_ALLOW_MAINNET=true to confirm.');
  }
  const usdcIssuer = config.STELLAR_USDC_ISSUER ?? DEFAULTS[id].usdcIssuer;
  if (usdcIssuer && !StrKey.isValidEd25519PublicKey(usdcIssuer)) throw new Error('STELLAR_USDC_ISSUER is not a valid address.');
  return { id, ...DEFAULTS[id], usdcIssuer, horizonUrl: config.STELLAR_HORIZON_URL ?? DEFAULTS[id].horizonUrl };
}

export function assetFor(currency: Currency): Asset {
  if (currency === 'XLM') return Asset.native();
  const { usdcIssuer } = network();
  if (!usdcIssuer) throw new Error('No USDC issuer is configured for this network.');
  return new Asset('USDC', usdcIssuer);
}

export const issuerFor = (currency: Currency) => (currency === 'USDC' ? network().usdcIssuer ?? undefined : undefined);

export function explorerTxUrl(hash: string): string {
  const { explorer, horizonUrl } = network();
  return explorer ? `${explorer}/tx/${hash}` : `${horizonUrl}/transactions/${hash}`;
}

export const isStellarAddress = (value: string) => StrKey.isValidEd25519PublicKey(value);
