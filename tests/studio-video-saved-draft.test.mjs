import assert from 'node:assert/strict';
import {test} from 'node:test';
import {isSavedVideoDraft} from '../src/lib/content-review.ts';
const saved={id:'one',version:3,sort_order:0,payload:{title:'QA',video_path:'video/qa.mp4',video:''}};
test('an exact saved version may be published without another save',()=>assert.equal(isSavedVideoDraft({...saved,payload:{video:'',video_path:'video/qa.mp4',title:'QA'}},saved),true));
test('stale or edited versions and missing data must be saved and reviewed again',()=>{
for(const draft of [{...saved,version:2},{...saved,sort_order:1},{...saved,payload:{...saved.payload,video_path:'video/other.mp4'}},{...saved,payload:{title:'QA'}}]) assert.equal(isSavedVideoDraft(draft,saved),false);
assert.equal(isSavedVideoDraft(saved),false);
});
