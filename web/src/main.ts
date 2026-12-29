import '@fontsource/big-shoulders-stencil/latin-800.css';
import '@fontsource/atkinson-hyperlegible-next/latin-400.css';
import '@fontsource/atkinson-hyperlegible-next/latin-700.css';
import '@fontsource/atkinson-hyperlegible-mono/latin-400.css';
import './style.css';
import './guard.css';
import { NETWORKS, TESTNET, type PlannedCall } from '@blast-radius/engine';
import { DEPLOYED, type Town } from '@blast-radius/lock';
import demo from './demo-town.json';
import { BoardSign } from './board-sign.js';
import { Desk } from './desk.js';
import { $ } from './dom.js';
import { openFilm } from './film.js';
import { GuardRoom } from './guard-room.js';
import { Lab, type Job } from './lab.js';
import { LockRoom } from './lock-room.js';
import { PracticeRoom } from './practice-room.js';
import { RealLockRoom, type Crew } from './real-lock-room.js';
import { canUseBoard } from './serial-board.js';
import { CODE_NAME, type CodeName } from './words.js';

// A press on the real button goes to the first room that can use it. The sign in the corner takes the rest.
const desk = new Desk();
const lab = new Lab(desk);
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

const testOnStage = (job: Job) => {
  $('#stage').scrollIntoView();
  void test(job);
};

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

$<HTMLFormElement>('#own-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(event.target as HTMLFormElement);
  const file = form.get('file') as File;
  testOnStage({
    network: NETWORKS[form.get('network') as string]!, contract: String(form.get('contract')).trim(),
    newCode: String(form.get('code')).trim() || 'sabotage', ...(file.size > 0 ? { file: new Uint8Array(await file.arrayBuffer()) } : {}),
  });
});

/** The address of the page leads back to what is shown, so the owner can keep it as a bookmark. */
const remember = (name: 'project' | 'lock', value: string, place: string) => {
  const query = new URLSearchParams(location.search);
  query.set(name, value);
  history.replaceState(null, '', `?${query.toString().replaceAll('%2F', '/')}#${place}`);
};

openFilm();
const guard = new GuardRoom($<HTMLElement>('#guard-room'), desk);
const lockForm = $<HTMLFormElement>('#lock-form');
const realLock = new RealLockRoom($<HTMLElement>('#real-lock-room'), desk, testOnStage, (lock) => {
  lockForm.querySelector('input')!.value = lock;
  $<HTMLDetailsElement>('#new-lock').open = false;
  remember('lock', lock, 'real-lock');
});
new LockRoom($<HTMLElement>('#lock-room'), lab, desk);
const practice = new PracticeRoom($<HTMLElement>('#practice-room'), desk);
$('#practice').addEventListener('toggle', () => practice.boardChanged());
new BoardSign($<HTMLElement>('#board-sign'), desk);

const guardForm = $<HTMLFormElement>('#guard-form');
guardForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const project = String(new FormData(guardForm).get('project')).trim();
  remember('project', project, 'guard');
  guard.show(project);
});
lockForm.addEventListener('submit', (event) => {
  event.preventDefault();
  realLock.show(String(new FormData(lockForm).get('lock')).trim());
});
const newLock = $<HTMLFormElement>('#new-lock-form');
newLock.querySelector<HTMLButtonElement>('[data-needs-board]')!.hidden = !canUseBoard;
newLock.addEventListener('submit', (event) => {
  event.preventDefault();
  const crew = Object.fromEntries([...new FormData(newLock)].map(([name, value]) => [name, String(value).trim()])) as unknown as Crew;
  realLock.make(crew, (event.submitter as HTMLButtonElement | null)?.value === 'dabao');
});

const asked = new URLSearchParams(location.search);
for (const [name, form, room] of [['project', guardForm, guard], ['lock', lockForm, realLock]] as const) {
  const value = asked.get(name);
  if (!value) continue;
  form.closest('details')?.setAttribute('open', '');
  form.querySelector('input')!.value = value;
  room.show(value);
}

// The project in the form is the example. GitHub answers only a few questions per hour, so this waits until somebody gets there.
const example = guardForm.querySelector('input')!.value;
if (example && !asked.has('project')) {
  new IntersectionObserver(([form], watcher) => {
    if (!form!.isIntersecting) return;
    watcher.disconnect();
    guard.show(example);
  }).observe(guardForm);
}
