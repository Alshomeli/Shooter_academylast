import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const roles=['MANAGER','ACCOUNTANT','COACH','COACH_B','GOALKEEPER','ASSISTANT','RECEPTIONIST'];
const script=fileURLToPath(new URL('../scripts/mcp-staging-smoke.mjs',import.meta.url));
const mock=`
globalThis.fetch=async (input,init)=>{
  const url=new URL(typeof input==='string'?input:input.url??String(input));
  if(url.hostname!=='isqsnmtfdsmokbzvktkc.supabase.co')throw Error('Unexpected network request');
  if(url.pathname.endsWith('/health'))return Response.json({version:'1.1.0'});
  if(url.pathname.endsWith('/mcp'))return Response.json({}, {status:401});
  if(url.pathname==='/auth/v1/token'){
    console.log('Mock sign-in attempted');
    return Response.json({code:'invalid_credentials',message:'Invalid login credentials'}, {status:400,headers:{'X-Supabase-Api-Version':'2024-01-01'}});
  }
  throw Error('Unexpected endpoint');
};
`;
function run(ref,args=[]){
  return spawnSync(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(mock),script,...args],{
    encoding:'utf8',timeout:15_000,
    env:{PATH:process.env.PATH,GITHUB_REPOSITORY:'Alshomeli/Shooter_academylast',GITHUB_REF:ref,
      SHOOTER_TEST_PUBLISHABLE_KEY:'sb_publishable_mock_only',
      ...Object.fromEntries(roles.map(role=>['SHOOTER_TEST_'+role+'_PASSWORD','mock-secret-'+role])),
      SHOOTER_TEST_QA172_MANAGER_PASSWORD:'mock-secret-alternate'}
  });
}
test('a failed login does not skip other seven test profiles, including alternate manager; required failure remains red',()=>{
  const {status,stdout,stderr}=run('refs/heads/Staging-shooter');
  assert.equal(status,1);
  assert.equal((stdout.match(/Mock sign-in attempted/g)??[]).length,8);
  for(const role of [...roles,'ALTERNATE_MANAGER'])assert.match(stderr,new RegExp('FAIL '+role+' at login/invalid_credentials'));
  assert.match(stdout,/Required fixtures passed 0\/7/);
  assert.doesNotMatch(stdout+stderr,/mock-secret-|sb_publishable_mock_only/);
});
test('authenticated test never signs in outside the approved staging branch',()=>{
  const {status,stdout,stderr}=run('refs/heads/main');
  assert.equal(status,1);
  assert.match(stderr,/Authenticated test restricted/);
  assert.doesNotMatch(stdout,/Mock sign-in attempted/);
});
test('public check never attempts login even when test credentials are present',()=>{
  const {status,stdout}=run('refs/heads/main',['--public-only']);
  assert.equal(status,0);
  assert.match(stdout,/authenticated checks not run/);
  assert.doesNotMatch(stdout,/Mock sign-in attempted/);
});
