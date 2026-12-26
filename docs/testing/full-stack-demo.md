# Full-stack browser check (#22)

Run this against a fresh local Compose project with a dedicated Cloudflare R2 dev bucket and a real Anthropic key. Use only synthetic names, email addresses, and attachments. Choose a new Compose project name on each fresh run. Enable demo email delivery only on the isolated QA stack.

## Start the production images in demo mode

Install [agent-browser and Chrome for Testing](https://agent-browser.dev/installation) outside the workspace dependencies. Supply `ANTHROPIC_API_KEY`, `STORAGE_ENDPOINT`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY`, and the dev bucket as `STORAGE_PRIVATE_BUCKET` through your local secret loader. The override also accepts `STORAGE_BUCKET` as the single dev bucket for private test files. Configure that bucket's [CORS policy](https://developers.cloudflare.com/r2/buckets/cors/) to allow `http://localhost:13022`, methods `GET`, `HEAD`, and `PUT`, and the `Content-Type` header.

From the repository root, in Bash:

```bash
set -euo pipefail
qa_dir=$(mktemp -d)
export QA_PROJECT=beresin22-$(date +%s)
export WEB_PORT=13022 API_PORT=19022
export WEB_BIND_ADDRESS=127.0.0.1 API_BIND_ADDRESS=127.0.0.1
export API_ORIGIN=http://api:8080
export POSTGRES_USER=beresin POSTGRES_DB=beresin
export POSTGRES_PASSWORD="$(openssl rand -hex 20)"
export API_DB_PASSWORD="$(openssl rand -hex 20)"
export AGENT_DB_PASSWORD="$(openssl rand -hex 20)"
export QA_MAILPIT_PASSWORD="$(openssl rand -hex 20)"
export BERESIN_API_IMAGE="$QA_PROJECT-api:local"
export DEMO_AUTO_RESET=true DEMO_VERIFICATION_BY_EMAIL=true

cat >"$qa_dir/live.yaml" <<'YAML'
services:
  api:
    environment:
      STORAGE_BUCKET: ''
      STORAGE_PRIVATE_BUCKET: ${STORAGE_PRIVATE_BUCKET:-${STORAGE_BUCKET:?Use a dedicated R2 dev bucket}}
      STORAGE_PUBLIC_BASE_URL: ''
      STORAGE_ENDPOINT: ${STORAGE_ENDPOINT:?Set the R2 dev endpoint}
      STORAGE_ACCESS_KEY_ID: ${STORAGE_ACCESS_KEY_ID:?Set the R2 dev access key}
      STORAGE_SECRET_ACCESS_KEY: ${STORAGE_SECRET_ACCESS_KEY:?Set the R2 dev secret key}
    ports:
      - '127.0.0.1:18022:8025'
  agent:
    environment:
      REQUIRE_LIVE_MODEL: 'true'
      ANTHROPIC_API_KEY: ${ANTHROPIC_API_KEY:?Set the Claude API key}
  mailpit:
    environment:
      MP_UI_BIND_ADDR: 0.0.0.0:8025
      MP_UI_AUTH: qa:${QA_MAILPIT_PASSWORD:?Set a password for the QA Mailpit inbox}
YAML

stack() {
  docker compose --env-file "${QA_ENV_FILE:-/dev/null}" -p "$QA_PROJECT" \
    -f infra/compose/compose.production.yaml -f infra/compose/compose.demo.yaml \
    -f "$qa_dir/live.yaml" "$@"
}
db() {
  stack exec -T postgres psql -X -qAt -v ON_ERROR_STOP=1 -U beresin -d beresin "$@"
}

git rev-parse HEAD
stack config --quiet
stack build api agent web
stack up -d --no-build --wait --wait-timeout 180
stack ps --all
stack images --format json
agent-browser --version
stack exec -T agent node --input-type=module -e 'import {env} from "./src/lib/env.ts"; console.log(env.ANTHROPIC_MODEL)'
test "$(db -c 'SELECT count(*) FROM workspaces WHERE is_demo')" = 0
stack exec -T api beresin seed "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
test "$(db -c 'SELECT count(*) FROM workspaces WHERE is_demo')" = 1
curl -fsS http://localhost:19022/healthz
curl -fsS http://localhost:18022/readyz >/dev/null
test "$(curl -sS -o /dev/null -w '%{http_code}' http://localhost:18022/api/v1/messages)" = 401
```

The seed timestamp anchors the active fixture Projects around the current Jakarta date. For the steps below, choose a Clear deadline about 24 days after that date and a Maskot deadline 9 days after it. Lima users need to make sure the production role-reconciliation SQL is visible to the Docker VM.

The host publishes Mailpit on loopback. The UI also listens on the API container's network interface, so require the per-run operator login for its inbox and HTTP API. Keep the password in the local shell and out of screenshots and logs.

## Browser commands

Use `snapshot -i` to resolve control references where the labels below depend on application state. Run snapshots on the application pages after the browser has scrubbed the magic link. On Mailpit pages, use assertions that avoid printing message bodies and verification URLs.

```bash
browser() { agent-browser --namespace "$QA_PROJECT" --session "$@"; }
site=http://localhost:13022
mailpit=http://localhost:18022

browser designer open "$site/demo"
browser designer wait --text 'Masuk sebagai Desainer demo'
browser designer find role button click --name 'Masuk sebagai Desainer demo' --exact
browser designer wait --url '**/workspace/inbox'

mail_link() {
  local session=$1 email=$2
  browser "$session" set credentials qa "$QA_MAILPIT_PASSWORD" >/dev/null
  browser "$session" open "$mailpit" >/dev/null
  browser "$session" wait --text "$email" >/dev/null
  browser "$session" find role link click --name "$email"
  browser "$session" wait 'a[href*=token]' >/dev/null
  browser "$session" eval '(() => {
    const link = document.querySelector("a[href*=token]");
    const url = new URL(link.href);
    if (url.origin !== "http://localhost:13022" ||
        !url.pathname.startsWith("/commissions/") || !url.hash.startsWith("#token=")) {
      throw Error("Unexpected Mailpit link");
    }
    location.assign(url.href);
    return true;
  })()'
}
```

### Clear Brief

1. In the `designer` session, open `/designers/demo-studio/services/ilustrasi-avatar/brief`. Use name `QA 22 Clear`, email `issue22-clear@example.test`, budget `650000`, and choose **Pribadi**. Set `preferredDeadline` to seed date + 24 days. Describe one personal half-body flat editorial avatar with a plain background and one 1024 × 1024 PNG. Submit **Kirim brief**.
2. Open `/workspace/inbox`, follow **Tinjau komisi QA 22 Clear — Ilustrasi Avatar Karakter**, and wait for **Analisis selesai** and **Editor Draf Proposal**. Select **Setujui & kirim Proposal**, then **Konfirmasi & kirim Proposal**. Wait for **1 versi terkirim**.
3. Run `mail_link guest-clear issue22-clear@example.test` and wait for **Terima Proposal**. Accept with **Terima & sepakati Proposal**. Verify **Kesepakatan & Progres Proyek** in the Guest session and **Buka detail proyek** in the Designer session after refreshing.
4. Open the Project as Designer. Use `browser designer upload 'input#final-delivery-files' /absolute/path/to/synthetic.png`, then **Kirim penyerahan akhir** and **Ya, kirim penyerahan akhir**. Observe **Dalam peninjauan**. In the Guest session reload, choose **Terima hasil akhir**, and confirm. Verify the Project and Commission both show **Selesai**. Verify an actual download before the reset.

### Clarification, bypass, and Hold release

1. As Designer, open `/workspace/settings`. Set `capacitySoftLimit` to `1` with the warning enabled and select **Simpan pengaturan**. The two seeded active Projects supply overlaps for a window ending on seed date + 9 days.
2. Submit a Brief using `/designers/demo-studio/services/ilustrasi-maskot/brief` for `QA 22 Maskot`, `issue22-maskot@example.test`. Set `preferredDeadline` to seed date + 9 days and leave the optional channel answer blank. Use this description: “Butuh satu ilustrasi maskot karakter kucing untuk pembukaan kedai kopi. Hasil akhir satu PNG transparan 1024×1024. Belum pasti apakah juga akan dipakai di iklan berbayar atau kemasan cetak. Tolong pastikan dulu hak penggunaan yang dibutuhkan.”
3. Open the new Commission in the Designer inbox. Observe **Menunggu klarifikasi** and **Lewati klarifikasi**. Open the Guest email with `mail_link guest-maskot issue22-maskot@example.test`. Answer the questions and select **Kirim jawaban klarifikasi**. For usage rights, specify commercial use limited to organic posts on the shop's official Instagram, with no paid ads or print packaging. Verify **Klarifikasi Telah Dijawab** as Guest and **Analisis selesai** with a Draft as Designer.
4. In the Designer approval dialog, verify the capacity warning and that **Konfirmasi & kirim Proposal** is disabled. Select the checkbox named `confirmOverCapacity` and send. Verify **Slot ditahan sementara** in Designer view. In the Guest session reload, choose **Tolak / Minta perubahan**, select the **Tolak proposal** radio, then **Tolak Proposal**. Verify **Slot dilepas** in the refreshed Designer view.
5. Submit the same ambiguous Brief with a new name and address. Open that Commission as Designer, wait for **Menunggu klarifikasi**, then select **Lewati klarifikasi** and **Ya, lewati klarifikasi**. Verify **Dilewati desainer**. Claude can vary between runs. If a run fails before Clarification, record the failure and use a new Request to retry.

### Scheduled reset and isolation

Create a synthetic non-demo Workspace in the isolated database:

```bash
db <<'SQL'
BEGIN;
INSERT INTO designers (id, email, password_hash)
VALUES ('22000000-0022-4000-8000-000000000001', 'issue22-live-designer@example.test', 'login-disabled-test-fixture');
INSERT INTO workspaces (id, designer_id, designer_slug, working_hours)
SELECT '22000000-0022-4000-8000-000000000002', '22000000-0022-4000-8000-000000000001',
       'qa22-live', working_hours
FROM workspaces WHERE is_demo;
INSERT INTO services (
  id, workspace_id, slug, title, description, base_price, estimated_turnaround_days,
  commercial_usage_fee_type, commercial_usage_fee_amount, policy_source, default_milestone_labels
) VALUES (
  '22000000-0022-4000-8000-000000000003', '22000000-0022-4000-8000-000000000002', 'control',
  'QA 22 Control Art', 'Synthetic reset isolation control', 350000, 4,
  'fixed', 50000, 'workspaceDefault', '["Sketsa","Penyerahan"]'
);
COMMIT;
SQL
```

1. In the `guest-control` session, open `/designers/qa22-live/services/control/brief`. Fill in `QA 22 Live Control`, `issue22-live@example.test`, and a description for one PNG illustration of ceramic art for a personal avatar.
2. Before submitting, attach a synthetic PNG with `browser guest-control upload 'input[type=file]' /absolute/path/to/synthetic.png`. Wait for the file name to appear in the form, then select **Kirim brief** and wait for the receipt.
3. Run `mail_link verified-control issue22-live@example.test`. Verify the control portal opens and the attachment appears under the original Brief. Download it before the reset so the same file can be checked afterward.

Keep its Commission ID and the demo Commission and Project IDs from the browser. Run the following queries before and after the reset. Column order in the second result is demo flag, Commissions, Projects, Agent runs, workflow checkpoints, and Guest sessions.

```bash
db <<'SQL'
SELECT demo_storage_generation FROM workspaces WHERE is_demo;
SELECT w.is_demo, count(DISTINCT c.id), count(DISTINCT p.id), count(DISTINCT r.id),
       count(DISTINCT a.run_id), count(DISTINCT g.id)
FROM workspaces w
LEFT JOIN commissions c ON c.workspace_id = w.id
LEFT JOIN projects p ON p.commission_id = c.id
LEFT JOIN agent_runs r ON r.commission_id = c.id
LEFT JOIN agent_workflow.workflow_checkpoints a ON a.run_id = r.id
LEFT JOIN guest_sessions g ON g.commission_id = c.id
WHERE w.designer_slug IN ('demo-studio', 'qa22-live')
GROUP BY w.is_demo ORDER BY w.is_demo;
SQL
```

Confirm both R2 objects exist before resetting. Use the Cloudflare R2 dashboard search or `HeadObject` with your local S3 tool. Use the exact keys from `file_uploads` for these synthetic files.

```bash
db -c "UPDATE workspaces SET demo_last_reset_at=clock_timestamp()-interval '25 hours' WHERE is_demo AND designer_slug='demo-studio'"
stack restart api
```

The standard API maintenance job runs at startup and once per minute. The restart above exercises the startup check. To exercise the periodic check, leave the API running after the update instead and poll for up to 90 seconds. Verify the old demo Commission IDs, Project ID, Agent runs/checkpoints, and Guest sessions are gone and that the deterministic seed entries are present. Refresh the old demo Guest tab and verify it cannot open the old Commission. Poll `HeadObject` until the demo object returns `404`. If using a signed GET instead, obtain it immediately before the reset and finish inside its two-minute lifetime. Confirm the live Workspace, live Commission and its Guest session still exist and its R2 attachment can still be downloaded. Record the command exit statuses, commit and image IDs, Chromium version and Agent run IDs. Redact email verification fragments and signed download URLs from evidence before posting.

Run `pnpm contracts:check` after any contract change. The CI TypeScript job runs the same contract checks. Stop the test project with `stack down` after collecting the evidence.
