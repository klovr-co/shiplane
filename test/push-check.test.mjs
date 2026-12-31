// Which checkout may queue a PR (createPushCheck): the PR's own needs everything pushed, any other queues GitHub's head,
// and one that cannot be told apart refuses when it has local work. Real repos under the temp dir, no network.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createPushCheck } from '../lib/queue-check.mjs';
import { EXIT, ship } from '../lib/ship.mjs';
import { CONFIG, World } from './fake-mergify.mjs';
import { commit, removeRepo, tempRepo, testGit, writeFiles } from './helpers.mjs';

let dir;
let head;
const g = (...args) => testGit(dir, args).trim();
const check = (sha = head, pr = { branch: 'feature', base: 'main' }) => createPushCheck({ root: dir, number: 7 })(sha, pr);
const refused = async (pattern, ...args) => {
  const r = await check(...args);
  assert.equal(r.ok, false);
  assert.match(r.what, pattern);
  assert.ok(r.next);
  return r;
};

// main (= origin/main) and the PR: branch feature with 1 commit, pushed.
beforeEach(() => {
  dir = tempRepo();
  g('checkout', '-q', '-b', 'feature');
  head = commit(dir, { 'pr.txt': '1\n' }, 'pr');
  g('update-ref', 'refs/remotes/origin/feature', head);
});
afterEach(() => removeRepo(dir));

describe('push check in the PR\'s own checkout', () => {
  it('clean at the head, or behind it: ok', async () => {
    assert.deepEqual(await check(), { ok: true });
    g('reset', '-q', '--hard', 'HEAD~1');
    assert.deepEqual(await check(), { ok: true });
  });

  it('uncommitted, untracked, unpushed and rebased work: refused', async () => {
    writeFiles(dir, { 'pr.txt': '2\n' });
    await refused(/1 file\(s\) are changed \(pr\.txt\)/);
    g('checkout', '-q', '.');
    writeFiles(dir, { 'new.txt': 'x\n' });
    await refused(/new\.txt/);
    commit(dir, {}, 'late');
    await refused(/commits that are not on the PR/);
    g('reset', '-q', '--hard', head);
    g('commit', '-q', '--amend', '-m', 'reworded');
    await refused(/have different commits/);
  });

  it('a branch with another name whose upstream is the PR\'s branch is the PR\'s own', async () => {
    g('checkout', '-q', '-b', 'local-name');
    g('config', 'branch.local-name.remote', 'origin');
    g('config', 'branch.local-name.merge', 'refs/heads/feature');
    commit(dir, { 'late.txt': 'x\n' }, 'late');
    const r = await refused(/commits that are not on the PR/);
    assert.doesNotMatch(r.what, /cannot tell/);
  });

  it('a head this checkout does not have: refused, it cannot see what is unpushed', async () => {
    const r = await refused(/is not in this checkout/, 'c'.repeat(40));
    assert.match(r.next, /git fetch/);
  });

  it('in the middle of a rebase (HEAD is detached): refused', async () => {
    g('checkout', '-q', 'main');
    commit(dir, { 'pr.txt': 'conflict\n' }, 'main moves');
    g('checkout', '-q', 'feature');
    assert.throws(() => g('rebase', 'main'));
    await refused(/a rebase is in progress/);
  });
});

describe('push check in another checkout', () => {
  it('unrelated local work does not matter', async () => {
    g('checkout', '-q', '-b', 'other-work', 'main');
    commit(dir, { 'other.txt': 'x\n' }, 'unpushed work of another PR');
    writeFiles(dir, { 'other.txt': 'dirty\n' });
    assert.deepEqual(await check(), { ok: true });
    g('checkout', '-q', '-f', '--detach', 'main');
    assert.deepEqual(await check(), { ok: true });
  });

  it('a stacked branch: ok when it is pushed, refused with local work', async () => {
    g('checkout', '-q', '-b', 'child');
    g('update-ref', 'refs/remotes/origin/child', commit(dir, { 'child.txt': 'x\n' }, 'child'));
    assert.deepEqual(await check(), { ok: true });
    commit(dir, { 'child.txt': 'y\n' }, 'child 2');
    await refused(/cannot tell/);
  });

  it('queues GitHub\'s head and prints its full sha', async () => {
    g('checkout', '-q', '-b', 'other-work', 'main');
    writeFiles(dir, { 'other.txt': 'dirty\n' });
    const w = new World({ pr: { headRefOid: head }, deploys: {} });
    const logs = [];
    const out = await ship(w.opts({ config: { ...CONFIG, deployWorkflows: [] }, log: t => logs.push(t), pushCheck: createPushCheck({ root: dir, number: 7, log: t => logs.push(t) }) }));
    assert.equal(out.code, EXIT.ok, out.line);
    assert.equal(out.queuedHead, head);
    assert.ok(logs.includes(`posted "@mergifyio queue" for the PR's head on GitHub: ${head}`), logs.join('\n'));
    assert.ok(logs.some(l => /on other-work, not on the PR's branch feature/.test(l)));
  });
});

describe('push check when it cannot tell: refused with local work', () => {
  it('a branch with another name that holds the PR\'s commits, also after a rebase', async () => {
    g('checkout', '-q', '-b', 'local-name');
    commit(dir, { 'late.txt': 'x\n' }, 'late');
    await refused(/cannot tell.*branch local-name holds commits of the PR/);
    g('reset', '-q', '--hard', head);
    assert.deepEqual(await check(), { ok: true }, 'clean at the head: nothing to push');
    g('commit', '-q', '--amend', '-m', 'rewritten');
    await refused(/cannot tell/);
  });

  it('a detached HEAD on top of the PR', async () => {
    g('checkout', '-q', '--detach');
    commit(dir, { 'late.txt': 'x\n' }, 'late');
    await refused(/cannot tell.*detached HEAD holds commits/);
  });

  it('a head that cannot be fetched, no branch name, no base to compare with', async () => {
    g('checkout', '-q', '-b', 'other-work', 'main');
    commit(dir, { 'x.txt': 'x\n' }, 'x');
    await refused(/could not be fetched/, 'c'.repeat(40));
    await refused(/no branch name/, head, {});
    await refused(/could not compare/, head, { branch: 'feature', base: 'gone' });
  });
});
