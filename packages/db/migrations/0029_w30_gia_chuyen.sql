ALTER TYPE "public"."transfer_status" ADD VALUE 'draft';--> statement-breakpoint
CREATE TABLE "price_book_items" (
	"book_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"price" numeric(18, 0) NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_book_items_book_id_item_id_pk" PRIMARY KEY("book_id","item_id"),
	CONSTRAINT "price_book_items_price_ck" CHECK ("price_book_items"."price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "price_books" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"branch_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "transfer_code_seq";--> statement-breakpoint
ALTER TABLE "transfers" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "transfers" ADD COLUMN "draft_lines" jsonb;--> statement-breakpoint
ALTER TABLE "transfers" ADD COLUMN "shipped_at" timestamp with time zone;--> statement-breakpoint
WITH o AS (SELECT "id", row_number() OVER (ORDER BY "created_at", "id") AS n FROM "transfers") UPDATE "transfers" t SET "code" = 'TRF' || lpad(o.n::text, 6, '0'), "shipped_at" = t."created_at" FROM o WHERE o."id" = t."id";--> statement-breakpoint
SELECT setval('transfer_code_seq', greatest((SELECT count(*) FROM "transfers"), 1), (SELECT count(*) FROM "transfers") > 0);--> statement-breakpoint
ALTER TABLE "transfers" ALTER COLUMN "code" SET DEFAULT 'TRF' || lpad(nextval('transfer_code_seq')::text, 6, '0');--> statement-breakpoint
CREATE UNIQUE INDEX "transfers_code_uq" ON "transfers" ("code") WHERE "code" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "price_book_items" ADD CONSTRAINT "price_book_items_book_id_price_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."price_books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_book_items" ADD CONSTRAINT "price_book_items_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_book_items" ADD CONSTRAINT "price_book_items_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_books" ADD CONSTRAINT "price_books_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_books" ADD CONSTRAINT "price_books_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "price_books_name_uq" ON "price_books" USING btree ("company_id","name");