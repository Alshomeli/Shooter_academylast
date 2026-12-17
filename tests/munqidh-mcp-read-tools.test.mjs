import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {READ_ROLES,canRead,readOperations,normalizeName} from '../supabase/functions/ai-operations-gateway/read-tools.ts';
test('MUN-008 MCP registers all 17 tools and seven read operations with role gates',async()=>{
 const mcp=await readFile(new URL('../supabase/functions/chatgpt-mcp/index.ts',import.meta.url),'utf8');
 const names=[...mcp.matchAll(/registerTool\(\s*"([^"]+)"/g)].map(m=>m[1]);
 assert.equal(new Set(names).size,17);
 for(const name of Object.keys(READ_ROLES)){
   assert.ok(names.includes(name));
   for(const role of ['manager','accountant','receptionist','coach','parent','anonymous']){
      assert.equal(canRead(name,role),READ_ROLES[name].includes(role));
      if(!canRead(name,role)) await assert.rejects(readOperations({from(){throw Error('must not query')}},{role,id:'fixture'},name,{}),/insufficient_role/);
   }
 }
 assert.equal(normalizeName('أَحْمَد'),'احمد');
 await assert.rejects(readOperations({}, {role:'manager',id:'fixture'},'list_teams',{limit:51}),/invalid_pagination/);
});
test('coach team directory uses the authoritative assigned-team RPC, not broad team RLS',async()=>{
 const calls=[];
 const query={select(){return this},in(key,ids){calls.push([key,ids]);return this},order(){return this},range(){return {data:[{id:'mine'}],count:1,error:null}}};
 const data=await readOperations({from(){return query},rpc(name){calls.push(name);return {data:['mine'],error:null}}},{role:'coach',id:'actor'},'list_teams',{});
 assert.deepEqual(calls,['get_my_coach_team_ids',['id',['mine']]]);
 assert.equal(data.total,1);
});
