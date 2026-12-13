# Shooter Telegram operations

## الربط والاستخدام

افتح بطاقة Telegram التشغيلي في حساب شوتر وولّد رمزًا لمرة واحدة. انسخ الأمر كاملًا إلى المحادثة الخاصة مع البوت خلال عشر دقائق. لا تشارك الرمز أو ترسله إلى مجموعة. اكتب «مساعدة» لتظهر لك الأزرار المناسبة لدورك. إذا تغيّر دورك، افصل الربط القديم من المنصة وأعد الربط.

| الأمر | ما يفعله |
| --- | --- |
| `/start` أو `/help` أو `/reports` | فتح قائمة الحساب |
| `/pending` | طلبات التسجيل وإثباتات الدفع المعلّقة وروابط المراجعة للمدير |
| `/newtraining` | اختيار فريق وتاريخ ومدة ونوع الحصة ثم مراجعة الإضافة |
| `/summary` | ملخص اليوم حسب دورك |
| `/stats` | سجلات الحضور والغياب والأعذار اليوم |
| `/attendance` | فتح حصص اليوم لتسجيل الحضور |
| `/subscriptions` | اشتراكات تبدأ أو تنتهي اليوم مع حالتها |
| `/payments` | الإيرادات المسجّلة اليوم للإدارة والمحاسبة، أو اشتراكات الأبناء المدفوعة اليوم لولي الأمر |
| `/trainings` | حصص اليوم المجدولة والمكتملة والملغاة |
| `/ratings` أو `/rated` | سجل التقييمات من الأحدث أو تقييمات اليوم |
| `/schedule` | جدول الفرق الأسبوعي |
| `/status` أو `/whoami` | عرض حالة الربط أو معرّف المحادثة |
| `/link` | الربط باستخدام الأمر المنسوخ من المنصة |

اختر الحصة المفتوحة واضغط اسم كل لاعب لتعديل حالته. يمكنك تحديد الغائبين وأصحاب الأعذار أولًا ثم اختيار «الباقون حاضرون» لملء الحالات الفارغة. راجع الصفحات قبل تأكيد الحفظ. يظل التعديل مسودة لمدة عشرين دقيقة. عند تغيّر قائمة اللاعبين أو الحضور على جهاز آخر، افتح الحصة من جديد. يمكن لمدرب الفريق المسؤول اختيار «إنهاء حصة الفريق» بعد اكتمال الحضور وتأكيد الحصة المحددة.

## التنبيهات والحصص

يصل تنبيه طلب التسجيل أو إثبات الدفع إلى الحساب الإداري المحدد فقط. تجمع الرسالة عدد الطلبات وروابط المراجعة. لا تتضمن بيانات الأطفال أو صور الإيصالات. يتم اتخاذ قرار الموافقة من المنصة. بعد ساعتين من التسليم، يُرسل تذكير واحد للمعلّق بين الثامنة صباحًا والتاسعة مساءً بتوقيت البحرين. يعمل فحص التذكيرات وإعادة المحاولة كل خمس دقائق.

اكتب «إضافة حصة» واختر الفريق واليوم والمدة. تعرض النجمة أيام التدريب المعتادة. يتيح البوت اختيار نوع الحصة يدويًا أو طلب اقتراح من محاور تدريب الفريق أو الحراس. لا تُنشأ الحصة إلا بعد التأكيد، ويُمنع إنشاء حصة ثانية للفريق في اليوم نفسه عبر البوت.

## Access and data

The alert worker uses the configured private monitoring recipient and rechecks active manager membership. Delivery claims have a short lease and are acknowledged only after Telegram confirms the intended chat. The two-hour follow-up is suppressed for processed requests. Both the existing immediate registration dispatch and scheduled retry use the server-side dispatch secret from Vault.

Training type suggestions use the existing Gemini server key. The model receives duration and predefined topics, including recognized topics from up to four earlier sessions. No raw session titles, player data or team identifiers are sent. Only an allowed topic index is accepted. If both model requests fail, the interface labels its local suggestion explicitly. 


- All six reports use Bahrain local dates. Attendance counts records, including multiple sessions for one player. Training times are the team's usual times. A weekly schedule does not create training records.
- Managers have all six reports, recording, the weekly schedule and additional reports. Coaches can access their own teams, eligible players, attendance and evaluations. Assistant and goalkeeper coaches follow the existing platform scope helpers. Only the assigned team coach can explicitly close a team session.
- Accountants have financial summaries, subscriptions and payments. Receptionists see attendance and can add missing entries. Only managers and scoped coaches may correct recorded attendance.
- Parents see only their children's data, published evaluations and paid subscriptions. No transaction ledger or editing controls are exposed to parents.
- The provider command picker is shared across private chats. The inline menu filters by role. The backend rechecks current membership, chat identity and scope even for old buttons. A role change disables the old link until relinking.
- A save requires a reviewed, unexpired draft token for this chat and user. Replayed buttons and changed rosters fail closed. A draft never represents saved attendance.

## Deployment and verification

Apply the matching database migrations before the handler. Deploy only `telegram-reply` for an isolated bot release. Preserve the provider webhook and callback updates. The provider uses `verify_jwt = false` and its own secret header. The server accepts the configured webhook secret or verifies a digest against the configured Vault entry. Keep the bot token, service role key, provider secret and any legacy manager chat list on the server. A legacy allowlist entry alone grants no report access.

Test private text, command and callback routing with the Telegram tests. Check that a manager, scoped coach, parent, accountant and receptionist each see only the allowed reports. Use isolated fixtures for saves, duplicate callbacks, cross-user drafts and session completion. Do not send real credentials or personal data in tests.
## Voice notes

The Telegram bot uses Gemini for all AI operations. Configure GEMINI_API_KEY as a server secret. Only linked managers in private chats can use voice. Send /agent to start a session. Use /text or /voice for the output mode, and /forget to clear the session.

Voice notes and audio files up to 8 MiB are processed in memory. Both /listen and /retryvoice retry the manager’s own recording through Gemini. The bot validates identity before downloading a file. Read-only local reports remain available without a model.

The bot sends the complete answer to Gemini speech, converts PCM to MP3 locally, and leaves the text available if speech fails. The dispatch-authenticated voice_health action reports model metadata access, not end-to-end audio generation. Do not put keys, transcripts or provider response bodies in logs.
