CREATE TABLE "project_reads" (
	"user_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"seen_id" bigint NOT NULL,
	CONSTRAINT "project_reads_user_id_project_id_pk" PRIMARY KEY("user_id","project_id")
);
--> statement-breakpoint
ALTER TABLE "project_reads" ADD CONSTRAINT "project_reads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_reads" ADD CONSTRAINT "project_reads_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;