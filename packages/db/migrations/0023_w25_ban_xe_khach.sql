ALTER TABLE "customers" ADD COLUMN "sub_phone" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "customer_type" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "company_name" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "province" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "ward" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD COLUMN "vf_policy_id" uuid;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD COLUMN "vf_discount" numeric(18, 0) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD CONSTRAINT "vehicle_sales_vf_policy_id_claim_policies_id_fk" FOREIGN KEY ("vf_policy_id") REFERENCES "public"."claim_policies"("id") ON DELETE no action ON UPDATE no action;