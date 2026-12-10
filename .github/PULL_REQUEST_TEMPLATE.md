<!--
Thank you for the pull request. Fill in each heading in plain words.
Never paste real names, numbers, transcript lines or recordings here.
CONTRIBUTING.md explains what each part is for.
-->

## What this does


## How to try it

<!-- The exact commands or clicks. -->


## Decisions and tradeoffs

<!-- What you chose, what you gave up, and why. If this pull request is large, say so and give the order in which to read the files. -->


## What was verified

<!-- What you ran, saw or heard yourself. -->


## What was not verified

<!-- Be plain about what you could not check. For example: "I changed the soundtrack but have not listened to a rendered clip." -->


## Checklist

- [ ] The checks pass: `uv run pytest`, `uv run ruff check . && uv run ruff format --check .`, `python3 scripts/check_repo_hygiene.py` and `uv run baitreel guide --check`
- [ ] If I changed `frontend/`, I rebuilt the page and committed the built files
- [ ] The docs are updated to match any change in behavior
- [ ] No recordings, real transcripts, rendered media or secrets are included
- [ ] The four promises still hold: a human approves everything, it protects privacy, it respects creators, it is accurate and kind
