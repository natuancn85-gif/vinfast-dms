ALTER TABLE "items" ADD COLUMN "color" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "is_gift" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD COLUMN "extras" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD COLUMN "extras_total" numeric(18, 0) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD COLUMN "attachments" jsonb DEFAULT '[]'::jsonb NOT NULL;