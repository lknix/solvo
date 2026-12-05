#!/usr/bin/env bash
# Deploys the app with Terraform (infra/): Cloud Run, the hourly scheduler, secrets, IAM, domain, budget.
# Settings are in infra/terraform.tfvars and infra/backend.hcl (copy the .example files).
#
#   scripts/deploy.sh setup     one-time: state bucket, APIs, service account, empty secrets
#   scripts/deploy.sh secrets   add secret values from the environment (see docs/self-hosting.md)
#   scripts/deploy.sh plan      show what a deploy of the running image would change
#   scripts/deploy.sh deploy    build the image from this checkout, show the plan, apply it
#   scripts/deploy.sh adopt     bring a deployment made with gcloud under Terraform (infra/adopt.sh)
set -euo pipefail
cd "$(dirname "$0")/.."

SECRETS=(DATABASE_URL SUPABASE_JWT_SECRET GOOGLE_CLIENT_SECRET TOKEN_ENC_KEY)
cmd=${1:-}
[[ $cmd =~ ^(setup|secrets|plan|deploy|adopt)$ ]] || { echo "usage: scripts/deploy.sh setup|secrets|plan|deploy|adopt" >&2; exit 2; }
[[ -f infra/terraform.tfvars && -f infra/backend.hcl ]] ||
  { echo "Copy infra/terraform.tfvars.example and infra/backend.hcl.example first (docs/self-hosting.md)" >&2; exit 1; }

# Terraform uses your gcloud login. The token lasts an hour, so it's fetched again before each apply.
token() { GOOGLE_OAUTH_ACCESS_TOKEN=$(gcloud auth print-access-token); export GOOGLE_OAUTH_ACCESS_TOKEN; }
token
tf() { terraform -chdir=infra "$@"; }
init() { tf init -input=false -backend-config=backend.hcl >/dev/null; }
# A setting as Terraform sees it (defaults included).
tfval() { echo "$1" | tf console -var image=unused | tr -d '"'; }

BUCKET=$(sed -nE 's/^bucket *= *"([^"]*)".*/\1/p' infra/backend.hcl)
if [[ $cmd == setup ]]; then
  # Before the state bucket exists Terraform can't read its settings, so take these two from the file.
  PROJECT=$(sed -nE 's/^project_id *= *"([^"]*)".*/\1/p' infra/terraform.tfvars)
  REGION=$(sed -nE 's/^region *= *"([^"]*)".*/\1/p' infra/terraform.tfvars)
  REGION=${REGION:-europe-west1}
else
  init
  PROJECT=$(tfval var.project_id)
  REGION=$(tfval var.region)
  SERVICE=$(tfval var.service)
fi
g() { gcloud --project "$PROJECT" "$@"; }

# Installs from before the scheduler used OIDC have CRON_SECRET in their state; the secret is no longer
# managed (and is protected from destroy), so forget it. Nothing is deleted in Google Cloud: delete the
# secret yourself once the scheduler works (docs/self-hosting.md).
forget_cron_secret() {
  local r
  for r in 'google_secret_manager_secret_iam_member.run_reads["CRON_SECRET"]' 'google_secret_manager_secret.app["CRON_SECRET"]'; do
    if tf state list 2>/dev/null | grep -qxF "$r"; then tf state rm "$r" >/dev/null && echo "• no longer managed: $r"; fi
  done
}

# The image the service runs now (for a plan that changes nothing else).
running_image() { g run services describe "$SERVICE" --region "$REGION" --format 'value(spec.template.spec.containers[0].image)' 2>/dev/null || true; }

setup() {
  # Terraform keeps its state in this bucket: private and versioned.
  [[ -n $BUCKET ]] || { echo "Set bucket in infra/backend.hcl" >&2; exit 1; }
  if ! g storage buckets list --filter "name=$BUCKET" --format 'value(name)' | grep -qx "$BUCKET"; then
    g storage buckets create "gs://$BUCKET" --location "$REGION" --uniform-bucket-level-access --public-access-prevention
  fi
  g storage buckets update "gs://$BUCKET" --versioning >/dev/null
  # Only a bucket in this project, private and versioned, gets the state (a lookalike elsewhere must not).
  [[ $(g storage buckets list --filter "name=$BUCKET" \
    --format 'value(public_access_prevention,uniform_bucket_level_access,versioning_enabled)') == $'enforced\tTrue\tTrue' ]] ||
    { echo "gs://$BUCKET isn't a private, versioned bucket in $PROJECT; choose another name in infra/backend.hcl" >&2; exit 1; }
  # Terraform reads the project through these, so they come before it.
  g services enable cloudresourcemanager.googleapis.com serviceusage.googleapis.com
  init
  SERVICE=$(tfval var.service)
  # Everything the first deploy needs before secrets exist; the service and the scheduler come with `deploy`.
  tf apply -input=false -var image=unused \
    -target=google_project_service.api -target=google_service_account.run \
    -target=google_secret_manager_secret_iam_member.run_reads \
    -target=google_artifact_registry_repository.images -target=google_project_iam_member.build
  echo "Set up. The app's address without a custom domain:" \
    "https://${SERVICE}-$(g projects describe "$PROJECT" --format 'value(projectNumber)').${REGION}.run.app"
}

secrets() {
  local added=0
  for name in "${SECRETS[@]}"; do
    [[ -n "${!name:-}" ]] || continue # only the ones set in the environment
    printf %s "${!name}" | g secrets versions add "$name" --data-file=- >/dev/null
    echo "• $name: new version"
    added=1
  done
  ((added)) || echo "No secrets set in the environment; see docs/self-hosting.md step 4." >&2
}

plan() {
  local image
  forget_cron_secret
  image=$(running_image)
  [[ -n $image ]] || { echo "Nothing deployed yet: run scripts/deploy.sh deploy." >&2; exit 1; }
  tf plan -input=false -var "image=$image"
}

deploy() {
  local repo tag digest
  repo="${REGION}-docker.pkg.dev/${PROJECT}/$(tfval local.repository)/${SERVICE}"
  tag="$repo:$(git rev-parse --short HEAD)"
  [[ -z $(git status --porcelain) ]] || tag+="-dirty-$(date +%s)"
  g builds submit --region "$REGION" --tag "$tag" .
  digest=$(g artifacts docker images describe "$tag" --format 'value(image_summary.digest)')
  [[ $digest == sha256:* ]] || { echo "Couldn't find the digest of $tag" >&2; exit 1; }
  token
  forget_cron_secret
  # Shows the plan and asks before changing anything.
  tf apply -input=false -var "image=$repo@$digest"
  echo "Deployed: $(tf output -raw app_url)"
}

adopt() { infra/adopt.sh; }

"$cmd"
