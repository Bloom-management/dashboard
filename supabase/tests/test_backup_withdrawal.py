"""Passing a cleaning to an on-call backup: withdrawal opens until two hours before start."""
import json,unittest
from test_database import sql,scalar,make_user,make_job,action,CITY

class BackupWithdrawal(unittest.TestCase):
 def setUp(self):
  # Own city, so other suites' on-call weeks don't count as backups.
  self.city=scalar("insert into public.cities(name) values('Backup test-'||gen_random_uuid()) returning id;")
  self.cleaner,self.cid=make_user(city=self.city)
 def starting_in(self,hours):
  job,_=make_job(city=self.city)
  # A manual window, so the start can be a set number of hours from now.
  sql(f"""update public.jobs set manual_date_override=true,start_at=s,end_at=s+interval '1 minute',checkout_date=(s at time zone 'America/Detroit')::date
   from (select clock_timestamp()+interval '{hours} hours' s) x where id='{job}';""")
  sql(f"insert into public.assignments(job_id,cleaner_id,slot) values('{job}','{self.cid}',1);")
  return job
 def on_call(self,uid,job):
  sql(f"insert into private.on_call_weeks(cleaner_id,city_id,week_start) select '{uid}','{self.city}',checkout_date-extract(dow from checkout_date)::integer from public.jobs where id='{job}';")
 def mine(self,job):
  day=scalar(f"select checkout_date from public.jobs where id='{job}';")
  return next(x for x in json.loads(scalar(f"select public.bloom_jobs('{day}','{day}');",self.cleaner)) if x['id']==job)

 def test_backup_opens_withdrawal_until_two_hours_before(self):
  job=self.starting_in(4)
  self.assertFalse(self.mine(job)['backupAvailable'])
  self.assertIn('WITHDRAWAL_DEADLINE',action(self.cleaner,job,'withdraw').stderr)
  _,backup=make_user(city=self.city);self.on_call(backup,job)
  self.assertTrue(self.mine(job)['backupAvailable'])
  r=action(self.cleaner,job,'withdraw');self.assertEqual(r.returncode,0,r.stderr)
  self.assertEqual(scalar(f"select end_reason from public.assignments where job_id='{job}' and cleaner_id='{self.cid}';"),'withdrawn')

 def test_too_close_to_start_or_backup_already_working(self):
  late=self.starting_in(1);_,backup=make_user(city=self.city);self.on_call(backup,late)
  self.assertIn('WITHDRAWAL_DEADLINE',action(self.cleaner,late,'withdraw').stderr)
  # A backup already on this cleaning can't take it over, and a day off doesn't count.
  job=self.starting_in(4);_,busy=make_user(city=self.city);self.on_call(busy,job)
  sql(f"insert into public.assignments(job_id,cleaner_id,slot) values('{job}','{busy}',2);")
  sql(f"update private.on_call_weeks set days_off=array[extract(dow from (select checkout_date from public.jobs where id='{job}'))::smallint] where cleaner_id='{backup}';")
  self.assertFalse(self.mine(job)['backupAvailable'])
  self.assertIn('WITHDRAWAL_DEADLINE',action(self.cleaner,job,'withdraw').stderr)

if __name__=='__main__':unittest.main(verbosity=2)
