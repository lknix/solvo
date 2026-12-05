output "run_app_url" {
  description = "The service's run.app address (use it as app_url when there's no custom domain)."
  value       = local.run_app_url
}

output "app_url" {
  value = local.app_url
}

output "service_uri" {
  value = google_cloud_run_v2_service.app.uri
}

output "domain_dns_records" {
  description = "DNS records to create for the custom domain."
  value       = var.domain == null ? [] : try(google_cloud_run_domain_mapping.app[0].status[0].resource_records, [])
}
