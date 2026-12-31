-- 기존 프로젝트는 만든 순서대로 P1, P2…를 임시 키로 받는다. 관리자가 프로젝트 설정에서 바꾼다.
UPDATE "projects" SET "key" = 'P' || "keyed"."n"
FROM (SELECT "id", row_number() OVER (ORDER BY "created_at", "id") AS "n" FROM "projects") AS "keyed"
WHERE "projects"."id" = "keyed"."id";
--> statement-breakpoint
-- 기존 업무는 프로젝트 안에서 등록한 순서대로 번호를 받는다. 휴지통의 업무도 번호를 받는다.
UPDATE "tasks" SET "number" = "numbered"."n"
FROM (SELECT "id", row_number() OVER (PARTITION BY "project_id" ORDER BY "created_at", "id") AS "n" FROM "tasks") AS "numbered"
WHERE "tasks"."id" = "numbered"."id";
--> statement-breakpoint
UPDATE "projects" SET "next_task_number" = coalesce((SELECT max("number") FROM "tasks" WHERE "tasks"."project_id" = "projects"."id"), 0) + 1;
