import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../supabase/functions/ai-management-assistant/index.ts',import.meta.url),'utf8');
test('query scope is enforced before requesting table rows',()=>{
 const guard=source.indexOf('if(!requiredSources[persona].includes(t))return [];');
 const query=source.indexOf('await sb.from(t).select(c)');
 assert.ok(guard>=0 && query>guard);
 const match=source.match(/const requiredSources:Record<Persona,string\[\]>=({[^;]+});/);
 assert.ok(match);
 const policy=JSON.parse(match[1].replace(/(\w+):/g,'"$1":'));
 assert.deepEqual(policy.financial,['subscriptions','transactions']);
 assert.deepEqual(policy.training,['trainings','attendance','teams']);
 assert.deepEqual(policy.players,['players','player_evaluations']);
 assert.deepEqual(policy.communication,['players']);
 for(const persona of Object.keys(policy).filter(p=>p!=='financial')){
  assert.ok(!policy[persona].includes('subscriptions'));
  assert.ok(!policy[persona].includes('transactions'));
 }
});
test('provider and fallback use scoped data, not full snapshot',()=>{
 assert.match(source,/:\{persona,question:q,snapshot:scopedSnapshot\}/);
 assert.match(source,/JSON\.stringify\(payload\)/);
 assert.match(source,/const fallbackData=scopedSnapshot;/);
 assert.match(source,/const scopedSnapshot=scopedSnapshots\[persona\]/);
 assert.match(source,/financial:\{finance:snapshot\.finance\}/);
 assert.match(source,/training:\{training:snapshot\.training,attendance:snapshot\.attendance,teams:/);
});

test('reconciled production coaching features preserve safe research and local fallback',()=>{
 assert.match(source,/function coachingFallback\(/);
 assert.match(source,/function searchTavilyCoaching\(/);
 assert.match(source,/if\(legacyPublicResearch\)return \[\];/);
 assert.match(source,/researchRequested\?\{persona,question:safeCoachingQuery\(q\),publicSources:/);
 assert.match(source,/designingPlan\?coachingFallback\(q,lang\):localReply\(\)/);
});
