// Part of shiplane. `shiplane init` copies this file into .agents/shiplane/; edit it in the shiplane repo, not there.
// shiplane ship <pr> [--now]: queue a PR with Mergify and stay with it until it is merged and deployed.
// What it knows about Mergify (learned on 3ven and aldrent, 29 Oct 2026):
//   - the `queue` label alone does not queue a PR here: a comment that is exactly `@mergifyio queue` does;
//   - any push to a queued PR cancels its place, and a command posted right after a push is cancelled too
//     ("new commits were pushed"), so re-post only once Mergify has registered the push: its check on the old
//     head says "Dequeued — pull request manually updated", or its check on the new head has settled;
//   - CI runs on Mergify's batch draft, not on the PR, so the PR's own checks say nothing: read the Mergify check.
import { needsOwnerMatches, shipBranch } from './config.mjs';
import { briefFile, classifyDequeue, commentIsDequeue, dequeueCode, failedJobs, fixBrief, isRequeueComment, isRollupJob, logIsGone, logReadError, mergifyHint, REQUEUE_COMMAND, requeueComment, requeueStore, unreadCheck, writeBrief } from './dequeue.mjs';
import { MERGIFY_CHECK } from './gh.mjs';

// ownFailure: Mergify dequeued it for a failure in the PR's own files; the fix brief is in .agents/state/fix-<pr>.md
// (lib/dequeue.mjs). Only a lost CI machine is requeued, once; any other failure is exit 3 and names the job.
export const EXIT = Object.freeze({ ok: 0, error: 1, refused: 2, dequeued: 3, deployFailed: 4, timeout: 5, ownFailure: 6 });
export const QUEUE_COMMAND = '@mergifyio queue';
export const DEQUEUE_COMMAND = '@mergifyio dequeue';
export const HOTFIX_STALE_MS = 24 * 60 * 60_000;
const BLOCKING = ['needs-owner', 'hold'];

/** The Mergify Merge Queue check run's state, from its title (and, for in-queue states, its summary). */
export function classify(check) {
  if (!check) return 'none';
  const title = check.title || '';
  if (/^Merged/i.test(title)) return 'merged';
  if (/^Dequeued/i.test(title) && /manually updated/i.test(title)) return 'dequeued-push';
  if (/^Dequeued/i.test(title) && /merged manually/i.test(title)) return 'merged';
  if (/^Dequeued/i.test(title)) return 'dequeued';
  if (/under evaluation/i.test(title)) return 'pending';
  if (/queue is ready/i.test(title)) return 'ready';
  if (/^Waiting for queue conditions/i.test(title)) return 'waiting';
  if (/Running merge queue checks|embarked|queued|in the queue|Waiting for (CI|checks|batch|merge)/i.test(title)) return 'queued';
  if (check.status !== 'completed' || /Entered the queue/i.test(check.summary || '')) return 'queued';
  return 'unknown';
}

const stripMet = summary => (summary || '').replace(/<details\b[^>]*>[\s\S]*?<\/details>/g, '');
const ITEM = /^\s*-\s*(?:⏳|\[ \])\s*`([^`]+)`/gm;
const RULE_NOTE = /queue rule `([^`]+)`/;

/** One unmet condition as text; an unmet "any of" lists its unmet choices. */
const describe = node => {
  const open = (node.subconditions || []).filter(c => !c.match);
  return open.length ? `${node.description} (${open.map(describe).join(' or ')})` : node.description;
};

/**
 * What Mergify still waits for, read from the condition tree it hides in every summary (`itemprop="mergify.v1.<base64url
 * JSON>"`, Dec 2026; the markdown around it comes in 2 layouts). rules: each unmet queue rule with its unmet top-level
 * conditions; global: unmet conditions every rule needs (-conflict). Null when the summary has no tree.
 */
export function mergifyConditions(check) {
  const data = /itemprop="mergify\.v1\.([A-Za-z0-9_-]+)"/.exec(check?.summary || '')?.[1];
  if (!data) return null;
  let tree;
  try {
    tree = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const rules = [];
  const global = [];
  const isRule = node => RULE_NOTE.test(node.note || '');
  const holdsRules = node => isRule(node) || (node.subconditions || []).some(holdsRules);
  const collect = node => {
    if (isRule(node)) {
      if (!node.match) rules.push({ name: RULE_NOTE.exec(node.note)[1], missing: node.subconditions.filter(c => !c.match).map(describe) });
    } else (node.subconditions || []).forEach(collect);
  };
  for (const node of tree.required_conditions || []) {
    if (holdsRules(node)) collect(node);
    else if (!node.match) global.push(describe(node));
  }
  return { rules, global };
}

/** The conditions Mergify still waits for: from the tree, else the old "⏳" list (unticked items outside <details>). */
function waitingItems(check) {
  const tree = mergifyConditions(check);
  if (tree) return [...new Set([...tree.global, ...tree.rules.flatMap(r => r.missing)])];
  const summary = stripMet(check?.summary);
  const at = summary.search(/\*\*Waiting for\*\*/);
  const part = at >= 0 ? summary.slice(at) : summary;
  return [...new Set([...part.matchAll(ITEM)].map(m => m[1]))];
}

/** What Mergify is waiting for, or ''. */
export const waitingFor = check => waitingItems(check).join(', ');

const checkName = item => /^check-success\s*=\s*(.+)$/.exec(item)?.[1]?.trim();

/**
 * The checks each unmet queue rule still waits on to pass, one list per rule (`check-success = PR check` → "PR check").
 * Mergify queues the PR when any one rule has nothing left, so a rule left only with non-check conditions (a label)
 * gets an empty list: a red check does not block it. Without a tree, the whole list is one rule.
 */
export function requiredChecksByRule(check) {
  const tree = mergifyConditions(check);
  if (!tree) return [waitingItems(check).map(checkName).filter(Boolean)];
  return tree.rules.map(r => [...tree.global, ...r.missing].map(checkName).filter(Boolean));
}

/** Every check name some queue rule waits on. */
export const requiredChecks = check => [...new Set(requiredChecksByRule(check).flat())];

const RED = new Set(['failure', 'cancelled', 'timed_out', 'action_required', 'startup_failure']);
const isRed = run => run.status === 'completed' && RED.has(run.conclusion);
const isRunning = run => run.status !== 'completed';
const newer = (a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')) || (b.id ?? 0) - (a.id ?? 0);

/**
 * When the PR cannot enter the queue because a check it waits on has already failed: { required, jobs } (jobs: the
 * other red runs of that check's suite, the ones that say what broke). Else null. Never while anything on the head
 * still runs: a rerun (or a new run after ready-for-review) creates its new "PR check" run only when its gate jobs
 * finish, so until then the newest "PR check" is the old red one. Only the newest run of each name counts, and every
 * queue rule must be blocked by a red check.
 */
export function redRequiredCheck(check, runs) {
  const own = runs.filter(r => r.name !== MERGIFY_CHECK);
  if (own.some(isRunning)) return null;
  const latest = name => own.filter(r => r.name === name).sort(newer)[0];
  const rules = requiredChecksByRule(check);
  if (!rules.length || rules.every(names => !names.length)) return null;
  const blocking = rules.map(names => names.map(latest).find(r => r && isRed(r)));
  if (blocking.some(r => !r)) return null;
  const required = [...new Set(blocking)];
  const suites = new Set(required.map(r => r.suiteId));
  const names = new Set(required.map(r => r.name));
  const jobs = own.filter(r => isRed(r) && !names.has(r.name) && suites.has(r.suiteId));
  return { required, jobs };
}

/** Why Mergify dequeued a PR, from its summary's "Reason" section or title. */
export function dequeueReason(check) {
  const [, reason, detail] = /\*\*Reason\*\*\s*\n+([^\n]+)(?:\n+([^\n]+))?/.exec(check?.summary || '') || [];
  // "Pull request #1 has been dequeued" says nothing: the line after it does ("Queue conditions are not satisfied:").
  if (detail && /has been dequeued$/.test(reason.trim())) return `${reason.trim()}: ${detail.trim().replace(/:$/, '')}`;
  return reason?.trim() || check?.title || 'no reason given';
}

/**
 * What kind of dequeue this is, from Mergify's check (title and Reason): 'checks' when CI failed (or timed out) on the
 * PR's own batch, 'conflict' for a conflict with the base branch or with a PR ahead, 'other' for anything else (a manual
 * dequeue, a push, a rule change, an unknown reason). Only 'checks' says the head sha itself is bad.
 * Real wording (3ven, 5 Nov 2026): "Left the queue · conflict with base branch" / "The pull request conflicts with `main`";
 * a failed batch reads "Checks failed" with the failing checks listed.
 */
export function dequeueKind(check) {
  const text = `${check?.title || ''}\n${dequeueReason(check)}\n${/"code":\s*"([A-Z_]+)"/.exec(check?.summary || '')?.[1] || ''}`;
  if (/conflict|ahead|CONFLICT_WITH/i.test(text)) return 'conflict';
  if (/manual|pushed|dequeue command|PR_DEQUEUED/i.test(text) && !/checks? fail|failing checks?/i.test(text)) return 'other';
  if (/checks? (have |has )?failed|failing checks?|checks? (timed out|timeout)|CHECKS_(FAILED|TIMEOUT)|CI_FAILED/i.test(text)) return 'checks';
  return 'other';
}

const short = sha => String(sha || '').slice(0, 7);
const READS = ['pr', 'headUpdatedAt', 'mergifyCheck', 'checkRuns', 'runs', 'branchRuns', 'contains', 'openPrsWithLabel', 'prFiles', 'labelAddedAt', 'runJobs', 'mergifyComment', 'myComments', 'jobLog', 'jobAnnotations'];
const errorText = err => `${err?.message || err}\n${err?.stderr || ''}`;
export const isRateLimit = err => /rate limit|HTTP 429|\b429\b.*Too Many/i.test(errorText(err));
/** Client errors that a retry will not fix (403 that is not a rate limit, 401, 404, 422). */
const isClientError = err => !isRateLimit(err) && /HTTP 4\d\d/.test(errorText(err));
const RATE_WAIT_CAP_MS = 15 * 60_000;

/**
 * The client with its read calls retried: a GitHub blip must not end a wait that can last hours. A rate limit waits
 * until the reset (at most 15 min) and says so; other 4xx errors (a 403 that is not a rate limit) fail at once.
 * Writes are not retried (a retried comment could post twice).
 */
export function retrying(client, { sleep, log, pollMs, clock = Date.now, tries = 5, rateWaits = 4 }) {
  const out = { ...client };
  for (const name of READS) {
    if (typeof client[name] !== 'function') continue;
    out[name] = async (...args) => {
      let waited = 0;
      for (let i = 1; ; ) {
        try {
          return await client[name](...args);
        } catch (err) {
          if (isRateLimit(err) && waited < rateWaits) {
            waited++;
            let reset = null;
            try {
              reset = await client.rateLimitReset?.();
            } catch { /* the rate_limit call itself failed: back off */ }
            const ms = Math.min(RATE_WAIT_CAP_MS, Math.max(30_000, reset ? reset - clock() + 5_000 : 60_000 * 2 ** waited));
            log(`GitHub rate limit hit (${name}); waiting ${Math.ceil(ms / 60_000)} min${reset ? ` until it resets at ${new Date(reset).toISOString().slice(11, 16)} UTC` : ''}`);
            await sleep(ms);
            continue;
          }
          if (isClientError(err) || i >= tries) throw err;
          log(`gh ${name} failed (${String(err.message || err).split('\n')[0]}); retrying (${i}/${tries - 1})`);
          await sleep(Math.min(pollMs * i, 120_000));
          i++;
        }
      }
    };
  }
  return out;
}
const SKEW_MS = 30_000;
const checkTime = check => Date.parse(check?.completedAt || check?.startedAt || '') || 0;

/** deployWorkflows entries with no file in .github/workflows/. */
export function missingWorkflows(config, workflowFiles) {
  if (!workflowFiles) return [];
  const have = new Set(workflowFiles.map(f => f.split('/').pop()));
  return (config.deployWorkflows || []).filter(w => !have.has(String(w).split('/').pop()));
}

/**
 * Run the state machine. Returns { code, line, next } (next: the one next step, on failure).
 * client: see lib/gh.mjs createClient. sleep(ms) and clock() are injectable; log(text) prints progress.
 * workflowFiles: the names in .github/workflows/ (deployWorkflows is checked against them), or null to skip.
 */
export async function ship({
  client,
  number,
  now = false,
  config,
  workflowFiles = null,
  log = () => {},
  sleep = ms => new Promise(r => setTimeout(r, ms)),
  clock = Date.now,
  pollMs = 20_000,
  graceMs = 3 * 60_000, // how long a just-posted command may sit unanswered before posting it again
  waitingMs = 30 * 60_000, // how long Mergify may wait for queue conditions before we report it (the PR check runs 12-15 min)
  timeoutMs = 4 * 60 * 60_000, // the whole queue wait
  deployStartMs = 10 * 60_000, // how long a deploy run may take to appear
  deployTimeoutMs = 60 * 60_000,
  maxPosts = 8,
  mergedMismatchPolls = 3, // polls Mergify may say "merged" while GitHub says open
  onQueued = () => {}, // called once the PR is labelled for the queue (shiplane records it for the session)
  queueCheck = null, // head sha -> { ok } | { ok: false, what, next, code }: config queueCheckCommand (lib/queue-check.mjs)
  pushCheck = null, // (head sha, { branch, base }) -> { ok } | { ok: false, what, next }: nothing left to push, when this is the PR's checkout; null when there is none
  failures = null, // lib/state.mjs queueFailures: the head shas that failed queue CI; null to neither record nor refuse
  settleMs = 60_000, // a PR head updated less than this long ago is given time to settle before the first queue command
  root = null, // the checkout: where .agents/state/ keeps the fix brief and the requeue count (null: brief not written, count in memory)
  readsSource = () => false, // (testFile) => true when the test reads source files: a guard by behaviour (lib/dequeue.mjs readsSourceIn)
}) {
  const missing = missingWorkflows(config, workflowFiles);
  if (missing.length) {
    return { code: EXIT.error, line: `shiplane ship #${number}: deployWorkflows names ${missing.join(', ')}, which is not in .github/workflows/`, next: 'fix deployWorkflows in .agents/config.yml (file names such as deploy.yml), then run shiplane ship again' };
  }
  if (config.queueCheckCommand && !queueCheck) {
    return { code: EXIT.error, line: `shiplane ship #${number}: queueCheckCommand is set, but there is no checkout to run it in`, next: 'run shiplane from the repo (node .agents/shiplane/shiplane.mjs <pr>)' };
  }
  const state = { armed: false };
  const c = retrying(client, { sleep, log, pollMs, clock });
  try {
    return await run({ client: c, state, number, now, config, log, sleep, clock, pollMs, graceMs, waitingMs, timeoutMs, deployStartMs, deployTimeoutMs, maxPosts, mergedMismatchPolls, onQueued, queueCheck, pushCheck, failures, settleMs, root, readsSource });
  } catch (err) {
    return {
      code: EXIT.error,
      line: `shiplane ship #${number}: stopped: ${String(err.message || err).split('\n')[0]}`,
      next: `check \`gh auth status\` and githubstatus.com, then run shiplane ${number} again (the PR may still be queued; running again is safe)`,
    };
  }
}

async function run({ client, state, number, now, config, log, sleep, clock, pollMs, graceMs, waitingMs, timeoutMs, deployStartMs, deployTimeoutMs, maxPosts, mergedMismatchPolls, onQueued, queueCheck, pushCheck, failures, settleMs, root, readsSource }) {
  const base = shipBranch(config);
  const tag = `shiplane ship #${number}`;
  const blockedBy = p => BLOCKING.filter(l => p.labels.includes(l));
  const blockedNext = labels =>
    labels.includes('needs-owner')
      ? `ask the user the "Needs owner:" question; when they say yes, run \`gh pr edit ${number} --remove-label needs-owner --add-label approved\` and run shiplane ${number} again`
      : `hold means the user said not now: leave it until they say ship it, then remove hold and run shiplane ${number} again`;
  let p = await client.pr(number);
  const startedAsDraft = p.isDraft;
  let posts = 0;

  const requeues = requeueStore(root, number);
  let unlabelled = []; // labels a stop took off before it saw that the head had moved: the next queue command puts them back

  /**
   * Leave nothing armed: remove queue/hotfix and, when it was (or may be) in the queue, post `@mergifyio dequeue`.
   * Returns what it undid, for the next: line. With a head, it is for that head only: the PR is read again before each
   * write, and null means the head has moved (or the PR merged), so nothing was done to the new one.
   */
  const disarm = async head => {
    const undone = [];
    const reread = async () => {
      try {
        p = await client.pr(number);
        return !head || (p.headRefOid === head && p.state !== 'MERGED');
      } catch (err) {
        if (!head) return true; // use what we have
        throw err;
      }
    };
    if (!(await reread())) return null;
    const remove = ['queue', 'hotfix'].filter(l => p.labels.includes(l));
    if (remove.length) {
      try {
        await client.removeLabels(number, remove);
        undone.push(`removed ${remove.join(' and ')}`);
      } catch (err) {
        undone.push(`could not remove ${remove.join(' and ')} (${String(err.message || err).split('\n')[0]})`);
      }
    }
    let queued = posts > 0 || state.armed;
    if (!queued) {
      try {
        queued = classify(await client.mergifyCheck(p.headRefOid)) === 'queued';
      } catch { /* unknown: leave it */ }
    }
    if (queued && !(await reread())) {
      unlabelled = remove;
      return null;
    }
    if (queued && p.state === 'OPEN') {
      try {
        await client.comment(number, DEQUEUE_COMMAND);
        requeues.left(p.headRefOid, clock());
        undone.push(`posted "${DEQUEUE_COMMAND}"`);
      } catch (err) {
        undone.push(`could not post "${DEQUEUE_COMMAND}" (${String(err.message || err).split('\n')[0]})`);
      }
    }
    return undone;
  };
  /** extra.waiting: the label the PR now waits on (needs-owner or hold): the owner's turn, not the agent's. */
  const result = (code, what, next, extra = {}) => ({ code, line: `${tag}: ${what}`, ...(next ? { next: state.earlier && code !== EXIT.ok ? `${next} (an earlier run stopped on this head: ${state.earlier})` : next } : {}), ...(state.queuedHead ? { queuedHead: state.queuedHead } : {}), ...extra });
  /**
   * A stop for something that happened to `head`: disarm first, and say in next: what was undone. Null when the head has
   * moved meanwhile: an old head's failure is not the new one's, so the caller goes on polling.
   */
  const stopFor = async (head, code, what, next, extra) => {
    const undone = await disarm(head);
    if (!undone) {
      log(`not stopped: the PR moved on from ${short(head)} meanwhile (${what})`);
      return null;
    }
    return result(code, what, undone.length ? `${next} (shiplane ship undid: ${undone.join('; ')})` : next, extra);
  };
  /** A stop for the PR as a whole (a label, the owner, the time limit), whatever its head is. */
  const stop = (code, what, next, extra) => stopFor(null, code, what, next, extra);
  const waitingOn = labels => ({ waiting: labels.includes('needs-owner') ? 'needs-owner' : 'hold' });

  const ownerFree = () => p.labels.includes('approved') || !(config.needsOwner?.paths || []).length;
  /** Files that need the owner's yes, unless the PR carries `approved`. Checked before every queue command. */
  const ownerFiles = async () => {
    if (ownerFree()) return [];
    return needsOwnerMatches(config, await client.prFiles(number));
  };
  const ownerRefusal = files =>
    stop(EXIT.refused, `not shipped: it changes ${files[0]}${files.length > 1 ? ` (and ${files.length - 1} more)` : ''}, which matches needsOwner in .agents/config.yml`, `add the needs-owner label and ask the owner (first line "Needs owner: <the decision>"); when they say yes, add approved and run shiplane ${number} again`, { waiting: 'needs-owner' });

  /**
   * Read the PR again right before a write about `head`: a person may have pushed, closed it or said hold since the last
   * read (aldrent #6470 got hold while shiplane ran, 31 Dec 2026). { go: true }, or { go: false, result }: a stop, or null
   * when the head moved or the PR merged (write nothing, poll again).
   */
  const recheck = async (head, { draftOk = false } = {}) => {
    const seen = await recheckPr(head, draftOk);
    if (!seen.go || ownerFree()) return seen;
    const files = await ownerFiles();
    if (files.length) return { go: false, result: await ownerRefusal(files) };
    return recheckPr(head, draftOk); // reading the files took a while
  };
  const recheckPr = async (head, draftOk) => {
    p = await client.pr(number);
    const no = result => ({ go: false, result });
    if (p.state === 'MERGED') return no(null);
    if (p.state === 'CLOSED') return no(result(EXIT.refused, 'was closed meanwhile', 'find out who closed it and why before opening it again'));
    const blocked = blockedBy(p);
    if (blocked.length) return no(await stop(EXIT.refused, `not queued: someone added ${blocked.join(' and ')}`, blockedNext(blocked), waitingOn(blocked)));
    if (p.headRefOid !== head) return no(null);
    if (p.isDraft && !draftOk) return no(await stop(EXIT.refused, `not queued: ${startedAsDraft ? 'it is a draft' : 'someone made it a draft'}`, `find out why; when it is done, run \`gh pr ready ${number}\` and shiplane ${number} again`));
    return { go: true };
  };

  if (p.state === 'CLOSED') return result(EXIT.refused, 'closed without merging', 'reopen it (then run shiplane again) or open a new PR');

  if (p.state !== 'MERGED') {
    const blocked = blockedBy(p);
    if (blocked.length) return stop(EXIT.refused, `not shipped: it has the ${blocked.join(' and ')} label`, blockedNext(blocked), waitingOn(blocked));
    if (p.baseRefName !== base) return result(EXIT.refused, `targets ${p.baseRefName}, but shipTarget ${config.shipTarget} is ${base}`, `gh pr edit ${number} --base ${base}, then run shiplane ${number} again`);
    const owner = await ownerFiles();
    if (owner.length) return ownerRefusal(owner);

    /** Other open PRs whose hotfix blocks ours: queued, or labelled in the last 24 h. Warns about stale ones. */
    const blockingHotfixes = async () => {
      const block = [];
      for (const n of (await client.openPrsWithLabel('hotfix')).filter(n => n !== number)) {
        const other = await client.pr(n);
        const queued = classify(await client.mergifyCheck(other.headRefOid)) === 'queued';
        const at = await client.labelAddedAt(n, 'hotfix');
        if (queued || !at || clock() - at < HOTFIX_STALE_MS) block.push(n);
        else log(`warning: #${n} has had hotfix for ${Math.floor((clock() - at) / 3_600_000)} h and is not queued; not counted (remove its label if it is done)`);
      }
      return block;
    };
    const hotfixTaken = n => `not hotfixed: #${n} already has hotfix, and one hotfix runs at a time`;
    const hotfixNext = n => `run shiplane ${number} without --now (it joins the next batch), or wait for #${n} to merge`;
    if (now) {
      const others = await blockingHotfixes();
      if (others.length) return result(EXIT.refused, hotfixTaken(others[0]), hotfixNext(others[0]));
    }
    // These run before anything is touched; a PR that is already in the queue was checked when it was posted.
    const checkFailed = r => result(EXIT.refused, `not queued: ${r.what}`, r.next);
    if (!['queued', 'merged'].includes(classify(await client.mergifyCheck(p.headRefOid)))) {
      // A head sha that failed queue CI twice fails the same way again (33 min lost on 5 Nov). One failure may be a
      // flake (max_checks_retries is 0 on 3ven), so the first is allowed one re-queue.
      const bad = failures?.failed(p.headRefOid);
      if (bad && bad.count >= 2) {
        return result(EXIT.refused, `not queued: this head already failed queue CI ${bad.count} times`, `#${number}'s head ${short(p.headRefOid)} already failed queue CI (${bad.reason}); fix it, commit, push, then run shiplane ${number} again. If the failure is a known flaky test, the fix is to fix or quarantine that test`);
      }
      if (bad) log(`re-queueing ${short(p.headRefOid)} once: its queue CI failed once; a second failure needs a new commit`);
      // A push after the queue command cancels the queue place: everything must be pushed before it.
      if (pushCheck) {
        const r = await pushCheck(p.headRefOid, { branch: p.headRefName, base: p.baseRefName });
        if (!r.ok) return checkFailed(r);
      } else log('no checkout to check for unpushed commits; skipped');
      if (queueCheck) {
        const r = await queueCheck(p.headRefOid);
        if (!r.ok) return checkFailed(r);
      }
      // A command posted just after a push is cancelled by Mergify (the loop below recovers, after the grace period):
      // let a head that was updated a moment ago settle first. The time the queue check took counts.
      const updated = settleMs > 0 ? await client.headUpdatedAt?.(number, p.headRefOid) : null;
      const wait = updated ? updated + settleMs - clock() : 0;
      if (wait > 0) {
        log(`the PR head was updated ${Math.round((clock() - updated) / 1000)} s ago; waiting ${Math.ceil(wait / 1000)} s for it to settle before queueing`);
        await sleep(wait);
      }
    }
    const { headRefOid: first } = p;
    /** Null when the PR may still be written to, else the result. Nothing is armed yet, so a moved head ends the run. */
    const changed = async () => {
      const again = await recheck(first, { draftOk: startedAsDraft });
      return again.go ? null : again.result ?? result(EXIT.refused, 'not queued: the PR changed before it was queued', `run shiplane ${number} again once the pushes are done`);
    };
    const before = await changed();
    if (before) return before;
    // A draft with a dequeue nobody has read yet stays a draft: that dequeue is decided first.
    const found = await client.mergifyCheck(first);
    if (p.isDraft && !(classify(found) === 'dequeued' && !requeues.known(first, checkTime(found), dequeueKind(found)))) {
      await client.ready(number);
      log(`marked #${number} ready for review`);
    }
    const want = ['queue', ...(now ? ['hotfix'] : [])].filter(l => !p.labels.includes(l));
    if (want.length) {
      const beforeLabels = await changed();
      if (beforeLabels) return beforeLabels;
      await client.addLabels(number, want);
      p = { ...p, labels: [...p.labels, ...want] };
      log(`labelled ${want.join(', ')}`);
    }
    try {
      onQueued();
    } catch { /* recording is a convenience */ }
    if (now) {
      // Two agents can pass the first check at once: look again now that ours is labelled.
      const others = await blockingHotfixes();
      if (others.length) return stop(EXIT.refused, hotfixTaken(others[0]), hotfixNext(others[0]));
    }

    const started = clock();
    let postedFor = null; // the head sha the last command was posted for
    let postedAt = 0;
    let pushSeen = null; // { from, at }: a push we saw and have not queued again for
    let waitingSince = null;
    let silentPosts = 0; // posts that got no Mergify check at all
    let mergedPolls = 0;
    let last = null;
    let handled = null; // { head, at, posts }: the dequeued check we already requeued for, and our posts since
    /** Post the queue command for `head`. Returns a stop result, or null: posted, or the head moved and nothing was. */
    const post = async head => {
      if (posts >= maxPosts) throw Object.assign(new Error(`posted ${QUEUE_COMMAND} ${posts} times and Mergify has not queued it`), { code: EXIT.timeout });
      postedFor = head; // also when nothing is posted: the loop then sees the push from here
      // Every command, the first and each re-queue after a push, needs the suite to have passed on this head.
      const checked = queueCheck ? await queueCheck(head) : { ok: true };
      if (!checked.ok) return stopFor(head, EXIT.refused, `not queued: ${checked.what}`, checked.next);
      if (unlabelled.length) {
        const label = await recheck(head);
        if (!label.go) return label.result;
        await client.addLabels(number, unlabelled);
        unlabelled = [];
      }
      const now = await recheck(head);
      if (!now.go) return now.result;
      await client.comment(number, QUEUE_COMMAND);
      posts++;
      state.armed = true;
      postedAt = clock();
      state.queuedHead = head;
      log(`posted "${QUEUE_COMMAND}" for the PR's head on GitHub: ${head}`);
      return null;
    };

    /** Requeues of this head after a lost machine, by this checkout or, from our comments on the PR, by another one. */
    const requeued = async head => {
      const notes = (await client.myComments(number)).filter(c => isRequeueComment(c.body, head));
      return { count: Math.max(requeues.count(head), notes.length), at: Math.max(requeues.at(head) || 0, ...notes.map(c => c.at)) };
    };

    /** True when a run already requeued for this dequeue: give Mergify the grace time before another command. */
    const awaitAnswer = (check, head, requeuedAt) => {
      const at = checkTime(check);
      if (!at || requeuedAt < at) return false;
      handled = { head, at, posts: 0 };
      postedFor = head;
      postedAt = clock();
      state.armed = true;
      log('an earlier run already requeued it; waiting for Mergify');
      return true;
    };

    /**
     * Mergify dequeued it. Taken out by a person, a queue rule or a conflict: stop with the reason. For failed checks it
     * reads the report and the failed jobs' logs, and decides whose failure it is (lib/dequeue.mjs). Returns a stop
     * result, or null: requeued once, or the head moved meanwhile. It never edits or skips a test: the fix is the owning
     * agent's job, from the brief.
     */
    const onDequeue = async (check, head, { old = false } = {}) => {
      const why = dequeueReason(check);
      const stopHere = (code, what, next, extra) => {
        const line = old ? `${what} (dequeued ${check.completedAt || 'at an unknown time'}, before this run looked: it may be an old one)` : what;
        requeues.report(head, checkTime(check), line);
        return stopFor(head, code, line, next, extra);
      };
      const takenOut = kind =>
        stopHere(EXIT.dequeued, `Mergify took it out of the queue: ${why}`, kind === 'conflict' ? `resolve the conflict, push, then run shiplane ${number} again` : `read Mergify's comment on the PR and find out who or which rule took it out, and why; then run shiplane ${number} again`);
      const kind = dequeueKind(check);
      if (kind !== 'checks') return takenOut(kind);
      let report = check?.summary || '';
      let failed = failedJobs(report);
      let body = '';
      try {
        body = await client.mergifyComment?.(number);
      } catch (err) {
        failed.push(unreadCheck('the list in Mergify\'s comment', logReadError(err)));
      }
      // Only a comment about this dequeue: an older one's failed jobs say nothing about a later, manual dequeue.
      if (commentIsDequeue(body, checkTime(check))) {
        if (!/^CHECKS_/.test(dequeueCode(body) ?? 'CHECKS_')) return takenOut('other');
        const inComment = failedJobs(body);
        if (failed.length) failed.push(...inComment.filter(c => !failed.some(j => j.name === c.name)).map(c => unreadCheck(c.name, c.logError || 'only Mergify\'s comment names it')));
        else [report, failed] = [body, inComment];
      }
      const jobs = [];
      for (const j of failed) {
        const job = { ...j, log: null };
        if (j.jobId && !isRollupJob(j.name)) {
          try {
            job.log = await client.jobLog(j.jobId);
          } catch (err) {
            job.logError = logReadError(err);
            job.logGone = logIsGone(err);
            log(`could not read the log of ${j.name}: ${job.logError}`);
          }
          try {
            job.annotations = await client.jobAnnotations(j.jobId);
          } catch { /* without them the job is not a lost machine, so nothing is requeued */ }
        }
        jobs.push(job);
      }
      const decision = jobs.length ? classifyDequeue({ jobs, prFiles: await client.prFiles(number), readsSource }) : classifyDequeue({ jobs, prFiles: [] });
      log(`dequeue: ${decision.verdict}: ${decision.reason}`);
      // The logs took a while to read: a push, a hold or a merge meanwhile makes this decision an old one.
      const lost = decision.verdict === 'lost-machine';
      const now = await recheck(head, { draftOk: !lost });
      if (!now.go) return now.result;
      // A head that a lost machine dequeued is not bad; any other failure may be its own.
      if (!lost) failures?.record(head, why);
      if (decision.verdict === 'none') return stopHere(EXIT.dequeued, `Mergify took it out of the queue: ${why}`, `read Mergify's comment on the PR, fix the failure, push, then run shiplane ${number} again`);
      if (decision.verdict === 'unknown') {
        return stopHere(EXIT.dequeued, `Mergify took it out of the queue, and it was not requeued: ${decision.reason}`, `read the log of each job named here in the Actions tab (a log that gave HTTP 403 needs a token with Actions read access). If the failure is this PR's, fix and push; if it is not, requeue with "${REQUEUE_COMMAND}"`);
      }
      if (decision.verdict === 'own') {
        const rel = briefFile(number);
        const text = fixBrief({ number, title: p.title, url: p.url, head, base, decision, jobs });
        let written = null;
        try {
          written = root ? writeBrief(root, number, text) : null;
        } catch (err) {
          log(`could not write ${rel}: ${String(err.message || err).split('\n')[0]}`);
        }
        const first = decision.own[0];
        const unread = decision.unread.length ? ` (logs not read: ${decision.unread.map(u => `${u.name}: ${u.why}`).join(', ')})` : '';
        return stopHere(
          EXIT.ownFailure,
          `dequeued for its own failure: ${first.failure.file} (${first.why}: ${first.prFiles.join(', ')})${unread}; fix brief: ${written ? rel : 'not written (no checkout)'}`,
          `start a fix worker on a cloud machine with ${rel}: it fixes the code so the failing test passes (never edits or loosens the test), pushes, then runs shiplane ${number} --background again`,
          written ? { brief: rel } : { brief: null, briefText: text },
        );
      }
      let earlier;
      try {
        earlier = await requeued(head);
      } catch (err) {
        return stopHere(EXIT.dequeued, `not requeued: ${decision.reason}, but shiplane could not read its comments on the PR to see if it already requeued this head (${String(err.message || err).split('\n')[0]})`, `look for a "requeued once" comment on the PR; if there is none, run shiplane ${number} again`);
      }
      if (awaitAnswer(check, head, earlier.at)) return null; // a run in another worktree was first
      if (earlier.count >= 1) {
        return stopHere(EXIT.dequeued, `dequeued a second time: ${decision.reason}`, 'report both dequeues to the owner (Mergify\'s comment on the PR links the batch runs); shiplane does not requeue twice');
      }
      const checked = queueCheck ? await queueCheck(head) : { ok: true };
      if (!checked.ok) return stopFor(head, EXIT.refused, `not queued: ${checked.what}`, checked.next);
      // The requeue is recorded before any comment, so a failed post makes the next run stop instead of commenting twice.
      const writes = [
        () => requeues.record(head, decision.reason, clock()),
        () => client.comment(number, requeueComment(decision, head, mergifyHint(report))),
        () => (p.labels.includes('queue') ? null : client.addLabels(number, ['queue'])),
        () => client.comment(number, REQUEUE_COMMAND),
      ];
      for (const write of writes) {
        const still = await recheck(head);
        if (!still.go) return still.result;
        await write();
      }
      posts++;
      state.armed = true;
      postedFor = head;
      postedAt = clock();
      state.queuedHead = head;
      handled = { head, at: checkTime(check), posts: 0 };
      log(`lost machine: posted "${REQUEUE_COMMAND}" for ${head} (once)`);
      return null;
    };

    /** Start on a head: at the start of the run, and again for each pushed head. Returns a stop result, or null: poll. */
    const begin = async head => {
      const check = await client.mergifyCheck(head);
      const st = classify(check);
      if (st === 'queued' || st === 'merged') {
        postedFor = head;
        postedAt = clock();
        state.armed = true;
        log(now && want.includes('hotfix') ? 'already in the queue; hotfix label added (whether Mergify moves a queued PR to the hotfix queue is not checked)' : 'already in the queue');
        return null;
      }
      if (st !== 'dequeued') return post(head);
      if (requeues.known(head, checkTime(check), dequeueKind(check))) {
        const why = requeues.reportedWhy(head);
        state.earlier = why; // a --background run prints only its result line
        if (why) log(`queueing ${short(head)} again; an earlier run stopped on it: ${why}`);
        return post(head);
      }
      // No run in this checkout reported this dequeue (the last run was killed, or there was none): do not queue the head again unread.
      postedFor = head;
      if (awaitAnswer(check, head, (await requeued(head)).at)) return null;
      return onDequeue(check, head, { old: true });
    };

    try {
      const stopped = await begin(p.headRefOid);
      if (stopped) return stopped;

      for (;;) {
        if (clock() - started > timeoutMs) {
          return stop(EXIT.timeout, `still not merged after ${Math.round(timeoutMs / 60_000)} min (Mergify: ${last ?? 'no check'})`, `open the PR's "Mergify Merge Queue" check, then run shiplane ${number} again`);
        }
        await sleep(pollMs);
        p = await client.pr(number);
        if (p.state === 'MERGED') break;
        if (p.state === 'CLOSED') return result(EXIT.refused, 'was closed while queued', 'find out who closed it and why before opening it again');
        const blocked = blockedBy(p);
        if (blocked.length) return stop(EXIT.refused, `left the queue: someone added ${blocked.join(' and ')}`, blockedNext(blocked), waitingOn(blocked));

        const head = p.headRefOid;
        if (head !== postedFor) {
          // A push (ours or anyone's). Its files may now need the owner; and Mergify cancels a command posted before
          // it has seen the push, so wait until it has.
          if (!pushSeen) {
            pushSeen = { from: postedFor, at: clock() };
            log(`push seen (${short(pushSeen.from)} -> ${short(head)}); waiting for Mergify to register it`);
            const files = await ownerFiles();
            if (files.length) return ownerRefusal(files);
          }
          const newCheck = await client.mergifyCheck(head);
          const newState = classify(newCheck);
          if (newState === 'queued') {
            log('queued again (by someone else)');
            postedFor = head;
            postedAt = clock();
            pushSeen = null;
            continue;
          }
          const oldState = classify(await client.mergifyCheck(pushSeen.from));
          const settled = newCheck && newCheck.status === 'completed' && ['ready', 'waiting', 'dequeued-push', 'dequeued'].includes(newState);
          if (oldState === 'dequeued-push' || settled || clock() - pushSeen.at > 2 * graceMs) {
            log(oldState === 'dequeued-push' ? 'Mergify: Dequeued — pull request manually updated' : `Mergify registered the push (${newCheck?.title || 'no check after waiting'})`);
            pushSeen = null;
            waitingSince = null;
            const stopped = await begin(head);
            if (stopped) return stopped;
          }
          continue;
        }

        const check = await client.mergifyCheck(head);
        const st = classify(check);
        if (st === 'dequeued' && handled?.head === head && checkTime(check) <= handled.at) {
          // The dequeue we already requeued for: Mergify has not answered. What it does with a requeue it did not answer
          // is not known, so one queue command after the grace time, then stop.
          if (clock() - postedAt <= graceMs) continue;
          const stopped = handled.posts++ ? await stopFor(head, EXIT.timeout, `Mergify did not answer the requeue after a lost CI machine, nor one "${QUEUE_COMMAND}" after it`, `open the PR's "Mergify Merge Queue" check, then run shiplane ${number} again`) : await post(head);
          if (stopped) return stopped;
          continue;
        }
        // A check that settled well before our command is Mergify's answer to an earlier one, not to ours (the 30 s
        // allow for clock skew). Treat it as "no answer yet": after the grace period that means post again.
        if (['dequeued', 'dequeued-push', 'ready', 'waiting'].includes(st) && checkTime(check) && checkTime(check) < postedAt - SKEW_MS) {
          const stopped = clock() - postedAt > graceMs ? await post(head) : null;
          if (stopped) return stopped;
          continue;
        }
        const title = check?.title || 'no Mergify check yet';
        if (title !== last) {
          log(`Mergify: ${title}`);
          last = title;
        }
        if (st === 'none' || st === 'pending') {
          // No answer at all: the Mergify app is missing, its config is invalid, or it is slow. Try twice more, then say so.
          if (clock() - postedAt > graceMs) {
            if (silentPosts >= 2) {
              const stopped = await stopFor(head, EXIT.timeout, `Mergify is not answering (${check ? check.title : 'no "Mergify Merge Queue" check'} after ${posts} posts)`, `check that the Mergify app is installed on the repo and that .mergify.yml on the default branch is valid (its "Configuration changed" check), then run shiplane ${number} again`);
              if (stopped) return stopped;
              continue;
            }
            silentPosts++;
            const stopped = await post(head);
            if (stopped) return stopped;
          }
          continue;
        }
        silentPosts = 0;
        if (st === 'merged') {
          // Mergify says merged; GitHub must agree within a few reads, or something else is going on.
          if (++mergedPolls >= mergedMismatchPolls) {
            const stopped = await stopFor(head, EXIT.dequeued, `Mergify says "${title}" but GitHub says the PR is ${p.state}`, `open the PR and its "Mergify Merge Queue" check; if it really is not merged, run shiplane ${number} again`);
            if (stopped) return stopped;
          }
          continue;
        }
        mergedPolls = 0;
        if (st === 'queued') {
          waitingSince = null;
          continue;
        }
        if (st === 'dequeued') {
          const stopped = await onDequeue(check, head);
          if (stopped) return stopped;
          continue;
        }
        if (st === 'ready' || st === 'dequeued-push') {
          const stopped = clock() - postedAt > graceMs ? await post(head) : null;
          if (stopped) return stopped;
          continue;
        }
        if (st === 'waiting') {
          waitingSince ??= clock();
          // Waiting on a check that already failed is waiting forever: stop now, not after waitingMs.
          let red = null;
          try {
            red = client.checkRuns ? redRequiredCheck(check, await client.checkRuns(head)) : null;
          } catch (err) {
            log(`could not read the checks on ${short(head)} (${String(err.message || err).split('\n')[0]}); waiting for Mergify instead`);
          }
          if (red) {
            const names = (red.jobs.length ? red.jobs : red.required).map(r => r.name);
            const url = (red.jobs[0] || red.required[0]).url;
            // The check read can take a while (API retries). A push meanwhile made those runs stale: poll the new head.
            const stopped = await stopFor(
              head,
              EXIT.dequeued,
              `Mergify will not queue it: "${red.required[0].name}" failed on ${short(head)} (${names.join(', ')})`,
              `open ${url || `the PR's "${red.required[0].name}" check`}, fix the failure, push, then run shiplane ${number} again`,
            );
            if (stopped) return stopped;
            continue;
          }
          if (clock() - waitingSince > waitingMs) {
            const what = waitingFor(check);
            const conflict = /conflict/.test(what);
            const stopped = await stopFor(
              head,
              EXIT.dequeued,
              `Mergify is not queueing it: waiting for ${what || 'its queue conditions'}`,
              conflict ? `merge origin/${base} into the branch, resolve the conflict, push, then run shiplane ${number} again` : `make the PR meet those conditions (see .mergify.yml), then run shiplane ${number} again`,
            );
            if (stopped) return stopped;
          }
        }
      }
    } catch (err) {
      if (err.code === EXIT.timeout) return stop(EXIT.timeout, err.message, `open the PR's "Mergify Merge Queue" check; if it says to, queue it from the Mergify dashboard`);
      throw err;
    }
  }

  const sha = p.mergeCommit?.oid;
  if (!sha) return result(EXIT.error, 'merged, but GitHub gave no merge commit', 'look at the PR on GitHub');
  log(`merged as ${short(sha)}`);
  const deploys = [];
  for (const workflow of config.deployWorkflows || []) {
    log(`waiting for ${workflow} on ${short(sha)}`);
    deploys.push({ workflow, ...(await waitForDeploy({ client, workflow, sha, base, sleep, clock, pollMs, deployStartMs, deployTimeoutMs })) });
  }
  const live = config.liveUrl ? ` · live: ${config.liveUrl}` : '';
  const summary = deploys.length ? deploys.map(d => `${d.workflow} ${d.status}`).join(', ') : 'none configured';
  const line = `merged ${short(sha)} into ${base} · deploy: ${summary}${live}`;
  const failed = deploys.find(d => d.status === 'failure' || d.status.startsWith('cancelled') || d.status.startsWith('skipped'));
  if (failed) return result(EXIT.deployFailed, line, `open ${failed.url}: the merge is in ${base}, so fix forward with a new PR (or revert ${short(sha)} in one) and ship it`);
  const slow = deploys.find(d => d.status === 'timed out');
  if (slow) return result(EXIT.timeout, line, `the deploy is still running: watch ${slow.url}, then check ${config.liveUrl || 'the live site'}`);
  const pathSkipped = deploys.filter(d => d.status === PATH_SKIPPED);
  if (pathSkipped.length) return result(EXIT.ok, line, `nothing was deployed by ${pathSkipped.map(d => d.workflow).join(', ')} (its path filters skipped every deploy job): the live site still runs the previous deploy of that part; say so in your report`);
  return result(EXIT.ok, line);
}

export const PATH_SKIPPED = 'deploy steps skipped (path-scoped)';

/** True when a successful run deployed nothing: every job, or every job named like a deploy, was skipped. */
export function deployJobsSkipped(jobs) {
  if (!jobs?.length) return false;
  if (jobs.every(j => j.conclusion === 'skipped')) return true;
  // Jobs that deploy, not the ones that decide what to deploy ("Choose what to deploy", "Detect changes").
  const deployJobs = jobs.filter(j => /\b(deploy|release|publish|promote)/i.test(j.name) && !/\b(choose|scope|plan|detect|check|what|changes)\b/i.test(j.name));
  return deployJobs.length > 0 && deployJobs.every(j => j.conclusion === 'skipped');
}

/** Wait for one deploy workflow on the merge commit: { status, url }. */
async function waitForDeploy({ client, workflow, sha, base, sleep, clock, pollMs, deployStartMs, deployTimeoutMs }) {
  const started = clock();
  for (;;) {
    const runs = await client.runs(workflow, sha);
    let run = runs[0];
    // A later merge can supersede ours (concurrency cancels the older deploy): then the newer run deploys it too.
    if (!run || run.conclusion === 'cancelled' || run.conclusion === 'skipped') {
      const later = [];
      for (const r of (await client.branchRuns(workflow, base)).slice(0, 5)) if (r.headSha !== sha && (await client.contains(sha, r.headSha))) later.push(r);
      if (later.length) run = later.find(r => r.conclusion !== 'cancelled' && r.conclusion !== 'skipped') || run;
    }
    if (run?.status === 'completed') {
      if (run.conclusion === 'success') {
        const jobs = run.id != null && client.runJobs ? await client.runJobs(run.id) : [];
        return { status: deployJobsSkipped(jobs) ? PATH_SKIPPED : 'success', url: run.url };
      }
      if (run.conclusion === 'cancelled' || run.conclusion === 'skipped') {
        if (clock() - started > deployStartMs) return { status: `${run.conclusion} (not deployed)`, url: run.url };
      } else return { status: 'failure', url: run.url };
    }
    if (!run && clock() - started > deployStartMs) return { status: 'not run (not checked)', url: null };
    if (clock() - started > deployTimeoutMs) return { status: 'timed out', url: run?.url ?? null };
    await sleep(pollMs);
  }
}
