#!/usr/bin/env bash
# Brings an existing deployment (one made with gcloud, e.g. the old scripts/deploy.sh) under Terraform by
# importing its resources into the state. Changes nothing in Google Cloud. Safe to re-run: resources
# already in the state are skipped, and ones that don't exist yet are left for `deploy` to create.
# Afterwards `scripts/deploy.sh plan` should show no changes, or only ones you've reviewed.
#
#   scripts/deploy.sh adopt     (runs terraform init first)
set -euo pipefail
cd "$(dirname "$0")"
if [[ -z ${GOOGLE_OAUTH_ACCESS_TOKEN:-} ]]; then
  GOOGLE_OAUTH_ACCESS_TOKEN=$(gcloud auth print-access-token)
  export GOOGLE_OAUTH_ACCESS_TOKEN
fi

tfvar() { echo "$1" | terraform console -var image=unused | tr -d '"'; }
P=$(tfvar var.project_id)
R=$(tfvar var.region)
S=$(tfvar var.service)
SA="$(tfvar local.run_account_id)@${P}.iam.gserviceaccount.com"
REPO=$(tfvar local.repository)
# the image the service runs now, so importing doesn't propose a new one
IMAGE=$(gcloud run services describe "$S" --project "$P" --region "$R" --format 'value(spec.template.spec.containers[0].image)' 2>/dev/null || true)
[[ -n $IMAGE ]] || { echo "No Cloud Run service \"$S\" in $P/$R: nothing to adopt; use scripts/deploy.sh setup." >&2; exit 1; }

import() {
  local out
  if terraform state show -no-color "$1" >/dev/null 2>&1; then
    echo "  have    $1"
  elif out=$(terraform import -input=false -no-color -lock-timeout=60s -var "image=$IMAGE" "$1" "$2" 2>&1); then
    echo "• adopted $1"
  elif grep -qiE 'non-existent remote object|not found|notFound|404' <<<"$out"; then
    echo "  missing $1 (deploy will create it)"
  else
    echo "$out" >&2
    exit 1
  fi
}

# Only enabled APIs can be adopted; deploy enables the rest.
ENABLED=$(gcloud services list --enabled --project "$P" --format 'value(config.name)')
APIS=$(tfvar 'join(" ", local.apis)')
SECRETS=$(tfvar 'join(" ", local.secrets)')
DOMAIN=$(tfvar 'var.domain == null ? "" : var.domain')
KEY=$(tfvar 'var.picker_key_name == null ? "" : var.picker_key_name')
BILLING=$(tfvar 'var.budget == null ? "" : var.budget.billing_account')
BUILD=$(tfvar var.grant_build_role)
CRON=$(tfvar local.cron_job)

for api in $APIS; do
  if grep -qx "$api" <<<"$ENABLED"; then
    import "google_project_service.api[\"$api\"]" "$P/$api"
  else
    echo "  missing google_project_service.api[\"$api\"] (deploy will enable it)"
  fi
done
import google_service_account.run "projects/$P/serviceAccounts/$SA"
import google_service_account.scheduler "projects/$P/serviceAccounts/$(tfvar local.scheduler_account_id)@${P}.iam.gserviceaccount.com"
for s in $SECRETS; do
  import "google_secret_manager_secret.app[\"$s\"]" "projects/$P/secrets/$s"
  import "google_secret_manager_secret_iam_member.run_reads[\"$s\"]" \
    "projects/$P/secrets/$s roles/secretmanager.secretAccessor serviceAccount:$SA"
done
import google_artifact_registry_repository.images "projects/$P/locations/$R/repositories/$REPO"
import google_cloud_run_v2_service.app "projects/$P/locations/$R/services/$S"
import google_cloud_run_v2_service_iam_member.public "projects/$P/locations/$R/services/$S roles/run.invoker allUsers"
import google_cloud_scheduler_job.cron "projects/$P/locations/$R/jobs/$CRON"

if [[ $BUILD == true ]]; then
  N=$(gcloud projects describe "$P" --format 'value(projectNumber)')
  M="serviceAccount:${N}-compute@developer.gserviceaccount.com"
  if gcloud projects get-iam-policy "$P" --flatten bindings --filter "bindings.role=roles/run.builder AND bindings.members=$M" \
    --format 'value(bindings.role)' | grep -q .; then
    import 'google_project_iam_member.build[0]' "$P roles/run.builder $M"
  else
    echo "  missing google_project_iam_member.build[0] (deploy will grant it)"
  fi
fi

if [[ -n $DOMAIN ]]; then
  import 'google_cloud_run_domain_mapping.app[0]' "locations/$R/namespaces/$P/domainmappings/$DOMAIN"
fi

if [[ -n $KEY ]]; then
  if gcloud services api-keys describe "$KEY" --project "$P" >/dev/null 2>&1; then
    import 'google_apikeys_key.picker[0]' "projects/$P/locations/global/keys/$KEY"
  else
    # A key made in the console has a generated ID; point picker_key_name at it instead of making a second key.
    FOUND=$(gcloud services api-keys list --project "$P" --format 'value(uid,displayName)' |
      awk -F '\t' 'tolower($2) ~ /picker/ { print $1 }')
    if [[ -n $FOUND ]]; then
      echo "Existing Picker key(s): $FOUND. Set picker_key_name = \"<id>\" in infra/terraform.tfvars and re-run." >&2
      exit 1
    fi
    echo "  missing google_apikeys_key.picker[0] (deploy will create it)"
  fi
fi

if [[ -n $BILLING ]]; then
  BUDGET_NAME=$(tfvar local.budget_name)
  BUDGET=$(gcloud billing budgets list --billing-account "$BILLING" --filter "displayName=\"$BUDGET_NAME\"" --format 'value(name)' | head -1)
  if [[ -n $BUDGET ]]; then
    import 'google_billing_budget.monthly[0]' "$BUDGET"
  else
    echo "  missing google_billing_budget.monthly[0] (deploy will create \"$BUDGET_NAME\")"
  fi
fi

echo "Done. Now review: scripts/deploy.sh plan"
