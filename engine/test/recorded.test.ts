import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { replay, withRecording, type Recording, type TestResult } from '../src/index.js';

const file = new URL('../../examples/mainnet-sabotage.json.gz', import.meta.url);
const recording = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as Recording;

describe('a real mainnet run, replayed offline', () => {
  it('reaches the same verdict on every call', async () => {
    const report = await replay(recording);
    const facts = (tests: TestResult[]) => tests.map((t) => `${t.contract}.${t.fn}(${t.args.join()}) ${t.verdict}`).sort();
    expect(facts(report.tests)).toEqual(facts(recording.report.tests));
    expect(report.testsHash).toBe(recording.report.testsHash);
    expect(report.summary).toBe(recording.report.summary);
    expect(report.outcome).toBe('breaks');
  });

  it('includes a hidden break: the outer call reports success', async () => {
    const hidden = (await replay(recording)).tests.filter((t) => t.verdict === 'hidden-break');
    expect(hidden).toHaveLength(1);
    expect(hidden[0]!.contract).not.toBe(recording.contract);
    expect(hidden[0]!.reason).toContain('Says success, but fails inside');
  });

  it('never goes to the internet for a missing answer', async () => {
    await expect(withRecording({ ...recording, answers: {} }, () => fetch('https://x.test', { method: 'POST', body: '{"id":1,"method":"getHealth"}' })))
      .rejects.toThrow('not in the recording');
  });
});
