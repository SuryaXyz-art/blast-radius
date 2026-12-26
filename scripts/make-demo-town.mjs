// Builds the shared example town that the web page opens with, and saves its test plan.
import { writeFile } from 'node:fs/promises';
import { crashTest, RpcGateway, TESTNET } from '../engine/dist/index.js';
import { buildTown, DEPLOYED, newPeople, Sender, SoftwareBoard } from '../lock/dist/index.js';

const town = await buildTown(new Sender(TESTNET), newPeople(), new SoftwareBoard(), (step) => console.log(`built ${step}`));
const report = await crashTest({ network: TESTNET, contract: town.vault, newCode: DEPLOYED.codes.vaultBad, gateway: new RpcGateway(TESTNET, { perServer: 4, gapMs: 60 }) });
const file = new URL('../web/src/demo-town.json', import.meta.url);
await writeFile(file, `${JSON.stringify({ town, plan: report.plan }, null, 1)}\n`);
console.log(report.summary, town);
