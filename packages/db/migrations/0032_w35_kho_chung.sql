ALTER TABLE "items" ADD COLUMN "home_warehouse" text;--> statement-breakpoint
CREATE UNIQUE INDEX "warehouses_branch_name_uq" ON "warehouses" USING btree ("branch_id","name");