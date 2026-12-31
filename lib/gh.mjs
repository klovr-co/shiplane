// Part of shiplane. `shiplane init` copies this file into .agents/shiplane/; edit it in the shiplane repo, not there.
// The GitHub calls shiplane makes, through the gh CLI. `shiplane ship` takes any object with the same methods, so tests
// run the state machine against a fake.
import { execFileSync } from 'node:child_process';

export const MERGIFY_CHECK = 'Mergify Merge Queue';
const MERGIFY_LOGIN = 'mergify[bot]'; // GitHub allows no brackets in a person's login
const MERGIFY_APP = 'mergify';

export function gh(args, { input, cwd } = {}) {
  return execFileSync('gh', args, { cwd, input, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['pipe', 'pipe', 'pipe'] });
}

const json = (args, opts) => JSON.parse(gh(args, opts) || 'null');

/** owner/name of the repo in cwd, and its default branch. */
export function repoInfo(cwd) {
  const r = json(['repo', 'view', '--json', 'nameWithOwner,defaultBranchRef'], { cwd });
  return { slug: r.nameWithOwner, defaultBranch: r.defaultBranchRef?.name ?? null };
}

export function createClient(slug) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(slug || '')) throw new Error(`not a GitHub repo: ${slug}`);
  const R = ['-R', slug];
  const api = (path, extra = []) => json(['api', ...extra, `repos/${slug}/${path}`]);
  const issueComments = number => (json(['api', '--paginate', '--slurp', `repos/${slug}/issues/${number}/comments?per_page=100`]) || []).flat();
  return {
    slug,
    pr(number) {
      const p = json(['pr', 'view', String(number), ...R, '--json', 'number,state,isDraft,labels,headRefOid,headRefName,baseRefName,mergeCommit,url,title']);
      return { ...p, labels: (p.labels || []).map(l => l.name) };
    },
    /** When the PR's head sha was last updated, as best GitHub says (ms): the later of its commit date and its first check run. */
    headUpdatedAt(number, sha) {
      const committed = Date.parse(api(`commits/${sha}`).commit?.committer?.date || '');
      const started = (api(`commits/${sha}/check-runs?per_page=100`).check_runs || []).map(r => Date.parse(r.started_at)).filter(Number.isFinite);
      const times = [committed, started.length ? Math.min(...started) : NaN].filter(Number.isFinite);
      return times.length ? Math.max(...times) : null;
    },
    ready: number => gh(['pr', 'ready', String(number), ...R]),
    addLabels: (number, labels) => gh(['pr', 'edit', String(number), ...R, '--add-label', labels.join(',')]),
    removeLabels: (number, labels) => gh(['pr', 'edit', String(number), ...R, '--remove-label', labels.join(',')]),
    /** Every path the PR changes (paginated; a rename lists both its paths). */
    prFiles(number) {
      const out = gh(['api', '--paginate', `repos/${slug}/pulls/${number}/files?per_page=100`, '-q', '.[] | .filename, (.previous_filename // empty)']);
      return out.split('\n').filter(Boolean);
    },
    /** When `label` was last added to the PR (ms), or null. */
    labelAddedAt(number, label) {
      const out = gh(['api', '--paginate', `repos/${slug}/issues/${number}/events?per_page=100`, '-q', `.[] | select(.event == "labeled" and .label.name == ${JSON.stringify(label)}) | .created_at`]);
      const times = out.split('\n').filter(Boolean).map(Date.parse).filter(Number.isFinite);
      return times.length ? Math.max(...times) : null;
    },
    /** The jobs of a workflow run: [{ name, conclusion }]. */
    runJobs(id) {
      const out = gh(['api', '--paginate', `repos/${slug}/actions/runs/${id}/jobs?per_page=100`, '-q', '.jobs[] | "\\(.conclusion // "")\\t\\(.name)"']);
      return out.split('\n').filter(Boolean).map(line => {
        const [conclusion, ...name] = line.split('\t');
        return { conclusion: conclusion || null, name: name.join('\t') };
      });
    },
    /** The body of Mergify's newest queue-status comment on the PR (it lists the failed jobs), or ''. */
    mergifyComment(number) {
      const bodies = issueComments(number).filter(c => c.user?.login === MERGIFY_LOGIN && /Mergify Payload/.test(c.body || ''));
      bodies.sort((a, b) => String(a.updated_at).localeCompare(String(b.updated_at)));
      return bodies.at(-1)?.body || '';
    },
    /** The comments on the PR by the login this token belongs to: [{ body, at }] (at in ms). */
    myComments(number) {
      const me = json(['api', 'graphql', '-f', 'query={viewer{login}}']).data.viewer.login;
      return issueComments(number).filter(c => c.user?.login === me).map(c => ({ body: c.body || '', at: Date.parse(c.created_at) }));
    },
    /** The plain-text log of one Actions job. Throws (HTTP 403) when the token cannot read Actions. */
    jobLog(id) {
      const path = `repos/${slug}/actions/jobs/${id}/logs`;
      try {
        return gh(['api', '--allow-escape-sequences', path]); // newer gh refuses a log with colour codes without it
      } catch (err) {
        if (!/unknown flag/i.test(`${err?.stderr || ''}`)) throw err;
        return gh(['api', path]); // an older gh has no such flag and prints the log
      }
    },
    /** GitHub's messages on one Actions job, [{ level, message }]: a job whose machine was lost says so here, and often has no log. */
    jobAnnotations: id => (api(`check-runs/${id}/annotations?per_page=100`) || []).map(a => ({ level: a.annotation_level, message: a.message || '' })),
    /** When the core API rate limit resets (ms), or null. */
    rateLimitReset() {
      const r = json(['api', 'rate_limit']);
      return r?.resources?.core?.reset ? r.resources.core.reset * 1000 : null;
    },
    comment: (number, body) => gh(['pr', 'comment', String(number), ...R, '--body', body]),
    openPrsWithLabel: label => json(['pr', 'list', ...R, '--state', 'open', '--label', label, '--json', 'number', '--limit', '100']).map(p => p.number),
    /** The newest Mergify Merge Queue check run on a commit, by Mergify's own app: { status, conclusion, title, summary, startedAt, completedAt } or null. */
    mergifyCheck(sha) {
      const runs = (api(`commits/${sha}/check-runs?check_name=${encodeURIComponent(MERGIFY_CHECK)}&filter=latest&per_page=20`).check_runs || []).filter(r => !r.app?.slug || r.app.slug === MERGIFY_APP);
      runs.sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)) || b.id - a.id);
      const c = runs[0];
      return c ? { status: c.status, conclusion: c.conclusion, title: c.output?.title || '', summary: c.output?.summary || '', startedAt: c.started_at, completedAt: c.completed_at } : null;
    },
    /**
     * The check runs on a commit: [{ id, name, status, conclusion, url, suiteId, startedAt }]. `filter=latest` keeps
     * the newest run of a name within each check suite only, so older suites' runs are in the list too.
     */
    checkRuns(sha) {
      const out = json(['api', '--paginate', '--slurp', `repos/${slug}/commits/${sha}/check-runs?filter=latest&per_page=100`]) || [];
      return out.flatMap(page => page.check_runs || []).map(r => ({
        id: r.id,
        name: r.name,
        status: r.status,
        conclusion: r.conclusion ?? null,
        url: r.html_url ?? null,
        suiteId: r.check_suite?.id ?? null,
        startedAt: r.started_at ?? null,
      }));
    },
    /** Runs of a workflow file on a commit, newest first: [{ id, status, conclusion, url, headSha, createdAt }]. */
    runs(workflow, sha) {
      return json(['run', 'list', ...R, '-w', workflow, '--commit', sha, '--json', 'databaseId,status,conclusion,url,headSha,createdAt', '--limit', '20']).map(r => ({ ...r, id: r.databaseId }));
    },
    /** Recent runs of a workflow on a branch, newest first. */
    branchRuns(workflow, branch) {
      return json(['run', 'list', ...R, '-w', workflow, '-b', branch, '--json', 'databaseId,status,conclusion,url,headSha,createdAt', '--limit', '20']).map(r => ({ ...r, id: r.databaseId }));
    },
    /** True when `sha` contains `ancestor` (sha is the same commit or ahead of it). */
    contains(ancestor, sha) {
      const status = api(`compare/${ancestor}...${sha}`).status;
      return status === 'ahead' || status === 'identical';
    },
    labels: () => json(['label', 'list', ...R, '--json', 'name', '--limit', '500']).map(l => l.name),
    createLabel: ({ name, color, description }) => gh(['label', 'create', name, ...R, '--color', color, '--description', description]),
    setDefaultBranch: branch => gh(['repo', 'edit', slug, '--default-branch', branch]),
    defaultBranch: () => json(['repo', 'view', slug, '--json', 'defaultBranchRef']).defaultBranchRef?.name ?? null,
    /** Every PR's head branch, state and head sha (for upkeep). */
    allPrs: () => json(['pr', 'list', ...R, '--state', 'all', '--limit', '1000', '--json', 'headRefName,state,headRefOid']),
    createPr: ({ base, head, title, body, labels = [] }) =>
      gh(['pr', 'create', ...R, '--base', base, '--head', head, '--title', title, '--body', body, ...labels.flatMap(l => ['--label', l])]).trim(),
  };
}
