import { Address, Keypair, Operation, scValToNative, xdr } from '@stellar/stellar-sdk';
import { BlastError } from '@blast-radius/engine';
import type { Board } from './board.js';
import type { Receipt, Sender } from './send.js';
import { DEPLOYED } from './testnet.js';

export interface Town {
  gate: string;
  vault: string;
  shop: string;
  club: string;
  lender: string;
}

/** Everybody in a practice town. The keys are for testnet only and hold play money. */
export interface People {
  owner: Keypair;
  witnessA: Keypair;
  witnessB: Keypair;
  alice: Keypair;
  bob: Keypair;
  carla: Keypair;
}

export type TownStep = 'money' | 'people' | 'contracts' | 'deposits' | 'shopping';

const XLM = 10_000_000n;
const i128 = (n: bigint) => xdr.ScVal.scvI128(new xdr.Int128Parts({ hi: 0n, lo: n }));

export const newPeople = (): People => {
  const [owner, witnessA, witnessB, alice, bob, carla] = Array.from({ length: 6 }, () => Keypair.random());
  return { owner: owner!, witnessA: witnessA!, witnessB: witnessB!, alice: alice!, bob: bob!, carla: carla! };
};

/** Asks Stellar's testnet faucet for play money. */
export async function fund(account: string): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const answer = await fetch(`https://friendbot.stellar.org/?addr=${account}`);
      if (answer.ok || answer.status === 400) return;
    } catch {
      // The faucet drops connections when it is busy.
    }
    await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
  }
  throw new BlastError('NETWORK', "Stellar's testnet faucet did not answer.", 'Wait a minute and try again.');
}

const call = (contract: string, fn: string, ...args: xdr.ScVal[]) => Operation.invokeContractFunction({ contract, function: fn, args });
const who = (key: Keypair) => new Address(key.publicKey()).toScVal();

/** Builds a new example town on testnet and lets three people use it, so there is something real to test. */
export async function buildTown(
  sender: Sender, people: People, board: Board, onStep: (step: TownStep, receipts: Receipt[]) => void = () => {},
): Promise<Town> {
  const { owner, witnessA, witnessB, alice, bob, carla } = people;
  await fund(owner.publicKey());
  onStep('money', []);

  const others = [witnessA, witnessB, alice, bob, carla];
  onStep('people', [await sender.send(owner, ...others.map((k) =>
    Operation.createAccount({ destination: k.publicKey(), startingBalance: '500' })))]);

  const config = xdr.ScVal.scvMap([
    ['admin', who(owner)], ['board', xdr.ScVal.scvBytes(await board.publicKey())], ['witness_a', who(witnessA)], ['witness_b', who(witnessB)],
  ].map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key as string), val: val as xdr.ScVal })));
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const created = await sender.send(owner, call(DEPLOYED.practice, 'create', config, xdr.ScVal.scvBytes(salt)));
  const town = scValToNative(created.value!) as Town;
  onStep('contracts', [created]);

  await useTown(sender, people, town, onStep);
  return town;
}

/** Real deposits and purchases. Three different accounts, so they can go at the same time. */
export async function useTown(sender: Sender, people: People, town: Town, onStep: (step: TownStep, receipts: Receipt[]) => void = () => {}) {
  const { alice, bob, carla } = people;
  onStep('deposits', await Promise.all([alice, bob, carla].map((person, i) =>
    sender.send(person, call(town.vault, 'deposit', who(person), i128(BigInt(100 + 50 * i) * XLM))))));
  onStep('shopping', await Promise.all([
    sender.send(alice, call(town.shop, 'buy', who(alice), i128(5n * XLM))),
    sender.send(bob, call(town.club, 'renew', who(bob), i128(3n * XLM))),
    sender.send(carla, call(town.lender, 'borrow', who(carla), i128(20n * XLM))),
  ]));
}
