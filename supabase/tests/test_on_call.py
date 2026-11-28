"""Cleaner on-call weeks: city scope, join order queue, days off, past weeks and idempotency."""
import unittest,json,uuid
from test_database import sql,scalar,make_user,CITY

TODAY="(clock_timestamp() at time zone 'America/Detroit')::date"
def week(offset=0):
 return scalar(f"select ({TODAY}-extract(dow from {TODAY})::integer+{7*offset})::text;")
def weeks(subject,city=CITY,start=None,end=None):
 start=start or week(0);end=end or week(1)
 return json.loads(scalar(f"select bloom_on_call_weeks('{city}','{start}','{end}');",subject))
def join(subject,start,off='{}',city=CITY,key=None,ok=True):
 return sql(f"select bloom_on_call_join('{city}','{start}','{off}'::smallint[],'{key or uuid.uuid4()}');",subject,ok=ok)
def leave(subject,start,city=CITY,ok=True):
 return sql(f"select bloom_on_call_leave('{city}','{start}','{uuid.uuid4()}');",subject,ok=ok)
def find(result,start):
 return next(w for w in result['weeks'] if w['start']==start)

class OnCall(unittest.TestCase):
 def test_queue_order_days_off_and_self_exclusion(self):
  start=week(1)
  a,aid=make_user();b,bid=make_user();c,cid=make_user()
  join(a,start);join(b,start,'{2}');join(c,start)
  mine=find(weeks(c),start)
  self.assertTrue(mine['youIn']);self.assertEqual(mine['daysOff'],[])
  self.assertEqual(mine['end'],scalar(f"select ('{start}'::date+6)::text;"))
  ids=lambda day:[p['id'] for p in day if p['id'] in (aid,bid,cid)]
  self.assertEqual(ids(mine['days'][0]),[aid,bid])   # join order, self excluded
  self.assertEqual(ids(mine['days'][2]),[aid])       # b is off on Tuesday
  # Updating days off keeps queue position.
  join(a,start,'{0,0,6}')
  other=find(weeks(b),start)
  self.assertEqual(ids(other['days'][1]),[aid,cid])
  self.assertEqual(find(weeks(a),start)['daysOff'],[0,6])
  self.assertEqual(ids(other['days'][0]),[cid])
  leave(a,start)
  self.assertFalse(find(weeks(a),start)['youIn'])
  self.assertEqual(ids(find(weeks(b),start)['days'][1]),[cid])

 def test_past_weeks_and_validation(self):
  a,_=make_user()
  self.assertIn('INVALID_STATE',join(a,week(-1),ok=False).stderr)
  self.assertIn('INVALID_STATE',leave(a,week(-1),ok=False).stderr)
  self.assertIn('VALIDATION_ERROR',join(a,scalar(f"select ('{week(1)}'::date+1)::text;"),ok=False).stderr)
  self.assertIn('VALIDATION_ERROR',join(a,week(1),'{7}',ok=False).stderr)
  self.assertEqual(join(a,week(0)).returncode,0)  # the current week is still joinable

 def test_city_scope_and_roles(self):
  other=scalar("insert into public.cities(name) values('On-call elsewhere '||gen_random_uuid()) returning id;")
  a,_=make_user();admin,_=make_user('admin');owner,_=make_user('owner')
  self.assertIn('CITY_MISMATCH',sql(f"select bloom_on_call_weeks('{other}','{week(0)}','{week(1)}');",a,ok=False).stderr)
  self.assertIn('CITY_MISMATCH',join(a,week(1),city=other,ok=False).stderr)
  self.assertIn('FORBIDDEN',sql(f"select bloom_on_call_weeks('{CITY}','{week(0)}','{week(1)}');",owner,ok=False).stderr)
  self.assertEqual(join(admin,week(1),city=other).returncode,0)
  sql(f"update public.users set bloom_network_enabled=false where clerk_user_id='{a}';")
  self.assertIn('FORBIDDEN',join(a,week(1),ok=False).stderr)
  self.assertNotEqual(sql("select count(*) from private.on_call_weeks;",a,ok=False).returncode,0)

 def test_idempotent_join(self):
  a,_=make_user();key=str(uuid.uuid4())
  first=join(a,week(2),'{1}',key=key).stdout
  self.assertEqual(join(a,week(2),'{1}',key=key).stdout,first)
  self.assertIn('CONFLICT',join(a,week(2),'{3}',key=key,ok=False).stderr)

if __name__=='__main__':unittest.main(verbosity=2)
