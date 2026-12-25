import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseShopPrice,validShopProduct,demoShopProducts} from '../src/lib/academy-shop.ts';
test('product price and publishing metadata are validated',()=>{
 assert.equal(parseShopPrice('٢٥٫٣٧٥'),25.375);
 for(const invalid of ['0','-1','3.0009','', 'Infinity', 2])assert.equal(parseShopPrice(invalid),null);
 assert.ok(demoShopProducts.every(x=>validShopProduct(x.payload)));
 assert.equal(validShopProduct({...demoShopProducts[0].payload,availability:''}),false);
});
test('store uses only published products while admin fixtures cannot open orders',()=>{
 const content=readFileSync('src/lib/site-content.ts','utf8');
 const join=readFileSync('src/views/PublicJoin.tsx','utf8');
 const component=readFileSync('src/components/AcademyShop.tsx','utf8');
 const studio=readFileSync('src/views/SiteContent.tsx','utf8');
 assert.match(content,/from\('academy_content_public'\)[\s\S]*?\.eq\('kind','product'\)/);
 assert.match(component,/demo\|\|p.availability!=='available'/);
 assert.match(join,/<PublicAcademyShop lang=\{lang\}/);
 assert.doesNotMatch(join,/demoShopProducts|AcademyShopDemo/);
 assert.match(studio,/activeRole!=='manager'/);
 assert.match(studio,/AcademyShopDemo lang/);
});

test('sample editor copies both fixtures into new drafts with an explicit publish hold',()=>{
 const studio=readFileSync('src/views/SiteContent.tsx','utf8');
 assert.equal(demoShopProducts.length,2);
 assert.match(studio,/demoShopProducts\.map\(sample=>/);
 assert.match(studio,/id:crypto\.randomUUID\(\),kind:'product',payload:\{\.\.\.sample\.payload,demo_sample:'true'\}/);
 assert.match(studio,/setIsNew\(true\);setPreview\(null\)/);
 assert.match(studio,/!isSampleProduct && hasReviewedCurrentDraft/);
 assert.match(studio,/setField\('demo_sample','false'\)/);
});
test('sample rows are filtered out on reads and guarded before the publishing RPC',()=>{
 const content=readFileSync('src/lib/site-content.ts','utf8');
 assert.match(content,/filter\(item=>item\.payload\.demo_sample!=='true'\)/);
 assert.match(content,/if \(visible && item\.kind === 'product' && item\.payload\.demo_sample === 'true'\) throw new Error[^\n]*\n\s*const \{ error \} = await supabase\.rpc\('publish_academy_content'/);
});
