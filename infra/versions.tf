terraform {
  # Anything recent works; mise.toml and the CI workflow pin the exact version (keep them equal).
  required_version = ">= 1.5.0, < 2.0.0"

  required_providers {
    # Pinned exactly: every provider release is adopted at least 10 days after it's published
    # (Dependabot's cooldown proposes upgrades). .terraform.lock.hcl pins the checksums.
    google = {
      source  = "hashicorp/google"
      version = "= 8.12.0"
    }
  }

  # State lives in a private, versioned GCS bucket (it holds no secret values, but it's the deployment's record).
  # Configure with `terraform init -backend-config=backend.hcl` (see backend.hcl.example).
  backend "gcs" {}
}
