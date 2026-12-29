ALTER TABLE "tasks" ADD COLUMN "board_order" double precision DEFAULT (-extract(epoch from clock_timestamp()) * 1000) NOT NULL;
--> statement-breakpoint
UPDATE "tasks" SET "board_order" = "placed"."n" * 1000
FROM (
  SELECT "id", row_number() OVER (PARTITION BY "project_id", "status_id" ORDER BY "due_date" ASC NULLS LAST, "created_at" DESC, "id" DESC) AS "n"
  FROM "tasks"
) AS "placed"
WHERE "tasks"."id" = "placed"."id";
