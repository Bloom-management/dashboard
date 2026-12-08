"""Room visits switched to a common-space cleaning of the shared spaces."""
import json,unittest,uuid
from test_database import sql,scalar
import test_room_visits as rv

def js(v):return "'"+json.dumps(v).replace("'","''")+"'::jsonb"
class GeneralCleaning(unittest.TestCase):
 setUp=rv.RoomVisits.setUp;attach=rv.RoomVisits.attach;claim=rv.RoomVisits.claim;visit=rv.RoomVisits.visit
 def act(self,sub,j,action,data,version=None,key=None,ok=False):
  version=version or self.visit(j,self.admin)['job']['version']
  return sql(f"select bloom_room_visit_action('{j}','{action}',{js(data)},{version},'{key or uuid.uuid4()}');",sub,ok=ok)
 def general(self,j,sub=None,data=None,key=None,version=None):return self.act(sub or self.admin,j,'general',data or {'payCents':6000,'hostChargeCents':8000},version=version,key=key)

 def test_extended_claimed_visit_becomes_general_and_room_gets_its_own_day(self):
  j=self.attach(0);self.assertEqual(self.claim(j).returncode,0);cid=self.cleaners[0][1]
  sql(f"insert into public.house_shared_entry values('{self.house}','{{\"entryType\":\"keypad\",\"code\":\"FRONT-1\",\"entryNotes\":\"Main door\"}}');")
  tomorrow=scalar(f"select '{self.day}'::date+1;");self.attach(0,tomorrow)
  self.assertTrue(self.visit(j)['job']['reviewRequired'])
  # Only managers of the visit switch it; an owner of other listings cannot.
  self.assertIn('NOT_FOUND',self.general(j,self.outsider).stderr)
  self.assertIn('VALIDATION_ERROR',self.general(j,data={'payCents':6001,'hostChargeCents':8000}).stderr)
  key=str(uuid.uuid4());before=self.visit(j,self.admin)['job']['version'];r=self.general(j,key=key,version=before);self.assertEqual(r.returncode,0,r.stderr)
  v=self.visit(j,self.admin);job=v['job']
  self.assertTrue(job['generalCleaning']);self.assertFalse(job['reviewRequired']);self.assertEqual(job['status'],'open')
  self.assertEqual(job['generalReason'],'extended');self.assertTrue(job['propertyName'].endswith(' Common-space cleaning'),job['propertyName'])
  self.assertEqual(job['soloRateCents'],6000);self.assertEqual(v['hostChargeCents'],8000);self.assertEqual(job['activeCleanerCount'],1)
  self.assertEqual(sorted(s['scope'] for s in v['spaces']),['shared']*3)
  # The extended room is cleaned on its own new day, in a separate visit.
  moved=scalar(f"select job_id from private.room_turnovers where property_id='{self.rooms[0]}';")
  self.assertNotEqual(moved,j);self.assertEqual(scalar(f"select checkout_date from jobs where id='{moved}';"),tomorrow)
  # The cleaner sees the shared entry only, and may decline.
  mine=self.visit(j,self.cleaners[0][0]);self.assertEqual(mine['job']['generalReason'],'extended')
  self.assertEqual(mine['sharedEntry']['code'],'FRONT-1');self.assertTrue(mine['generalDeclinable']);self.assertEqual(mine['rooms'],[])
  self.assertNotIn('PRIVATE-1',json.dumps(mine))
  body=scalar(f"select private.notification_content(id,now(),false)->>'body' from private.notification_events where job_id='{j}' and user_id='{cid}' and kind='general';")
  self.assertIn('is now a common-space cleaning.',body);self.assertIn('Pay: $60.',body)
  # Retries replay; a second switch is refused.
  self.assertEqual(self.general(j,key=key,version=before).returncode,0)
  self.assertIn('INVALID_STATE',self.general(j).stderr)
  # Shared house items only, through the visit's anchor listing.
  sql(f"insert into house_items(house_id,property_id,kind,category,name) values('{self.house}',null,'supply','Shared','Dish soap'),('{self.house}','{self.rooms[0]}','supply','Room','Room towels');")
  items=json.loads(scalar(f"select bloom_house_items('{self.rooms[0]}',null,'list',null,null,'{j}');",self.cleaners[0][0]))
  self.assertEqual([i['name'] for i in items],['Dish soap'])
  self.assertIn('NOT_FOUND',sql(f"select bloom_house_items('{self.rooms[1]}',null,'list',null,null,'{j}');",self.cleaners[0][0],ok=False).stderr)
  r=self.act(self.cleaners[0][0],j,'decline_general',{});self.assertEqual(r.returncode,0,r.stderr)
  self.assertEqual(scalar(f"select count(*) from assignments where job_id='{j}' and ended_at is null;"),'0')
  self.assertEqual(scalar(f"select end_reason from assignments where job_id='{j}';"),'withdrawn')

 def test_open_visit_with_rooms_can_switch_to_common_space(self):
  j=self.attach(0);self.attach(1);self.claim(j)
  r=self.general(j);self.assertEqual(r.returncode,0,r.stderr)
  v=self.visit(j,self.admin)
  self.assertTrue(v['job']['generalCleaning'])
  self.assertEqual(v['job']['status'],'open')
  self.assertEqual(v['rooms'],[])
  self.assertEqual(sorted(s['scope'] for s in v['spaces']),['shared']*3)

 def test_cancelled_visit_is_revived_and_later_cleaners_cannot_decline(self):
  j=self.attach(0);tomorrow=scalar(f"select '{self.day}'::date+1;");self.attach(0,tomorrow)
  self.assertEqual(scalar(f"select status from jobs where id='{j}';"),'cancelled')
  r=self.general(j);self.assertEqual(r.returncode,0,r.stderr)
  self.assertEqual(scalar(f"select status||':'||coalesce(cancellation_origin,'-') from jobs where id='{j}';"),'open:-')
  self.assertEqual(self.claim(j).returncode,0)
  self.assertFalse(self.visit(j,self.cleaners[0][0])['generalDeclinable'])
  self.assertIn('INVALID_STATE',self.act(self.cleaners[0][0],j,'decline_general',{}).stderr)

 def test_owner_sets_pay_on_a_private_visit(self):
  j=self.attach(0);self.attach(0,scalar(f"select '{self.day}'::date+1;"))
  sql(f"update jobs set cleaning_management='private',private_total_cents_snapshot=5000,staffing_capacity=1,compensation_mode='individual' where id='{j}';")
  self.assertIn('VALIDATION_ERROR',self.general(j,self.owner,{'payCents':4000,'hostChargeCents':1}).stderr)
  r=self.general(j,self.owner,{'payCents':4001});self.assertEqual(r.returncode,0,r.stderr)
  self.assertEqual(scalar(f"select private_total_cents_snapshot||':'||compensation_mode from jobs where id='{j}';"),'4001:equal')

 def test_manager_turns_off_shared_spaces(self):
  j=self.attach(0);self.attach(0,scalar(f"select '{self.day}'::date+1;"))
  options=self.visit(j,self.admin)['generalSpaces'];self.assertEqual(len(options),3);self.assertTrue(all(o['selected'] for o in options))
  self.assertFalse(any(o['label'].lower().startswith('shared') or '_' in o['label'] for o in options))
  keep=[o['id'] for o in options if o['kind']!='bathroom']
  # Only this house's shared spaces, at least one, no repeats.
  for bad in ([],[keep[0],keep[0]],[str(uuid.uuid4())]):
   self.assertIn('VALIDATION_ERROR',self.general(j,data={'payCents':6000,'hostChargeCents':8000,'spaces':bad}).stderr)
  r=self.general(j,data={'payCents':6000,'hostChargeCents':8000,'spaces':keep});self.assertEqual(r.returncode,0,r.stderr)
  v=self.visit(j,self.admin)
  self.assertEqual(sorted(s['id'] for s in v['spaces']),sorted(keep))
  self.assertEqual(sorted(o['id'] for o in v['generalSpaces'] if o['selected']),sorted(keep))
  # Cleaners get the checklist, not the manager's choices.
  self.assertEqual(self.claim(j).returncode,0);self.assertNotIn('generalSpaces',self.visit(j,self.cleaners[0][0]))

if __name__=='__main__':unittest.main(verbosity=2)
