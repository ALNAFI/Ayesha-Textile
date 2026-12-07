## Push naming rule
Every time you push to main, the commit (or merge commit) message must start with 'Claude Dev N: ' followed by a one-line summary, then a bullet list of what was fixed/changed.
N increases by 1 each push. Last used: Claude Dev 3.
Before pushing, check git log for the highest 'Claude Dev N' and use N+1. After pushing, update 'Last used' in this file.
