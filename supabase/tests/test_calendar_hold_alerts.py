"""Admins are alerted, once per property per sync, when cleanings are paused for review."""
import json,unittest,uuid
from test_database import sql,scalar,make_user,make_job

class CalendarHoldAlerts(unittest.TestCase):
 def setUp(self):
  sql("truncate private.push_deliveries,private.push_messages,private.push_publications,private.push_device_accounts,private.push_devices,private.push_preferences,private.notification_events,private.opportunity_notifications;update private.push_control set activated_at=null,last_tick_at=null;")
  self.job,self.prop=make_job()
  # A second cleaning at the same property, two days later.
  self.later=scalar(f"""insert into public.jobs(property_id,checkout_date,start_at,end_at,timezone_snapshot,solo_rate_cents_snapshot)
   select property_id,checkout_date+2,start_at+interval '2 days',end_at+interval '2 days',timezone_snapshot,solo_rate_cents_snapshot from public.jobs where id='{self.job}' returning id;""")
 def alerts(self,user):
  return json.loads(scalar(f"""select coalesce(jsonb_agg(jsonb_build_object('job',job_id,'content',private.notification_content(id,now(),false))),'[]')
   from private.notification_events where user_id='{user}' and kind='calendar_hold' and property_id='{self.prop}';"""))
 def hold(self,*jobs):
  # One statement = one transaction, like a calendar sync run.
  sql(f"update public.jobs set review_required=true where id in ({','.join(repr(j) for j in jobs)});")

 def test_one_alert_per_property_per_sync_for_every_admin(self):
  _,first=make_user('admin');_,second=make_user('admin');_,cleaner=make_user()
  self.hold(self.job,self.later)
  for admin in (first,second):
   alerts=self.alerts(admin);self.assertEqual(len(alerts),1)
   body=alerts[0]['content']['body'];self.assertIn('Synthetic unit',body);self.assertIn('2 cleanings are paused',body)
   day=scalar(f"select checkout_date from public.jobs where id='{self.job}';")
   self.assertEqual(alerts[0]['content']['url'],f'/admin?view=jobs&date={day}')
  self.assertEqual(self.alerts(cleaner),[])
  # Updating an already-paused cleaning doesn't alert again.
  sql(f"update public.jobs set review_required=true,version=version+1 where id='{self.job}';")
  self.assertEqual(len(self.alerts(first)),1)

 def test_alert_tracks_remaining_holds_and_queues_push(self):
  _,admin=make_user('admin')
  sql("update private.push_control set activated_at=now();")
  sql(f"select public.bloom_push_device('{uuid.uuid4().hex*2}','{admin}','session','preferences','{{\"pushEnabled\":true}}');")
  self.hold(self.job)
  self.assertEqual(scalar(f"select count(*) from private.push_messages m join private.notification_events e on e.id=m.notification_event_id where m.user_id='{admin}' and e.kind='calendar_hold';"),'1')
  self.assertIn('1 cleaning is paused',self.alerts(admin)[0]['content']['body'])
  # Once reviewed, the alert no longer shows.
  sql(f"update public.jobs set review_required=false where id='{self.job}';")
  self.assertIsNone(self.alerts(admin)[0]['content'])

if __name__=='__main__':unittest.main(verbosity=2)
