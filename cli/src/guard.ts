import { StrKey } from '@stellar/stellar-sdk';
import { Book, GitHub, markHistory, projectName, type Mark } from '@blast-radius/guard';
import { Sender } from '@blast-radius/lock';
import { BlastError, TESTNET } from '@blast-radius/engine';
import type { Paint } from './print.js';

const LOOK: Record<Mark, [string, 'green' | 'red' | 'grey']> = {
  pressed: ['+ PRESSED', 'green'], same: ['= SAME FILES', 'grey'], missing: ['X NO PRESS', 'red'], unclear: ['- OLDER', 'grey'],
};

/**
 * For the computer that publishes a project. It says no when the owner did not press for a change.
 * The address of the book must come from here: the guard file in the project names it too, but a thief could change that.
 */
export async function guard(name: string | undefined, book: string | undefined, commit: string | undefined, paint: Paint): Promise<number> {
  if (!name) throw new BlastError('BAD_INPUT', 'Give the project as owner/name.', 'See --help.');
  if (!book || !StrKey.isValidContract(book)) throw new BlastError('BAD_INPUT', 'Give the address of the approval book with --book.', 'See --help.');
  try {
    projectName(name);
  } catch (error) {
    throw new BlastError('BAD_INPUT', (error as Error).message);
  }
  const github = new GitHub(process.env['GITHUB_API_URL'], undefined, process.env['GITHUB_TOKEN']);
  const { name: project, done } = await github.history(name, commit).catch((error: Error) => { throw new BlastError('NETWORK', error.message); });
  const steps = done.map(({ step }) => step);
  const approvals = await new Book(new Sender(TESTNET), book).approvals(steps);
  const marks = markHistory(done, (step) => approvals[steps.indexOf(step)] !== null, true);

  console.log(`\nThe last changes in ${project}\n`);
  done.forEach(({ sha, title, author }, i) => {
    const [word, style] = LOOK[marks[i]!];
    console.log(`  ${paint(style, word.padEnd(12))}  ${sha.slice(0, 8)}  ${title.slice(0, 70)} ${paint('dim', `by ${author}`)}`);
  });
  const missing = marks.filter((mark) => mark === 'missing').length;
  const fine = missing === 0 && approvals.some((approval) => approval !== null);
  console.log(`\n${fine ? paint('green', `Approved: ${done[0]!.sha}`)
    : paint('red', `Not approved: ${missing === 1 ? 'one change has' : `${missing} changes have`} no press. Do not publish this.`)}\n`);
  return fine ? 0 : 1;
}
