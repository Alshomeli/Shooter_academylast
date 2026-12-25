import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { receiptReplies,isMetaAttachmentUrl,receiptImageType } from '../supabase/functions/renewal-notifications-dispatch/receipt-reply.ts';
const id='1234567';
const reply={ id:'wamid.demo-id',type:'image',from:'97330000000',context:{id:'wamid.reminder'},image:{id:'12234567'} };
const wrap=(messages,phone=id)=>({object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{metadata:{phone_number_id:phone},messages}}]}]});
test('accepts one unique image only when replying to a message and to the configured number',()=>{
 assert.equal(receiptReplies(wrap([reply,reply,{...reply,type:'text'},{...reply,context:null}]),id).length,1);
 assert.deepEqual(receiptReplies(wrap([reply],'9999999'),id),[]);
 assert.deepEqual(receiptReplies(wrap([{...reply,from:'+97330000000'}]),id),[]);
 assert.deepEqual(receiptReplies(wrap([reply]),''),[]);
});
test('only fetches verified Meta attachment host and accepts bounded image file signatures',()=>{
 assert.equal(isMetaAttachmentUrl('https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=42'),true);
 for(const u of ['https://lookaside.fbsbx.com.invalid/whatsapp_business/attachments/','http://lookaside.fbsbx.com/whatsapp_business/attachments/','https://lookaside.fbsbx.com/other'])assert.equal(isMetaAttachmentUrl(u),false);
 assert.equal(receiptImageType(new Uint8Array([137,80,78,71,13,10,26,10])),'image/png');
 assert.equal(receiptImageType(new Uint8Array([255,216,255,255,217])),'image/jpeg');
 assert.equal(receiptImageType(new TextEncoder().encode('<html>payload</html>')),null);
});
test('intake is gated after verification and the migration cannot mark subscriptions paid',()=>{
 const e=readFileSync('supabase/functions/renewal-notifications-dispatch/index.ts','utf8');
 const sql=readFileSync('supabase/migrations/20261225223500_whatsapp_receipt_intake.sql','utf8');
 assert.ok(e.indexOf('if (!valid) return') < e.indexOf('env("WHATSAPP_RECEIPTS_ENABLED")==="true"'));
 assert.match(sql,/s\.status='unpaid'/);
 assert.match(sql,/from public,anon,authenticated/);
 assert.doesNotMatch(sql,/(?:update|insert into) public\.(subscriptions|transactions|payment_proofs)/i);
});
