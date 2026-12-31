<!---
DO NOT EDIT
-*- Mergify Payload -*-
{"version": 1, "state": "dequeued", "queue_rule_name": "default", "queued_at": "2026-12-27T13:29:07.275849+00:00", "estimated_time_of_merge": null, "speculative_check_pr": null, "required_conditions": [], "left_at": "2026-12-27T14:18:15.436103+00:00", "dequeue_reason": {"code": "CHECKS_FAILED", "label": "checks failed", "message": "The checks failed", "checks": ["Merge gate", "App tests (1/6)", "Lint + Typecheck + Build"], "checks_count": 3}}
-*- Mergify Payload End -*-
-->

<!-- mergify:report {"schema": "mergify.report/2", "kind": "merge_queue.status", "pull_request": {"repository": "klovr-co/aldrent", "number": 6188}, "heading": "Left the queue · `App tests (1/6)` fails with this pull request", "title": "Left the queue · `App tests (1/6)` fails with this pull request", "context": "staging · rule default", "time_zone": "UTC", "timeline": [{"title": "Entered the queue", "status": "done", "at": "Sun 27 Dec, 13:29", "detail": "rule `default` · triggered by @mmtmr with the [`@mergifyio queue` command](https://github.com/klovr-co/aldrent/pull/6188#issuecomment-8121167613)"}, {"title": "Checks failed", "status": "failed", "at": "13:53", "detail": "[`toasty-framboise-dfd5b5`](https://dashboard.mergify.com/orgs/klovr-co/repos/aldrent/queues/status?branch=staging\u0026batch=dfd5b561-3fc1-4db9-ae19-a082bd8ebeb5\u0026from_pull=6188) · draft #6200"}, {"title": "[`Merge gate`](https://github.com/klovr-co/aldrent/actions/runs/52118588841)", "status": "failed", "depth": 1}, {"title": "[`App tests (1/6)`](https://github.com/klovr-co/aldrent/actions/runs/52118588841/job/161158111779) ([job log](https://github.com/klovr-co/aldrent/actions/runs/52118588841/job/161158111779))", "status": "failed", "depth": 1}, {"title": "[`Lint + Typecheck + Build`](https://github.com/klovr-co/aldrent/actions/runs/52118588841/job/161162192237) ([job log](https://github.com/klovr-co/aldrent/actions/runs/52118588841/job/161162192237))", "status": "failed", "depth": 1}, {"title": "Bisecting to identify the failing PR (round 1/1)", "status": "done"}, {"title": "Checks failed", "status": "failed", "detail": "[`smiling-eclair-0540b5`](https://dashboard.mergify.com/orgs/klovr-co/repos/aldrent/queues/status?branch=staging\u0026batch=0540b544-a0f2-48c1-8327-805eae1b7647\u0026from_pull=6188) · draft #6201 · identified as the failing PR"}, {"title": "Left the queue", "status": "failed", "at": "14:18", "detail": "`1be5bab`"}], "state": "dequeued", "queue_rule_name": "default", "queued_at": "2026-12-27T13:29:07.275849+00:00", "estimated_time_of_merge": null, "speculative_check_pr": null, "required_conditions": [], "links": {"dashboard": "https://dashboard.mergify.com/orgs/klovr-co/repos/aldrent/queues/status?branch=staging\u0026pull=6188"}, "left_at": "2026-12-27T14:18:15.436103+00:00", "dequeue_reason": {"code": "CHECKS_FAILED", "label": "checks failed", "message": "The checks failed", "checks": ["Merge gate", "App tests (1/6)", "Lint + Typecheck + Build"], "checks_count": 3}, "summary": "49 min in the queue, 23 min of it CI.", "waiting_for": ["`check-success = Merge gate`"], "notes": [{"lines": ["The failure is in this pull request. When Mergify split its batch, it failed alone on top of `staging`."]}, {"lines": ["The checks failed", "• `Merge gate`"], "title": "Reason"}, {"lines": ["• Push a fix, then tick the box below to queue the pull request again.", "• If the failure is a flake, tick the box below to queue it again as it is."], "title": "To get back in the queue"}], "failing_checks": [{"name": "Merge gate", "result": "failure · CI failed: a check failed", "url": "https://github.com/klovr-co/aldrent/actions/runs/52120100404"}, {"name": "App tests (1/6)", "result": "failure", "url": "https://github.com/klovr-co/aldrent/actions/runs/52120100404/job/161162909014"}, {"name": "Lint + Typecheck + Build", "result": "failure", "url": "https://github.com/klovr-co/aldrent/actions/runs/52120100404/job/161167002423"}], "failing_checks_count": 3} -->

### <picture><img src="https://api.mergify.com/cards/icons/error/check_failure.svg" alt="dequeued" width="16" height="19" align="absmiddle"></picture> Left the queue · `App tests (1/6)` fails with this pull request

<a href="https://dashboard.mergify.com/orgs/klovr-co/repos/aldrent/queues/status?branch=staging&amp;pull=6188"><picture><source media="(prefers-color-scheme: dark)" srcset="https://api.mergify.com/cards/1008df11802ad0f20fcc6693fce2ca4e.svg?theme=dark"><img alt="Merge Queue: Left the queue · App tests (1/6) fails with this pull request. 49 min in the queue, 23 min of it CI." src="https://api.mergify.com/cards/1008df11802ad0f20fcc6693fce2ca4e.svg?theme=light" width="100%"></picture></a>

49 min in the queue, 23 min of it CI.

| Check | Result | Log |
|---|---|---|
| <picture><img src="https://api.mergify.com/cards/icons/error/check_failure.svg" alt="failed" width="16" height="19" align="absmiddle"></picture> [`Merge gate`](https://github.com/klovr-co/aldrent/actions/runs/52120100404) | failure · CI failed\: a check failed |  |
| <picture><img src="https://api.mergify.com/cards/icons/error/check_failure.svg" alt="failed" width="16" height="19" align="absmiddle"></picture> [`App tests (1/6)`](https://github.com/klovr-co/aldrent/actions/runs/52120100404/job/161162909014) | failure | [job log](https://github.com/klovr-co/aldrent/actions/runs/52120100404/job/161162909014) |
| <picture><img src="https://api.mergify.com/cards/icons/error/check_failure.svg" alt="failed" width="16" height="19" align="absmiddle"></picture> [`Lint + Typecheck + Build`](https://github.com/klovr-co/aldrent/actions/runs/52120100404/job/161167002423) | failure | [job log](https://github.com/klovr-co/aldrent/actions/runs/52120100404/job/161167002423) |

<details>
<summary>So far</summary>

| Step | Time (UTC) | Details |
|---|---|---|
| <picture><img src="https://api.mergify.com/cards/icons/success/check_success.svg" alt="done" width="16" height="19" align="absmiddle"></picture> Entered the queue | Sun 27 Dec, 13:29 | rule `default` · triggered by @mmtmr with the [`@mergifyio queue` command](https://github.com/klovr-co/aldrent/pull/6188#issuecomment-8121167613) |
| <picture><img src="https://api.mergify.com/cards/icons/error/check_failure.svg" alt="failed" width="16" height="19" align="absmiddle"></picture> Checks failed | 13:53 | [`toasty-framboise-dfd5b5`](https://dashboard.mergify.com/orgs/klovr-co/repos/aldrent/queues/status?branch=staging&batch=dfd5b561-3fc1-4db9-ae19-a082bd8ebeb5&from_pull=6188) · draft [#6200](/klovr-co/aldrent/pull/6200)<br><picture><img src="https://api.mergify.com/cards/icons/error/check_failure.svg" alt="failed" width="16" height="19" align="absmiddle"></picture> [`Merge gate`](https://github.com/klovr-co/aldrent/actions/runs/52118588841)<br><picture><img src="https://api.mergify.com/cards/icons/error/check_failure.svg" alt="failed" width="16" height="19" align="absmiddle"></picture> [`App tests (1/6)`](https://github.com/klovr-co/aldrent/actions/runs/52118588841/job/161158111779) ([job log](https://github.com/klovr-co/aldrent/actions/runs/52118588841/job/161158111779))<br><picture><img src="https://api.mergify.com/cards/icons/error/check_failure.svg" alt="failed" width="16" height="19" align="absmiddle"></picture> [`Lint + Typecheck + Build`](https://github.com/klovr-co/aldrent/actions/runs/52118588841/job/161162192237) ([job log](https://github.com/klovr-co/aldrent/actions/runs/52118588841/job/161162192237)) |
| <picture><img src="https://api.mergify.com/cards/icons/warning/bisecting.svg" alt="bisecting" width="16" height="19" align="absmiddle"></picture> Bisecting to identify the failing PR (round 1/1) |  |  |
| <picture><img src="https://api.mergify.com/cards/icons/error/check_failure.svg" alt="failed" width="16" height="19" align="absmiddle"></picture> Checks failed |  | [`smiling-eclair-0540b5`](https://dashboard.mergify.com/orgs/klovr-co/repos/aldrent/queues/status?branch=staging&batch=0540b544-a0f2-48c1-8327-805eae1b7647&from_pull=6188) · draft [#6201](/klovr-co/aldrent/pull/6201) · identified as the failing PR |
| <picture><img src="https://api.mergify.com/cards/icons/gray/dequeued.svg" alt="left" width="16" height="19" align="absmiddle"></picture> Left the queue | 14:18 | `1be5bab` |

</details>

**The failure is in this pull request.** When Mergify split its batch, it failed alone on top of `staging`.

**To get back in the queue**

- Push a fix, then tick the box below to queue the pull request again.
- If the failure is a flake, tick the box below to queue it again as it is.

**Merge conditions not met when it left the queue**

- `check-success = Merge gate`

Requeue requested — [the merge queue status](https://github.com/klovr-co/aldrent/pull/6188#issuecomment-8125401134) continues in another comment.
