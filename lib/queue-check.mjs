// Part of shiplane. `shiplane init` copies this file into .agents/shiplane/; edit it in the shiplane repo, not there.
// The before-queue check: config `queueCheckCommand` (the repo's full credential-free CI suite, too slow for every push)
// runs once per head sha before `shiplane ship` posts the queue command. It runs in the repo root, so the checkout must
// be the PR's head and clean. The sha that passed is kept in .agents/state/queue-check-<pr>.json: shipping the same sha
// again skips the run, and a push (a new sha) runs it again.
import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { shipBranch } from './config.mjs';
import { cleanEnv, gitOk, tryGit } from './git.mjs';
import { readJson, STATE_DIR, stateDir, writeJson } from './state.mjs';

const short = sha => String(sha || '').slice(0, 7);
export const queueCheckPath = (root, number) => join(root, STATE_DIR, `queue-check-${Number(number)}.json`);
export const queueCheckLogPath = (root, number) => join(root, STATE_DIR, `queue-check-${Number(number)}.log`);

/** Run a shell command with its output streamed (to `out`: a file descriptor); resolves { code, signal }. */
function runShell(command, { cwd, env, out }) {
  return new Promise(resolve => {
    const child = spawn('sh', ['-c', command], { cwd, env, stdio: ['ignore', out, out] });
    child.on('error', () => resolve({ code: 127, signal: null }));
    child.on('close', (code, signal) => resolve({ code, signal }));
  });
}

/**
 * Whether the checkout in `root` is exactly the PR's head: HEAD equals headRefOid (no unpushed commits, not another
 * branch) and the tree is clean. Null when it is, else { kind: 'head' | 'dirty', local, detail, next }.
 * Used by the queue check (it runs the suite here) and by the push check below.
 */
export function checkoutProblem(root, number, head) {
  const local = tryGit(root, ['rev-parse', 'HEAD']);
  if (local !== head) {
    return { kind: 'head', local, next: `check out the PR branch (gh pr checkout ${number}) or pull it here, then run shiplane ${number} again` };
  }
  const dirty = (tryGit(root, ['status', '--porcelain']) || '').split('\n').filter(Boolean);
  if (dirty.length) {
    return {
      kind: 'dirty',
      local,
      detail: `${dirty.length} file(s) are changed (${dirty.slice(0, 3).map(l => l.slice(3)).join(', ')}${dirty.length > 3 ? ', ...' : ''})`,
      next: `commit them (and push if they belong in the PR), or stash them, then run shiplane ${number} again`,
    };
  }
  return null;
}

/** The branch this checkout works on: { name (null when detached), rebasing }. A rebase detaches HEAD but keeps the name. */
function currentBranch(root) {
  for (const dir of ['rebase-merge', 'rebase-apply']) {
    const path = tryGit(root, ['rev-parse', '--path-format=absolute', '--git-path', `${dir}/head-name`]);
    try {
      if (path) return { name: readFileSync(path, 'utf8').trim().replace(/^refs\/heads\//, ''), rebasing: true };
    } catch { /* no such rebase */ }
  }
  return { name: tryGit(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']) || null, rebasing: false };
}

/**
 * Whose work this checkout holds, next to a PR: 'own' (it is on the PR's branch, by name or upstream), 'other', or
 * 'unclear' with `why`. A local branch may have another name than the PR's (`git push origin HEAD:fix/x`), so a
 * branch that shares a commit with the PR is unclear, unless all of it is on origin under its own name.
 */
function checkoutOwner(root, { number, head, branch, base }) {
  if (!branch) return { owner: 'unclear', why: `GitHub gave no branch name for #${number}` };
  const { name, rebasing } = currentBranch(root);
  if (name === branch || (name && tryGit(root, ['config', `branch.${name}.merge`]) === `refs/heads/${branch}`)) return { owner: 'own', rebasing };
  // Another branch, all of it on origin under its own name (a PR stacked on this one): nothing here waits for a push.
  if (name && !rebasing && tryGit(root, ['status', '--porcelain']) === '' && gitOk(root, ['merge-base', '--is-ancestor', 'HEAD', `refs/remotes/origin/${name}`])) return { owner: 'other', name };
  const has = sha => gitOk(root, ['cat-file', '-e', `${sha}^{commit}`]);
  if (!has(head)) tryGit(root, ['fetch', '-q', 'origin', `refs/pull/${Number(number)}/head`]); // the commit only: no branch moves
  if (!has(head)) return { owner: 'unclear', why: `the PR's head ${short(head)} could not be fetched here to compare` };
  const pr = tryGit(root, ['rev-list', head, '--not', `refs/remotes/origin/${base}`]);
  const here = tryGit(root, ['rev-list', 'HEAD', '--not', `refs/remotes/origin/${base}`]);
  const past = name ? tryGit(root, ['reflog', 'show', '--format=%H', `refs/heads/${name}`]) : ''; // a rebase drops the PR's commits from HEAD, not from here
  if (pr === null || here === null || past === null) return { owner: 'unclear', why: `git could not compare it with origin/${base}` };
  const mine = new Set(`${here}\n${past}`.split('\n').filter(Boolean));
  if (pr.split('\n').some(sha => mine.has(sha))) return { owner: 'unclear', why: `${name ? `branch ${name}` : 'its detached HEAD'} holds commits of the PR, but is not the PR's branch ${branch}`, rebasing };
  return { owner: 'other', name };
}

/**
 * The guard before the queue command: a push after queueing cancels the queue place, so the PR's own checkout must have
 * nothing left to push. Any other checkout says nothing about the PR: GitHub's head is queued. When it is unclear which
 * one this is, unpushed or uncommitted work refuses, as in the PR's own checkout.
 * (head, { branch, base }: the PR's branches) -> { ok: true } or { ok: false, what, next }.
 */
export function createPushCheck({ root, number, log = () => {} }) {
  return async (head, { branch, base } = {}) => {
    const { owner, name, why, rebasing } = checkoutOwner(root, { number, head, branch, base });
    if (owner === 'other') {
      log(`this checkout is on ${name || 'a detached HEAD'}, not on the PR's branch ${branch}: its local work is not checked`);
      return { ok: true };
    }
    const unclear = why ? ` (cannot tell if this is the PR's checkout: ${why})` : '';
    const elsewhere = why ? `, or run it from a checkout on another pushed branch` : '';
    const cancels = 'a push after queueing cancels the queue place';
    const refuse = (what, step) => ({ ok: false, what: `${what}, and ${cancels}${unclear}`, next: `${step}, then run shiplane ${number} again${elsewhere}` });
    if (rebasing) return refuse('a rebase is in progress in this checkout', 'finish it and push (or abort it)');
    const status = tryGit(root, ['status', '--porcelain']);
    if (status === null) return refuse('git could not read the state of this checkout', 'fix the checkout');
    const problem = checkoutProblem(root, number, head);
    if (status) {
      const files = status.split('\n').map(l => l.trim().replace(/^\S+\s+/, ''));
      return refuse(`${files.length} file(s) are changed (${files.slice(0, 3).join(', ')}${files.length > 3 ? ', ...' : ''}) in this checkout and not committed`, 'commit and push them (or stash them)');
    }
    // Clean and at the PR's head, or behind it (someone else pushed since): nothing here is left to push.
    if (!problem || gitOk(root, ['merge-base', '--is-ancestor', 'HEAD', head])) return { ok: true };
    const local = short(problem.local) || 'no commit';
    if (!gitOk(root, ['cat-file', '-e', `${head}^{commit}`])) return refuse(`the PR's head ${short(head)} is not in this checkout (${local}), so it may hold unpushed commits`, 'git fetch');
    if (gitOk(root, ['merge-base', '--is-ancestor', head, 'HEAD'])) return refuse(`this checkout has commits that are not on the PR (local ${local}, PR head ${short(head)})`, 'git push');
    return refuse(`this checkout and the PR have different commits (local ${local}, PR head ${short(head)})`, 'push your commits, or reset this checkout to the PR\'s head');
  };
}

/**
 * The check for one PR: an async function head -> { ok: true } or { ok: false, what, next, code } (code: the command's
 * exit code when it ran and failed). head is the PR's headRefOid. background: the output goes to a log file in the state
 * directory instead of stderr (a background run prints one result line on stdout and nothing else).
 * beat() is called every minute while the command runs, so shiplane guard can tell a live run from a dead one.
 */
export function createQueueCheck({ root, number, config, log = () => {}, background = false, beat = () => {}, run = runShell }) {
  const command = config.queueCheckCommand;
  return async head => {
    const path = queueCheckPath(root, number);
    const passed = readJson(path);
    if (passed?.sha === head && passed.command === command) {
      log(`queue check already passed for ${short(head)}; not running it again`);
      return { ok: true };
    }
    const problem = checkoutProblem(root, number, head);
    if (problem) {
      return {
        ok: false,
        what: problem.kind === 'dirty' ? `queueCheckCommand must run on a clean tree, but ${problem.detail}` : `queueCheckCommand must run on the PR's head ${short(head)}, but this checkout is at ${short(problem.local) || 'no commit'}`,
        next: problem.next,
      };
    }
    const branch = shipBranch(config);
    stateDir(root);
    const logFile = queueCheckLogPath(root, number);
    const fd = background ? openSync(logFile, 'w') : 2;
    log(`queue check on ${short(head)}: ${command}${background ? ` (output: ${logFile})` : ''}`);
    const started = Date.now();
    const timer = setInterval(beat, 60_000);
    let result;
    try {
      result = await run(command, { cwd: root, env: cleanEnv({ SHIPLANE_BASE_REF: `refs/remotes/origin/${branch}`, SHIPLANE_SHIP_BRANCH: branch }), out: fd });
    } finally {
      clearInterval(timer);
      if (background) closeSync(fd);
    }
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    if (result.code === 0) {
      writeJson(path, { sha: head, command, at: new Date().toISOString() });
      log(`queue check passed for ${short(head)} (${seconds} s)`);
      return { ok: true };
    }
    const code = result.code ?? 1;
    return {
      ok: false,
      code,
      what: `queueCheckCommand failed (${result.signal ? `killed by ${result.signal}` : `exit ${code}`}): ${command}`,
      next: `fix, commit, push, run shiplane ${number} again${background ? ` (the output is in ${logFile})` : ' (the output is above)'}`,
    };
  };
}
