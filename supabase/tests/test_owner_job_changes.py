"""Owners cancel and resolve their own cleanings, and switch room visits to common-space cleanings at Bloom's house price."""
import json,unittest,uuid
from test_database import sql,scalar,make_user,action
from test_calendar_database import source,sync,event
import test_room_visits as rv
import test_room_visit_general as rg

def reason(version,text='Synthetic owner change',**extra):return f",{version},'"+json.dumps({'reason':text,**extra})+"'"

class OwnerListingJob(unittest.TestCase):
 def setUp(self):
  self.owner,self.oid=make_user('owner');self.other,_=make_user('owner');self.admin,self.aid=make_user('admin');self.cleaner,_=make_user()
  body=dict(name='LOCAL TEST owner job changes',address='Synthetic address',cityId=rv.CITY,timezone='America/Detroit',bedroomCount=2,bathroomCount=1)
  self.pid=json.loads(scalar("select bloom_owner_listing_create('"+json.dumps(body)+"'::jsonb,'"+str(uuid.uuid4())+"');",self.owner))['listing']['id']
  sql(f"select bloom_property_team_action('{self.pid}','approve_bloom','{{\"approved\":true}}','{uuid.uuid4()}');",self.admin)
  _,_,sid,_=source(actor=self.aid,prop=self.pid);sync(self.aid,sid,[event()])
  self.job=scalar(f"select id from jobs where property_id='{self.pid}';")
 def version(self):return scalar(f"select version from jobs where id='{self.job}';")
 def test_bloom_pay_is_not_in_owner_calendar_or_preview(self):
  day=scalar(f"select checkout_date from jobs where id='{self.job}';")
  query=f"select item->'job' from jsonb_array_elements(bloom_calendar_add_cleanings('{day}','{day}')) item where item->>'id'='{self.job}';"
  job=json.loads(scalar(query,self.owner))
  self.assertEqual(job['management'],'bloom')
  self.assertFalse({'soloRateCents','sharedRateCents','myCompletedPayCents','myAgreedPayCents'} & job.keys())
  self.assertGreater(json.loads(scalar(query,self.admin))['soloRateCents'],0)
  preview=json.loads(scalar(f"select bloom_property_calendar_action('{self.pid}','preview',jsonb_build_object('date','{day}'),'{uuid.uuid4()}');",self.owner))
  self.assertNotIn('soloRateCents',preview['preview']['defaults'])
 def test_owner_resolves_review_and_cancels(self):
  sql(f"update jobs set review_required=true where id='{self.job}';")
  for subject in [self.other,self.cleaner]:self.assertIn('FORBIDDEN',action(subject,self.job,'keep',extra=reason(self.version())).stderr)
  r=action(self.owner,self.job,'keep',extra=reason(self.version()));self.assertEqual(r.returncode,0,r.stderr)
  self.assertEqual(scalar(f"select review_required from jobs where id='{self.job}';"),'f')
  # Reassigning cleaners stays admin only.
  self.assertIn('FORBIDDEN',action(self.owner,self.job,'reassign',extra=reason(self.version(),cleanerId=str(uuid.uuid4()),removeAssignmentId=str(uuid.uuid4()))).stderr)
  self.assertIn('FORBIDDEN',action(self.other,self.job,'cancel',extra=reason(self.version())).stderr)
  r=action(self.owner,self.job,'cancel',extra=reason(self.version()));self.assertEqual(r.returncode,0,r.stderr)
  self.assertEqual(scalar(f"select status||':'||cancellation_origin from jobs where id='{self.job}';"),'cancelled:admin')
 def test_owner_reschedules_a_review(self):
  sql(f"update jobs set review_required=true where id='{self.job}';")
  day=scalar(f"select checkout_date+1 from jobs where id='{self.job}';")
  r=action(self.owner,self.job,'reschedule',extra=reason(self.version(),checkoutDate=day));self.assertEqual(r.returncode,0,r.stderr)
  self.assertEqual(scalar(f"select checkout_date||':'||review_required from jobs where id='{self.job}';"),f'{day}:false')

class OwnerRoomVisit(unittest.TestCase):
 setUp=rv.RoomVisits.setUp;attach=rv.RoomVisits.attach;claim=rv.RoomVisits.claim;visit=rv.RoomVisits.visit
 act=rg.GeneralCleaning.act;general=rg.GeneralCleaning.general
 def pricing(self,sub,rules=None,revision=0):
  extra=f",'{json.dumps(rules)}'::jsonb,{revision},'{uuid.uuid4()}'" if rules else ''
  return sql(f"select bloom_house_common_pricing('{self.rooms[0]}'{extra});",sub,ok=False)
 def test_admin_prices_common_space_cleanings(self):
  for sub in [self.owner,self.cleaners[0][0]]:self.assertIn('FORBIDDEN',self.pricing(sub).stderr)
  self.assertEqual(json.loads(self.pricing(self.admin).stdout.strip().splitlines()[-1]),{'hostCents':None,'poolCents':None,'revision':0})
  for bad in [{'hostCents':4500,'poolCents':3001},{'hostCents':4500},{'hostCents':4500,'poolCents':3000,'x':1},{'hostCents':-1,'poolCents':3000}]:
   self.assertIn('VALIDATION_ERROR',self.pricing(self.admin,bad).stderr)
  r=self.pricing(self.admin,{'hostCents':4500,'poolCents':3000});self.assertEqual(r.returncode,0,r.stderr)
  self.assertIn('CONFLICT',self.pricing(self.admin,{'hostCents':4500,'poolCents':3000}).stderr)
  self.assertEqual(json.loads(self.pricing(self.admin).stdout.strip().splitlines()[-1])['revision'],1)
 def test_owner_switches_a_bloom_visit_at_the_house_price(self):
  j=self.attach(0);self.attach(0,scalar(f"select '{self.day}'::date+1;"))
  v=self.visit(j);self.assertTrue(v['canManage']);self.assertIsNone(v['commonPricing'])
  # No price yet: owners cannot switch, and never send their own.
  self.assertIn('VALIDATION_ERROR',self.general(j,self.owner,{'spaces':[x['id'] for x in v['generalSpaces']]}).stderr)
  self.assertIn('FORBIDDEN',self.general(j,self.owner,{'payCents':6000,'hostChargeCents':8000}).stderr)
  self.pricing(self.admin,{'hostCents':4500,'poolCents':3000})
  self.assertEqual(self.visit(j)['commonPricing'],{'hostCents':4500})
  self.assertEqual(self.visit(j,self.admin)['commonPricing']['poolCents'],3000)
  r=self.general(j,self.owner,{'spaces':[s['id'] for s in self.visit(j)['generalSpaces']][:1]});self.assertEqual(r.returncode,0,r.stderr)
  v=self.visit(j,self.admin);self.assertTrue(v['job']['generalCleaning'])
  self.assertEqual((v['job']['soloRateCents'],v['hostChargeCents'],len(v['spaces'])),(3000,4500,1))
 def test_admin_overrides_the_house_price(self):
  j=self.attach(0);self.attach(0,scalar(f"select '{self.day}'::date+1;"));self.pricing(self.admin,{'hostCents':4500,'poolCents':3000})
  r=self.general(j,self.admin,{'payCents':5000,'hostChargeCents':7000});self.assertEqual(r.returncode,0,r.stderr)
  v=self.visit(j,self.admin);self.assertEqual((v['job']['soloRateCents'],v['hostChargeCents']),(5000,7000))
 def test_owner_cancels_a_room_visit(self):
  j=self.attach(0);self.assertEqual(self.claim(j).returncode,0)
  version=self.visit(j)['job']['version']
  self.assertIn('FORBIDDEN',action(self.outsider,j,'cancel',extra=reason(version)).stderr)
  r=action(self.owner,j,'cancel',extra=reason(version));self.assertEqual(r.returncode,0,r.stderr)
  self.assertEqual(scalar(f"select status from jobs where id='{j}';"),'cancelled')
  self.assertEqual(scalar(f"select count(*) from assignments where job_id='{j}' and ended_at is null;"),'0')

if __name__=='__main__':unittest.main()
