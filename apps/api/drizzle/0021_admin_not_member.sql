-- 관리자는 사이트를 관리하는 계정이라 프로젝트 멤버가 되지 않는다. 프로젝트를 만들 때 자동으로 들어가 있던 것을 뺀다.
-- 관리자 권한은 멤버인지와 상관없으므로 모든 프로젝트를 전처럼 보고 관리한다.
DELETE FROM "project_members" USING "users"
WHERE "project_members"."user_id" = "users"."id" AND "users"."is_admin";
