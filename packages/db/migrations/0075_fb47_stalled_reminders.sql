-- ── FB-47 (hand-written): reminders for stalled items ─────────────────────────────────────────────────
-- Dec 8 feedback, N1208-07 (KAMs, sales leaders, the engineering lead and the scheduler; Bailey Schmitt
-- agreed; the cadence is hers and Ben Whann's to set). No schema change: five settings only.
--
-- stalled_reminders_enabled (false): the switch. Seeded OFF, so the daily job reads it and stops: nothing
--   is sent or written until Bailey Schmitt and Ben Whann set the cadence and an Admin turns it on.
-- stalled_reminder_after_days: business days per stage key before the first reminder. PLACEHOLDERS.
-- stalled_reminder_repeat_days (3), stalled_reminder_max (3), stalled_reminder_hour_central (6).
--
-- As 0066, 0068 and 0069: a row that exists is left alone, so an Admin's edit and the business's approval
-- both win. On a fresh database the config tables are empty here, the insert is a no-op and the config
-- seed inserts the same rows. Safe to re-run. Nothing here reads or writes a quote or a notification.
-- FB-47: data.
INSERT INTO "app_setting" ("id", "key", "value", "description", "provisional")
SELECT encode(
    set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
      placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
      FROM 1 FOR 6), 52, 1), 53, 1),
    'hex')::uuid, s.key, s.value::jsonb, s.description, true
FROM (VALUES
  ('stalled_reminders_enabled', 'false',
   'FB-47 (N1208-07): when on, a daily job reminds whoever has the move on a quote (the assigned engineer, production scheduler or pricer, the KAM, or where nobody is assigned the people who hold the role that assigns or decides) once the quote has been in its stage longer than stalled_reminder_after_days. In-app only, never emailed. Quotes on hold, closed or waiting on the customer are never reminded about. Off = nothing is sent or written. Seeded off: provisional until Bailey Schmitt and Ben Whann set the cadence.'),
  ('stalled_reminder_after_days', '{"INTAKE": 2, "ENG_REVIEW": 7, "QUOTING": 5, "FINAL_REVIEW": 3, "CUSTOMER_DECISION": 10, "COMMIT_HANDOFF": 10}',
   'FB-47 (N1208-07): business days (weekdays, US Central) a quote may sit in each stage, by stage key, before its first reminder. A stage not listed is never reminded about. PLACEHOLDERS, set on the slow side: the only input is how the ERF ran (N1209-16: the sales leader qualified within about a day; engineering review in under seven days, about five business days). Bailey Schmitt will set the real numbers from the launch data. Provisional.'),
  ('stalled_reminder_repeat_days', '3',
   'FB-47 (N1208-07): business days between reminders for the same quote in the same stage. A new stage starts the count again. Placeholder (3); provisional, waits on Bailey Schmitt.'),
  ('stalled_reminder_max', '3',
   'FB-47 (N1208-07): the most reminders for one quote in one stage; after that the job stops reminding until the quote moves. Placeholder (3); provisional, waits on Bailey Schmitt.'),
  ('stalled_reminder_hour_central', '6',
   'FB-47 (N1208-07): the hour of the day (US Central, 0 to 23) the daily reminder run starts. It runs once a day from this hour. Placeholder (6, before the 7:00 to-qualify digest); provisional.')
) AS s(key, value, description)
WHERE EXISTS (SELECT 1 FROM "app_setting")
ON CONFLICT ("key") DO NOTHING;
