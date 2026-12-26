import '@fontsource/big-shoulders-stencil/latin-800.css';
import '@fontsource/atkinson-hyperlegible-next/latin-400.css';
import '@fontsource/atkinson-hyperlegible-next/latin-700.css';
import '@fontsource/atkinson-hyperlegible-mono/latin-400.css';
import './style.css';
import './guard.css';
import { NETWORKS, TESTNET, type PlannedCall } from '@blast-radius/engine';
import { DEPLOYED, type Town } from '@blast-radius/lock';
import demo from './demo-town.json';
import { Desk } from './desk.js';
import { $ } from './dom.js';
import { GuardRoom } from './guard-room.js';
import { Lab, type Job } from './lab.js';
import { LockRoom } from './lock-room.js';
import { PracticeRoom } from './practice-room.js';
import { CODE_NAME, type CodeName } from './words.js';

const lab = new Lab();
const town: Town = demo.town;
lab.showTown(town);
lab.stage.reset();

/** On a phone the crash happens below the buttons. */
const showStage = () => {
  const stage = $('#stage');
  if (stage.getBoundingClientRect().bottom > innerHeight + 40) stage.scrollIntoView({ block: 'center' });
};

/** Brings the verdict on screen after the hit, and keeps the crash in view when both fit. */
const showVerdict = () => {
  const hidden = (selector: string) => $(selector).getBoundingClientRect().bottom + 20 - innerHeight;
  const free = $('#stage').getBoundingClientRect().top - 8;
  const by = Math.min(hidden('#verdict-more'), Math.max(free, hidden('#verdict')));
  if (by > 0) scrollBy({ top: by });
};

async function test(job: Job): Promise<void> {
  // People who scroll on their own during the test keep their place.
  let moved = false;
  const over = new AbortController();
  for (const sign of ['wheel', 'touchmove', 'keydown']) addEventListener(sign, () => { moved = true; }, { passive: true, signal: over.signal });
  const report = await lab.run(job);
  over.abort();
  if (report && !moved) showVerdict();
}

const crates = $<HTMLFormElement>('#crates');
const chosen = () => {
  const code = new FormData(crates).get('code') as CodeName | 'sabotage';
  return code === 'sabotage' ? { newCode: code, name: 'the broken code' } : { newCode: DEPLOYED.codes[code], name: CODE_NAME[code] };
};

crates.addEventListener('change', () => lab.clear(town, `Ready to test ${chosen().name}.`));
crates.addEventListener('submit', (event) => {
  event.preventDefault();
  const job = { network: TESTNET, contract: town.vault, town, plan: demo.plan as PlannedCall[], ...chosen() };
  showStage();
  void test(job);
});

$<HTMLFormElement>('#own-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = new FormData(event.target as HTMLFormElement);
  const network = NETWORKS[form.get('network') as string]!;
  $('#stage').scrollIntoView();
  void test({ network, contract: String(form.get('contract')).trim(), newCode: String(form.get('code')).trim() || 'sabotage' });
});

new LockRoom($<HTMLElement>('#lock-room'), lab);

const desk = new Desk();
new PracticeRoom($<HTMLElement>('#practice-room'), desk);
const guard = new GuardRoom($<HTMLElement>('#guard-room'), desk);
$<HTMLFormElement>('#guard-form').addEventListener('submit', (event) => {
  event.preventDefault();
  guard.show(String(new FormData(event.target as HTMLFormElement).get('project')));
});
