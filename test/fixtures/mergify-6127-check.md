### 🚫 Left the queue · pull request manually dequeued

25 min in the queue, 12 min of it CI.

**So far**

- ✅ **Entered the queue** Tue 29 Dec, 01:51 · rule `default` · triggered by @mmtmr with the [`@mergifyio queue` command](https://github.com/klovr-co/aldrent/pull/6127#issuecomment-8170631416)
- ❌ **Checks failed** 02:00 · [`tiny-chocolat-5b7ecd`](https://dashboard.mergify.com/orgs/klovr-co/repos/aldrent/queues/status) · draft #6316
  - ❌ [`Merge gate`](https://github.com/klovr-co/aldrent/actions/runs/52429670346)
  - ❌ [`Backend (typecheck + tests) (3/4)`](https://github.com/klovr-co/aldrent/actions/runs/52429670346/job/162185951199) ([job log](https://github.com/klovr-co/aldrent/actions/runs/52429670346/job/162185951199))
  - ❌ [`Lint + Typecheck + Build`](https://github.com/klovr-co/aldrent/actions/runs/52429670346/job/162190847615) ([job log](https://github.com/klovr-co/aldrent/actions/runs/52429670346/job/162190847615))
- ✂️ Bisecting to identify the failing PR (round 1/1)
- 🚫 **Left the queue** 02:17 · `1578985`

**Reason**

Pull request #6127 has been dequeued by @mmtmr with a `dequeue` command

Failing checks:
- ❌ [`Backend (typecheck + tests) (3/4)`](https://github.com/klovr-co/aldrent/actions/runs/52429670346/job/162185951199) ([job log](https://github.com/klovr-co/aldrent/actions/runs/52429670346/job/162185951199))
- ❌ [`Lint + Typecheck + Build`](https://github.com/klovr-co/aldrent/actions/runs/52429670346/job/162190847615) ([job log](https://github.com/klovr-co/aldrent/actions/runs/52429670346/job/162190847615))
- ❌ [`Merge gate`](https://github.com/klovr-co/aldrent/actions/runs/52429670346)

Tick the box to record a new queue request for this pull request (same as `@mergifyio queue`). The pull request enters the merge queue again only once it matches the queue conditions, and a new push before then cancels the request.

- [ ] Requeue this pull request <!-- mergify:queue-control:requeue -->

<sub>Times in UTC · [dashboard](https://dashboard.mergify.com/orgs/klovr-co/repos/aldrent/queues/status?branch=staging&pull=6127) · [how the merge queue works](https://docs.mergify.com/merge-queue/)</sub>
