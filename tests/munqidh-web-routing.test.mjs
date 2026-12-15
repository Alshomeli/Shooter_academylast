import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {canDisplayMunqidh,resolveMunqidhQuestion,cleanMunqidhReply} from '../src/lib/munqidh-routing.ts';
test('new manager questions do not inherit finance',()=>{
 for(const q of ['كم عدد المدربين','كم عدد الموظفين','هل هناك تسجيل حضور','اعطيني ملخص شامل عن الاكاديميه'])
  assert.equal(resolveMunqidhQuestion('manager',q,'financial').persona,'operations',q);
 assert.equal(resolveMunqidhQuestion('manager','من هم اللاعبين الغير مسددين','operations').persona,'financial');
});
test('follow-ups are role-scoped and never include historical replies',()=>{
 assert.deepEqual(resolveMunqidhQuestion('manager','كمل','financial'),{persona:'financial',prompt:'اعطني تقرير الاشتراكات والمدفوعات بالتفصيل'});
 assert.equal(resolveMunqidhQuestion('coach','كمل','financial').persona,'training');
 assert.equal(resolveMunqidhQuestion('accountant','كم عدد المدربين').persona,'financial');
 assert.equal(resolveMunqidhQuestion('receptionist','كم الاشتراكات').persona,'operations');
});
test('reply formatting preserves text and list numbers',()=>{
 assert.equal(cleanMunqidhReply('### عنوان\n**المبلغ** 295\n---\n1. اسم'), 'عنوان\nالمبلغ 295\n\n1. اسم');
});
test('cross-domain summary returns locally after manager authorization and before provider payload',()=>{
 const s=readFileSync(new URL('../supabase/functions/ai-management-assistant/index.ts',import.meta.url),'utf8');
 const gate=s.indexOf('if(!roles[persona].includes(m.role))');
 const branch=s.indexOf('if(persona==="operations" && m.role==="manager" && (overview||staffCount||attendanceCount))');
 const local=s.indexOf('return json({reply:lines.join',branch);
 assert.ok(gate>=0&&branch>gate&&local>branch&&local<s.indexOf('const payload='));
 assert.match(s,/finishReason==="MAX_TOKENS"/);
 assert.match(s,/maxOutputTokens:designingPlan\?4096:3072/);
});

test('only the manager account in the manager portal can open Munqidh', () => {
  const roles = ['manager','coach','parent','player','accountant','receptionist','assistant_coach','goalkeeper_coach',undefined];
  for (const account of roles) {
    for (const view of roles) {
      assert.equal(canDisplayMunqidh(account, view), account === 'manager' && view === 'manager');
    }
  }
});

test('floating chat and both AI Center shortcuts use the same visibility decision', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const center = readFileSync(new URL('../src/views/AICenter.tsx', import.meta.url), 'utf8');
  assert.match(app, /const canShowMunqidh = canDisplayMunqidh\(currentUser\?\.role, activeRole\)/);
  assert.match(app, /\{canShowMunqidh &&\s*<ErrorBoundary[^]*?<Munqidh role=/);
  assert.match(app, /<AICenter canShowMunqidh=\{canShowMunqidh\}/);
  assert.equal((center.match(/canShowMunqidh && <button[^>]*onClick=\{openMunqidh\}/g) ?? []).length, 2);
});
