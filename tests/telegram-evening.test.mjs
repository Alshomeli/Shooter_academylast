import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import assert from 'node:assert/strict';
const src=readFileSync(new URL('../supabase/functions/telegram-reply/index.ts',import.meta.url),'utf8');
const fragment=src.slice(src.indexOf('type AlertData='),src.indexOf('type PlanData='));
const run=Object.getPrototypeOf(async()=>{}).constructor;
await new run('assert',stripTypeScriptTypes(`const home=()=>[],btn=()=>({});
${fragment}
const TELEGRAM_BOT_TOKEN='mock',sha256Hex=async()=> 'mock';
let ops:string[]=[],match=true;
const callRpc=async (_,a)=>{ops.push(a.p_op);return {claim:'abc',chat:'123',reg:0,proof:0,evening:'2026-12-13',ok:true}};
const fetch=async()=>({ok:true,json:async()=>({ok:true,result:{chat:{type:'private',id:match?123:456}}})});
assert.match(pendingView({reg:0,proof:0,evening:'2026-12-13'}).text,/اليومي.*2026-12-13/);
assert.doesNotMatch(pendingView({reg:1,proof:1}).text,/اليومي/);
assert.equal((await deliverPending('test')).status,200);
match=false;assert.equal((await deliverPending('test')).status,503);
assert.deepEqual(ops,['claim_v2','ack','claim_v2','review']);
`))(assert);
