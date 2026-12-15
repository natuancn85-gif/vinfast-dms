CREATE TABLE "item_units" (
	"item_id" uuid NOT NULL,
	"unit" text NOT NULL,
	"factor" numeric(18, 3) NOT NULL,
	"barcode" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_units_item_id_unit_pk" PRIMARY KEY("item_id","unit"),
	CONSTRAINT "item_units_factor_ck" CHECK ("item_units"."factor" > 1)
);
--> statement-breakpoint
ALTER TABLE "price_books" ADD COLUMN "customer_groups" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "retail_sale_lines" ADD COLUMN "unit" text;--> statement-breakpoint
ALTER TABLE "retail_sale_lines" ADD COLUMN "unit_qty" numeric(18, 3);--> statement-breakpoint
ALTER TABLE "item_units" ADD CONSTRAINT "item_units_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "item_units_barcode_uq" ON "item_units" USING btree ("barcode");