CREATE FUNCTION reject_activity_log_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'activity_logs rows are immutable';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER activity_logs_immutable
BEFORE UPDATE OR DELETE ON activity_logs
FOR EACH ROW EXECUTE FUNCTION reject_activity_log_change();
