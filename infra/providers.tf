# Credentials: `scripts/deploy.sh` passes your gcloud login as GOOGLE_OAUTH_ACCESS_TOKEN.
provider "google" {
  project = var.project_id
  region  = var.region
  # The budget API is called on behalf of this project (needed with user credentials).
  billing_project       = var.project_id
  user_project_override = true
  # No goog-terraform-provisioned label: adopted resources stay exactly as they are.
  add_terraform_attribution_label = false
}

data "google_project" "this" {}
