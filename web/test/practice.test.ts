import { describe, expect, it } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';
import { SoftwareBoard } from '@blast-radius/lock';
import { DrawnBoard, OtherBoard } from '../src/desk.js';
import { paysStranger, PracticeProject } from '../src/practice-project.js';

describe('the practice project', () => {
  const steps = (project: PracticeProject) => project.waiting.map(({ step }) => step);

  it('starts with an honest and a dishonest change, and shows every line of them', () => {
    const [typo, tidy] = new PracticeProject().waiting;
    expect(typo!.lines).toEqual([
      { file: 'README.md', sign: '−', text: 'Wellcome to our shop! We sell socks.' }, { file: 'README.md', sign: '+', text: 'Welcome to our shop! We sell socks.' },
    ]);
    expect(tidy!.lines.map(({ sign, text }) => `${sign} ${text}`)).toEqual(['− send(customer, amount);', '+ send(customer, amount * 0.9);', '+ send(stranger, amount * 0.1);']);
  });

  it('knows which change pays the stranger, also after somebody added a commit', () => {
    const project = new PracticeProject();
    expect(project.waiting.map(paysStranger)).toEqual([false, true]);
    project.sneakInto(1);
    expect(project.waiting.map(paysStranger)).toEqual([true, true]);
  });

  it('has fingerprints that the approval book accepts, and that can never fit a real project', () => {
    for (const step of steps(new PracticeProject())) {
      expect(step).toEqual({ project: 0, from: expect.stringMatching(/^[0-9a-f]{40}$/), to: expect.stringMatching(/^[0-9a-f]{40}$/) });
      expect(step.from).not.toBe(step.to);
    }
  });

  it('is new every time, so the last run opens no gate', () => {
    const [one, two] = [steps(new PracticeProject()), steps(new PracticeProject())];
    expect(one[0]!.from).not.toBe(two[0]!.from);
    expect(one[0]!.to).not.toBe(two[0]!.to);
  });

  it('starts the next change from what was merged', () => {
    const project = new PracticeProject();
    const [first, second] = steps(project);
    project.merge(1);
    expect(project.landed).toMatchObject([{ number: 1, step: first }]);
    expect(steps(project)).toHaveLength(1);
    expect(steps(project)[0]!.from).toBe(first!.to);
    expect(steps(project)[0]!.to).not.toBe(second!.to);
    expect(() => project.merge(1)).toThrow('not waiting');
  });

  it('turns a change into another one when somebody adds a commit', () => {
    const project = new PracticeProject();
    const [before] = steps(project);
    project.sneakInto(1);
    expect(steps(project)[0]).toMatchObject({ from: before!.from });
    expect(steps(project)[0]!.to).not.toBe(before!.to);
    expect(project.waiting[0]!.lines.at(-1)).toEqual({ file: 'payout.js', sign: '+', text: 'send(stranger, amount);' });
  });

  it('lets a thief with the whole account in, but not unseen', () => {
    const project = new PracticeProject();
    project.takeOver();
    expect(project.waiting).toEqual([]);
    expect(project.landed).toMatchObject([{ author: 'your stolen account' }]);
  });
});

describe('the drawn board', () => {
  const digest = new Uint8Array(32).fill(7);

  it('hands over to a real board in the middle of the waiting', async () => {
    const [board, real] = [new DrawnBoard(new SoftwareBoard(), () => {}), new SoftwareBoard()];
    const answer = board.sign(digest);
    board.waits!.swap(Promise.resolve(real));
    const change = await answer.catch((error) => error);
    expect(change).toBeInstanceOf(OtherBoard);
    expect(await change.board).toBe(real);
  });

  it('signs when somebody clicks its button, and not before', async () => {
    const key = Keypair.random();
    let drawn = 0;
    const board = new DrawnBoard(new SoftwareBoard(key), () => { drawn++; });
    const answer = board.sign(digest);
    expect(await Promise.race([answer, new Promise((resolve) => setTimeout(resolve, 30, 'nothing yet'))])).toBe('nothing yet');
    expect(drawn).toBe(1);
    board.waits!.press();
    expect(key.verify(digest as never, await answer as never)).toBe(true);
    expect(board.waits).toBeNull();
  });

  it('signs nothing when nobody presses', async () => {
    const board = new DrawnBoard(new SoftwareBoard(), () => {});
    const answer = board.sign(digest);
    board.waits!.leave();
    await expect(answer).rejects.toThrow('nothing was signed');
    expect(board.waits).toBeNull();
  });
});
