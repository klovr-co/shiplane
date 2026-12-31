### ⏳ Waiting for queue conditions

Enters the queue as soon as one of these 2 queue rules has nothing left.

**Queue rule `default`** · 1 of 10 left

- [ ] `check-success = PR check`

**Queue rule `hotfix`** · 2 of 10 left

- [ ] `check-success = PR check`
- [ ] `label = hotfix`

<details>
<summary>Queue rule <code>default</code>: 9 met</summary>

- [x] `-draft`
- [x] `-label = hold`
- [x] `-label = needs-owner`
- [x] `base = staging`
- [x] `label = queue`
- [x] any of:
  - [x] `-files ~= ^(\.github/|\.mergify\.yml$)`
  - [ ] `label = approved`
- [x] `-closed`
- [x] `-conflict`
- [x] any of:
  - [x] `-mergify-configuration-changed`
  - [ ] `check-success = @mergify/Configuration changed`
  - [ ] `check-success = @mergify/Configuration has been deleted`

</details>

<details>
<summary>Queue rule <code>hotfix</code>: 8 met</summary>

- [x] `-draft`
- [x] `-label = hold`
- [x] `-label = needs-owner`
- [x] `base = staging`
- [x] any of:
  - [x] `-files ~= ^(\.github/|\.mergify\.yml$)`
  - [ ] `label = approved`
- [x] `-closed`
- [x] `-conflict`
- [x] any of:
  - [x] `-mergify-configuration-changed`
  - [ ] `check-success = @mergify/Configuration changed`
  - [ ] `check-success = @mergify/Configuration has been deleted`

</details>

<sub>Times in UTC · [dashboard](https://dashboard.mergify.com/orgs/klovr-co/repos/aldrent/queues/status?branch=staging&pull=5581) · [how the merge queue works](https://docs.mergify.com/merge-queue/)</sub>

<span itemprop="mergify.v1.eyJ2ZXJzaW9uIjoxLCJzdGF0ZSI6IndhaXRpbmciLCJxdWV1ZV9ydWxlX25hbWUiOm51bGwsInF1ZXVlZF9hdCI6bnVsbCwiZXN0aW1hdGVkX3RpbWVfb2ZfbWVyZ2UiOm51bGwsInNwZWN1bGF0aXZlX2NoZWNrX3ByIjpudWxsLCJyZXF1aXJlZF9jb25kaXRpb25zIjpbeyJkZXNjcmlwdGlvbiI6ImFueSBvZiIsIm1hdGNoIjpmYWxzZSwic3ViY29uZGl0aW9ucyI6W3siZGVzY3JpcHRpb24iOiJhbGwgb2YiLCJtYXRjaCI6ZmFsc2UsInN1YmNvbmRpdGlvbnMiOlt7ImRlc2NyaXB0aW9uIjoiY2hlY2stc3VjY2VzcyA9IFBSIGNoZWNrIiwibWF0Y2giOmZhbHNlLCJzdWJjb25kaXRpb25zIjpbXX0seyJkZXNjcmlwdGlvbiI6Ii1kcmFmdCIsIm1hdGNoIjp0cnVlLCJzdWJjb25kaXRpb25zIjpbXX0seyJkZXNjcmlwdGlvbiI6Ii1sYWJlbCA9IGhvbGQiLCJtYXRjaCI6dHJ1ZSwic3ViY29uZGl0aW9ucyI6W119LHsiZGVzY3JpcHRpb24iOiItbGFiZWwgPSBuZWVkcy1vd25lciIsIm1hdGNoIjp0cnVlLCJzdWJjb25kaXRpb25zIjpbXX0seyJkZXNjcmlwdGlvbiI6ImJhc2UgPSBzdGFnaW5nIiwibWF0Y2giOnRydWUsInN1YmNvbmRpdGlvbnMiOltdfSx7ImRlc2NyaXB0aW9uIjoibGFiZWwgPSBxdWV1ZSIsIm1hdGNoIjp0cnVlLCJzdWJjb25kaXRpb25zIjpbXX0seyJkZXNjcmlwdGlvbiI6ImFueSBvZiIsIm1hdGNoIjp0cnVlLCJzdWJjb25kaXRpb25zIjpbeyJkZXNjcmlwdGlvbiI6Ii1maWxlcyB-PSBeKFxcLmdpdGh1Yi98XFwubWVyZ2lmeVxcLnltbCQpIiwibWF0Y2giOnRydWUsInN1YmNvbmRpdGlvbnMiOltdfSx7ImRlc2NyaXB0aW9uIjoibGFiZWwgPSBhcHByb3ZlZCIsIm1hdGNoIjpmYWxzZSwic3ViY29uZGl0aW9ucyI6W119XX1dLCJub3RlIjoiXHVkODNkXHVkY2NjIHF1ZXVlIGNvbmRpdGlvbnMgb2YgcXVldWUgcnVsZSBgZGVmYXVsdGAifSx7ImRlc2NyaXB0aW9uIjoiYWxsIG9mIiwibWF0Y2giOmZhbHNlLCJzdWJjb25kaXRpb25zIjpbeyJkZXNjcmlwdGlvbiI6ImNoZWNrLXN1Y2Nlc3MgPSBQUiBjaGVjayIsIm1hdGNoIjpmYWxzZSwic3ViY29uZGl0aW9ucyI6W119LHsiZGVzY3JpcHRpb24iOiJsYWJlbCA9IGhvdGZpeCIsIm1hdGNoIjpmYWxzZSwic3ViY29uZGl0aW9ucyI6W119LHsiZGVzY3JpcHRpb24iOiItZHJhZnQiLCJtYXRjaCI6dHJ1ZSwic3ViY29uZGl0aW9ucyI6W119LHsiZGVzY3JpcHRpb24iOiItbGFiZWwgPSBob2xkIiwibWF0Y2giOnRydWUsInN1YmNvbmRpdGlvbnMiOltdfSx7ImRlc2NyaXB0aW9uIjoiLWxhYmVsID0gbmVlZHMtb3duZXIiLCJtYXRjaCI6dHJ1ZSwic3ViY29uZGl0aW9ucyI6W119LHsiZGVzY3JpcHRpb24iOiJiYXNlID0gc3RhZ2luZyIsIm1hdGNoIjp0cnVlLCJzdWJjb25kaXRpb25zIjpbXX0seyJkZXNjcmlwdGlvbiI6ImFueSBvZiIsIm1hdGNoIjp0cnVlLCJzdWJjb25kaXRpb25zIjpbeyJkZXNjcmlwdGlvbiI6Ii1maWxlcyB-PSBeKFxcLmdpdGh1Yi98XFwubWVyZ2lmeVxcLnltbCQpIiwibWF0Y2giOnRydWUsInN1YmNvbmRpdGlvbnMiOltdfSx7ImRlc2NyaXB0aW9uIjoibGFiZWwgPSBhcHByb3ZlZCIsIm1hdGNoIjpmYWxzZSwic3ViY29uZGl0aW9ucyI6W119XX1dLCJub3RlIjoiXHVkODNkXHVkY2NjIHF1ZXVlIGNvbmRpdGlvbnMgb2YgcXVldWUgcnVsZSBgaG90Zml4YCJ9XSwibm90ZSI6Ilx1ZDgzZFx1ZGQwMCBxdWV1ZSBjb25kaXRpb25zIn0seyJkZXNjcmlwdGlvbiI6Ii1jbG9zZWQiLCJtYXRjaCI6dHJ1ZSwic3ViY29uZGl0aW9ucyI6W10sIm5vdGUiOiJcdWQ4M2RcdWRjY2MgcXVldWUgcmVxdWlyZW1lbnQifSx7ImRlc2NyaXB0aW9uIjoiLWNvbmZsaWN0IiwibWF0Y2giOnRydWUsInN1YmNvbmRpdGlvbnMiOltdLCJub3RlIjoiXHVkODNkXHVkY2NjIHF1ZXVlIHJlcXVpcmVtZW50In0seyJkZXNjcmlwdGlvbiI6Ii1kcmFmdCIsIm1hdGNoIjp0cnVlLCJzdWJjb25kaXRpb25zIjpbXSwibm90ZSI6Ilx1ZDgzZFx1ZGNjYyBxdWV1ZSByZXF1aXJlbWVudCJ9LHsiZGVzY3JpcHRpb24iOiJhbnkgb2YiLCJtYXRjaCI6dHJ1ZSwic3ViY29uZGl0aW9ucyI6W3siZGVzY3JpcHRpb24iOiItbWVyZ2lmeS1jb25maWd1cmF0aW9uLWNoYW5nZWQiLCJtYXRjaCI6dHJ1ZSwic3ViY29uZGl0aW9ucyI6W119LHsiZGVzY3JpcHRpb24iOiJjaGVjay1zdWNjZXNzID0gQG1lcmdpZnkvQ29uZmlndXJhdGlvbiBjaGFuZ2VkIiwibWF0Y2giOmZhbHNlLCJzdWJjb25kaXRpb25zIjpbXX0seyJkZXNjcmlwdGlvbiI6ImNoZWNrLXN1Y2Nlc3MgPSBAbWVyZ2lmeS9Db25maWd1cmF0aW9uIGhhcyBiZWVuIGRlbGV0ZWQiLCJtYXRjaCI6ZmFsc2UsInN1YmNvbmRpdGlvbnMiOltdfV0sIm5vdGUiOiJcdWQ4M2RcdWRjY2MgcXVldWUgLT4gY29uZmlndXJhdGlvbiBjaGFuZ2UgcmVxdWlyZW1lbnRzIn1dfQ"></span>
