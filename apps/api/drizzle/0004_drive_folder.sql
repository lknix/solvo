ALTER TABLE "business_profile" ADD COLUMN "drive_folder_id" text;--> statement-breakpoint
ALTER TABLE "business_profile" ADD COLUMN "drive_folder_name" text;--> statement-breakpoint
ALTER TABLE "business_profile" ADD COLUMN "drive_year_folders" jsonb DEFAULT '{}'::jsonb NOT NULL;