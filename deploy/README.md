# autobrowse in prod

The worker (`src/app/worker.ts`, "the worker") runs on the operator's Mac, with its
home IP and Chrome profiles. durable's host keeps it up: `workers` in durable's
`deploy/mac/host.json`. With `runtime: door` (settings.json) it claims namespace `autobrowse`
from durable's Postgres on this Mac, and durable's schedules run its upkeep;
calls wait there while the Mac sleeps. Pause it all: `durable jobs pause
autobrowse "why"`. With `runtime: sqlite` it runs the local runner's file
(`src/runtime/`). Why: `decisions/2026-12-21-runs-on-durable-door.md`,
`decisions/2026-11-16-local-sqlite-runner.md`.

A commit on `main` that touches `src/`, `package.json` or the lockfile restarts
the worker within a minute (`src/app/self-update.ts`). Uncommitted edits there
hold it. A commit that does not load is refused: the old worker runs on and #ops
hears of it. Log: `~/Library/Logs/durable/autobrowse.log`. Why:
`decisions/2026-12-21-worker-under-durables-host.md`.

The AWS box (t3.medium, ECR image, `/data` volume, CI deploy) was retired on
2026-10-02 to cut cost. Its `/data` (profiles, artifacts) is archived at
`s3://<shots bucket>/retired-box/2026-10-02-data.tgz`. Git history before that
date has the box's terraform, compose file and scripts.

## AWS left

`deploy/terraform`: the screenshots bucket (`shots.tf`), the owners role
(`owners.tf`) and the env store path (`env-store.tf`). `aws login`, then
`cd deploy/terraform && tofu apply`.
The AWS provider is 766 MB. `~/.tofurc` sets `plugin_cache_dir = "~/Library/Caches/wren_automation/tofu-plugins"`, so autobrowse, wren and every worktree share one copy.

## Env store

SSM `/autobrowse/config`, one SecureString per name.
`autobrowse env push NAME…` (from `.env`) or `--from deploy/prod.env`;
`autobrowse env ls|get|pull` reads them back on any machine with AWS
access. Site credentials: `autobrowse creds push <site>`.

## `aws login` without a person

The AWS sign-in page is a known site (`aws`): `autobrowse creds set aws` with
the root email or `<account>/<iam user>`, the console password and the MFA
seed. Then `aws login --remote` prints a URL; an explore session on it with
site `aws` signs in and allows the CLI.
