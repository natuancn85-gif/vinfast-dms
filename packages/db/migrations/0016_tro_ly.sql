CREATE TYPE "public"."agent_command_source" AS ENUM('user', 'ai');--> statement-breakpoint
CREATE TYPE "public"."agent_command_status" AS ENUM('pending', 'rejected', 'executed', 'failed');--> statement-breakpoint
CREATE TABLE "agent_commands" (
	"id" uuid PRIMARY KEY NOT NULL,
	"branch_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"params" jsonb NOT NULL,
	"source" "agent_command_source" DEFAULT 'user' NOT NULL,
	"prompt" text,
	"status" "agent_command_status" DEFAULT 'pending' NOT NULL,
	"requested_by" uuid,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"reason" text,
	"result" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_commands" ADD CONSTRAINT "agent_commands_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_commands" ADD CONSTRAINT "agent_commands_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_commands" ADD CONSTRAINT "agent_commands_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_commands_branch_idx" ON "agent_commands" USING btree ("branch_id","created_at");--> statement-breakpoint
UPDATE "roles" SET "permissions" = array_append("permissions", 'agent.use') WHERE "code" IN ('manager', 'accountant') AND NOT ('agent.use' = ANY("permissions"));
