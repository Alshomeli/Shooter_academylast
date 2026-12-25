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
