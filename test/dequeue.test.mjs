// Tests for the dequeue classifier (lib/dequeue.mjs) and its place in `shiplane ship`. Ported from aldrent #3825.
// fixtures/mergify-3728-dequeue.md is Mergify's real dequeue comment on aldrent #3728 (25 Nov 2026). The job logs are rebuilt in
// vitest/tsc/Biome format from the failures the launch lead quoted on #3728, #3792, #3778 and #3767 (the Actions logs
// need a token with Actions read access).
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { classifyDequeue, commentIsDequeue, dequeueCode, failedJobs, fixBrief, logReadError, lostMachine, matchPrFile, mentionedPaths, mergifyHint, parseLog, readsSourceIn, REQUEUE_COMMAND, requeueComment, requeueStore } from '../lib/dequeue.mjs';
import { createClient } from '../lib/gh.mjs';
import { DEQUEUE_COMMAND, dequeueReason, EXIT, ship } from '../lib/ship.mjs';
import { queueFailures } from '../lib/state.mjs';
import { removeRepo, tempRepo } from './helpers.mjs';

const MERGIFY_3728 = readFileSync(new URL('fixtures/mergify-3728-dequeue.md', import.meta.url), 'utf8');
// Dec 2026: the comment has a table and a hidden JSON report (#6188, failed checks); the check summary still has the list (#6127,
// taken out by hand after its batch failed).
const MERGIFY_6188 = readFileSync(new URL('fixtures/mergify-6188-dequeue.md', import.meta.url), 'utf8');
const CHECK_6127 = readFileSync(new URL('fixtures/mergify-6127-check.md', import.meta.url), 'utf8');
const temps = [];
const tempRoot = () => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'shiplane-dequeue-'));
  temps.push(dir);
  return dir;
};
after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});
const ts = l => `2026-11-25T19:22:01.1234567Z ${l}`;
const log = lines => lines.map(ts).join('\n');

const PR_3728 = [
  'packages/backend/convex/aldrent/finance/moneyRules.test.ts',
  'packages/backend/convex/aldrent/finance/moneyRules.ts',
  'packages/backend/convex/aldrent/finance/periods.ts',
  'packages/backend/convex/aldrent/invoices.ts',
];
const LOG_PAGED_READ_GUARD = log([
  '$ vitest run --shard=2/2',
  ' ❯ convex/pagedReadGuard.test.ts (11 tests | 1 failed) 2210ms',
  '⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯',
  '',
  ' FAIL  convex/pagedReadGuard.test.ts > backend reads never stop at a fixed number of rows > no new .take(N) without a reason',
  'AssertionError: A read stops at a fixed number of rows. Page it, or put `// cap-ok: <why>` above it.: expected [ Array(1) ] to deeply equal []',
  '- Expected',
  '+ Received',
  '- []',
  '+ [',
  '+   "aldrent/finance/moneyRules.ts:199 checkPaymentMonthLock invoicePayments .take(2): 1 found, 0 allowed",',
  '+ ]',
  ' ❯ convex/pagedReadGuard.test.ts:47:56',
  '⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯',
  ' Test Files  1 failed | 40 passed (41)',
  '##[error]Process completed with exit code 1.',
]);

const PR_3792 = [
  'apps/app/__tests__/communication-settings-form.test.ts',
  'apps/app/app/(authenticated)/operator/components/communication-settings-form.ts',
  'apps/app/app/(authenticated)/operator/components/communication-settings.tsx',
];
const LOG_DISABLED_GUARD = log([
  ' FAIL  __tests__/disabled-reason-guard.test.ts > disabled controls say why (docs/design/forms.md) > every computed disabled comes from a gate or a busy flag',
  'AssertionError: Give the control a reason: a gate or a busy flag.: expected [ Array(1) ] to deeply equal []',
  '+   "operator/components/communication-settings.tsx: disabled reads \\"field.disabled\\" with no reason (4, allowed 3)",',
  ' ❯ __tests__/disabled-reason-guard.test.ts:168:23',
  '⎯⎯⎯⎯⎯⎯⎯⎯',
]);

const PR_3767 = ['apps/app/__tests__/data-table.test.tsx', 'packages/design-system/components/data-table/data-table.tsx'];
const LOG_DATA_TABLE = log([
  ' FAIL  __tests__/data-table.test.tsx > DataTable > group totals > shows the group total in phone group headings',
  'AssertionError: expected "Unit A-1-1" to contain "RM 2,400.00"',
  ' ❯ __tests__/data-table.test.tsx:1307:41',
  '⎯⎯⎯⎯⎯⎯⎯⎯',
]);

// A PR's change broke a test it did not touch (aldrent #6188, 27 Dec 2026), as vitest 4 prints it: with the place.
const LOG_VITEST4 = log([
  ' FAIL  __tests__/finance-expenses-primary.test.tsx:32:3 > Money Out Expenses > shows Add expense once',
  'Error: [vitest] No "useQueries" export is defined on the "convex/react" mock.',
  '⎯⎯⎯⎯⎯⎯⎯⎯',
]);
const LOG_LOST = log(['Running tests...', '##[error]The runner has received a shutdown signal. This can happen when the runner service is stopped, or a manually started runner is canceled.']);
// aldrent, 29 Dec 2026: GitHub has no log of a job whose machine is gone, only this message on it.
const LOST_MESSAGE = 'The self-hosted runner lost communication with the server. Verify the machine is running and has a healthy network connection. Anything in your workflow that terminates the runner process, starves it for CPU/Memory, or blocks its network access can cause this error.';
const LOST_NO_LOG = { name: 'App tests (2/6)', jobId: 1, log: null, logError: 'HTTP 404: the log is gone or expired', logGone: true, annotations: [{ level: 'failure', message: LOST_MESSAGE }] };
const GATE = { name: 'Lint + Typecheck + Build', jobId: 2, log: log(['results: success skipped failure success', '##[error]Process completed with exit code 1.']) };

const jobs = (...logs) => logs.map((l, i) => ({ name: `App tests (${i + 1}/3)`, jobId: 100 + i, log: l, annotations: [] }));

describe('Mergify report', () => {
  it('reads the failed jobs from the real #3728 dequeue comment', () => {
    const found = failedJobs(MERGIFY_3728);
    assert.deepEqual(found.map(j => j.name), ['Merge gate', 'App tests (2/3)', 'Backend (typecheck + tests) (2/2)', 'Lint + Typecheck + Build']);
    assert.equal(found[0].jobId, null);
    assert.equal(found[1].jobId, 139453688398);
    assert.equal(found[1].runId, 45684509596);
  });
  it('reads Mergify\'s bisect note', () => {
    assert.equal(mergifyHint(MERGIFY_3728), 'your PR is not the cause of the failure');
  });
  it('reads Mergify\'s comment only when it is about this dequeue', () => {
    assert.equal(commentIsDequeue(MERGIFY_3728, Date.parse('2026-11-25T20:33:00Z')), true);
    assert.equal(commentIsDequeue(MERGIFY_3728, Date.parse('2026-11-26T09:00:00Z')), false);
    assert.equal(commentIsDequeue(MERGIFY_3728, 0), false, 'a check with no time: cannot tell');
    assert.equal(commentIsDequeue('Queue requested', Date.parse('2026-11-25T20:33:00Z')), false);
  });
  it('reads the failed jobs from a present comment (#6188), whose only list is in the hidden report', () => {
    assert.deepEqual(failedJobs(MERGIFY_6188), [
      { name: 'Merge gate', runId: 52120100404, jobId: null },
      { name: 'App tests (1/6)', runId: 52120100404, jobId: 161162909014 },
      { name: 'Lint + Typecheck + Build', runId: 52120100404, jobId: 161167002423 },
    ]);
    assert.equal(dequeueCode(MERGIFY_6188), 'CHECKS_FAILED');
    assert.equal(dequeueCode(MERGIFY_3728), 'PR_DEQUEUED');
  });
  it('keeps a failed check that has no Actions link, or that Mergify only counts: nothing is requeued', () => {
    const linked = '- ❌ [`App tests (1/3)`](https://github.com/o/r/actions/runs/5/job/11)';
    const report = extra => `<!-- mergify:report ${JSON.stringify({ failing_checks: [{ name: 'App tests (1/3)', url: 'https://github.com/o/r/actions/runs/5/job/11' }], ...extra })} -->`;
    const texts = {
      'no link': `${linked}\n- ❌ \`Preview\``,
      'another CI': `${linked}\n- ❌ [\`Preview\`](https://ci.example.com/1)`,
      'no link in the report': report({ failing_checks: [{ name: 'App tests (1/3)', url: 'https://github.com/o/r/actions/runs/5/job/11' }, { name: 'Preview', url: null }], failing_checks_count: 2 }),
      'only counted': report({ failing_checks_count: 2 }),
    };
    for (const [what, text] of Object.entries(texts)) {
      const found = failedJobs(text);
      assert.equal(found.length, 2, what);
      assert.equal(found[1].jobId, null, what);
      const all = found.map(j => (j.jobId ? { ...j, log: LOG_LOST, annotations: [] } : { ...j, log: null }));
      const d = classifyDequeue({ jobs: all, prFiles: [] });
      assert.equal(d.verdict, 'unknown', what);
      assert.match(d.reason, what === 'only counted' ? /not complete/ : /Mergify gave no job link/, what);
    }
    assert.equal(failedJobs(linked).length, 1);
    assert.equal(failedJobs(report({ failing_checks_count: 1 })).length, 1);
    // A form shiplane does not know: unread, not an exception.
    for (const odd of [{ failing_checks: null }, { failing_checks: { a: 1 } }, { failing_checks: 'x' }, { failing_checks: [null], failing_checks_count: 1 }, {}, { failing_checks_count: 0 }]) {
      const d = classifyDequeue({ jobs: failedJobs(report(odd)).map(j => (j.jobId ? { ...j, log: LOG_LOST, annotations: [] } : { ...j, log: null })), prFiles: [] });
      assert.equal(d.verdict, 'unknown', JSON.stringify(odd));
      assert.match(d.reason, /in a form shiplane does not know, or it is not complete/);
    }
  });
  it('finds no failed job when someone took the PR out by hand', () => {
    assert.deepEqual(failedJobs('### 🚫 Left the queue\n- ⏹️ **Testing stopped** · draft [#3814](/klovr-co/aldrent/pull/3814)'), []);
  });
});

describe('paths', () => {
  it('matches a guard\'s relative path to the PR file at a folder boundary', () => {
    assert.equal(matchPrFile('aldrent/finance/moneyRules.ts', PR_3728), 'packages/backend/convex/aldrent/finance/moneyRules.ts');
    assert.equal(matchPrFile('finance/rules.ts', PR_3728), null);
    assert.equal(matchPrFile('/home/runner/work/aldrent/aldrent/packages/backend/convex/aldrent/invoices.ts', PR_3728), 'packages/backend/convex/aldrent/invoices.ts');
  });
  it('leaves out node_modules and paths with no folder', () => {
    assert.deepEqual(mentionedPaths('at x (node_modules/vitest/dist/a.js:1:2) in page.tsx and src/a.ts:3'), ['src/a.ts']);
  });
});

describe('classifyDequeue', () => {
  it('own: the failing test file is in the PR (#3767 data-table group totals)', () => {
    const d = classifyDequeue({ jobs: jobs(LOG_DATA_TABLE), prFiles: PR_3767 });
    assert.equal(d.verdict, 'own');
    assert.equal(d.own[0].why, 'the failing test file is in the PR');
    assert.deepEqual(d.own[0].prFiles, ['apps/app/__tests__/data-table.test.tsx']);
  });

  it('own: a guard test names a PR file (#3728 pagedReadGuard)', () => {
    const d = classifyDequeue({ jobs: jobs(LOG_PAGED_READ_GUARD), prFiles: PR_3728 });
    assert.equal(d.verdict, 'own');
    assert.equal(d.own[0].why, 'a repo guard test names a PR file in its failure');
    assert.deepEqual(d.own[0].prFiles, ['packages/backend/convex/aldrent/finance/moneyRules.ts']);
  });

  it('own: disabled-reason-guard names a PR file under a route folder (#3792)', () => {
    const d = classifyDequeue({ jobs: jobs(LOG_DISABLED_GUARD), prFiles: PR_3792 });
    assert.equal(d.verdict, 'own');
    assert.deepEqual(d.own[0].prFiles, ['apps/app/app/(authenticated)/operator/components/communication-settings.tsx']);
  });

  it('unknown: a guard test names another PR\'s file (#3792 failure, seen from #3767)', () => {
    const d = classifyDequeue({ jobs: jobs(LOG_DISABLED_GUARD), prFiles: PR_3767 });
    assert.equal(d.verdict, 'unknown');
    assert.match(d.reason, /^App tests \(1\/3\) failed in __tests__\/disabled-reason-guard\.test\.ts$/);
  });

  it('own: a test that reads source files counts as a guard, even without "guard" in its name', () => {
    const l = LOG_DISABLED_GUARD.replaceAll('disabled-reason-guard.test.ts', 'forms-audit.test.ts');
    assert.equal(classifyDequeue({ jobs: jobs(l), prFiles: PR_3792 }).verdict, 'unknown');
    assert.equal(classifyDequeue({ jobs: jobs(l), prFiles: PR_3792, readsSource: f => f.endsWith('forms-audit.test.ts') }).verdict, 'own');
  });

  it('own: a guard names a root-level PR file; a .json path is read whole, not as .js', () => {
    const l = log([' FAIL  src/lockGuard.test.ts > lockfile matches > no drift', 'AssertionError: expected [ "package.json: engines.node changed" ] to deeply equal []', '⎯⎯⎯⎯⎯⎯⎯⎯']);
    const d = classifyDequeue({ jobs: jobs(l), prFiles: ['package.json', 'src/a.ts'] });
    assert.equal(d.verdict, 'own');
    assert.deepEqual(d.own[0].prFiles, ['package.json']);
    assert.equal(classifyDequeue({ jobs: jobs(l), prFiles: ['other/package.jsonc'] }).verdict, 'unknown');
    assert.deepEqual(mentionedPaths('see apps/web/package.json: bad'), ['apps/web/package.json']);
  });

  it('own: a typecheck error under a workspace prefix with a dot in its name', () => {
    const [f] = parseLog(log(["@repo/my.app typecheck: src/a.ts(1,2): error TS2322: Type 'string' is not assignable to type 'number'."]));
    assert.equal(f.kind, 'type');
    assert.equal(f.file, 'src/a.ts');
  });

  it('own: a lint error points at a PR file', () => {
    const l = log([
      '$ ultracite check apps/app',
      'app/(authenticated)/operator/components/communication-settings.tsx:41:7 lint/correctness/noUnusedVariables  FIXABLE  ━━━━━━━━━━',
      '  ✖ This variable replyTo is unused.',
    ]);
    const d = classifyDequeue({ jobs: [{ name: 'Lint + Typecheck + Build', jobId: 1, log: l }], prFiles: PR_3792 });
    assert.equal(d.verdict, 'own');
    assert.equal(d.own[0].failure.kind, 'lint');
    assert.equal(d.own[0].failure.line, 41);
  });

  it('own: a typecheck error points at a PR file', () => {
    const l = log(["convex/aldrent/finance/moneyRules.ts(199,11): error TS2339: Property 'take' does not exist on type 'Query'."]);
    const d = classifyDequeue({ jobs: [{ name: 'Backend (typecheck + tests) (2/2)', jobId: 1, log: l }], prFiles: PR_3728 });
    assert.equal(d.verdict, 'own');
    assert.equal(d.own[0].why, 'a typecheck error points at a PR file');
  });

  it('lost machine: every failed job lost its CI machine, by the log or by GitHub\'s message on the job', () => {
    const byLog = classifyDequeue({ jobs: jobs(LOG_LOST), prFiles: PR_3728 });
    assert.equal(byLog.verdict, 'lost-machine');
    assert.match(byLog.reason, /^the CI machine was lost \(App tests \(1\/3\): The runner has received a shutdown signal\)$/);
    // A lost machine often leaves no log. The gate job that sums up the others failed too, and says nothing new.
    assert.equal(classifyDequeue({ jobs: [LOST_NO_LOG, GATE], prFiles: PR_3728 }).verdict, 'lost-machine');
  });

  it('unknown: a lost machine beside any other failed job is not requeued', () => {
    const others = {
      'a failed test': { name: 'Backend', jobId: 3, log: LOG_VITEST4 },
      'a step that failed for another reason': { name: 'Formal models', jobId: 3, log: log(['##[error]Adoptium API temporarily offline']) },
      'a log that could not be read': { name: 'Lint', jobId: 3, log: null, logError: 'HTTP 502' },
    };
    for (const [what, other] of Object.entries(others)) {
      const d = classifyDequeue({ jobs: [LOST_NO_LOG, other, GATE], prFiles: PR_3728 });
      assert.equal(d.verdict, 'unknown', what);
      assert.match(d.reason, new RegExp(other.name), what);
    }
  });

  it('a job with any other error is not a lost machine, also when the machine went after it', () => {
    const SHUTDOWN = '##[error]The runner has received a shutdown signal. This can happen when the runner service is stopped, or a manually started runner is canceled.';
    const lost = (lines, messages = []) => lostMachine({ log: log(lines), annotations: messages });
    const failure = message => ({ level: 'failure', message });
    const sign = 'The runner has received a shutdown signal';
    for (const after of ['##[error]The operation was canceled.', '##[error]Process completed with exit code 137.', '##[error]Process completed with exit code 143.']) assert.equal(lost([SHUTDOWN, after]), sign, after);
    assert.equal(lost([SHUTDOWN], [{ level: 'warning', message: 'Node.js 20 is deprecated.' }]), sign);
    assert.equal(lost(['error during build:', '[vite]: Rollup failed to resolve import "x" from "src/a.ts".', '##[error]Process completed with exit code 1.', SHUTDOWN]), null, 'a build error first');
    assert.equal(lost([SHUTDOWN, '##[error]Process completed with exit code 1.']), null);
    assert.equal(lost([SHUTDOWN], [failure('Process completed with exit code 1.')]), null, 'the other failure is an annotation');
    assert.equal(lost(['x'], [failure(LOST_MESSAGE), failure('Cannot find name "a".')]), null);
    // Out of memory or a failed test before the machine went: the job failed by itself.
    for (const own of ['FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory', '##[error]Process completed with exit code 137.', '   × shows the total 12ms', ' FAIL  Unit tests', 'app-vite test:    × shows the total 12ms']) {
      assert.equal(lost([own, SHUTDOWN]), null, own);
      assert.equal(lost([own], [failure(LOST_MESSAGE)]), null, own);
    }
    assert.equal(lostMachine({ log: null, logGone: true, annotations: [failure('Process completed with exit code 137.'), failure(LOST_MESSAGE)] }), null, 'no log says which came first');
    assert.equal(lost([SHUTDOWN, '##[error]Process completed with exit code 137.'], [failure('Process completed with exit code 137.')]), sign);
    // GitHub's whole message only: an app or a test can say the same words.
    for (const said of ['Error: the worker lost communication with the server', 'The hosted runner of the shop lost its order', `Error: ${LOST_MESSAGE}`]) {
      assert.equal(lost([`##[error]${said}`]), null, said);
      assert.equal(lost(['x'], [failure(said)]), null, said);
    }
    assert.equal(lost(['x'], [failure('The hosted runner: GitHub Actions 12 lost communication with the server. Anything in your workflow that terminates the runner process, starves it for CPU/Memory, or blocks its network access can cause this error.')]), 'The hosted runner: GitHub Actions 12 lost communication with the server');
    // What could not be read may hold another error. Only "there is no log" (404) is an answer.
    assert.equal(lostMachine({ log: log([SHUTDOWN]), annotations: undefined }), null, 'annotations not read');
    assert.equal(lostMachine({ log: null, logGone: false, annotations: LOST_NO_LOG.annotations }), null, 'log not read');
    assert.equal(lostMachine(LOST_NO_LOG), 'The self-hosted runner lost communication with the server');
  });

  it('unknown: no lost machine from words a test or a build printed', () => {
    for (const line of ['Error: socket hang up', 'JavaScript heap out of memory', 'HTTP 502', 'the worker lost communication with the server']) {
      assert.equal(classifyDequeue({ jobs: jobs(log([line, '##[error]Process completed with exit code 1.'])), prFiles: PR_3728 }).verdict, 'unknown', line);
    }
  });

  it('unknown: only the job that sums up the others is in the report', () => {
    const d = classifyDequeue({ jobs: [GATE], prFiles: PR_3728 });
    assert.equal(d.verdict, 'unknown');
    assert.equal(d.reason, 'only a job that sums up other jobs failed');
  });

  it('unknown, when a log cannot be read (403), and the reason says why', () => {
    const logError = logReadError(Object.assign(new Error('gh: Resource not accessible by integration (HTTP 403)'), { stderr: '' }));
    const d = classifyDequeue({ jobs: [{ name: 'App tests (2/3)', jobId: 1, log: null, logError }], prFiles: PR_3728 });
    assert.equal(d.verdict, 'unknown');
    assert.match(d.reason, /App tests \(2\/3\) \(HTTP 403: the GitHub token cannot read Actions logs/);
    // One readable log with another PR's failure does not explain the unread one.
    const mixed = classifyDequeue({ jobs: [{ name: 'App tests (1/3)', jobId: 2, log: LOG_DISABLED_GUARD }, { name: 'App tests (2/3)', jobId: 1, log: null, logError }], prFiles: PR_3767 });
    assert.equal(mixed.verdict, 'unknown');
  });

  it('own from a readable log even when another log is unread; the brief says which log was not read', () => {
    const logError = logReadError(new Error('HTTP 403'));
    const all = [{ name: 'App tests (1/3)', jobId: 2, log: LOG_PAGED_READ_GUARD }, { name: 'Lint', jobId: 3, log: null, logError }];
    const d = classifyDequeue({ jobs: all, prFiles: PR_3728 });
    assert.equal(d.verdict, 'own');
    const text = fixBrief({ number: 3728, head: 'abc', base: 'staging', decision: d, jobs: all });
    assert.match(text, /## Logs not read\n\nThese jobs may hold more failures: Lint \(HTTP 403/);
    assert.match(text, /- Lint \(job 3\) \(log not read: HTTP 403/);
    assert.match(text, /rebased on fresh origin\/staging/);
  });

  it('none: only the roll-up job, or no job at all', () => {
    assert.equal(classifyDequeue({ jobs: [], prFiles: PR_3728 }).verdict, 'none');
  });

  it('the brief carries the PR, the failing test, the failure text and the PR files, and forbids editing tests', () => {
    const d = classifyDequeue({ jobs: jobs(LOG_PAGED_READ_GUARD), prFiles: PR_3728 });
    const text = fixBrief({ number: 3728, title: 'fix(finance): no mutation can change a payment in a closed month', url: 'https://github.com/klovr-co/aldrent/pull/3728', head: '230b46f00', decision: d, jobs: jobs(LOG_PAGED_READ_GUARD) });
    assert.match(text, /PR #3728/);
    assert.match(text, /convex\/pagedReadGuard\.test\.ts/);
    assert.match(text, /checkPaymentMonthLock invoicePayments \.take\(2\)/);
    assert.match(text, /packages\/backend\/convex\/aldrent\/finance\/moneyRules\.ts/);
    assert.match(text, /Skip, quarantine, loosen or edit a test/);
  });
});

describe('requeue count', () => {
  it('counts per head and starts again after a push; kept on disk across runs', () => {
    const root = tempRoot();
    const store = requeueStore(root, 7);
    assert.equal(store.count('aaa'), 0);
    store.record('aaa', 'x');
    assert.equal(store.count('aaa'), 1);
    assert.equal(store.count('bbb'), 0);
    assert.equal(requeueStore(root, 7).count('aaa'), 1, 'a second shiplane run reads the same count');
    assert.ok(existsSync(join(root, '.agents/state/requeue-7.json')));
    assert.ok(existsSync(join(root, '.agents/state/.gitignore')), 'state stays out of git');
  });
});

// A stand-in for gh, first on PATH. The new one refuses a log with colour codes without the flag; the old one has no such flag.
const withGh = (script, fn) => {
  const dir = tempRoot();
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${dir}:${path}`;
  try {
    return fn(createClient('o/r'));
  } finally {
    process.env.PATH = path;
  }
};

// The state machine with a fake GitHub. Mergify answers each queue command; `dequeues` scripts what happens next.
// f.pr is GitHub's copy of the PR: a test changes it to push, hold or close. onRead(name) runs before each client call.
function fake({ files, logs, dequeues, mergifyComment = '' }) {
  let t = Date.parse('2026-11-25T19:00:00Z');
  const clock = () => t;
  const sleep = async ms => {
    t += ms;
  };
  const comments = [];
  const times = [];
  const checks = new Map();
  const pr = { number: 9, state: 'OPEN', isDraft: false, labels: ['approved'], headRefOid: 'head1', baseRefName: 'staging', title: 't', url: 'u' };
  const f = { clock, sleep, comments, times, checks, pr, posted: 0, onRead: () => {} };
  f.settled = (title, summary, inMs = 60_000) => {
    const at = new Date(t + inMs).toISOString();
    return { status: 'completed', title, summary, completedAt: at, startedAt: at };
  };
  const client = {
    pr: async () => ({ ...pr, labels: [...pr.labels] }),
    mergifyCheck: async sha => checks.get(sha) ?? null,
    comment: async (_n, body) => {
      comments.push(body);
      times.push(t);
      if (body === '@mergifyio queue' || body === REQUEUE_COMMAND) {
        const next = dequeues[f.posted++];
        checks.set(pr.headRefOid, next ? f.settled('Dequeued from the queue', next) : { status: 'in_progress', title: 'Running merge queue checks', summary: '' });
      }
    },
    addLabels: async (_n, labels) => { pr.labels.push(...labels); },
    removeLabels: async (_n, labels) => { pr.labels = pr.labels.filter(l => !labels.includes(l)); },
    prFiles: async () => files,
    openPrsWithLabel: async () => [],
    jobLog: async id => logs[id] ?? (() => { throw new Error('gh: Resource not accessible by integration (HTTP 403)'); })(),
    jobAnnotations: async () => [],
    mergifyComment: async () => mergifyComment,
    myComments: async () => comments.map((body, i) => ({ body, at: times[i] })),
  };
  f.client = Object.fromEntries(Object.entries(client).map(([name, call]) => [name, async (...args) => {
    f.onRead(name, args);
    return call(...args);
  }]));
  return f;
}
const run = (f, root, extra = {}) => ship({ client: f.client, number: 9, config: { shipTarget: 'staging', branches: { staging: 'staging' } }, clock: f.clock, sleep: f.sleep, log: () => {}, root, timeoutMs: 60 * 60_000, ...extra });
const report = jobId => `**So far**\n- ❌ **Checks failed**\n  - ❌ [\`Merge gate\`](https://github.com/o/r/actions/runs/5)\n  - ❌ [\`App tests (2/3)\`](https://github.com/o/r/actions/runs/5/job/${jobId})\n\n**Reason**\n\nchecks failed`;

describe('ship on dequeue', () => {
  it('own failure: writes the fix brief and exits 6 with the fix-worker instruction', async () => {
    const root = tempRoot();
    const f = fake({ files: PR_3728, logs: { 11: LOG_PAGED_READ_GUARD }, dequeues: [report(11)] });
    const r = await run(f, root);
    assert.equal(r.code, EXIT.ownFailure);
    assert.match(r.line, /own failure: convex\/pagedReadGuard\.test\.ts/);
    assert.match(r.next, /fix worker on a cloud machine with \.agents\/state\/fix-9\.md/);
    assert.equal(r.brief, '.agents/state/fix-9.md');
    const brief = readFileSync(join(root, '.agents/state/fix-9.md'), 'utf8');
    assert.match(brief, /Skip, quarantine, loosen or edit a test/);
    assert.match(brief, /origin\/staging/);
    assert.ok(!f.comments.includes(REQUEUE_COMMAND));
  });

  it('lost machine: requeues once with one comment, then stops on a second one', async () => {
    const root = tempRoot();
    const f = fake({ files: PR_3767, logs: { 11: LOG_LOST, 12: LOG_LOST }, dequeues: [report(11), report(12)] });
    const r = await run(f, root);
    assert.equal(r.code, EXIT.dequeued);
    assert.match(r.line, /second time: the CI machine was lost/);
    assert.equal(f.comments.filter(c => c === REQUEUE_COMMAND).length, 1);
    assert.equal(f.comments.filter(c => c.startsWith('shiplane: Mergify took this PR out')).length, 1);
  });

  it('lost machine, then merged after the requeue: no stop', async () => {
    const root = tempRoot();
    const f = fake({ files: PR_3767, logs: { 11: LOG_LOST }, dequeues: [report(11)] });
    const base = f.client.pr;
    let polls = 0;
    f.client.pr = async () => (++polls > 12 ? { ...(await base()), state: 'MERGED', mergeCommit: { oid: 'm1' } } : base());
    const r = await run(f, root);
    assert.equal(r.code, EXIT.ok);
    assert.equal(f.comments.filter(c => c === REQUEUE_COMMAND).length, 1);
  });

  it('a failed test that is not in the PR: exit 3 names the job and the test, nothing is requeued', async () => {
    const f = fake({ files: PR_3767, logs: { 11: LOG_VITEST4 }, dequeues: [report(11)] });
    const r = await run(f, tempRoot());
    assert.equal(r.code, EXIT.dequeued);
    assert.match(r.line, /not requeued: App tests \(2\/3\) failed in __tests__\/finance-expenses-primary\.test\.tsx/);
    assert.match(r.next, /read the log of each job named here/);
    assert.ok(!f.comments.includes(REQUEUE_COMMAND));
  });

  it('a lost machine with no log is requeued by GitHub\'s message on the job; without that message it is not', async () => {
    const gone = async () => { throw new Error('gh: HTTP 404'); };
    const refused = async () => { throw new Error('gh: HTTP 403'); };
    for (const [jobLog, annotations, requeued] of [[gone, async () => LOST_NO_LOG.annotations, 1], [gone, refused, 0], [refused, async () => LOST_NO_LOG.annotations, 0]]) {
      const f = fake({ files: PR_3767, logs: {}, dequeues: [report(11), report(11)] });
      f.client.jobLog = jobLog;
      f.client.jobAnnotations = annotations;
      assert.equal((await run(f, tempRoot())).code, EXIT.dequeued);
      assert.equal(f.comments.filter(c => c === REQUEUE_COMMAND).length, requeued);
    }
  });

  it('taken out by hand (no failed job): stops with exit 3 as before', async () => {
    const root = tempRoot();
    const f = fake({ files: PR_3728, logs: {}, dequeues: ['**Reason**\n\nQueue conditions are not satisfied'] });
    const r = await run(f, root);
    assert.equal(r.code, EXIT.dequeued);
    assert.match(r.line, /Queue conditions are not satisfied/);
  });
});

describe('ship on dequeue: review fixes from aldrent #3825 and 1.2.0 queue failures', () => {
  it('a log read that gets 403: exit 3, the line says 403, nothing requeued', async () => {
    const root = tempRoot();
    const f = fake({ files: PR_3767, logs: {}, dequeues: [report(11)] });
    const r = await run(f, root);
    assert.equal(r.code, EXIT.dequeued);
    assert.match(r.line, /could not read the log of App tests \(2\/3\) \(HTTP 403: the GitHub token cannot read Actions logs/);
    assert.match(r.next, /Actions read access/);
    assert.ok(!f.comments.includes(REQUEUE_COMMAND));
  });

  it('reads Mergify\'s comment when the check lists no jobs, but not an older comment', async () => {
    const at = '2026-11-25T19:02:00Z'; // the fake's dequeue lands at 19:01 + polls
    const fresh = MERGIFY_6188.replaceAll(/"left_at": "[^"]+"/g, `"left_at": "${at}"`);
    const f = fake({ files: PR_3728, logs: { 161162909014: LOG_PAGED_READ_GUARD, 161167002423: '' }, dequeues: ['**Reason**\n\nchecks failed'], mergifyComment: fresh });
    const r = await run(f, tempRoot());
    assert.equal(r.code, EXIT.ownFailure, r.line);

    const old = fake({ files: PR_3728, logs: { 139453688398: LOG_PAGED_READ_GUARD }, dequeues: ['**Reason**\n\nQueue conditions are not satisfied'], mergifyComment: MERGIFY_6188 });
    const stale = await run(old, tempRoot());
    assert.equal(stale.code, EXIT.dequeued, 'a comment from an earlier dequeue says nothing about this one');
    assert.match(stale.line, /Queue conditions are not satisfied/);
  });

  it('records the requeue before commenting: a failed comment makes the next run stop instead of commenting again', async () => {
    const root = tempRoot();
    const f = fake({ files: PR_3767, logs: { 11: LOG_LOST }, dequeues: [report(11), report(11)] });
    const comment = f.client.comment;
    f.client.comment = async (n, body) => {
      if (body.startsWith('shiplane: Mergify took')) throw new Error('HTTP 502');
      return comment(n, body);
    };
    const r = await run(f, root);
    assert.equal(r.code, EXIT.error);
    assert.equal(requeueStore(root, 9).count('head1'), 1);
    f.client.comment = comment;
    const again = await run(f, root);
    assert.equal(again.code, EXIT.dequeued);
    assert.match(again.line, /second time/);
    assert.equal(f.comments.filter(c => c.startsWith('shiplane: Mergify took')).length, 0);
  });

  it('an own failure counts against the head for 1.2.0\'s queue-failure refusal; a lost machine does not', async () => {
    const dequeued = jobId => report(jobId).replace('**Reason**\n\nchecks failed', '**Reason**\n\nThe merge conditions cannot be satisfied due to failing checks');
    const ownRoot = tempRoot();
    const own = fake({ files: PR_3728, logs: { 11: LOG_PAGED_READ_GUARD }, dequeues: [dequeued(11)] });
    assert.equal((await run(own, ownRoot, { failures: queueFailures({ root: ownRoot, number: 9 }) })).code, EXIT.ownFailure);
    assert.equal(queueFailures({ root: ownRoot, number: 9 }).failed('head1').count, 1);

    const otherRoot = tempRoot();
    const other = fake({ files: PR_3767, logs: { 11: LOG_LOST, 12: LOG_LOST }, dequeues: [dequeued(11), dequeued(12)] });
    assert.equal((await run(other, otherRoot, { failures: queueFailures({ root: otherRoot, number: 9 }) })).code, EXIT.dequeued);
    assert.equal(queueFailures({ root: otherRoot, number: 9 }).failed('head1'), null);
  });

  it('a dequeue after the requeue that no run saw (the run was killed): a new run stops with exit 3, posting nothing', async () => {
    const root = tempRoot();
    const f = fake({ files: PR_3767, logs: { 11: LOG_LOST }, dequeues: [report(11)] });
    requeueStore(root, 9).record('head1', 'another PR', f.clock() - 5 * 60_000);
    await f.client.comment(9, REQUEUE_COMMAND); // Mergify answers the earlier requeue: dequeued again, a minute from now
    await f.sleep(2 * 60_000);
    const before = f.comments.length;
    const r = await run(f, root);
    assert.equal(r.code, EXIT.dequeued);
    assert.match(r.line, /second time/);
    assert.equal(f.comments.slice(before).filter(c => c === '@mergifyio queue' || c === REQUEUE_COMMAND).length, 0);
  });

  it('a restart right after a requeue does not read the dequeue it already requeued for as a second one', async () => {
    const root = tempRoot();
    const f = fake({ files: PR_3767, logs: { 11: LOG_LOST }, dequeues: [report(11)] });
    await f.client.comment(9, '@mergifyio queue'); // the first dequeue, handled by the killed run
    await f.sleep(60_000);
    requeueStore(root, 9).record('head1', 'another PR', f.clock() + 10_000);
    f.client.comment = async (_n, body) => { f.comments.push(body); }; // Mergify has not answered yet
    const base = f.client.pr;
    let polls = 0;
    f.client.pr = async () => (++polls > 6 ? { ...(await base()), state: 'MERGED', mergeCommit: { oid: 'm1' } } : base());
    const r = await run(f, root, { pollMs: 5_000 });
    assert.equal(r.code, EXIT.ok, r.line);
  });

  it('a conflict dequeue stops at once, reading no logs', async () => {
    const f = fake({ files: PR_3728, logs: { 11: LOG_PAGED_READ_GUARD }, dequeues: [report(11).replace('checks failed', 'The pull request conflicts with `staging`')] });
    f.client.jobLog = async () => assert.fail('no log read for a conflict');
    const r = await run(f, tempRoot());
    assert.equal(r.code, EXIT.dequeued);
    assert.match(r.line, /conflicts with/);
  });
});

describe('ship puts a PR back only for a lost machine (review of #17, 31 Dec 2026)', () => {
  const NOTE = /^shiplane: Mergify took this PR out/;
  const commands = f => f.comments.filter(c => c === '@mergifyio queue' || c === REQUEUE_COMMAND);
  const lostOnce = extra => fake({ files: PR_3767, logs: { 11: LOG_LOST }, dequeues: [report(11)], ...extra });

  it('taken out by a person or a queue rule, with failed jobs of an earlier batch in the report: exit 3 and the reason', async () => {
    const lost = { 162185951199: LOG_LOST, 162190847615: LOG_LOST, 139453688398: LOG_LOST, 139453688692: LOG_LOST, 139458578909: LOG_LOST };
    for (const [title, summary, reason] of [
      ['Dequeued — pull request manually dequeued', CHECK_6127, /dequeued by @mmtmr with a `dequeue` command/],
      ['Dequeued — pull request dequeued', MERGIFY_3728, /has been dequeued: Queue conditions are not satisfied$/],
    ]) {
      assert.ok(failedJobs(summary).length >= 3, 'the report lists failed jobs');
      const f = fake({ files: PR_3767, logs: lost, dequeues: ['x'] });
      f.settled = () => ({ status: 'completed', title, summary, completedAt: '2026-11-25T19:01:00Z', startedAt: '2026-11-25T19:01:00Z' });
      f.client.jobLog = async () => assert.fail('no log decides this');
      const root = tempRoot();
      const failures = queueFailures({ root, number: 9 });
      const r = await run(f, root, { failures });
      assert.equal(r.code, EXIT.dequeued, r.line);
      assert.match(r.line, reason);
      assert.equal(commands(f).length, 1, 'only the first queue command');
      assert.equal(failures.failed('head1'), null);
      assert.ok(!existsSync(join(root, '.agents/state/fix-9.md')));
    }
  });

  it('the code in Mergify\'s comment wins over a check that says only "checks failed"', async () => {
    const byHand = MERGIFY_6188.replaceAll(/"left_at": "[^"]+"/g, '"left_at": "2026-11-25T19:01:00Z"').replaceAll('"CHECKS_FAILED"', '"PR_MANUALLY_DEQUEUED"');
    const f = fake({ files: PR_3767, logs: { 161162909014: LOG_LOST, 161167002423: LOG_LOST }, dequeues: ['**Reason**\n\nchecks failed'], mergifyComment: byHand });
    const r = await run(f, tempRoot());
    assert.equal(r.code, EXIT.dequeued);
    assert.equal(commands(f).length, 1);
  });

  // What a person does to the PR, and the moment: while the logs are read, and right before each write of the requeue.
  const acts = {
    hold: f => f.pr.labels.push('hold'),
    'needs-owner': f => f.pr.labels.push('needs-owner'),
    draft: f => { f.pr.isDraft = true; },
    closed: f => { f.pr.state = 'CLOSED'; },
    'approved taken off an owner file': f => { f.pr.labels = f.pr.labels.filter(l => l !== 'approved'); },
    push: f => { f.pr.headRefOid = 'head2'; f.checks.set('head2', f.settled('Merge queue is ready', '', 0)); },
  };
  const moments = {
    'while it reads the logs': (f, _root, name) => name === 'jobLog',
    'before the record': (f, _root, name) => name === 'myComments',
    'before the comment': (f, root, name) => name === 'pr' && requeueStore(root, 9).count('head1') === 1,
    'before the label': (f, _root, name) => name === 'pr' && f.comments.some(c => NOTE.test(c)),
    'before the requeue command': (f, _root, name) => name === 'pr' && f.comments.some(c => NOTE.test(c)) && f.pr.labels.includes('queue'),
  };
  for (const [act, change] of Object.entries(acts)) {
    it(`${act}, just before a write: no requeue`, async () => {
      for (const [moment, now] of Object.entries(moments)) {
        const root = tempRoot();
        const f = lostOnce();
        let done = false;
        f.onRead = name => {
          if (done || !now(f, root, name)) return;
          done = true;
          change(f);
        };
        // Someone took the label off meanwhile, so the requeue has a label to write.
        if (moment === 'before the label') f.client.jobAnnotations = async () => { f.pr.labels = f.pr.labels.filter(l => l !== 'queue'); return []; };
        const labels = [];
        const addLabels = f.client.addLabels;
        f.client.addLabels = async (n, l) => { if (done) labels.push(...l); return addLabels(n, l); };
        const base = f.client.pr;
        f.client.pr = async n => (f.checks.get('head2')?.title === 'Running merge queue checks' ? { ...(await base(n)), state: 'MERGED', mergeCommit: { oid: 'm1' } } : base(n));
        const config = { shipTarget: 'staging', branches: { staging: 'staging' }, needsOwner: { paths: ['packages/design-system/**'], categories: [] } };
        const r = await run(f, root, { config });
        const at = `${act} ${moment}`;
        assert.ok(done, at);
        assert.ok(!f.comments.includes(REQUEUE_COMMAND), at);
        assert.deepEqual(labels, [], at);
        assert.equal(f.comments.some(c => NOTE.test(c)), moment === 'before the label' || moment === 'before the requeue command', at);
        if (act === 'push') {
          assert.equal(r.code, EXIT.ok, `${at}: ${r.line}`);
          assert.equal(commands(f).length, 2, `${at}: queued again for the new head`);
          assert.ok(!f.comments.includes(DEQUEUE_COMMAND), `${at}: the new head is not dequeued`);
        } else {
          assert.equal(r.code, EXIT.refused, `${at}: ${r.line}`);
          assert.equal(commands(f).length, 1, at);
        }
      }
    });
  }

  it('a push while an own failure is read: the new head is not dequeued, and no brief is written', async () => {
    const root = tempRoot();
    const f = fake({ files: PR_3728, logs: { 11: LOG_PAGED_READ_GUARD }, dequeues: [report(11)] });
    f.onRead = name => { if (name === 'jobLog') acts.push(f); };
    const base = f.client.pr;
    f.client.pr = async n => (f.checks.get('head2')?.title === 'Running merge queue checks' ? { ...(await base(n)), state: 'MERGED', mergeCommit: { oid: 'm1' } } : base(n));
    const r = await run(f, root);
    assert.equal(r.code, EXIT.ok, r.line);
    assert.ok(!f.comments.includes(DEQUEUE_COMMAND));
    assert.ok(!existsSync(join(root, '.agents/state/fix-9.md')));
  });

  it('a push between taking the labels off and the dequeue command: the new head keeps its place and its labels', async () => {
    const f = fake({ files: PR_3767, logs: { 11: LOG_VITEST4 }, dequeues: [report(11)] });
    const removeLabels = f.client.removeLabels;
    f.client.removeLabels = async (n, l) => { await removeLabels(n, l); acts.push(f); };
    const base = f.client.pr;
    f.client.pr = async n => (f.checks.get('head2')?.title === 'Running merge queue checks' ? { ...(await base(n)), state: 'MERGED', mergeCommit: { oid: 'm1' } } : base(n));
    const r = await run(f, tempRoot());
    assert.equal(r.code, EXIT.ok, r.line);
    assert.ok(!f.comments.includes(DEQUEUE_COMMAND));
    assert.ok(f.pr.labels.includes('queue'));
  });

  it('hold during the queue check: the queue command is not posted', async () => {
    const f = lostOnce();
    const r = await run(f, tempRoot(), { queueCheck: async () => { if (f.pr.labels.includes('queue')) f.pr.labels.push('hold'); return { ok: true }; } });
    assert.equal(r.code, EXIT.refused, r.line);
    assert.equal(r.waiting, 'hold');
    assert.deepEqual(commands(f), []);
  });

  it('a dequeue that no run saw, with no requeue before it: a new run reads it first, reports it once, and queues when run again', async () => {
    const root = tempRoot();
    const f = fake({ files: PR_3767, logs: { 11: LOG_VITEST4 }, dequeues: [] });
    f.checks.set('head1', f.settled('Dequeued — checks failed', report(11), 0));
    const first = await run(f, root);
    assert.equal(first.code, EXIT.dequeued);
    assert.match(first.line, /finance-expenses-primary\.test\.tsx/);
    assert.deepEqual(commands(f), []);
    await run(f, root); // started by the thread that now knows the reason
    assert.deepEqual(commands(f), ['@mergifyio queue']);
  });

  it('a PR that shiplane itself took out (hold) is queued by the next run', async () => {
    const root = tempRoot();
    const f = lostOnce({ dequeues: [] });
    let polls = 0;
    f.onRead = name => { if (name === 'pr' && f.posted && ++polls === 2) f.pr.labels.push('hold'); };
    assert.equal((await run(f, root)).code, EXIT.refused);
    assert.ok(f.comments.includes(DEQUEUE_COMMAND));
    f.onRead = () => {};
    f.checks.set('head1', f.settled('Dequeued — pull request manually dequeued', CHECK_6127, 5_000));
    await f.sleep(60_000);
    f.pr.labels = ['approved'];
    await run(f, root);
    assert.equal(commands(f).length, 2);
  });

  it('a restart after a requeue: waits the grace time, posts the queue command once, then stops', async () => {
    const root = tempRoot();
    const f = lostOnce();
    f.checks.set('head1', f.settled('Dequeued — checks failed', report(11), 0));
    requeueStore(root, 9).record('head1', 'the CI machine was lost', f.clock() + 10_000);
    const start = f.clock();
    const comment = f.client.comment;
    const at = [];
    f.client.comment = async (_n, body) => { f.comments.push(body); if (body === '@mergifyio queue') at.push(f.clock() - start); }; // Mergify answers nothing
    const r = await run(f, root);
    f.client.comment = comment;
    assert.equal(r.code, EXIT.timeout, r.line);
    assert.match(r.line, /did not answer the requeue/);
    assert.equal(at.length, 1);
    assert.ok(at[0] > 3 * 60_000, `posted after ${at[0]} ms`);
  });

  it('a requeue from another worktree or machine counts: its comment names the head', async () => {
    const note = (head, by) => ({ body: requeueComment({ reason: 'the CI machine was lost (x)' }, head), by });
    for (const [comment, requeues] of [[note('head1'), 0], [note('head0'), 1]]) {
      const f = fake({ files: PR_3767, logs: { 11: LOG_LOST }, dequeues: [report(11)] });
      f.comments.push(comment.body);
      f.times.push(f.clock() - 60 * 60_000);
      const r = await run(f, tempRoot(), { timeoutMs: 20 * 60_000 });
      assert.equal(f.comments.filter(c => c === REQUEUE_COMMAND).length, requeues, comment.body);
      if (!requeues) assert.match(r.line, /second time/);
    }
    // Its own comments cannot be read: it cannot tell, so it stops.
    const f = lostOnce();
    f.client.myComments = async () => { throw new Error('gh: HTTP 403'); };
    const r = await run(f, tempRoot());
    assert.equal(r.code, EXIT.dequeued);
    assert.match(r.line, /could not read its comments/);
    assert.equal(commands(f).length, 1);
  });

  it('2 runs from 2 worktrees: the second sees the first one\'s requeue of the same dequeue, and does not dequeue', async () => {
    const f = lostOnce();
    f.onRead = name => {
      if (name !== 'jobLog') return;
      f.onRead = () => {};
      f.comments.push(requeueComment({ reason: 'the CI machine was lost (x)' }, 'head1')); // the other run, a moment ago
      f.times.push(Date.parse(f.checks.get('head1').completedAt) + 30_000);
      f.checks.set('head1', { status: 'in_progress', title: 'Running merge queue checks', summary: '' });
    };
    const base = f.client.pr;
    let polls = 0;
    f.client.pr = async n => (++polls > 14 ? { ...(await base(n)), state: 'MERGED', mergeCommit: { oid: 'm1' } } : base(n));
    const r = await run(f, tempRoot());
    assert.equal(r.code, EXIT.ok, r.line);
    assert.deepEqual(commands(f), ['@mergifyio queue']);
    assert.ok(!f.comments.includes(DEQUEUE_COMMAND));
  });

  it('a pushed head that already has a failed dequeue is read before it is queued', async () => {
    const f = fake({ files: PR_3767, logs: { 11: LOG_LOST, 12: LOG_VITEST4 }, dequeues: [report(11)] });
    f.onRead = name => {
      if (name !== 'jobLog') return;
      f.onRead = () => {};
      f.pr.headRefOid = 'head2';
      f.checks.set('head2', f.settled('Dequeued — checks failed', report(12), 0));
    };
    const r = await run(f, tempRoot());
    assert.equal(r.code, EXIT.dequeued, r.line);
    assert.match(r.line, /finance-expenses-primary\.test\.tsx/);
    assert.equal(commands(f).length, 1, 'head2 is not queued');
  });

  it('draft: marks ready only a PR that was a draft at the start, and not before an unread dequeue is decided', async () => {
    const ready = f => { f.client.ready = async () => { f.readied = true; f.pr.isDraft = false; }; return f; };
    const normal = ready(lostOnce({ dequeues: [] }));
    normal.pr.isDraft = true;
    await run(normal, tempRoot(), { timeoutMs: 60_000 });
    assert.ok(normal.readied);
    assert.equal(commands(normal).length, 1);

    const meanwhile = ready(lostOnce());
    const r = await run(meanwhile, tempRoot(), { pushCheck: async () => { meanwhile.pr.isDraft = true; return { ok: true }; } });
    assert.equal(r.code, EXIT.refused);
    assert.match(r.line, /someone made it a draft/);
    assert.ok(!meanwhile.readied);
    assert.deepEqual(commands(meanwhile), []);

    for (const [log, code, line] of [[LOG_VITEST4, EXIT.dequeued, /finance-expenses-primary/], [LOG_LOST, EXIT.refused, /it is a draft/]]) {
      const unread = ready(fake({ files: PR_3767, logs: { 11: log }, dequeues: [] }));
      unread.pr.isDraft = true;
      unread.checks.set('head1', unread.settled('Dequeued — checks failed', report(11), 0));
      const u = await run(unread, tempRoot());
      assert.equal(u.code, code, u.line);
      assert.match(u.line, line);
      assert.ok(!unread.readied);
      assert.deepEqual(commands(unread), []);
    }
  });

  it('hold while the PR\'s files are read for the owner check: no queue command', async () => {
    const f = lostOnce();
    f.pr.labels = [];
    f.onRead = name => { if (name === 'prFiles' && f.pr.labels.includes('queue')) f.pr.labels.push('hold'); };
    const r = await run(f, tempRoot(), { config: { shipTarget: 'staging', branches: { staging: 'staging' }, needsOwner: { paths: ['nothing/**'], categories: [] } } });
    assert.equal(r.code, EXIT.refused, r.line);
    assert.equal(r.waiting, 'hold');
    assert.deepEqual(commands(f), []);
  });

  it('a lost machine, but the comment names a check the summary does not, or cannot be read: not requeued', async () => {
    const dequeuedAt = '2026-11-25T19:01:00Z';
    const comment = MERGIFY_6188.replaceAll(/"left_at": "[^"]+"/g, `"left_at": "${dequeuedAt}"`); // names App tests (1/6)
    const f = lostOnce({ mergifyComment: comment });
    const r = await run(f, tempRoot());
    assert.equal(r.code, EXIT.dequeued);
    assert.match(r.line, /App tests \(1\/6\) \(only Mergify's comment names it\)/);
    assert.equal(commands(f).length, 1);

    const refused = lostOnce();
    refused.client.mergifyComment = async () => { throw new Error('gh: HTTP 403'); };
    const c = await run(refused, tempRoot());
    assert.equal(c.code, EXIT.dequeued);
    assert.match(c.line, /Mergify's comment \(HTTP 403/);
    assert.equal(commands(refused).length, 1);
  });

  it('a run killed after it recorded the reason: the next run says it before it queues; an old dequeue is called one', async () => {
    const root = tempRoot();
    const f = fake({ files: PR_3767, logs: { 11: LOG_VITEST4 }, dequeues: [] });
    f.checks.set('head1', f.settled('Dequeued — checks failed', report(11), 0));
    const removeLabels = f.client.removeLabels;
    f.client.removeLabels = async () => new Promise(() => {}); // the shell dies here: no result line
    let first = 'no result';
    run(f, root).then(r => { first = r; });
    await new Promise(done => setTimeout(done, 100));
    assert.equal(first, 'no result');
    f.client.removeLabels = removeLabels;
    const said = [];
    const second = await run(f, root, { timeoutMs: 60_000, log: t => said.push([t, commands(f).length]) });
    const told = said.find(([t]) => /an earlier run stopped on it: .*finance-expenses-primary\.test\.tsx.*may be an old one/.test(t));
    assert.ok(told, JSON.stringify(said));
    assert.equal(told[1], 0, 'said before the queue command');
    assert.match(second.next, /an earlier run stopped on this head: .*finance-expenses-primary/, 'also in the one line of a --background run');
    assert.equal(commands(f).length, 1);
  });

  it('dequeueReason: "has been dequeued" alone says nothing, so the next line is added', () => {
    assert.match(dequeueReason({ summary: MERGIFY_3728 }), /has been dequeued: Queue conditions are not satisfied$/);
    assert.match(dequeueReason({ summary: CHECK_6127 }), /with a `dequeue` command$/);
  });
});

describe('client: who wrote it', () => {
  const comment = (login, body, created_at = '2026-12-31T01:00:00Z') => ({ user: { login }, body, created_at, updated_at: created_at });
  const answer = value => `cat <<'JSON'\n${JSON.stringify(value)}\nJSON`;
  it('reads Mergify\'s comment and check only from Mergify\'s own bot and app', () => {
    const comments = [comment('mergify[bot]', 'Mergify Payload real'), comment('mergify-fan', 'Mergify Payload fake', '2026-12-31T02:00:00Z'), comment('my-mergify[bot]', 'Mergify Payload fake', '2026-12-31T03:00:00Z')];
    assert.equal(withGh(answer([comments]), c => c.mergifyComment(1)), 'Mergify Payload real');
    const run = (id, slug, title) => ({ id, status: 'completed', conclusion: 'neutral', started_at: `2026-12-31T0${id}:00:00Z`, output: { title }, ...(slug ? { app: { slug } } : {}) });
    assert.equal(withGh(answer({ check_runs: [run(1, 'mergify', 'real'), run(2, 'github-actions', 'fake')] }), c => c.mergifyCheck('a')).title, 'real');
    assert.equal(withGh(answer({ check_runs: [run(1, null, 'no app given')] }), c => c.mergifyCheck('a')).title, 'no app given');
  });
  it('myComments: only this login\'s; jobAnnotations keeps the level', () => {
    const script = `case "$*" in *graphql*) ${answer({ data: { viewer: { login: 'me' } } })}\n;; *) ${answer([[comment('me', 'mine'), comment('you', 'yours')]])}\n;; esac`;
    assert.deepEqual(withGh(script, c => c.myComments(1)), [{ body: 'mine', at: Date.parse('2026-12-31T01:00:00Z') }]);
    assert.deepEqual(withGh(answer([{ annotation_level: 'failure', message: 'x' }]), c => c.jobAnnotations(1)), [{ level: 'failure', message: 'x' }]);
  });
});

describe('readsSourceIn', () => {
  it('finds a workspace-relative test in the checkout and tells a guard by its fs reads', () => {
    const dir = tempRepo({ 'apps/web/__tests__/forms-audit.test.ts': "import { readFileSync } from 'node:fs';\nreadFileSync('x');\n", 'apps/web/__tests__/plain.test.ts': 'expect(1).toBe(1);\n' });
    try {
      const reads = readsSourceIn(dir);
      assert.equal(reads('__tests__/forms-audit.test.ts'), true);
      assert.equal(reads('__tests__/plain.test.ts'), false);
      assert.equal(reads('__tests__/missing.test.ts'), false);
      assert.equal(reads('src/forms-audit.ts'), false, 'only test files');
    } finally {
      removeRepo(dir);
    }
  });
});

describe('jobLog', () => {
  it('reads a log with colour codes, with a new gh and with an old one', () => {
    const fresh = 'case "$*" in *--allow-escape-sequences*) printf "\\033[31mFAIL\\033[0m";; *) echo "the response contains terminal escape sequences" >&2; exit 1;; esac';
    const old = 'case "$*" in *--allow-escape-sequences*) echo "unknown flag: --allow-escape-sequences" >&2; exit 1;; *) printf "\\033[31mFAIL\\033[0m";; esac';
    for (const script of [fresh, old]) assert.equal(withGh(script, c => c.jobLog(1)), '\u001b[31mFAIL\u001b[0m');
  });
  it('another error is passed on', () => {
    assert.throws(() => withGh('echo "gh: Not Found (HTTP 404)" >&2; exit 1', c => c.jobLog(1)), /HTTP 404/);
  });
});

describe('parseLog', () => {
  it('reads a vitest failure block up to the rule line', () => {
    const [f] = parseLog(LOG_PAGED_READ_GUARD);
    assert.equal(f.kind, 'test');
    assert.equal(f.file, 'convex/pagedReadGuard.test.ts');
    assert.ok(!f.text.includes('Test Files'));
  });
  it('reads a vitest line with a workspace prefix', () => {
    const [f] = parseLog(log(['app-vite test:  FAIL  src/routes.test.ts > routes > has every page']));
    assert.equal(f.file, 'src/routes.test.ts');
  });
  it('reads vitest 4: the place after the file name, and a file that did not load', () => {
    assert.equal(parseLog(LOG_VITEST4)[0].file, '__tests__/finance-expenses-primary.test.tsx');
    const [f] = parseLog(log([' FAIL  src/__tests__/app-page.test.tsx [ src/__tests__/app-page.test.tsx ]', 'Error: Failed to resolve import']));
    assert.equal(f.file, 'src/__tests__/app-page.test.tsx');
  });
});
