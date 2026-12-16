import { test } from "node:test";
import assert from "node:assert/strict";
import { deletePlayerDocument, removeObjectIdempotently } from "../supabase/functions/delete-player-file/core.ts";
const manager = { id:"manager", role: "manager", status: "active" };
const coach = { id:"lead", role:"coach", status:"active", coachKind:"team" };
const row = { id: "doc-test", player_id: "player-test", file_path: "player-test/test.pdf" };
function fixture(overrides = {}) {
  const calls = [];
  const deps = {
    findDocument: async () => row,
    directCoachId: async () => coach.id,
    ownsFamilyUpload: async () => false,
    isUnlinkedLegacyFile: async () => false,
    findPromotedRegistrationLink: async () => null,
    removeObject: async () => { calls.push("storage"); },
    deleteMetadata: async () => { calls.push("metadata"); },
    ...overrides
  };
  return { calls, deps };
}
test("storage failure preserves metadata", async () => {
  const {calls,deps}=fixture({removeObject:async()=>{throw Error("storage failure")}});
  const result=await deletePlayerDocument(row.id,manager,deps);
  assert.equal(result.status,502);
  assert.deepEqual(calls,[]);
});
test("successful deletion uses storage before metadata", async () => {
  const {calls,deps}=fixture();
  assert.equal((await deletePlayerDocument(row.id,manager,deps)).status,200);
  assert.deepEqual(calls,["storage","metadata"]);
});
test("metadata failure can be retried after confirmed object absence", async () => {
  let exists=true, fail=true, deleted=false;
  const {deps}=fixture({
    removeObject:()=>removeObjectIdempotently(async()=>{if(!exists)throw {statusCode:404}; exists=false;},async()=>exists),
    deleteMetadata:async()=>{if(fail)throw Error("database failure");deleted=true;}
  });
  assert.equal((await deletePlayerDocument(row.id,manager,deps)).status,500);
  assert.equal(deleted,false);
  fail=false;
  assert.equal((await deletePlayerDocument(row.id,manager,deps)).status,200);
  assert.equal(deleted,true);
});
test("404 is not accepted if object still exists", async()=>{
  await assert.rejects(()=>removeObjectIdempotently(async()=>{throw {statusCode:404}},async()=>true));
});
test("role alone cannot grant family deletion or extend staff privileges",async()=>{
  for(const staff of [null,{...coach,coachKind:"assistant"},{...coach,coachKind:"goalkeeper"},
    {...coach,status:"inactive"},{...manager,status:"inactive"},
    ...["parent","accountant","receptionist"].map(role=>({...manager,role}))]){
    const {calls,deps}=fixture();
    assert.equal((await deletePlayerDocument(row.id,staff,deps)).status,403);
    assert.deepEqual(calls,[]);
  }
});
test("coach assignment comes from the document player and fails closed", async () => {
  for (const assigned of [null, "another", coach.id]) {
    const {calls,deps} = fixture({directCoachId:async playerId=>{
      assert.equal(playerId,row.player_id);
      return assigned;
    }});
    const allowed = assigned === coach.id;
    assert.equal((await deletePlayerDocument(row.id,coach,deps)).status,allowed ? 200 : 403);
    assert.deepEqual(calls,allowed ? ["storage","metadata"] : []);
  }
  const {calls,deps}=fixture({directCoachId:async()=>{throw Error("lookup")}});
  assert.equal((await deletePlayerDocument(row.id,coach,deps)).status,500);
  assert.deepEqual(calls,[]);
});
test("wrong player path is rejected",async()=>{
  const {calls,deps}=fixture({findDocument:async()=>({...row,file_path:"other-player/test.pdf"})});
  assert.equal((await deletePlayerDocument(row.id,manager,deps)).status,403);
  assert.deepEqual(calls,[]);
});
test("promoted registration path requires matching application and child linkage",async()=>{
  const a="11111111-1111-1111-1111-111111111111",c="22222222-2222-2222-2222-222222222222";
  const promoted={...row,file_path:"applications/"+a+"/"+c+"/33333333-3333-3333-3333-333333333333.pdf"};
  const link={applicationId:a,childId:c,approvedPlayerId:row.player_id,linkedChildId:c,linkedChildApplicationId:a,linkedChildApprovedPlayerId:row.player_id};
  const {calls,deps}=fixture({findDocument:async()=>promoted,findPromotedRegistrationLink:async()=>({...link,linkedChildApprovedPlayerId:"wrong-player"})});
  assert.equal((await deletePlayerDocument(row.id,manager,deps)).status,403);
  assert.deepEqual(calls,[]);
  deps.findPromotedRegistrationLink=async()=>null;
  deps.isUnlinkedLegacyFile=async()=>true;
  assert.equal((await deletePlayerDocument(row.id,coach,deps)).status,403);
  assert.deepEqual(calls,[]);
  assert.equal((await deletePlayerDocument(row.id,manager,deps)).status,200);
  deps.findPromotedRegistrationLink=async()=>link;
  assert.equal((await deletePlayerDocument(row.id,coach,deps)).status,200);
  assert.equal((await deletePlayerDocument(row.id,manager,deps)).status,200);
});

test("family removal checks the exact file, including approved registration uploads", async () => {
  const family={id:"parent",role:"parent",status:"active"};
  const a="11111111-1111-1111-1111-111111111111", c="22222222-2222-2222-2222-222222222222";
  const promoted={...row,file_path:"applications/"+a+"/"+c+"/33333333-3333-3333-3333-333333333333.jpg"};
  const link={applicationId:a,childId:c,approvedPlayerId:row.player_id,linkedChildId:c,linkedChildApplicationId:a,linkedChildApprovedPlayerId:row.player_id};
  for(const file of [row,promoted]) {
    for(const owned of [false,true]) {
      const {calls,deps}=fixture({findDocument:async()=>file,findPromotedRegistrationLink:async()=>link,
        ownsFamilyUpload:async actual=>{assert.deepEqual(actual,file);return owned;}});
      assert.equal((await deletePlayerDocument(file.id,family,deps)).status,owned?200:403);
      assert.deepEqual(calls,owned?["storage","metadata"]:[]);
    }
  }
  const {calls,deps}=fixture({ownsFamilyUpload:async()=>true});
  assert.equal((await deletePlayerDocument(row.id,{...family,status:"inactive"},deps)).status,403);
  deps.findDocument=async()=>promoted;
  deps.isUnlinkedLegacyFile=async()=>true;
  assert.equal((await deletePlayerDocument(row.id,family,deps)).status,403);
  deps.findDocument=async()=>row;
  deps.ownsFamilyUpload=async()=>{throw Error("unavailable")};
  assert.equal((await deletePlayerDocument(row.id,family,deps)).status,500);
  assert.deepEqual(calls,[]);
});
