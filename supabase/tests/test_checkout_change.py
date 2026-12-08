"""Manager checkout changes and plain-language review reasons."""
import unittest,json,uuid
from test_database import sql,scalar,make_user,make_job

def change(subject,job,checkout,check_in,version,note='Guest asked for late checkout',key=None,ok=True):
 n='null' if note is None else f"'{note}'"
 return sql(f"select public.bloom_job_checkout_change('{job}','{checkout}','{check_in}',{n},{version},'{key or uuid.uuid4()}');",subject,ok=ok)
def version(job):return int(scalar(f"select version from public.jobs where id='{job}';"))
def day(job):return scalar(f"select checkout_date::text from public.jobs where id='{job}';")

class CheckoutChange(unittest.TestCase):
 def test_admin_moves_window_keeps_assignment_and_notifies(self):
  admin,_=make_user('admin');cleaner,cid=make_user();job,_=make_job()
  sql(f"insert into public.assignments(job_id,cleaner_id,slot) values('{job}','{cid}',1);")
  key=str(uuid.uuid4())
  out=json.loads(change(admin,job,'13:00','16:00',version(job),key=key).stdout.strip().splitlines()[-1])
  self.assertEqual(out['id'],job)
  # The next guest's check-in is the end of the window.
  self.assertEqual(out['checkInAt'],scalar(f"select to_json(end_at)#>>'{{}}' from public.jobs where id='{job}';"))
  self.assertEqual(scalar(f"select to_char(start_at at time zone 'America/Detroit','HH24:MI')||'-'||to_char(end_at at time zone 'America/Detroit','HH24:MI') from public.jobs where id='{job}';"),'13:00-16:00')
  self.assertEqual(scalar(f"select count(*) from public.assignments where job_id='{job}' and ended_at is null;"),'1')
  self.assertEqual(scalar(f"select count(*) from private.notification_events where job_id='{job}' and user_id='{cid}' and kind='changed';"),'1')
  body=scalar(f"select private.notification_content(id,now(),false)->>'body' from private.notification_events where job_id='{job}' and user_id='{cid}' and kind='changed';")
  self.assertIn('1:00 PM–4:00 PM',body)
  # Same key replays; a stale version conflicts.
  self.assertEqual(change(admin,job,'13:00','16:00',version(job)-1,key=key).returncode,0)
  self.assertIn('CONFLICT',change(admin,job,'12:00','16:00',1,ok=False).stderr)
  self.assertEqual(scalar(f"select count(*) from public.job_history where job_id='{job}' and action='checkout_change';"),'1')

 def test_permissions_and_validation(self):
  cleaner,_=make_user();owner,oid=make_user('owner');stranger,_=make_user('owner');job,prop=make_job()
  self.assertIn('FORBIDDEN',change(cleaner,job,'12:00','15:00',version(job),ok=False).stderr)
  self.assertIn('NOT_FOUND',change(stranger,job,'12:00','15:00',version(job),ok=False).stderr)
  sql(f"insert into public.property_owners(property_id,owner_id) values('{prop}','{oid}');")
  self.assertIn('VALIDATION_ERROR',change(owner,job,'15:00','12:00',version(job),ok=False).stderr)
  self.assertIn('VALIDATION_ERROR',change(owner,job,'10:15','15:00',version(job),ok=False).stderr)
  # The note is optional.
  self.assertEqual(change(owner,job,'10:00','15:00',version(job),note=None).returncode,0)
  sql(f"update public.jobs set started_at=now() where id='{job}';")
  self.assertIn('INVALID_STATE',change(owner,job,'11:00','15:00',version(job),ok=False).stderr)

 def test_assigned_cleaner_cannot_be_double_booked(self):
  admin,_=make_user('admin');cleaner,cid=make_user();a,_=make_job();b,_=make_job()
  sql(f"update public.jobs set manual_date_override=true,checkout_date=x.checkout_date,start_at=x.start_at+interval '5 hours',end_at=x.end_at+interval '5 hours' from public.jobs x where x.id='{a}' and public.jobs.id='{b}';")
  sql(f"insert into public.assignments(job_id,cleaner_id,slot) values('{a}','{cid}',1),('{b}','{cid}',1);")
  self.assertIn('CONFLICT',change(admin,a,'13:00','17:00',version(a),ok=False).stderr)

 def test_review_reason_names_the_guest_change(self):
  job,prop=make_job(review=True)
  self.assertEqual(scalar(f"select private.job_dto('{job}')->>'reviewReason';"),'changed')
  sql(f"""insert into public.calendar_sources(property_id,provider,encrypted_url) values('{prop}','airbnb','synthetic-ciphertext');
   insert into public.calendar_events(source_id,uid,start_local_date,end_local_date,kind,content_hash,event_status) select id,'stay',current_date,current_date+3,'reservation','x','cancelled' from public.calendar_sources where property_id='{prop}';
   insert into public.calendar_changes(event_id,job_id,type,before_start_date,before_end_date) select e.id,'{job}','removed',current_date,current_date+3 from public.calendar_events e join public.calendar_sources s on s.id=e.source_id where s.property_id='{prop}';""")
  self.assertEqual(scalar(f"select private.job_dto('{job}')->>'reviewReason';"),'cancelled')
  self.assertTrue(scalar(f"select private.job_review_message('{job}');").startswith('Guest cancelled at Synthetic unit.'))
  sql(f"update public.calendar_changes set type='changed',after_start_date=current_date,after_end_date=current_date+5 where job_id='{job}';")
  self.assertEqual(scalar(f"select private.job_dto('{job}')->>'reviewReason';"),'extended')
  sql(f"update public.calendar_changes set type='conflict',after_start_date=null,after_end_date=null where job_id='{job}';")
  self.assertEqual(scalar(f"select private.job_dto('{job}')->>'reviewReason';"),'conflict')
  self.assertTrue(scalar(f"select private.job_review_message('{job}');").startswith('Overlapping reservations at Synthetic unit.'))
  sql(f"update public.jobs set review_required=false where id='{job}';")
  self.assertEqual(sql(f"select private.job_dto('{job}')->'reviewReason';").stdout.strip(),'null')

if __name__=='__main__':unittest.main(verbosity=2)
