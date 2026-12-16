import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const parent = '10000000-0000-4000-8000-000000000002';
const other = '10000000-0000-4000-8000-000000000003';

test('legitimate family receipt and own child uploads do not require private player column grants', async () => {
  const db = new PGlite();
  try {
    await db.exec(
      'create role anon; create role authenticated; create schema auth; create schema storage; create schema internal;'+
      'grant usage on schema storage,auth,internal to authenticated;'+
      "create function auth.uid() returns uuid language sql stable as $$select current_setting('test.uid',true)::uuid$$;"+
      "create function internal.current_user_role() returns text language sql stable as $$select 'parent'::text$$;"+
      'create function internal.has_role(text[]) returns boolean language sql stable as $$select true$$;'+
      'create table parents(id text primary key,user_id uuid,status text);'+
      'create table players(id text primary key,parent_id text,archived_at timestamptz,national_id text);'+
      'grant select (id,parent_id) on players to authenticated;'+
      'grant select (id,user_id,status) on parents to authenticated;'+
      'create table storage.objects(bucket_id text,name text,owner_id text);'+
      'create table player_documents(player_id text,file_path text,file_category text);'+
      'alter table storage.objects enable row level security;'+
      'alter table player_documents enable row level security;'+
      'grant insert on storage.objects,player_documents to authenticated;'+
      'create function internal.owns_player_object(p_path text) returns boolean language sql stable security definer set search_path = '+ "''" +' as $$select exists (select 1 from storage.objects where bucket_id = '+ "'player-documents'" +' and name=p_path and owner_id=auth.uid()::text)$$;'+
      "create policy verified_test_bucket on storage.objects for insert to authenticated with check (owner_id=auth.uid()::text and (bucket_id='player-documents' or (bucket_id='payment-proofs' and split_part(name,'/',1)=auth.uid()::text)));"+
      'create policy test_document_insert on player_documents for insert to authenticated with check (true);'+
      'create policy family_active_player_upload on storage.objects as restrictive for insert to authenticated with check (false);'+
      'create policy parent_document_path_integrity on player_documents as restrictive for insert to authenticated with check (false);'
    );
    await db.query("insert into parents values('own-family',$1,'active'),('other-family',$2,'active'),('inactive-family',$1,'inactive')",[parent,other]);
    await db.exec("insert into players values ('own-child','own-family',null,'private'),('other-child','other-family',null,'private'),('archived-child','own-family',now(),'private'),('inactive-child','inactive-family',null,'private')");
    await db.exec(await readFile(new URL('../supabase/migrations/20261216080226_isolate_family_storage_policy.sql', import.meta.url),'utf8'));
    const permission = (await db.query("select has_column_privilege('authenticated','public.players','archived_at','select') archive, has_column_privilege('authenticated','public.players','national_id','select') national")).rows[0];
    assert.deepEqual(permission,{archive:false,national:false});
    assert.equal((await db.query("select has_function_privilege('anon','internal.is_active_family_player(text)','execute') allowed")).rows[0].allowed,false);

    await db.query("select set_config('test.uid',$1,false)",[parent]);
    await db.exec('set role authenticated');
    const upload=(bucket,path)=>db.query('insert into storage.objects values($1,$2,$3)',[bucket,path,parent]);
    const addDocument=(id,path)=>db.query("insert into player_documents values($1,$2,'photo')",[id,path]);
    await upload('payment-proofs',parent+'/family/synthetic.pdf');
    await upload('player-documents','own-child/photo.jpg');
    await addDocument('own-child','own-child/photo.jpg');
    for(const child of ['other-child','archived-child','inactive-child']) {
      await assert.rejects(upload('player-documents',child+'/photo.jpg'), {code:'42501'});
    }
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int n from storage.objects')).rows[0].n,2);
    assert.equal((await db.query('select count(*)::int n from player_documents')).rows[0].n,1);
  } finally { await db.close(); }
});
