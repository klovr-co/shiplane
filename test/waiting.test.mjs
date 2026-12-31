// Tests for `shiplane ship` while Mergify waits for queue conditions. Ported from aldrent (2d38184151, 11 Dec 2026).
// fixtures/mergify-5581-waiting.md is Mergify's real "Waiting for queue conditions" summary on #5581 (10 Dec 2026),
// whose "PR check" had failed: shiplane waited 30 minutes for a check that could not pass.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { EXIT, redRequiredCheck, requiredChecks, requiredChecksByRule, ship, waitingFor } from '../lib/ship.mjs';

const here = new URL('.', import.meta.url).pathname;
const WAITING_5581 = readFileSync(join(here, 'fixtures/mergify-5581-waiting.md'), 'utf8');
// The other live layout ("### Queue entry conditions", no rule headings, no <details>), #5579 on 10 Dec 2026.
const ENTRY_5579 = readFileSync(join(here, 'fixtures/mergify-5579-entry-conditions.md'), 'utf8');
const leaf = (description, match) => ({ description, match, subconditions: [] });
const rule = (name, ...subconditions) => ({ description: 'all of', match: subconditions.every(c => c.match), note: `queue conditions of queue rule \`${name}\``, subconditions });
/** A summary that carries only Mergify's hidden condition tree. */
const treeSummary = (...rules) => {
  const tree = { state: 'waiting', required_conditions: [{ description: 'any of', match: false, subconditions: rules }, leaf('-conflict', true)] };
  return `### Queue entry conditions\n\n<span itemprop="mergify.v1.${Buffer.from(JSON.stringify(tree)).toString('base64url')}"></span>`;
};

// Real shape (klovr-co/aldrent, Dec 2026): "PR check" needs every gate job, so it has no run until they all finish;
// a rerun or a new run on the same head adds runs next to the old suite's.
let nextId = 1;
const runOf = (name, suiteId, status, conclusion = null, startedAt = '2026-12-10T20:40:00Z') => ({ id: nextId++, name, status, conclusion, suiteId, startedAt, url: `https://github.com/o/r/actions/runs/${suiteId}/job/${nextId}` });
const prCheck = (conclusion, suite = 1, at) => runOf('PR check', suite, 'completed', conclusion, at);
const gate = (status, conclusion, suite = 1, at) => runOf('Gate app tests 2/3', suite, status, conclusion, at);
const mergify = runOf('Mergify Merge Queue', 99, 'completed', 'failure');
describe('waiting conditions', () => {
  it('reads the unticked items of the live summary and skips the met rules in <details>', () => {
    assert.equal(waitingFor({ summary: WAITING_5581 }), 'check-success = PR check, label = hotfix');
    assert.deepEqual(requiredChecks({ summary: WAITING_5581 }), ['PR check']);
  });

  it('still reads the old ⏳ list', () => {
    const summary = '**Waiting for**\n- ⏳ `check-success = PR check`\n- ⏳ `-conflict`';
    assert.equal(waitingFor({ summary }), 'check-success = PR check, -conflict');
    assert.deepEqual(requiredChecks({ summary }), ['PR check']);
  });

  it('reads both live layouts the same way, without met alternatives such as label = approved', () => {
    assert.equal(waitingFor({ summary: ENTRY_5579 }), 'check-success = PR check, label = queue, label = hotfix');
    assert.deepEqual(requiredChecksByRule({ summary: ENTRY_5579 }), [['PR check'], ['PR check']]);
  });

  it('reads one list per queue rule, top-level checks only', () => {
    assert.deepEqual(requiredChecksByRule({ summary: WAITING_5581 }), [['PR check'], ['PR check']]);
    const open = WAITING_5581.replace(/<details>/g, '<details open>');
    assert.equal(waitingFor({ summary: open }), 'check-success = PR check, label = hotfix');
  });

  it('red when the newest "PR check" failed and nothing on the head still runs', () => {
    const check = { summary: WAITING_5581 };
    const failedGate = gate('completed', 'failure');
    const red = redRequiredCheck(check, [failedGate, mergify, prCheck('failure')]);
    assert.deepEqual(red.required.map(r => r.name), ['PR check']);
    assert.deepEqual(red.jobs.map(r => r.name), ['Gate app tests 2/3']);
  });

  it('not red while the gate runs (no "PR check" run exists yet) or after it passed', () => {
    const check = { summary: WAITING_5581 };
    assert.equal(redRequiredCheck(check, [gate('in_progress')]), null);
    assert.equal(redRequiredCheck(check, [gate('completed', 'success'), prCheck('success')]), null);
  });

  it('not red during "Re-run failed jobs": the old red "PR check" stays newest until the rerun ends', () => {
    const check = { summary: WAITING_5581 };
    assert.equal(redRequiredCheck(check, [prCheck('failure'), gate('in_progress')]), null);
  });

  it('a newer suite on the same head wins over an older red one', () => {
    const check = { summary: WAITING_5581 };
    const old = [prCheck('failure', 1, '2026-12-10T20:00:00Z'), gate('completed', 'failure', 1, '2026-12-10T20:00:00Z')];
    assert.equal(redRequiredCheck(check, [...old, gate('in_progress', null, 2, '2026-12-10T21:00:00Z')]), null, 'new run still going');
    assert.equal(redRequiredCheck(check, [...old, prCheck('success', 2, '2026-12-10T21:00:00Z')]), null, 'new run passed');
    const red = redRequiredCheck(check, [...old, gate('completed', 'cancelled', 3, '2026-12-10T19:00:00Z'), prCheck('failure', 2, '2026-12-10T21:00:00Z'), gate('completed', 'failure', 2, '2026-12-10T21:00:00Z')]);
    assert.deepEqual(red.required.map(r => r.suiteId), [2]);
    assert.deepEqual(red.jobs.map(r => r.suiteId), [2], 'only the failed suite names its jobs');
  });

  it('not red when another queue rule does not need that check', () => {
    const summary = treeSummary(rule('default', leaf('check-success = PR check', false)), rule('manual', leaf('label = ship-anyway', false)));
    assert.deepEqual(requiredChecksByRule({ summary }), [['PR check'], []]);
    assert.equal(redRequiredCheck({ summary }, [prCheck('failure')]), null);
    const both = treeSummary(rule('default', leaf('check-success = PR check', false)), rule('hotfix', leaf('check-success = PR check', false), leaf('label = hotfix', false)));
    assert.ok(redRequiredCheck({ summary: both }, [prCheck('failure')]));
  });
});

/** Mergify answers every queue command with "waiting"; the PR check finishes with `verdict` after `runMs`. */
function fake({ verdict, runMs, checkRunsThrow = false, pushDuringRead = false }) {
  let t = Date.parse('2026-12-10T20:48:00Z');
  const start = t;
  const comments = [];
  let merged = false;
  let head = 'head1';
  const client = {
    pr: async () => ({ number: 9, state: merged ? 'MERGED' : 'OPEN', isDraft: false, labels: ['approved', 'queue'], headRefOid: head, baseRefName: 'staging', title: 't', url: 'u', mergeCommit: merged ? { oid: 'merge1' } : null }),
    mergifyCheck: async () => {
      const at = new Date(t).toISOString();
      if (t - start > runMs && verdict === 'success') {
        merged = true;
        return { status: 'in_progress', title: 'Running merge queue checks', summary: '' };
      }
      return { status: 'completed', title: 'Waiting for queue conditions', summary: WAITING_5581, startedAt: at, completedAt: at };
    },
    checkRuns: async () => {
      if (checkRunsThrow) throw new Error('HTTP 404: Not Found');
      if (t - start <= runMs) return [gate('in_progress')];
      if (pushDuringRead && head === 'head1') {
        head = 'head2';
        return [gate('completed', 'failure'), prCheck('failure')];
      }
      if (head === 'head2') return [gate('in_progress')];
      return verdict === 'failure' ? [gate('completed', 'failure'), prCheck('failure')] : [gate('completed', 'success'), prCheck('success')];
    },
    comment: async (_n, body) => comments.push(body),
    addLabels: async () => {},
    removeLabels: async () => {},
    prFiles: async () => [],
    openPrsWithLabel: async () => [],
  };
  return { client, clock: () => t, sleep: async ms => { t += ms; }, comments, elapsed: () => t - start, head: () => head };
}
const run = f => ship({ client: f.client, number: 9, config: { shipTarget: 'staging', branches: { staging: 'staging' } }, clock: f.clock, sleep: f.sleep, root: mkdtempSync(join(tmpdir(), 'shiplane-')), timeoutMs: 4 * 60 * 60_000 });

describe('ship while waiting for queue conditions', () => {
  it('stops as soon as the PR check fails, names the failed job, and dequeues', async () => {
    const f = fake({ verdict: 'failure', runMs: 12 * 60_000 });
    const r = await run(f);
    assert.equal(r.code, EXIT.dequeued);
    assert.match(r.line, /"PR check" failed on head1 \(Gate app tests 2\/3\)/);
    assert.match(r.next, /actions\/runs\/1\/job\/\d+, fix the failure, push, then run shiplane 9 again/);
    assert.ok(f.elapsed() < 13 * 60_000, `stopped after ${f.elapsed() / 60_000} min, not at the 30-minute limit`);
    assert.ok(f.comments.includes('@mergifyio dequeue'));
  });

  it('a failed check read does not end the ship: it falls back to the 30-minute wait', async () => {
    const f = fake({ verdict: 'failure', runMs: 12 * 60_000, checkRunsThrow: true });
    const r = await run(f);
    assert.equal(r.code, EXIT.dequeued);
    assert.match(r.line, /Mergify is not queueing it: waiting for check-success = PR check/);
    assert.ok(f.elapsed() >= 30 * 60_000);
  });

  it('a push while the checks are read does not stop the new head on the old head\'s failure', async () => {
    const f = fake({ verdict: 'failure', runMs: 12 * 60_000, pushDuringRead: true });
    const r = await run(f);
    assert.equal(f.head(), 'head2');
    assert.doesNotMatch(r.line, /failed on head1/);
    assert.ok(f.elapsed() > 13 * 60_000, 'it went on polling after the push');
  });

  it('keeps waiting while the PR check runs, then goes on when it passes', async () => {
    const f = fake({ verdict: 'success', runMs: 12 * 60_000 });
    const r = await run(f);
    assert.equal(r.code, EXIT.ok);
    assert.ok(!f.comments.includes('@mergifyio dequeue'));
  });
});
