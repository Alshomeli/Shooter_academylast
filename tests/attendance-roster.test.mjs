import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attendanceRoster, canSelectAttendanceCategory, attendanceCategoryId } from '../src/lib/attendance-roster.ts';
import { mapTeam } from '../src/lib/db-mappers.ts';
const gk = {id:'keepers',categoryKind:'goalkeeper'};
const age = {id:'u11',categoryKind:'team'};
const scoped = [
 {id:'a',teamId:'u11',position:'حارس مرمى'},
 {id:'b',teamId:'u9',position:'حارس'},
 {id:'c',teamId:'u13',position:' GK '},
 {id:'d',teamId:'u15',position:'Goalkeeper'},
 {id:'e',teamId:'u7',position:'gk'},
 {id:'f',teamId:'u11',position:'defender'},
 {id:'g',teamId:'u9',position:'midfielder'}
];
const trainings=[{id:'gk-session',teamId:'keepers'},{id:'age-session',teamId:'u11'}];

test('maps the explicit database category type, not the display name',()=>{
 const raw={id:'keepers',name:'أي اسم',age_group:'U-open',coach_id:'',training_days:[],training_time:'',pitch_number:''};
 assert.equal(mapTeam({...raw,category_kind:'goalkeeper'}).categoryKind,'goalkeeper');
 assert.equal(mapTeam(raw).categoryKind,'team');
});
test('goalkeeper session shows five scoped keepers from different age categories without moving them',()=>{
 const before = structuredClone(scoped);
 assert.deepEqual(attendanceRoster(gk,scoped,trainings).map(p=>p.id),['a','b','c','d','e']);
 assert.deepEqual(scoped,before);
 assert.deepEqual(attendanceRoster(age,scoped,trainings).map(p=>p.id),['a','f']);
});
test('no visible goalkeeper training means no category selection or roster',()=>{
 assert.equal(canSelectAttendanceCategory(gk,[trainings[1]]),false);
 assert.deepEqual(attendanceRoster(gk,scoped,[trainings[1]]),[]);
 assert.deepEqual(attendanceRoster(undefined,scoped,trainings),[]);
 assert.deepEqual(attendanceRoster(gk,[],trainings),[]);
});
test('attendance history matches actual training category; legacy rows fall back to registered age group',()=>{
 assert.equal(attendanceCategoryId({sessionType:'training',trainingId:'gk-session'},scoped[0],trainings,[]),'keepers');
 assert.equal(attendanceCategoryId({sessionType:'training'},scoped[0],trainings,[]),'u11');
 assert.equal(attendanceCategoryId({sessionType:'match',matchId:'m'},scoped[0],trainings,[{id:'m',teamId:'u11'}]),'u11');
});