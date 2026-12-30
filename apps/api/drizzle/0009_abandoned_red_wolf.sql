CREATE TABLE "project_slack" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"webhook_url" text NOT NULL,
	"due_sent_on" date,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_slack" ADD CONSTRAINT "project_slack_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;