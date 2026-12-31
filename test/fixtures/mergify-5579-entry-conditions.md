### Queue entry conditions

- [ ] any of [🔀 queue conditions]:
  - [ ] all of [📌 queue conditions of queue rule `default`]:
    - [ ] `check-success = PR check`
    - [ ] `label = queue`
    - [X] `-draft`
    - [X] `-label = hold`
    - [X] `-label = needs-owner`
    - [X] `base = staging`
    - [X] any of:
      - [X] `-files ~= ^(\.github/|\.mergify\.yml$)`
      - [ ] `label = approved`
  - [ ] all of [📌 queue conditions of queue rule `hotfix`]:
    - [ ] `check-success = PR check`
    - [ ] `label = hotfix`
    - [X] `-draft`
    - [X] `-label = hold`
    - [X] `-label = needs-owner`
    - [X] `base = staging`
    - [X] any of:
      - [X] `-files ~= ^(\.github/|\.mergify\.yml$)`
      - [ ] `label = approved`
- [X] `-closed` [📌 queue requirement]
- [X] `-conflict` [📌 queue requirement]
- [X] `-draft` [📌 queue requirement]
- [X] any of [📌 queue -> configuration change requirements]:
  - [X] `-mergify-configuration-changed`
  - [ ] `check-success = @mergify/Configuration changed`
  - [ ] `check-success = @mergify/Configuration has been deleted`

---
You can queue this pull request now with `@Mergifyio queue`: it will enter the merge queue once these conditions match.

<span itemprop="mergify.v1.eyJ2ZXJzaW9uIjoxLCJzdGF0ZSI6IndhaXRpbmciLCJxdWV1ZV9ydWxlX25hbWUiOm51bGwsInF1ZXVlZF9hdCI6bnVsbCwiZXN0aW1hdGVkX3RpbWVfb2ZfbWVyZ2UiOm51bGwsInNwZWN1bGF0aXZlX2NoZWNrX3ByIjpudWxsLCJyZXF1aXJlZF9jb25kaXRpb25zIjpbeyJkZXNjcmlwdGlvbiI6ImFueSBvZiIsIm1hdGNoIjpmYWxzZSwic3ViY29uZGl0aW9ucyI6W3siZGVzY3JpcHRpb24iOiJhbGwgb2YiLCJtYXRjaCI6ZmFsc2UsInN1YmNvbmRpdGlvbnMiOlt7ImRlc2NyaXB0aW9uIjoiY2hlY2stc3VjY2VzcyA9IFBSIGNoZWNrIiwibWF0Y2giOmZhbHNlLCJzdWJjb25kaXRpb25zIjpbXX0seyJkZXNjcmlwdGlvbiI6ImxhYmVsID0gcXVldWUiLCJtYXRjaCI6ZmFsc2UsInN1YmNvbmRpdGlvbnMiOltdfSx7ImRlc2NyaXB0aW9uIjoiLWRyYWZ0IiwibWF0Y2giOnRydWUsInN1YmNvbmRpdGlvbnMiOltdfSx7ImRlc2NyaXB0aW9uIjoiLWxhYmVsID0gaG9sZCIsIm1hdGNoIjp0cnVlLCJzdWJjb25kaXRpb25zIjpbXX0seyJkZXNjcmlwdGlvbiI6Ii1sYWJlbCA9IG5lZWRzLW93bmVyIiwibWF0Y2giOnRydWUsInN1YmNvbmRpdGlvbnMiOltdfSx7ImRlc2NyaXB0aW9uIjoiYmFzZSA9IHN0YWdpbmciLCJtYXRjaCI6dHJ1ZSwic3ViY29uZGl0aW9ucyI6W119LHsiZGVzY3JpcHRpb24iOiJhbnkgb2YiLCJtYXRjaCI6dHJ1ZSwic3ViY29uZGl0aW9ucyI6W3siZGVzY3JpcHRpb24iOiItZmlsZXMgfj0gXihcXC5naXRodWIvfFxcLm1lcmdpZnlcXC55bWwkKSIsIm1hdGNoIjp0cnVlLCJzdWJjb25kaXRpb25zIjpbXX0seyJkZXNjcmlwdGlvbiI6ImxhYmVsID0gYXBwcm92ZWQiLCJtYXRjaCI6ZmFsc2UsInN1YmNvbmRpdGlvbnMiOltdfV19XSwibm90ZSI6Ilx1ZDgzZFx1ZGNjYyBxdWV1ZSBjb25kaXRpb25zIG9mIHF1ZXVlIHJ1bGUgYGRlZmF1bHRgIn0seyJkZXNjcmlwdGlvbiI6ImFsbCBvZiIsIm1hdGNoIjpmYWxzZSwic3ViY29uZGl0aW9ucyI6W3siZGVzY3JpcHRpb24iOiJjaGVjay1zdWNjZXNzID0gUFIgY2hlY2siLCJtYXRjaCI6ZmFsc2UsInN1YmNvbmRpdGlvbnMiOltdfSx7ImRlc2NyaXB0aW9uIjoibGFiZWwgPSBob3RmaXgiLCJtYXRjaCI6ZmFsc2UsInN1YmNvbmRpdGlvbnMiOltdfSx7ImRlc2NyaXB0aW9uIjoiLWRyYWZ0IiwibWF0Y2giOnRydWUsInN1YmNvbmRpdGlvbnMiOltdfSx7ImRlc2NyaXB0aW9uIjoiLWxhYmVsID0gaG9sZCIsIm1hdGNoIjp0cnVlLCJzdWJjb25kaXRpb25zIjpbXX0seyJkZXNjcmlwdGlvbiI6Ii1sYWJlbCA9IG5lZWRzLW93bmVyIiwibWF0Y2giOnRydWUsInN1YmNvbmRpdGlvbnMiOltdfSx7ImRlc2NyaXB0aW9uIjoiYmFzZSA9IHN0YWdpbmciLCJtYXRjaCI6dHJ1ZSwic3ViY29uZGl0aW9ucyI6W119LHsiZGVzY3JpcHRpb24iOiJhbnkgb2YiLCJtYXRjaCI6dHJ1ZSwic3ViY29uZGl0aW9ucyI6W3siZGVzY3JpcHRpb24iOiItZmlsZXMgfj0gXihcXC5naXRodWIvfFxcLm1lcmdpZnlcXC55bWwkKSIsIm1hdGNoIjp0cnVlLCJzdWJjb25kaXRpb25zIjpbXX0seyJkZXNjcmlwdGlvbiI6ImxhYmVsID0gYXBwcm92ZWQiLCJtYXRjaCI6ZmFsc2UsInN1YmNvbmRpdGlvbnMiOltdfV19XSwibm90ZSI6Ilx1ZDgzZFx1ZGNjYyBxdWV1ZSBjb25kaXRpb25zIG9mIHF1ZXVlIHJ1bGUgYGhvdGZpeGAifV0sIm5vdGUiOiJcdWQ4M2RcdWRkMDAgcXVldWUgY29uZGl0aW9ucyJ9LHsiZGVzY3JpcHRpb24iOiItY2xvc2VkIiwibWF0Y2giOnRydWUsInN1YmNvbmRpdGlvbnMiOltdLCJub3RlIjoiXHVkODNkXHVkY2NjIHF1ZXVlIHJlcXVpcmVtZW50In0seyJkZXNjcmlwdGlvbiI6Ii1jb25mbGljdCIsIm1hdGNoIjp0cnVlLCJzdWJjb25kaXRpb25zIjpbXSwibm90ZSI6Ilx1ZDgzZFx1ZGNjYyBxdWV1ZSByZXF1aXJlbWVudCJ9LHsiZGVzY3JpcHRpb24iOiItZHJhZnQiLCJtYXRjaCI6dHJ1ZSwic3ViY29uZGl0aW9ucyI6W10sIm5vdGUiOiJcdWQ4M2RcdWRjY2MgcXVldWUgcmVxdWlyZW1lbnQifSx7ImRlc2NyaXB0aW9uIjoiYW55IG9mIiwibWF0Y2giOnRydWUsInN1YmNvbmRpdGlvbnMiOlt7ImRlc2NyaXB0aW9uIjoiLW1lcmdpZnktY29uZmlndXJhdGlvbi1jaGFuZ2VkIiwibWF0Y2giOnRydWUsInN1YmNvbmRpdGlvbnMiOltdfSx7ImRlc2NyaXB0aW9uIjoiY2hlY2stc3VjY2VzcyA9IEBtZXJnaWZ5L0NvbmZpZ3VyYXRpb24gY2hhbmdlZCIsIm1hdGNoIjpmYWxzZSwic3ViY29uZGl0aW9ucyI6W119LHsiZGVzY3JpcHRpb24iOiJjaGVjay1zdWNjZXNzID0gQG1lcmdpZnkvQ29uZmlndXJhdGlvbiBoYXMgYmVlbiBkZWxldGVkIiwibWF0Y2giOmZhbHNlLCJzdWJjb25kaXRpb25zIjpbXX1dLCJub3RlIjoiXHVkODNkXHVkY2NjIHF1ZXVlIC0-IGNvbmZpZ3VyYXRpb24gY2hhbmdlIHJlcXVpcmVtZW50cyJ9XX0"></span>
