import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, ok } from './api-helpers.mjs';
import { minimumWage, monthRange, seoulDate } from '../../src/shared/minimum-wage.js';

test('Seoul month boundaries and officially published wage years', () => {
  assert.equal(seoulDate(new Date('2026-12-31T15:00:00Z')), '2027-01-01');
  assert.deepEqual(monthRange('2026-12-17'), ['2026-12-01','2026-12-31']);
  assert.deepEqual(monthRange('2027-01-01'), ['2027-01-01','2027-01-31']);
  assert.deepEqual(monthRange('2024-02-01'), ['2024-02-01','2024-02-29']);
  assert.deepEqual([2024,2025,2026,2027,2028,2006].map(minimumWage), [9860,10030,10320,10700,null,null]);
});

test('work rates snapshot defaults and custom amounts without repricing past shifts', async t => {
  const {request} = await setup(t), base='/api/v1/cafes/a/';
  const shift = {employeeId:'e1', businessDate:'2026-12-01', startTime:'09:00',endTime:'13:00',breakMinutes:30,note:'synthetic'};
  const old = ok(await request('u1',base+'work-logs','POST',shift),201);
  assert.equal(old.hourlyRate,null);
  const current = ok(await request('u1',base+'work-logs','POST',{...shift,businessDate:'2026-12-02',rateMode:'minimum'}),201);
  assert.equal(current.hourlyRate,10320); assert.equal(current.baseAmount,36120);
  const custom = ok(await request('u1',base+'work-logs','POST',{...shift,businessDate:'2026-12-03',rateMode:'custom',hourlyRate:12500}),201);
  assert.equal(custom.baseAmount,43750);
  const future = ok(await request('u1',base+'work-logs','POST',{...shift,businessDate:'2027-01-03',rateMode:'minimum'}),201);
  assert.equal(future.hourlyRate,10700);
  assert.equal((await request('u1',base+'work-logs','POST',{...shift,businessDate:'2028-01-03',rateMode:'minimum'})).body.error.code,'HOURLY_RATE_REQUIRED');
  const setting={effectiveFrom:'2026-01-01',effectiveTo:null,firstWeek:'2026-01-01',weeklyHours:20,holidayDay:'일',normalDays:5,calculationStart:'2026-01-01',calculationEnd:'2027-12-31',rates:{2026:12000,2027:13000}};
  ok(await request('u1',base+'employees/e1/payroll-settings','PATCH',setting));
  const configured=ok(await request('u1',base+'work-logs','POST',{...shift,businessDate:'2026-12-04',rateMode:'settings'}),201);
  assert.equal(configured.hourlyRate,12000);
  const summary=ok(await request('u1',base+'payroll?from=2026-12-01&to=2026-12-31')).employees.find(e=>e.employeeId==='e1');
  assert.equal(summary.work.find(r=>r.id===current.id).base,36120);
  assert.equal(summary.work.find(r=>r.id===custom.id).base,43750);
  assert.equal(summary.work.find(r=>r.id===old.id).base,42000);
  const edited=ok(await request('u1',base+'work-logs/'+custom.id,'PATCH',{expectedVersion:1,businessDate:'2027-01-04'}));
  assert.equal(edited.hourlyRate,12500); assert.equal(edited.baseAmount,43750);
  assert.equal(ok(await request('u1',base+'work-logs/'+old.id)).hourlyRate,null);
});
