// Part of shiplane. `shiplane init` copies this file into .agents/shiplane/; edit it in the shiplane repo, not there.
// What `shiplane ship` does when Mergify dequeues its PR from a red batch (aldrent #3825, 26 Nov 2026: "if they got
// dequeued, autofix"). This file only reads (Mergify's report, the CI job logs, the PR's files) and decides; it never
// edits or skips a test. ship.mjs acts on the decision:
//   - own:     the PR caused the failure. Write a fix brief to .agents/state/fix-<pr>.md and exit EXIT.ownFailure (6).
//              shiplane is a node script and cannot start an agent: the owning agent thread starts a fix worker on a
//              cloud machine from that brief; the worker pushes the fix and runs shiplane again, which queues it again.
//   - lost machine: every failed job lost its CI machine, and nothing else failed. The only verdict that requeues: once per
//              head, with one comment saying why. A second one for the same head stops (exit 3). It never loops.
//              Another run (another worktree or machine) sees that comment, which names the head.
//   - unknown: anything else, so a failed test that is not in the PR, or a log that could not be read. Stop (exit 3) and
//              name each failed job, so the thread that owns the PR reads it. In the week to 31 Dec 2026 shiplane called
//              9 dequeues on aldrent "not this PR's" from logs it had not read; 5 were the PR's own bugs.
//   - none:    no failed CI job in the report: stop (exit 3).
// ship.mjs asks only when Mergify says the checks failed. A PR that a person or a queue rule took out stops (exit 3), also
// when the report still lists the failed jobs of an earlier batch (aldrent #6127, 29 Dec 2026).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tryGit } from './git.mjs';
import { readJson, STATE_DIR, stateDir, writeJson } from './state.mjs';

export const REQUEUE_COMMAND = '@mergifyio requeue';
const MAX_LOG = 4 << 20; // read at most the last 4 MB of a job log
const MAX_FAILURE_LINES = 25;
const PAYLOAD = /-\*- Mergify Payload -\*-\s*(\{.*?\})\s*-\*- Mergify Payload End/s;
/** Jobs that only sum up other jobs: their own log has no failure of its own. */
const ROLLUP = /^(merge gate|ci gate|gate)$/i;
export const isRollupJob = name => ROLLUP.test(name);

const ACTIONS_LINK = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/(\d+)(?:\/job\/(\d+))?/;

/**
 * Failed jobs from Mergify's report: [{ name, runId, jobId }]. A check with no link to an Actions job stays in the list
 * with jobId null: its log cannot be read, so it blocks a requeue. The check summary has a "- ❌ name" list. The comment
 * has had none since Dec 2026: there the list is `failing_checks` in the report's JSON.
 */
export function failedJobs(text) {
  const list = mergifyReport(text)?.failing_checks;
  const named = Array.isArray(list) ? list.filter(c => typeof c?.name === 'string') : [];
  const items = list !== undefined
    ? named.map(c => ({ name: c.name, link: String(c.url || '') }))
    : [...String(text || '').matchAll(/^\s*-\s*❌\s+(?!\*\*)(.+)$/gm)].map(m => ({ name: /`([^`]+)`/.exec(m[1])?.[1] ?? m[1].trim(), link: m[1] }));
  const jobs = new Map();
  for (const { name, link } of items) {
    const m = ACTIONS_LINK.exec(link);
    jobs.set(`${name}#${m?.[2] || m?.[1] || ''}`, { name, runId: m ? Number(m[1]) : null, jobId: m?.[2] ? Number(m[2]) : null });
  }
  // A list in another form, or with another number of checks than Mergify says, may leave a failure out.
  if (list !== undefined && (list?.length !== named.length || mergifyReport(text).failing_checks_count !== named.length)) jobs.set('', unreadCheck('the list of failed checks', 'Mergify wrote it in a form shiplane does not know, or it is not complete'));
  return [...jobs.values()];
}

/** A failed check whose log cannot be read, and why: it stands in the job list, so nothing is requeued. */
export const unreadCheck = (name, why) => ({ name, runId: null, jobId: null, logError: why });

/** The JSON in Mergify's comment that says why the PR left the queue and which checks failed, or null. */
function mergifyReport(body) {
  const m = /<!-- mergify:report (\{.*?\}) -->/s.exec(String(body || '')) || PAYLOAD.exec(String(body || ''));
  try {
    return m ? JSON.parse(m[1]) : null;
  } catch {
    return null;
  }
}

/** Mergify's code for this dequeue in its comment (CHECKS_FAILED, PR_MANUALLY_DEQUEUED, ...), or null. */
export const dequeueCode = body => mergifyReport(body)?.dequeue_reason?.code ?? null;

/**
 * True when Mergify's comment is about this dequeue: its payload says "dequeued" and it left the queue within 10 min of
 * `atMs` (the dequeued check's time; without one it cannot tell, so false). An older comment's failed jobs must not be
 * read for a later dequeue.
 */
export function commentIsDequeue(body, atMs) {
  const m = PAYLOAD.exec(String(body || ''));
  if (!m) return false;
  try {
    const payload = JSON.parse(m[1]);
    const left = Date.parse(payload.left_at || '');
    return payload.state === 'dequeued' && Number.isFinite(left) && atMs > 0 && Math.abs(left - atMs) < 10 * 60_000;
  } catch {
    return false;
  }
}

/** Mergify's own bisect note, if any ("your PR is not the cause of the failure"). Reported only; the logs decide. */
export function mergifyHint(text) {
  const m = /Failing PR identified\s*·\s*([^\n]+)/i.exec(String(text || ''));
  return m ? m[1].trim() : null;
}

// GitHub log lines start with a timestamp; vitest and tsc colour their output.
const clean = log =>
  String(log || '')
    .slice(-MAX_LOG)
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split('\n')
    .map(l => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '').replace(/\r$/, ''));

const SOURCE = String.raw`(?:[\w@().\[\]+-]+\/)*[\w@().\[\]+-]+\.(?:json|tsx?|jsx?|mjs|cjs|css)(?![\w])`; // json before js: 'a.json' is not 'a.js'
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

/** Every source path a failure text names (with a folder; node_modules and build output left out). */
export function mentionedPaths(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(new RegExp(SOURCE, 'g'))) {
    const p = m[0].replace(/^\.\//, '');
    if (!p.includes('/') || /(^|\/)(node_modules|dist|\.next)\//.test(p)) continue;
    out.add(p);
  }
  return [...out];
}

/** The PR file a path names: equal, or one is a tail of the other at a folder boundary (workspaces print relative paths). */
export function matchPrFile(path, prFiles) {
  return prFiles.find(f => f === path || f.endsWith(`/${path}`) || path.endsWith(`/${f}`)) || null;
}

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** True when `text` names `file` as a whole word (not as the tail of a longer path or name). */
const namesWord = (text, file) => new RegExp(`(^|[\\s"'\\x60(])${escape(file)}(?=$|[\\s"'\\x60):,])`, 'm').test(text);

/** A repo-wide guard test by its name. classifyDequeue also counts a test that reads source files (readsSource). */
export const isGuardName = file => /Guard[^/]*\.test\.|-guard\.test\./.test(file);

/**
 * The failures in one job log: [{ kind: 'test'|'lint'|'type', file, line, text }]. Reads vitest ("FAIL  path > name"
 * blocks), tsc ("path(1,2): error TS…" or "path:1:2 - error TS…") and Biome ("path:1:2 lint/…").
 */
export function parseLog(log) {
  const lines = clean(log);
  const failures = [];
  const seen = new Set();
  const add = f => {
    const key = `${f.kind}|${f.file}|${f.text.split('\n')[0]}`;
    if (!seen.has(key)) {
      seen.add(key);
      failures.push(f);
    }
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    // A workspace runner may prefix the line ("app-vite test: FAIL ..."); vitest projects add "|name|"; vitest 4 adds the
    // place ("a.test.ts:32:3 > name"), and names a file that did not load twice ("a.test.ts [ a.test.ts ]").
    const vitest = /(?:^|\s)FAIL\s+(?:\|[^|]+\|\s+)?(\S+?\.(?:test|spec)\.[cm]?[jt]sx?)(?::\d+:\d+)?(?:\s+\[ \S+ \])?(?:\s+>\s+(.*))?\s*$/.exec(l);
    if (vitest) {
      // The block runs until the next FAIL header or vitest's ⎯ rule line.
      const body = [l.trim()];
      for (let j = i + 1; j < lines.length && body.length < MAX_FAILURE_LINES; j++) {
        if (/(?:^|\s)FAIL\s+\S+\.(?:test|spec)\./.test(lines[j]) || /^\s*⎯{6,}/.test(lines[j])) break;
        if (lines[j].trim()) body.push(lines[j].trimEnd());
      }
      add({ kind: 'test', file: vitest[1], line: null, text: body.join('\n') });
      continue;
    }
    const tsc = new RegExp(String.raw`^\s*(?:[\w@./-]+\s+typecheck:\s*)?(${SOURCE})(?:\((\d+),\d+\)|:(\d+):\d+)\s*(?::|-)\s*error\s+(TS\d+.*)$`).exec(l);
    if (tsc) {
      add({ kind: 'type', file: tsc[1], line: Number(tsc[2] || tsc[3]), text: `${tsc[1]}:${tsc[2] || tsc[3]} error ${tsc[4]}` });
      continue;
    }
    const biome = new RegExp(String.raw`^\s*(${SOURCE}):(\d+):\d+\s+(lint\/\S+|format|parse)\b(.*)$`).exec(l);
    if (biome) {
      const detail = lines.slice(i + 1, i + 4).map(s => s.trim()).filter(s => s && !/^[━─]+$/.test(s));
      add({ kind: 'lint', file: biome[1], line: Number(biome[2]), text: [`${biome[1]}:${biome[2]} ${biome[3]}${biome[4].replace(/[━─\s]+$/, '')}`, ...detail.slice(0, 2)].join('\n') });
    }
  }
  return failures;
}

// GitHub's own messages when a job's machine is gone: an annotation on the job, or an error line in its log. Whole messages
// only: an app can print "lost communication with the server" too.
const LOST = [
  /^(The (?:self-)?hosted runner(?:: [^.\n]+)? lost communication with the server)\.(?: Verify the machine is running and has a healthy network connection\.)?(?: Anything in your workflow that terminates the runner process, starves it for CPU\/Memory, or blocks its network access can cause this error\.)?$/,
  /^(The runner has received a shutdown signal)\. This can happen when the runner service is stopped, or a manually started runner is canceled\.$/,
];
// What the end of the machine does to the step that ran: cancelled, or killed (137 SIGKILL, 143 SIGTERM).
const ENDED = /^(?:The operation was canceled|Process completed with exit code (?:137|143))\.$/;
const KILLED = /^Process completed with exit code 137\.$/;
const ERROR = '##[error]';
// A failure of the job's own that is no ##[error] line: out of memory, or a failed test (vitest).
const OWN_FAILURE = /heap out of memory|^(?:\S+ \S+:)?\s*(?:×|FAIL)\s/;
/**
 * GitHub's message that this job lost its machine, or null. Null too when the job has any other error, or any error or
 * failed test before that message in its log: it failed before the machine went, and exit 137 may be its own use of memory. Such a job often has no log (HTTP 404), so then its annotations decide alone. Null when the
 * annotations, or a log that may exist, could not be read.
 */
export function lostMachine({ log, logGone, annotations }) {
  if (!annotations || (log == null && !logGone)) return null;
  const sign = e => LOST.map(re => re.exec(e.trim())?.[1]).find(Boolean);
  const lines = clean(log);
  const isError = l => l.startsWith(ERROR);
  const end = lines.findIndex(l => isError(l) && sign(l.slice(ERROR.length)));
  if ((end < 0 ? lines : lines.slice(0, end)).some(l => isError(l) || OWN_FAILURE.test(l))) return null;
  const messages = annotations.filter(a => a.level === 'failure').map(a => a.message.trim());
  if (end < 0 && messages.some(m => KILLED.test(m))) return null; // no log says which came first
  const errors = [...messages, ...lines.filter(isError).map(l => l.slice(ERROR.length).trim())];
  if (!errors.every(e => sign(e) || ENDED.test(e))) return null;
  return errors.map(sign).find(Boolean) ?? null;
}
/** A gate job that only adds up the results of the jobs it needs, by the line it prints ("results: success failure ..."). */
const sumsUpOthers = log => clean(log).some(l => /^results:(?:\s+(?:success|failure|cancelled|skipped)){2,}\s*$/.test(l));

/** Why a job log could not be read, from the error the read threw: '403 (no Actions read access)' and the like. */
export function logReadError(err) {
  const text = `${err?.message || err}\n${err?.stderr || ''}`;
  const status = /HTTP (\d{3})/.exec(text)?.[1];
  if (status === '403') return 'HTTP 403: the GitHub token cannot read Actions logs (it needs Actions read access)';
  if (status === '404' || status === '410') return `HTTP ${status}: the log is gone or expired`;
  return status ? `HTTP ${status}` : String(err?.message || err).split('\n')[0] || 'unknown error';
}

/** True when GitHub has no log of the job at all, as after a lost machine (not: one we may not or could not read). */
export const logIsGone = err => /HTTP (404|410)\b/.test(`${err?.message || err}\n${err?.stderr || ''}`);

const unreadText = unread => [...new Set(unread.map(u => `${u.name} (${u.why})`))].join(', ');

/**
 * Decide what the dequeue means. Pure.
 *   jobs:      [{ name, jobId, log, logError?, logGone?, annotations? }] (log null when it could not be read; logError
 *              says why, logGone that there is none; annotations: GitHub's messages on the job, [{ level, message }])
 *   prFiles:   every path the PR changes
 *   readsSource(testFile): true when the test reads source files (a guard without "guard" in its name)
 * Returns { verdict: 'own'|'lost-machine'|'unknown'|'none', reason, failures, own: [{ failure, prFiles, why }], unread }.
 */
export function classifyDequeue({ jobs, prFiles, readsSource = () => false }) {
  if (!jobs.length) return { verdict: 'none', reason: 'no failed CI job in Mergify\'s report', failures: [], own: [], unread: [] };
  const failures = [];
  const unread = [];
  const lost = [];
  const unexplained = [];
  for (const j of jobs.filter(j => !isRollupJob(j.name))) {
    const found = parseLog(j.log).map(f => ({ ...f, job: j.name }));
    failures.push(...found);
    if (found.length) continue;
    const sign = lostMachine(j);
    if (sign) lost.push(`${j.name}: ${sign}`);
    else if (j.log == null) unread.push({ name: j.name, why: j.logError || (j.jobId ? 'not read' : 'Mergify gave no job link') });
    else if (!sumsUpOthers(j.log)) unexplained.push(j.name);
  }
  const own = [];
  for (const f of failures) {
    const hit = matchPrFile(f.file, prFiles);
    if (hit) {
      own.push({ failure: f, prFiles: [hit], why: f.kind === 'test' ? 'the failing test file is in the PR' : `a ${f.kind === 'type' ? 'typecheck' : 'lint'} error points at a PR file` });
      continue;
    }
    if (f.kind === 'test' && (isGuardName(f.file) || readsSource(f.file))) {
      const named = [...new Set(mentionedPaths(f.text).filter(p => p !== f.file && !p.endsWith(f.file) && !f.file.endsWith(p)).map(p => matchPrFile(p, prFiles)).filter(Boolean))];
      // mentionedPaths drops paths with no folder (too noisy); a root-level PR file named as a whole word still counts.
      for (const top of prFiles.filter(pf => !pf.includes('/') && !named.includes(pf))) if (namesWord(f.text, top)) named.push(top);
      if (named.length) own.push({ failure: f, prFiles: named, why: 'a repo guard test names a PR file in its failure' });
    }
  }
  if (own.length) return { verdict: 'own', reason: own[0].why, failures, own, unread };
  if (lost.length && !failures.length && !unread.length && !unexplained.length) {
    return { verdict: 'lost-machine', reason: `the CI machine was lost (${lost.join(', ')})`, failures, own, unread };
  }
  // Anything else may be this PR's failure, also when no failing file is in the PR: name the jobs, never requeue.
  const parts = [...new Set(failures.map(f => f.job))].map(job => {
    const files = [...new Set(failures.filter(f => f.job === job).map(f => f.file))];
    return `${job} failed in ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}`;
  });
  if (unexplained.length) parts.push(`${[...new Set(unexplained)].join(', ')} failed, and shiplane found no cause it knows in the log`);
  if (unread.length) parts.push(`could not read the log of ${unreadText(unread)}`);
  return { verdict: 'unknown', reason: parts.join('; ') || 'only a job that sums up other jobs failed', failures, own, unread };
}

/** The markdown brief a fix worker gets. `base` is the ship branch. */
export function fixBrief({ number, title, url, head, base = 'main', decision, jobs }) {
  const out = [
    `# Fix brief: PR #${number}${title ? ` (${title})` : ''}`,
    '',
    `PR: ${url || `#${number}`} · head ${String(head || '').slice(0, 9)} · written by shiplane after Mergify dequeued it.`,
    `Why it is this PR: ${decision.reason}.`,
    '',
    '## Do',
    '',
    `1. Work on a cloud machine (the repo's rule for heavy jobs), on the PR branch, rebased on fresh origin/${base}.`,
    '2. Fix the code so each failing test below passes. Run that test file, then the pre-push gate.',
    `3. Push (never --no-verify), then run \`node .agents/shiplane/shiplane.mjs ${number} --background\`. It queues the PR again.`,
    '',
    '## Do not',
    '',
    '- Skip, quarantine, loosen or edit a test, or change an expected value, to get green.',
    '- Raise an allow-list count or add an allow-list entry, unless the guard\'s own text says that is the fix and the PR body says why.',
    '',
    '## Failures',
  ];
  for (const o of decision.own) {
    out.push('', `### ${o.failure.file}${o.failure.line ? `:${o.failure.line}` : ''} (${o.failure.job})`, '', `${o.why}: ${o.prFiles.join(', ')}`, '', '```text', o.failure.text, '```');
  }
  const others = decision.failures.filter(f => !decision.own.some(o => o.failure === f));
  if (others.length) out.push('', '## Other failures in the batch (not this PR\'s, for context)', '', ...others.slice(0, 10).map(f => `- ${f.job}: ${f.file}${f.line ? `:${f.line}` : ''}`));
  if (decision.unread?.length) out.push('', '## Logs not read', '', `These jobs may hold more failures: ${unreadText(decision.unread)}. Read them in the Actions tab.`);
  out.push('', '## Jobs', '', ...jobs.map(j => `- ${j.name}${j.jobId ? ` (job ${j.jobId})` : ''}${j.log == null ? ` (log not read${j.logError ? `: ${j.logError}` : ''})` : ''}`), '');
  return out.join('\n');
}

/** The brief's path, relative to the repo root. */
export const briefFile = number => `${STATE_DIR}/fix-${Number(number)}.md`;
const requeuePath = (root, number) => join(root, STATE_DIR, `requeue-${Number(number)}.json`);

export function writeBrief(root, number, text) {
  stateDir(root);
  const path = join(root, briefFile(number));
  writeFileSync(path, text);
  return path;
}

/**
 * What shiplane runs did about the dequeues of a PR's head (a push starts again from nothing): the requeues after a lost
 * machine, the last dequeue a run reported, and our own dequeue command. With a root it lives in
 * .agents/state/requeue-<pr>.json, so a second shiplane run still knows; without one, in memory.
 */
export function requeueStore(root, number) {
  let memory = null;
  const load = head => {
    const s = root ? readJson(requeuePath(root, number)) : memory;
    return s?.head === head ? s : { head };
  };
  const save = next => {
    if (!root) {
      memory = next;
      return;
    }
    stateDir(root);
    writeJson(requeuePath(root, number), next);
  };
  return {
    count: head => load(head).count || 0,
    /** When the last requeue of this head was recorded (ms), or null. */
    at: head => Date.parse(load(head).at || '') || null,
    record(head, reason, atMs = Date.now()) {
      save({ ...load(head), count: this.count(head) + 1, reason, at: new Date(atMs).toISOString() });
    },
    /** A run decided the dequeue whose check has this time, and is about to stop with this reason. */
    report(head, checkMs, why) {
      save({ ...load(head), reported: checkMs, reportedWhy: why });
    },
    /** The reason of the last reported dequeue, or null: a run killed before its result line never said it. */
    reportedWhy: head => load(head).reportedWhy ?? null,
    /** We posted the dequeue command ourselves. */
    left(head, atMs) {
      save({ ...load(head), left: atMs });
    },
    /** True when a run already reported this dequeue, or caused it. A new run was then started knowing it. */
    known(head, checkMs, kind) {
      const { reported, left } = load(head);
      return (reported != null && checkMs <= reported) || (kind === 'other' && left != null && checkMs >= left - 30_000 && checkMs < left + 10 * 60_000);
    },
  };
}

const REQUEUE_NOTE = 'shiplane: Mergify took this PR out of a red batch because its CI machine was lost, so it is requeued once.';
/** True for the comment requeueComment wrote for this head. */
export const isRequeueComment = (body, head) => String(body || '').startsWith(REQUEUE_NOTE) && body.includes(`Head: ${head}.`);

/** The one comment that says why shiplane requeued. It names the head, so a run in another worktree counts it. */
export function requeueComment(decision, head, hint) {
  return [
    REQUEUE_NOTE,
    '',
    `Why: ${decision.reason}.`,
    `Head: ${head}.`,
    ...(hint ? [`Mergify: ${hint}.`] : []),
    '',
    'If it is dequeued again, shiplane stops and reports.',
  ].join('\n');
}

/**
 * (testFile) => true when that test reads source files with node:fs (a guard by behaviour). Test runners print paths
 * relative to their workspace, so the file is found in the checkout by its tail (git ls-files, read once).
 */
export function readsSourceIn(root) {
  let tracked = null;
  return file => {
    if (!root || !TEST_FILE.test(file)) return false;
    tracked ??= (tryGit(root, ['ls-files']) || '').split('\n').filter(Boolean);
    const path = tracked.find(f => f === file || f.endsWith(`/${file}`));
    if (!path) return false;
    try {
      const text = readFileSync(join(root, path), 'utf8');
      return /\b(readFileSync|readdirSync|globSync|readFile)\s*\(/.test(text) && /\bfrom\s+["']node:fs/.test(text);
    } catch {
      return false;
    }
  };
}
