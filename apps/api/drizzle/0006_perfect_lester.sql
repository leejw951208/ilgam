ALTER TABLE "project_reads" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "project_reads" CASCADE;--> statement-breakpoint
DROP INDEX "tasks_project_id_status_id_index";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "seen_activity_id" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "activity_logs_feed" ON "activity_logs" USING btree ("id") WHERE "activity_logs"."task_id" is null or "activity_logs"."action" in ('task.deleted', 'task.restored', 'task.purged');--> statement-breakpoint
CREATE INDEX "tasks_project_id_status_id_board_order_index" ON "tasks" USING btree ("project_id","status_id","board_order");--> statement-breakpoint
ALTER TABLE "project_statuses" ADD CONSTRAINT "project_statuses_project_id_name_unique" UNIQUE("project_id","name");--> statement-breakpoint
ALTER TABLE "project_types" ADD CONSTRAINT "project_types_project_id_name_unique" UNIQUE("project_id","name");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_deleted_pair" CHECK (("tasks"."deleted_at" is null) = ("tasks"."deleted_by" is null));