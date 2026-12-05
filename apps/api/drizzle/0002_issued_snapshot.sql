ALTER TABLE "invoices" ADD COLUMN "mail_attempted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "doc_snapshot" jsonb;