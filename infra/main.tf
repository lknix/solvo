locals {
  apis = toset([
    "run.googleapis.com",
    "cloudbuild.googleapis.com",
    "artifactregistry.googleapis.com",
    "secretmanager.googleapis.com",
    "cloudscheduler.googleapis.com",
    "gmail.googleapis.com",
    "drive.googleapis.com",
    "picker.googleapis.com",
    "apikeys.googleapis.com",
    "billingbudgets.googleapis.com",
    "cloudresourcemanager.googleapis.com", # Terraform itself reads the project through it
    "iam.googleapis.com",
  ])

  # Values come from Secret Manager; `scripts/deploy.sh secrets` adds them. Terraform never sees them.
  secrets = toset(["DATABASE_URL", "SUPABASE_JWT_SECRET", "GOOGLE_CLIENT_SECRET", "TOKEN_ENC_KEY"])

  # Cloud Run's deterministic address: known before the first deploy.
  run_app_url = "https://${var.service}-${data.google_project.this.number}.${var.region}.run.app"
  app_url     = coalesce(var.app_url, var.domain == null ? null : "https://${var.domain}", local.run_app_url)

  # Fixed names, the ones the gcloud-only deploy script used, so older deployments adopt them as they are.
  # (Renaming any of these would replace the resource.)
  run_account_id       = "invoices-run"
  scheduler_account_id = "invoices-scheduler"
  cron_job             = "invoices-cron"
  repository           = "cloud-run-source-deploy" # the repository `gcloud run deploy --source` creates
  budget_name          = "Invoices app"

  env = {
    SUPABASE_URL        = var.supabase_url
    ALLOWED_EMAIL       = var.allowed_email
    APP_URL             = local.app_url
    API_URL             = local.app_url
    GOOGLE_MODE         = "real"
    GOOGLE_CLIENT_ID    = var.google_client_id
    AUTH_REQUIRE_GOOGLE = "true"
    DRIVE_ROOT          = var.drive_root
    # A browser key: it's in every page the app serves, so it isn't a secret (restrictions below guard it).
    GOOGLE_PICKER_API_KEY = var.picker_key_name == null ? "" : nonsensitive(google_apikeys_key.picker[0].key_string)
    GOOGLE_PROJECT_NUMBER = var.picker_key_name == null ? "" : data.google_project.this.number
    # The scheduler proves itself with a Google-signed token for this account and audience (no shared secret).
    CRON_INVOKER  = google_service_account.scheduler.email
    CRON_AUDIENCE = local.run_app_url
  }
}

resource "google_project_service" "api" {
  for_each           = local.apis
  service            = each.value
  disable_on_destroy = false
}

# ---------- Runtime identity and secrets ----------

resource "google_service_account" "run" {
  account_id   = local.run_account_id
  display_name = "Invoices (Cloud Run)"
  depends_on   = [google_project_service.api]
}

resource "google_secret_manager_secret" "app" {
  for_each  = local.secrets
  secret_id = each.value
  replication {
    auto {}
  }
  lifecycle {
    # TOKEN_ENC_KEY exists only here; losing it means reconnecting Google. Remove this to really delete.
    prevent_destroy = true
  }
  depends_on = [google_project_service.api]
}

resource "google_secret_manager_secret_iam_member" "run_reads" {
  for_each  = local.secrets
  secret_id = google_secret_manager_secret.app[each.value].id
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.run.member
}

# ---------- Building ----------

# Where the images built from source are kept (the repository `gcloud run deploy --source` uses).
resource "google_artifact_registry_repository" "images" {
  repository_id = local.repository
  location      = var.region
  format        = "DOCKER"
  description   = "Cloud Run Source Deployments"

  # Every deploy adds an image; keep the last 10 (for rollbacks), delete the rest after 30 days.
  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"
    most_recent_versions {
      keep_count = 10
    }
  }
  cleanup_policies {
    id     = "delete-old"
    action = "DELETE"
    condition {
      tag_state  = "ANY"
      older_than = "2592000s"
    }
  }

  depends_on = [google_project_service.api]
}

# Cloud Build runs as the Compute Engine default service account.
resource "google_project_iam_member" "build" {
  count   = var.grant_build_role ? 1 : 0
  project = var.project_id
  role    = "roles/run.builder"
  member  = "serviceAccount:${data.google_project.this.number}-compute@developer.gserviceaccount.com"
  # The account appears once the Compute Engine API is on (Cloud Build and Cloud Run turn it on).
  depends_on = [google_project_service.api]
}

# ---------- The app ----------

resource "google_cloud_run_v2_service" "app" {
  name                = var.service
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = true

  template {
    service_account = google_service_account.run.email
    # Cloud Run's defaults, written out so adopting a gcloud deployment shows no changes.
    timeout                          = "300s"
    max_instance_request_concurrency = 80

    # One instance at most: the app migrates on start and approvals rely on one process at a time.
    scaling {
      min_instance_count = 0
      max_instance_count = 1
    }

    containers {
      image = var.image

      ports {
        name           = "http1"
        container_port = 8080
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "1Gi"
        }
        cpu_idle          = true
        startup_cpu_boost = true
      }

      dynamic "env" {
        for_each = local.env
        content {
          name  = env.key
          value = env.value
        }
      }

      dynamic "env" {
        for_each = local.secrets
        content {
          name = env.value
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.app[env.value].secret_id
              version = "latest"
            }
          }
        }
      }

      startup_probe {
        tcp_socket {
          port = 8080
        }
        timeout_seconds   = 240
        period_seconds    = 240
        failure_threshold = 1
      }
    }
  }

  lifecycle {
    precondition {
      condition     = var.supabase_url != null && var.google_client_id != null
      error_message = "Set supabase_url and google_client_id in infra/terraform.tfvars before deploying (docs/self-hosting.md)."
    }
    # Set by gcloud's source deploys (older revisions); Terraform deploys don't use them.
    ignore_changes = [client, client_version, build_config]
  }

  depends_on = [google_secret_manager_secret_iam_member.run_reads]
}

# The app does its own sign-in; Cloud Run lets everyone reach it.
resource "google_cloud_run_v2_service_iam_member" "public" {
  name     = google_cloud_run_v2_service.app.name
  location = var.region
  role     = "roles/run.invoker"
  member   = "allUsers"
}

resource "google_cloud_run_domain_mapping" "app" {
  count    = var.domain == null ? 0 : 1
  name     = var.domain
  location = var.region
  metadata {
    namespace = var.project_id
  }
  spec {
    route_name       = google_cloud_run_v2_service.app.name
    certificate_mode = "AUTOMATIC"
  }

  lifecycle {
    # Mappings made with gcloud don't record these; any change would recreate the mapping (and its certificate).
    ignore_changes = [spec[0].certificate_mode, spec[0].force_override]
  }
}

# ---------- The hourly scheduler ----------

# The identity the scheduler calls the app as. It needs no roles: the app checks the token itself.
resource "google_service_account" "scheduler" {
  account_id   = local.scheduler_account_id
  display_name = "Invoices (hourly scheduler)"
  depends_on   = [google_project_service.api]
}

resource "google_cloud_scheduler_job" "cron" {
  name     = local.cron_job
  region   = var.region
  schedule = "0 * * * *"
  # Hourly, so the zone doesn't matter; the app decides what's due in Ljubljana time.
  time_zone        = "Europe/Ljubljana"
  attempt_deadline = "300s"

  retry_config {
    min_backoff_duration = "5s"
    max_backoff_duration = "3600s"
    max_doublings        = 5
    max_retry_duration   = "0s"
  }

  http_target {
    uri         = "${google_cloud_run_v2_service.app.uri}/api/cron/run"
    http_method = "POST"
    oidc_token {
      service_account_email = google_service_account.scheduler.email
      audience              = local.run_app_url
    }
  }

  depends_on = [google_project_service.api]
}

# ---------- Google Picker (choosing a Drive folder in Settings) ----------

# A browser key: it ships to the browser, so it is restricted to the Picker and Drive APIs and the app's pages.
resource "google_apikeys_key" "picker" {
  count        = var.picker_key_name == null ? 0 : 1
  name         = var.picker_key_name
  display_name = "Invoices Google Picker (browser)"

  restrictions {
    api_targets {
      service = "picker.googleapis.com"
    }
    api_targets {
      service = "drive.googleapis.com"
    }
    browser_key_restrictions {
      # docs.google.com: the Picker can open as a popup there (e.g. with Brave Shields on).
      allowed_referrers = distinct(["${local.app_url}/*", "${local.run_app_url}/*", "https://docs.google.com/*"])
    }
  }

  depends_on = [google_project_service.api]
}

# ---------- Cost guard ----------

resource "google_billing_budget" "monthly" {
  count           = var.budget == null ? 0 : 1
  billing_account = var.budget.billing_account
  display_name    = local.budget_name

  budget_filter {
    projects               = ["projects/${data.google_project.this.number}"]
    calendar_period        = "MONTH"
    credit_types_treatment = "INCLUDE_ALL_CREDITS"
  }

  amount {
    specified_amount {
      currency_code = var.budget.currency
      units         = tostring(var.budget.amount)
    }
  }

  threshold_rules {
    threshold_percent = 0.5
  }
  threshold_rules {
    threshold_percent = 1.0
  }

  depends_on = [google_project_service.api]
}
