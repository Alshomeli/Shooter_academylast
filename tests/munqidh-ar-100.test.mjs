// Offline routing only. No credentials, network, model calls or writes.
// node --test tests/munqidh-ar-100.test.mjs (Node 24)
import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveMunqidhQuestion as route} from '../src/lib/munqidh-routing.ts';

// Each fresh question follows an unrelated topic to catch stale routing.
const groups = [
  ['manager','operations','financial','كم عدد المدربين؟|جم مدرب عندنا؟|شنو الفئات الموجودة؟|كم فريق عندنا؟|من مدرب فئة ٢٠١٦؟|منو من الموظفين حاضر؟|كم عدد الفرق؟|شنو فئات الأكاديمية؟|عطني قائمة الطاقم|كم عدد موظفي الاستقبال؟'],
  ['manager','operations','players','من سجل حضور اللاعبين؟|كم عدد طلبات التسجيل؟|عطني غياب اللاعبين|شنو آخر طلب تسجيل؟|كم لاعب سجل حضور اليوم؟|هل اكتمل تسجيل اللاعبين؟|ملخص شامل عن اللاعبين والاشتراكات|عطني تقرير شامل عن الأكاديمية بالكامل|شنو نسبة حضور الفريق؟|كم طلب انضمام لاعب معلق؟'],
  ['manager','financial','operations','كم إيرادات اليوم؟|جم اشتراك انتهى؟|منو من اللاعبين ما سدد الاشتراك؟|شكثر المصروفات؟|عطني التقرير المالي|كم رسوم الفريق؟|شنو المبالغ المستحقة؟|متى موعد السداد؟|كم لاعب دفع اليوم؟|من هم اللاعبين غير المسددين؟'],
  ['manager','players','financial','كم عدد اللاعبين؟|عطني تقييمات اللاعبين|منو أفضل لاعب؟|كم لاعب نشط؟|كم تقييم ناقص؟|من اللاعب الأكثر تحسنا؟|شنو آخر تقييم؟|قائمة اللاعبين الجدد|جم لاعب عندنا؟|شنو متوسط التقييمات؟'],
  ['manager','training','players','متى الحصة الياية؟|شنو تدريبات اليوم؟|كم حصة باجر؟|عطني جدول الحصص|جم تدريب هالأسبوع؟|متى يبدأ التدريب؟|شنو نوع الحصّة؟|هل عندنا تدريب اليوم؟|كم مدة الحصة؟|شنو آخر تدريب؟'],
  ['coach','matches','players','متى المباراة؟|شنو نتيجة المباراة؟|كم مباراة لعبنا؟|منو لاعب المباراة؟|وين مباراتنا الياية؟|هل عندنا مباراة باجر؟|شنو جدول المباريات؟|كم لاعب شارك بالمباراة؟|عطني ملخص مباراة أمس|متى تنتهي المباراة؟'],
  ['coach','players','matches','منو اللاعبين عندي؟|كم تقييم سجلت؟|عطني آخر تقييم للاعب|من أفضل لاعب عندي؟|جم لاعب بالفريق؟|شنو التقييمات الناقصة؟|قارن تقييم اللاعبين|كم لاعب غاب؟|منو اللاعب الجديد؟|شنو مستوى اللاعبين؟'],
  ['coach','training','players','عطني خطة تدريب|شنو حصصي اليوم؟|اقترح تمرين تمرير|متى تدريبي؟|شلون أرتب الإحماء؟|شنو تدريبات الحراس؟|أبي تمرين دفاع|كم مدة التمرين؟|عطني اشتراكات الأكاديمية|كم الإيرادات؟'],
  ['accountant','financial','operations','جم دفعوا اليوم؟|شنو الاشتراكات المنتهية؟|كم المتبقي؟|منو سدد؟|كم إيراد الشهر؟|عطني مصروفات الأسبوع|كم مبلغ الخصومات؟|كم عدد المدربين عندنا؟|عطني تقييم لاعب|شنو حصص باجر؟'],
  ['receptionist','operations','financial','كم طلب معلق؟|منو سجل اليوم؟|أبي قائمة الفرق|شنو مواعيد الدوام؟|جم لاعب سجل اليوم؟|وين أتابع الطلبات؟|كم طلب جديد؟|عطني إيرادات الشهر|شنو آخر مباراة؟|أبي تقييمات الفريق'],
];
const seen = new Set();
for (const [role,persona,previous,line] of groups) {
  for (const question of line.split('|')) {
    assert.ok(question && !seen.has(question),question);
    seen.add(question);
    test(role+' / '+question,()=>{
      assert.deepEqual(route(role,question,previous),{persona,prompt:question});
    });
  }
}
assert.equal(seen.size,100);
for (const follow of ['كمل','أكمل؟','تابع','عطني التفاصيل','واصل']) {
  test('follow-up / '+follow,()=>{
    assert.deepEqual(route('manager',follow,'financial'),{
      persona:'financial',prompt:'اعطني تقرير الاشتراكات والمدفوعات بالتفصيل'
    });
    for (const [role,previous,persona] of [['coach','financial','training'],['accountant','players','financial'],['receptionist','financial','operations']])
      assert.deepEqual(route(role,follow,previous),{persona,prompt:follow});
  });
}

for (const [question,persona] of [
  ['كم إجمالي اللاعبين؟','players'],
  ['كم اجمالي عدد اللاعبين؟','players'],
  ['منو ما سدد؟','financial'],
  ['من ما سدّد؟','financial'],
  ['شنو تدريبات الفريق؟','training'],
  ['متى حصة فريق الناشئين؟','training'],
  ['كم رسوم تدريب الفريق؟','financial'],
  ['كم سجل حضور تدريب الفريق؟','operations'],
  ['من مدرب الفريق؟','operations'],
  ['عطني الملخص المالي','financial'],
  ['إجمالي الماليات','financial'],
  ['شنو تدريبات الفريق؟ اليوم','training'],
]) {
  test('manager regression / '+question,()=>{
    assert.deepEqual(route('manager',question,'operations'),{persona,prompt:question});
  });
}
test('absence follow-up does not infer names from aggregate counts',()=>{
  for(const q of ['ومن منهم غائب؟','منو منهم غايب؟']){
    const result=route('manager',q,'players');
    assert.equal(result.persona,'operations');
    assert.match(result.localReply,/أسماء/);
    assert.equal(route('manager',q,'financial').localReply,undefined);
    assert.equal(route('accountant',q,'players').persona,'financial');
  }
});
