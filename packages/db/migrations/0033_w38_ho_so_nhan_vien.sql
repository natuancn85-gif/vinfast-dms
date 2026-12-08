CREATE SEQUENCE IF NOT EXISTS "staff_code_seq";--> statement-breakpoint
CREATE TABLE "staff_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"code" text DEFAULT 'NV' || lpad(nextval('staff_code_seq')::text, 6, '0') NOT NULL,
	"phone" text,
	"email" text,
	"birth_date" date,
	"gender" text,
	"address" text,
	"title" text,
	"start_date" date,
	"note" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "staff_profiles_code_uq" ON "staff_profiles" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_profiles_phone_uq" ON "staff_profiles" USING btree ("phone") WHERE "staff_profiles"."phone" is not null;
--> statement-breakpoint
INSERT INTO "staff_profiles" ("user_id") SELECT id FROM "users" ORDER BY created_at ON CONFLICT DO NOTHING;
