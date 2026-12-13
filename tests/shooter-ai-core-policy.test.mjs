import assert from 'node:assert/strict';
import test from 'node:test';
import { allowedCoreTools, resolveCoreTool } from '../supabase/functions/ai-management-assistant/core-policy.ts';

test('manager can access all eight read-only tools',()=>{
 assert.equal(allowedCoreTools('manager').length,8);
});
test('coach has no finance or operations access',()=>{
 assert.equal(resolveCoreTool('coach','finance_summary'),null);
 assert.equal(resolveCoreTool('coach','operations_summary'),null);
 assert.equal(resolveCoreTool('coach','training_analysis'),'training');
});
test('accountant and receptionist remain isolated',()=>{
 assert.deepEqual(allowedCoreTools('accountant'),['finance_summary']);
 assert.deepEqual(allowedCoreTools('receptionist'),['operations_summary','documents_summary','communication_summary']);
});
test('unknown roles, prototype keys and write tools are denied',()=>{
 for(const role of ['parent','student','assistant_coach','unknown']) assert.deepEqual(allowedCoreTools(role),[]);
 for(const tool of ['__proto__','constructor','approve_registration','delete_player',null,{},123]) assert.equal(resolveCoreTool('manager',tool),null);
});
