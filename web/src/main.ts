import '@fontsource/big-shoulders-stencil/latin-800.css';
import '@fontsource/atkinson-hyperlegible-next/latin-400.css';
import '@fontsource/atkinson-hyperlegible-next/latin-700.css';
import '@fontsource/atkinson-hyperlegible-mono/latin-400.css';
import './style.css';
import { NETWORKS, TESTNET, type PlannedCall } from '@blast-radius/engine';
import { DEPLOYED, type Town } from '@blast-radius/lock';
import demo from './demo-town.json';
import { $ } from './dom.js';
import { Lab } from './lab.js';
import { LockRoom } from './lock-room.js';

const lab = new Lab();
const town: Town = demo.town;
lab.showTown(town);
lab.stage.reset();

/** On a phone the crash happens below the buttons. */
const showStage = () => {
  const stage = $('#stage');
  if (stage.getBoundingClientRect().bottom > innerHeight + 40) stage.scrollIntoView({ block: 'center' });
};

const codes = DEPLOYED.codes as Record<string, string>;
$<HTMLFormElement>('#crates').addEventListener('submit', (event) => {
  event.preventDefault();
  const choice = new FormData(event.target as HTMLFormElement).get('code') as string;
  showStage();
  void lab.run({
    network: TESTNET, contract: town.vault, newCode: codes[choice] ?? 'sabotage', town, plan: demo.plan as PlannedCall[],
  });
});

$<HTMLFormElement>('#own-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = new FormData(event.target as HTMLFormElement);
  const network = NETWORKS[form.get('network') as string]!;
  $('#stage').scrollIntoView();
  void lab.run({ network, contract: String(form.get('contract')).trim(), newCode: String(form.get('code')).trim() || 'sabotage' });
});

new LockRoom($<HTMLElement>('#lock-room'), lab);
