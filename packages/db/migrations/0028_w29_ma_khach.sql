CREATE SEQUENCE IF NOT EXISTS "customer_code_seq";--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "code" text;--> statement-breakpoint
WITH o AS (SELECT "id", row_number() OVER (ORDER BY "created_at", "id") AS n FROM "customers") UPDATE "customers" c SET "code" = 'KH' || lpad(o.n::text, 6, '0') FROM o WHERE o."id" = c."id";--> statement-breakpoint
SELECT setval('customer_code_seq', greatest((SELECT count(*) FROM "customers"), 1), (SELECT count(*) FROM "customers") > 0);--> statement-breakpoint
ALTER TABLE "customers" ALTER COLUMN "code" SET DEFAULT 'KH' || lpad(nextval('customer_code_seq')::text, 6, '0');--> statement-breakpoint
CREATE UNIQUE INDEX "customers_company_code_uq" ON "customers" USING btree ("company_id","code") WHERE "customers"."code" is not null;
