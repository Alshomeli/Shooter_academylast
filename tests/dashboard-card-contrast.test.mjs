import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const ui=readFileSync('src/components/ui.tsx','utf8').split('export function StatCard')[1].split('interface EmptyStateProps')[0];
const dashboard=readFileSync('src/views/Dashboard.tsx','utf8').split('{/* Quick stats summary */}')[1].split('{/* Quick actions */}')[0];
function luminance(hex) {
 return [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255)
   .map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
   .reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
}
const contrast=(a,b)=>{ const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05) };
test('dashboard and subscription cards use readable title and supporting text in both themes',()=>{
 assert.equal((ui.match(/text-slate-700 dark:text-slate-200/g)||[]).length,2);
 assert.match(ui,/text-slate-900 dark:text-white/);
 assert.doesNotMatch(ui,/text-\[11px\]|text-slate-400/);
 assert.ok(contrast('#334155','#ffffff')>=4.5);
 for(const surface of ['#171b22','#10161e']) assert.ok(contrast('#e2e8f0',surface)>=4.5);
});
test('dashboard subscription summary labels use strong contrast and values can wrap',()=>{
 assert.equal((dashboard.match(/text-slate-800 dark:text-slate-100/g)||[]).length,4);
 assert.match(dashboard,/break-words leading-tight/);
 for(const surface of ['#fef2f2','#fffbeb','#eff6ff','#fff1f2']) assert.ok(contrast('#1e293b',surface)>=4.5);
 assert.ok(contrast('#f1f5f9','#251a20')>=4.5);
});

test('join fee and total are legible without changing the calculator',()=>{
 const join=readFileSync('src/views/PublicJoin.tsx','utf8');
 assert.match(join,/dark:bg-slate-950[^"]+dark:text-slate-100/);
 assert.match(join,/text-lg font-bold tabular-nums[^"]+dark:text-slate-100">\{money\(25\)\}/);
 assert.match(join,/text-xl font-black tabular-nums">\{players \? money\(players \* 25\)/);
});

test('receipt stays white in dark mode and screen-only emphasis leaves A4 layout intact',()=>{
 const css=readFileSync('src/index.css','utf8');
 assert.match(css,/\.dark \.receipt-print-root\.shooter-receipt-sheet\s*\{\s*background: #fff;/);
 assert.match(css,/@media screen \{\s*\.shooter-receipt-numbers \.shooter-receipt-value,\s*\.shooter-receipt-amount \.shooter-receipt-value/);
 assert.ok(contrast('#111827','#ffffff')>=4.5);
});
