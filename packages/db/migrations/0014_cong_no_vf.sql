CREATE TYPE "public"."vf_recon_group" AS ENUM('vehicle', 'parts', 'other');--> statement-breakpoint
CREATE TYPE "public"."vf_recon_result" AS ENUM('match', 'diff', 'vf_only', 'pm_only');--> statement-breakpoint
CREATE TYPE "public"."vf_recon_status" AS ENUM('open', 'answered', 'superseded');--> statement-breakpoint
CREATE TABLE "vf_recon_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recon_id" uuid NOT NULL,
	"row_no" integer NOT NULL,
	"ref" text NOT NULL,
	"vf_date" text,
	"description" text,
	"vf_net" numeric(18, 0),
	"pm_net" numeric(18, 0),
	"result" "vf_recon_result" NOT NULL,
	"reason" text
);
--> statement-breakpoint
CREATE TABLE "vf_recons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"period" text NOT NULL,
	"group" "vf_recon_group" NOT NULL,
	"status" "vf_recon_status" DEFAULT 'open' NOT NULL,
	"agree_all" boolean NOT NULL,
	"vf_total" numeric(18, 0) NOT NULL,
	"pm_total" numeric(18, 0) NOT NULL,
	"answer" text NOT NULL,
	"answered_at" timestamp with time zone,
	"answered_by" uuid,
	"answered_agree" boolean,
	"pasted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wty_bookings" (
	"dms_wc_no" text PRIMARY KEY NOT NULL,
	"branch_id" uuid NOT NULL,
	"ro_id" uuid,
	"approved" numeric(18, 0) NOT NULL,
	"cost" numeric(18, 0) NOT NULL,
	"doc_id" uuid NOT NULL,
	"booked_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "vf_recon_lines" ADD CONSTRAINT "vf_recon_lines_recon_id_vf_recons_id_fk" FOREIGN KEY ("recon_id") REFERENCES "public"."vf_recons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vf_recons" ADD CONSTRAINT "vf_recons_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vf_recons" ADD CONSTRAINT "vf_recons_answered_by_users_id_fk" FOREIGN KEY ("answered_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vf_recons" ADD CONSTRAINT "vf_recons_pasted_by_users_id_fk" FOREIGN KEY ("pasted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wty_bookings" ADD CONSTRAINT "wty_bookings_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wty_bookings" ADD CONSTRAINT "wty_bookings_ro_id_repair_orders_id_fk" FOREIGN KEY ("ro_id") REFERENCES "public"."repair_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wty_bookings" ADD CONSTRAINT "wty_bookings_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wty_bookings" ADD CONSTRAINT "wty_bookings_booked_by_users_id_fk" FOREIGN KEY ("booked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vf_recon_lines_recon_idx" ON "vf_recon_lines" USING btree ("recon_id");--> statement-breakpoint
CREATE INDEX "vf_recons_period_idx" ON "vf_recons" USING btree ("branch_id","period","group");--> statement-breakpoint
-- T13: quyền sổ công nợ VinFast cho vai trò có sẵn.
UPDATE "roles" SET "permissions" = array_append("permissions", 'vf.ledger.manage') WHERE "code" IN ('manager', 'accountant') AND NOT ('vf.ledger.manage' = ANY("permissions"));
