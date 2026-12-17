import { test } from 'node:test';
import assert from 'node:assert/strict';
import {trainingCalendar,bahrainCalendarToday} from '../src/lib/training-calendar.ts';
test('stars match stored Arabic and English weekdays and count existing sessions',()=>{
 const days=trainingCalendar('2026-12-16',['الأربعاء','الاثنين','Saturday'],['2026-12-16','2026-12-16']);
 assert.equal(days.length,14);
 assert.equal(days[0].scheduled,true); assert.equal(days[0].recorded,2);
 assert.equal(days[1].scheduled,false); assert.equal(days[3].scheduled,true); assert.equal(days[5].scheduled,true);
});
test('Bahrain day changes at 21:00 UTC and dates roll across years',()=>{
 assert.equal(bahrainCalendarToday(new Date('2026-12-31T21:00:00Z')),'2027-01-01');
 assert.equal(trainingCalendar('2026-12-31',[],[])[1].date,'2027-01-01');
 assert.deepEqual(trainingCalendar('2026-02-30',[],[]),[]);
});
