import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const allowed = new Set(['ai-management-assistant','ai-operations-gateway','chatgpt-mcp','delete-player-file','munqidh-realtime-session','parent-account-invite','parent-register','setup-academy','telegram-reply']);
export function selectFunctions(paths, requested) {
  if (!requested.length || new Set(requested).size !== requested.length || requested.some(x=>!allowed.has(x))) throw Error('Invalid explicit function selection');
  if (paths.some(x=>!x.startsWith('supabase/functions/'))) throw Error('Non-function changes require separate review');
  const changed = new Set(paths.map(x=>x.split('/')[2]));
  if ([...changed].some(x=>!allowed.has(x))) throw Error('Unknown or shared dependency: separate review required');
  if (requested.some(x=>!changed.has(x)) || [...changed].some(x=>!requested.includes(x))) throw Error('Selection must exactly match changed functions');
  if (requested.includes('chatgpt-mcp') !== requested.includes('ai-operations-gateway')) throw Error('MCP and gateway must be reviewed together');
  return [...requested].sort();
}
const git = (...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:16*1024*1024}).trim();
export function createPlan({baseline,candidate,functions}) {
  for(const x of [baseline,candidate]) if(!/^[0-9a-f]{40}$/.test(x??'')) throw Error('Full commit SHA required');
  if(baseline===candidate) throw Error('Candidate equals baseline');
  git('cat-file','-e',baseline+'^{commit}');
  git('cat-file','-e',candidate+'^{commit}');
  git('merge-base','--is-ancestor',baseline,candidate);
  const paths=git('diff','--name-only','--no-renames',baseline,candidate).split('\n').filter(Boolean);
  const selected=selectFunctions(paths,functions);
  const entries=selected.map(name=>{
    const path='supabase/functions/'+name;
    return {name,baselineTree:git('rev-parse',baseline+':'+path),candidateTree:git('rev-parse',candidate+':'+path)};
  });
  return {mode:'plan-only',productionDeploymentEnabled:false,baseline,candidate,functions:entries,changedPaths:paths,rollback:{commit:baseline,functions:selected,requiresVerifiedProductionBaseline:true,automatic:false},requiredEvidence:['successful CI for candidate SHA','successful staging integration for identical candidate','verified deployed baseline and JWT settings','administrator approval in protected environment','post-release smoke test']};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const plan=createPlan({baseline:process.env.BASELINE_SHA,candidate:process.env.CANDIDATE_SHA,functions:(process.env.SELECTED_FUNCTIONS??'').split(',').map(x=>x.trim()).filter(Boolean)});
  mkdirSync('release-plan',{recursive:true});
  writeFileSync('release-plan/plan.json',JSON.stringify(plan,null,2)+'\n');
  console.log('Plan prepared: '+plan.functions.map(x=>x.name).join(', ')+'. No deployment performed.');
}
