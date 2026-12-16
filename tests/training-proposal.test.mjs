import { test } from 'node:test';
import assert from 'node:assert/strict';
import {buildTrainingProposalPrompt,parseTrainingProposal} from '../src/lib/training-proposal.ts';
test('proposal context contains only selected team published aggregates and safe topic codes',()=>{
 const base={teamId:'TEAM-SECRET',ageGroup:'2014/2015 PRIVATE NAME',date:'2026-12-16',duration:60,ar:true};
 const sessions=[{teamId:base.teamId,title:'التسديد PRIVATE PLAYER',sessionDate:'2026-12-10'},{teamId:'OTHER',title:'دفاع',sessionDate:'2026-12-11'},{teamId:base.teamId,title:'الاستحواذ',sessionDate:'2026-12-18'}];
 const make=(playerId,technicalScore,status='published',teamId=base.teamId)=>({playerId,teamId,technicalScore,tacticalScore:null,physicalScore:null,mentalScore:null,status,evaluationDate:'2026-12-11'});
 const evaluations=[make('PRIVATE1',4),make('PRIVATE2',6),make('PRIVATE3',8),make('PRIVATE4',99,'draft'),make('PRIVATE5',99,'published','OTHER')];
 const prompt=buildTrainingProposalPrompt({...base,sessions,evaluations});
 const data=JSON.parse(prompt.slice(prompt.lastIndexOf(' {"ageGroup"')+1));
 assert.deepEqual(data.recentTopics,['finishing']);
 assert.equal(data.means.technicalScore,6);
 assert.equal(data.means.tacticalScore,null);
 assert.equal(data.ageGroup,'2014/2015');
 assert.ok(!prompt.includes('PRIVATE')&&!prompt.includes('TEAM-SECRET'));
 assert.ok(prompt.length<=1200);
});
test('parse accepts only known topic codes, retains unstructured provider responses for manual review',()=>{
 assert.deepEqual(parseTrainingProposal('TYPE: passing\nPlan'),{topicId:'passing',body:'Plan'});
 assert.deepEqual(parseTrainingProposal('TYPE: unknown\nPlan'),{topicId:undefined,body:'TYPE: unknown\nPlan'});
 assert.deepEqual(parseTrainingProposal('General proposal'),{topicId:undefined,body:'General proposal'});
});
