ALTER TABLE "customers" ADD COLUMN "area" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
UPDATE "customers" SET "area" = nullif(concat_ws(', ', "ward", "province"), '') WHERE "area" IS NULL;