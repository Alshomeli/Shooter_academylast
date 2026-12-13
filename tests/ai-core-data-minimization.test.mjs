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
 assert.deepEqual(policy.financial,['subscriptions','transactions','players','teams']);
 assert.deepEqual(policy.training,['trainings','attendance','teams']);
 assert.deepEqual(policy.players,['players','player_evaluations']);
 assert.deepEqual(policy.communication,['players']);
 for(const persona of Object.keys(policy).filter(p=>p!=='financial')){
  assert.ok(!policy[persona].includes('subscriptions'));
  assert.ok(!policy[persona].includes('transactions'));
 }
});
test('provider and fallback use scoped data, not full snapshot',()=>{
 assert.match(source,/JSON\.stringify\(\{persona,question:q,snapshot:scopedSnapshot\}\)/);
 assert.match(source,/const fallbackData=scopedSnapshot;/);
 assert.match(source,/const scopedSnapshot=scopedSnapshots\[persona\]/);
 assert.match(source,/financial:\{finance:\{\.\.\.snapshot\.finance,unpaidByTeam:Array\.from\(unpaidByTeam,\(\[ageGroup,v\]\)=>\(\{ageGroup,count:v\.count,amount:Math\.round\(v\.amount\*1000\)\/1000\}\)\)\}\}/);
 assert.match(source,/training:\{training:snapshot\.training,attendance:snapshot\.attendance,teams:/);
});

test('financial names stay in the authenticated local response and not in provider snapshot',()=>{
 const gate=source.indexOf('if(!roles[persona].includes(m.role))');
 const named=source.indexOf('const {data:namedPlayers');
 const local=source.indexOf('return json({reply,provider:"local"',named);
 const scoped=source.indexOf('const scopedSnapshots=');
 const payload=source.indexOf('const payload=');
 assert.ok(gate>=0 && named>gate && local>named && scoped>local && payload>scoped);
 assert.match(source,/if\(persona==="financial" && /);
 assert.match(source,/sb\.from\("players"\)\.select\("id,name"\)\.in\("id",visibleIds\)/);
 assert.match(source,/unpaid\.filter\(\(s:any\)=>names\.has\(s\.player_id\)\)/);
 assert.doesNotMatch(source.slice(scoped,payload),/namedPlayers|names\.get\(|visibleIds/);
 assert.match(source,/rows\("players","id,status,position,team_id,jersey_number"\)/);
});

test('reconciled production coaching features preserve safe research and local fallback',()=>{
 assert.match(source,/function coachingFallback\(/);
 assert.match(source,/function searchTavilyCoaching\(/);
 assert.match(source,/if\(legacyPublicResearch\)return \[\];/);
 assert.match(source,/researchRequested\?JSON\.stringify\(\{persona,question:safeCoachingQuery\(q\),publicSources:/);
 assert.match(source,/designingPlan\?coachingFallback\(q,lang\):localReply\(\)/);
});
