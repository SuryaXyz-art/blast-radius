import { Networks } from '@stellar/stellar-sdk';

export interface RunnerContract {
  id: string;
  /** `router-v0` entries have no "may fail" flag. Our own runner uses the v1 layout. */
  layout: 'router-v1' | 'router-v0';
}

export interface NetworkConfig {
  name: string;
  passphrase: string;
  rpcUrls: string[];
  /** Tried in order; the first one that is live is used. */
  runners: RunnerContract[];
}

/** Public multi-call contract by Creit Tech: https://github.com/Creit-Tech/Stellar-Router-Contract */
const ROUTER_V1 = 'CCM23MFAJHDWUMF3IM3UPUI4ZUFFKX6OWJNJRUKO2W6MUTQNQWWFH7DC';
const ROUTER_V0 = 'CBZV3HBP672BV7FF3ZILVT4CNPW3N5V2WTJ2LAGOAYW5R7L2D5SLUDFZ';

export const MAINNET: NetworkConfig = {
  name: 'mainnet',
  passphrase: Networks.PUBLIC,
  rpcUrls: [
    'https://mainnet.sorobanrpc.com',
    'https://rpc.lightsail.network',
    'https://soroban-rpc.mainnet.stellar.gateway.fm',
  ],
  runners: [
    { id: ROUTER_V1, layout: 'router-v1' },
    { id: ROUTER_V0, layout: 'router-v0' },
  ],
};

export const TESTNET: NetworkConfig = {
  name: 'testnet',
  passphrase: Networks.TESTNET,
  rpcUrls: ['https://soroban-testnet.stellar.org'],
  runners: [{ id: 'CBEZWINPITMWHWBZEP42W7W44EXT6YNPM3JVN2SQOVWXH35U2JL2OM3L', layout: 'router-v1' }],
};

export const NETWORKS: Record<string, NetworkConfig> = { mainnet: MAINNET, testnet: TESTNET };
