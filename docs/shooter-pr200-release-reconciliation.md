# مطابقة إصدار Shooter Academy #200 مع سجل القاعدة

هذا سجل توثيق فقط، وليس ملف ترحيل أو أمر نشر. التطبيق الرسمي للإصدار [#200](https://github.com/Alshomeli/Shooter_academylast/pull/200) سبق توثيقه بعد الدمج في `4300387`. نجاح فحص الكتالوج يؤكد وجود الإعدادات ولا يثبت نجاح كل اعتماد مستقبلي أو سلامة كل سجل.

## خريطة التطبيق

سجّل الإنتاج تغييرات القاعدة في دفعة واحدة باسم `shooter_pr200_manager_activation_parent_privacy_document_guard`، ورقم `20261218231848`. لذلك قد لا تظهر معرّفات ملفات المصدر التالية منفردة في *سجل البيئة التي طبّقت الدفعة*:

| ملف المصدر أو الجزء | وضعه في الإصدار |
| --- | --- |
| `20261218223600_require_manager_player_status.sql` | ضمن الدفعة |
| `20261218224400_manager_only_saved_player_document_deletion.sql` | ضمن الدفعة |
| `20261219010101_scope_parent_activities_and_archived_reads.sql` | ضمن الدفعة |
| `20261219025000_activate_player_on_manager_proof_approval.sql` | ضمن الدفعة، مع صون حالة الموقوف أو المؤرشف عند اعتماد المستند |
| `20261217235651_munqidh_family_approval_boundary.sql` | استُخدم جزء الاعتماد المحصور بالمدير وغلافه وصلاحياته فقط؛ لا يُعد الملف بكامله مطبّقًا بهذه الدفعة |
| `20261219013700_studio_preserve_unchanged_video_proof.sql` | خارج هذه الدفعة؛ لا يُفعّل حارس مدة الفيديو ضمن هذا الإصدار |

خدمة حذف المستندات أُطلقت منفصلة عن دفعة القاعدة. تغيير واجهة بولت كان منفصلًا عن الاثنين. لا تعِد نشر أي منهما لمجرد المطابقة.

## قاعدة العمل في الإصدار القادم

1. افحص السجل وكائنات الإصدار على البيئة الصحيحة بالقراءة فقط، دون قراءة أسماء أو ملفات أو بيانات مدفوعات.
2. إذا ظهرت الدفعة وتطابقت العلامات السبعة، لا تعِد تشغيل هذه الملفات على البيئة نفسها، ولا تعلّم ملفات أخرى كمطبّقة بالنيابة عنها. احتفظ بالتسلسل الأصلي للبيئات الجديدة.
3. إذا غابت علامة أو تعارض السجل مع الكائنات، أوقف النشر التلقائي لهذي الحزمة حتى تتم مراجعة الفرق. لا تستخدم إصلاح سجل الترحيلات أو دفع جميع الملفات لحل التعارض تلقائيًا.
4. المقارنة لا تبرر ترحيل #199 كاملًا أو تشغيل مهام مجدولة، ولا تمنح إذنًا للدمج أو لتغيير أي بيئة.

### استعلام تحقق للقراءة فقط

نتيجة كل علامة على البيئة المطابقة هي `true`. لا يتضمن الاستعلام قراءة لسجلات اللاعبين أو الإيصالات.

```sql
with expected(name, present) as (
  values
    ('release batch registered', exists (
      select 1 from supabase_migrations.schema_migrations
      where version = '20261218231848'
        and name = 'shooter_pr200_manager_activation_parent_privacy_document_guard'
    )),
    ('manager status guard', exists (
      select 1 from pg_trigger where tgrelid = 'public.players'::regclass
        and tgname = 'require_manager_player_status' and tgenabled = 'O'
    )),
    ('broad paid-subscription activation removed', not exists (
      select 1 from pg_trigger where tgrelid = 'public.subscriptions'::regclass
        and tgname = 'activate_paid_player' and tgenabled <> 'D'
    )),
    ('manager proof activation triggers',
      2 = (select count(*) from pg_trigger
           where tgname in ('activate_after_manager_individual_proof','activate_after_manager_family_proof')
             and tgrelid in ('public.payment_proofs'::regclass,'public.family_payment_receipts'::regclass)
             and tgenabled = 'O')),
    ('restricted parent and saved-file policies',
      3 = (select count(*) from pg_policies
           where (schemaname = 'public' and tablename = 'players' and policyname = 'parent_players_hide_archived')
              or (schemaname = 'public' and tablename = 'player_documents' and policyname = 'player_saved_document_rows_delete_manager')
              or (schemaname = 'storage' and tablename = 'objects' and policyname = 'player_saved_objects_delete_manager'))),
    ('checked family approval is in place', coalesce(
      pg_get_functiondef(to_regprocedure('public.approve_family_payment_receipt(uuid,numeric)'))
        like '%internal.approve_family_payment_receipt_checked%', false
    )),
    ('archived and suspended players stay out of proof activation', coalesce(
      pg_get_functiondef(to_regprocedure('internal.activate_player_from_manager_proof(text,text)'))
        like '%archived_at%status=''suspended''%', false
    ))
)
select name, present from expected order by name;
```
