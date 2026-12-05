variable "project_id" {
  description = "Google Cloud project ID."
  type        = string
}

variable "region" {
  description = "Region for Cloud Run, Cloud Scheduler and the image repository."
  type        = string
  default     = "europe-west1"
}

variable "service" {
  description = "Cloud Run service name; also part of its run.app address. Fixed after the first deploy."
  type        = string
  default     = "invoices"
}

variable "image" {
  description = "Container image to run, by digest. `scripts/deploy.sh` builds it and passes it in."
  type        = string
  validation {
    condition     = var.image == "unused" || strcontains(var.image, "@sha256:")
    error_message = "Pass the image by digest (…@sha256:…), so a deploy runs exactly what was built."
  }
}

variable "app_url" {
  description = "Public address of the app, if neither https://<domain> nor the run.app address (rarely needed)."
  type        = string
  default     = null
  validation {
    condition     = var.app_url == null || can(regex("^https://[^/]+$", var.app_url))
    error_message = "app_url is https://host, with no path or trailing slash."
  }
}

variable "domain" {
  description = "Custom domain to map to the service (e.g. invoices.example.com), or null for none."
  type        = string
  default     = null
}

variable "allowed_email" {
  description = "The one Google account that can sign in and approve."
  type        = string
  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.allowed_email)) && !endswith(var.allowed_email, "@example.com")
    error_message = "allowed_email must be your Google account's email address."
  }
}

variable "supabase_url" {
  description = "Supabase project URL, https://<ref>.supabase.co (needed to deploy, not for setup)."
  type        = string
  default     = null
  validation {
    condition     = var.supabase_url == null || can(regex("^https://[a-z0-9]+\\.supabase\\.co$", var.supabase_url))
    error_message = "supabase_url is your project's https://<ref>.supabase.co (Supabase → Project Settings)."
  }
}

variable "google_client_id" {
  description = "OAuth client ID (Web application) for Gmail, Drive and sign-in (needed to deploy, not for setup)."
  type        = string
  default     = null
  validation {
    condition     = var.google_client_id == null || can(regex("^[0-9]+-[a-z0-9]+\\.apps\\.googleusercontent\\.com$", var.google_client_id))
    error_message = "google_client_id looks like <number>-<id>.apps.googleusercontent.com (docs/self-hosting.md step 3)."
  }
}

variable "drive_root" {
  description = "Name of the app's own Drive folder, used until you choose one in Settings."
  type        = string
  default     = "Invoices"
}

variable "picker_key_name" {
  description = "Resource name of the Google Picker browser API key, or null to skip the Picker."
  type        = string
  default     = "invoices-picker"
}

variable "grant_build_role" {
  description = "Give the Compute Engine default service account roles/run.builder, which builds images from source (new projects lack it)."
  type        = bool
  default     = true
}

variable "budget" {
  description = "Monthly budget alert (50% and 100% of the amount), or null for none. Needs Billing Account Costs Manager."
  type = object({
    billing_account = string
    amount          = number
    currency        = string
  })
  default = null
  validation {
    condition     = var.budget == null || try(floor(var.budget.amount) == var.budget.amount && var.budget.amount > 0, false)
    error_message = "budget.amount is a whole, positive number."
  }
}
