"""One-time unfinished-cleaning alerts to admin and owner after window end + 30 min grace."""
import json
import unittest
import uuid
from test_database import sql, scalar, make_user, make_job


class UnfinishedCleaningAlerts(unittest.TestCase):
    def setUp(self):
        sql(
            "truncate private.push_deliveries,private.push_messages,private.push_publications,"
            "private.push_device_accounts,private.push_devices,private.push_preferences,"
            "private.notification_events,private.opportunity_notifications;"
            "update private.push_control set activated_at=null,last_tick_at=null;"
        )

    def alerts(self, user_id, now_expr="now()"):
        return json.loads(
            scalar(
                f"""select coalesce(jsonb_agg(jsonb_build_object(
                    'job', job_id,
                    'content', private.notification_content(id, {now_expr}, false)
                )), '[]')
                from private.notification_events
                where user_id = '{user_id}' and kind = 'unfinished_cleaning';"""
            )
        )

    def tick(self, now_expr):
        sql(f"select public.bloom_push_tick({now_expr});")

    def test_alerts_admin_and_owner_once_after_grace_and_clears_on_completion(self):
        _, admin = make_user("admin")
        _, owner = make_user("owner")
        _, outsider_owner = make_user("owner")
        _, cleaner = make_user("cleaner")
        job, prop = make_job(day="current_date")
        sql(f"insert into public.property_owners(property_id, owner_id) values('{prop}', '{owner}');")
        sql("update private.push_control set activated_at = now();")
        sql(
            f"select public.bloom_push_device('{uuid.uuid4().hex * 2}', '{admin}', 'session', 'preferences', '{{\"pushEnabled\":true}}');"
            f"select public.bloom_push_device('{uuid.uuid4().hex * 2}', '{owner}', 'session', 'preferences', '{{\"pushEnabled\":true}}');"
        )

        # Unstarted job past end_at + 30m must not alert.
        self.tick(f"(select end_at + interval '45 minutes' from public.jobs where id = '{job}')")
        self.assertEqual(self.alerts(admin), [])
        self.assertEqual(self.alerts(owner), [])

        # Started at start_at: must not alert at end_at + 29m.
        sql(f"update public.jobs set started_at = start_at, started_by = '{cleaner}' where id = '{job}';")
        self.tick(f"(select end_at + interval '29 minutes' from public.jobs where id = '{job}')")
        self.assertEqual(self.alerts(admin), [])
        self.assertEqual(self.alerts(owner), [])

        # At end_at + 30m: notifies both admin and owner, and queues push messages.
        at_cutoff = f"(select end_at + interval '30 minutes' from public.jobs where id = '{job}')"
        self.tick(at_cutoff)
        for uid, expected_prefix in ((admin, "/admin?view=jobs&date="), (owner, "/owner?view=calendar&date=")):
            rows = self.alerts(uid, at_cutoff)
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["job"], job)
            self.assertIn("was started but has not been completed", rows[0]["content"]["body"])
            self.assertTrue(rows[0]["content"]["url"].startswith(expected_prefix), rows[0]["content"]["url"])
        self.assertEqual(self.alerts(outsider_owner, at_cutoff), [])
        self.assertEqual(self.alerts(cleaner, at_cutoff), [])
        self.assertEqual(
            scalar(
                f"select count(*) from private.push_messages m join private.notification_events e "
                f"on e.id = m.notification_event_id where e.kind = 'unfinished_cleaning' and e.job_id = '{job}';"
            ),
            "2",
        )

        # Repeated ticks (even hours later and with a new admin) never repeat the alert.
        _, later_admin = make_user("admin")
        self.tick(f"(select end_at + interval '2 hours' from public.jobs where id = '{job}')")
        self.tick(f"(select end_at + interval '5 hours' from public.jobs where id = '{job}')")
        self.assertEqual(len(self.alerts(admin, at_cutoff)), 1)
        self.assertEqual(len(self.alerts(owner, at_cutoff)), 1)
        self.assertEqual(self.alerts(later_admin, at_cutoff), [])

        # Once completed, the alert clears from inbox/push content.
        sql(f"update public.jobs set status = 'completed', completed_at = now(), completed_by = '{cleaner}' where id = '{job}';")
        self.assertIsNone(self.alerts(admin, at_cutoff)[0]["content"])
        self.assertIsNone(self.alerts(owner, at_cutoff)[0]["content"])

    def test_late_start_gets_30_min_grace_and_historical_jobs_do_not_alert(self):
        _, admin = make_user("admin")
        _, owner = make_user("owner")
        _, cleaner = make_user("cleaner")

        # Cleaner starts 20 minutes after end_at: must wait 30m after started_at (not alert immediately).
        late_job, prop = make_job(day="current_date")
        sql(f"insert into public.property_owners(property_id, owner_id) values('{prop}', '{owner}');")
        sql(f"update public.jobs set started_at = end_at + interval '20 minutes', started_by = '{cleaner}' where id = '{late_job}';")
        self.tick(f"(select end_at + interval '40 minutes' from public.jobs where id = '{late_job}')")
        self.assertEqual(self.alerts(admin), [])
        at_late_cutoff = f"(select started_at + interval '30 minutes' from public.jobs where id = '{late_job}')"
        self.tick(at_late_cutoff)
        self.assertEqual(len(self.alerts(admin, at_late_cutoff)), 1)
        self.assertEqual(len(self.alerts(owner, at_late_cutoff)), 1)

        # Historical started-but-uncompleted job (10 days old, like Sep 23) must NOT fire retroactively.
        old_job, old_prop = make_job(day="current_date - 10")
        sql(f"insert into public.property_owners(property_id, owner_id) values('{old_prop}', '{owner}');")
        sql(f"update public.jobs set started_at = start_at, started_by = '{cleaner}' where id = '{old_job}';")
        self.tick("now()")
        self.assertEqual(
            scalar(f"select count(*) from private.notification_events where job_id = '{old_job}' and kind = 'unfinished_cleaning';"),
            "0",
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
