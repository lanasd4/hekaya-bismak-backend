# تسليم الفرونت: حكاية باسمك

## الروابط

| | الرابط |
|---|---|
| Swagger (تجربة حية) | https://hekaya-api-6e46.onrender.com/docs |
| عنوان الـ API | https://hekaya-api-6e46.onrender.com |
| فحص الحياة | https://hekaya-api-6e46.onrender.com/health |
| ملف OpenAPI | `swagger.json` في جذر المستودع (148 مساراً) |
| المستودع | https://github.com/lanasd4/hekaya-bismak-backend |
| لوحة التوثيق | `docs/` (ERD، التصميم، الصلاحيات، تكامل n8n) |

> الاستضافة مجانية على Render: بعد 15 دقيقة بلا استخدام تنام الخدمة، وأول طلب بعدها يأخذ حوالي دقيقة. افتحوا `/health` أولاً قبل أي عرض.

## الحسابات التجريبية

الإيميلات: `admin@hekaya.local`، `editor@hekaya.local`، `narrator1@hekaya.local`، `parent@hekaya.local`، `school@hekaya.local` (الأدوار: admin / editor / narrator / parent / school_admin).
كلمات السر **تُرسل لكم على حدة** من صاحبة الباك إند (غير موجودة في المستودع).

## الأساسيات

- **الصيغة:** كل رد ناجح `{ "success": true, "data": ... }`. القوائم المقسّمة: `{ success, data: [...], meta: { total, page, limit, totalPages } }` (باراميترات `page` و`limit`).
- **الأخطاء:** `{ success: false, statusCode, error, message, path, timestamp }`.
- **الدخول:** `POST /auth/login` يرجع `accessToken` (15 دقيقة) و`refreshToken` (7 أيام). أرسلوا `Authorization: Bearer <accessToken>`.
- **التجديد:** `POST /auth/refresh` بالـ`refreshToken`. التوكن يتبدّل في كل مرة: احفظوا الجديد دائماً واستخدام توكن قديم مرة ثانية يُلغي جلسات المستخدم كلها.
- **الحد:** 100 طلب بالدقيقة. CORS مفتوح.
- **الملفات:** الصوت والغلاف يُقدَّمان من `GET /stories/{id}/audio` و`/cover` (يحتاجان توكن)، وللروابط العامة `/l/{code}` و`/shared/{token}` و`/q/{token}`.

## حالات طلب القصة (`StoryRequest.status`)

`draft` ← `pending` ← `generating_script` ← `script_review` ← `generating_media` ← `media_review` ← `published`، والاستثناءات `failed` و`cancelled`.

| الحالة | معناها للمستخدم |
|---|---|
| `draft` | محفوظ ولم يُرسل |
| `pending` | أُرسل وينتظر كتابة النص |
| `generating_script` | يُكتب النص الآن |
| `script_review` | مراجع يقرأ النص |
| `generating_media` | يُصنع الصوت والغلاف |
| `media_review` | مراجع يسمع ويعتمد |
| `published` | صار في المكتبة |
| `failed` | فشل (`failedStage` + `failureReason`) والمراجع يعيد المحاولة |

**تغيير مهم:** الحالات `recording` و`audio_review` و`ready` **حُذفت**. لا تعتمدوا عليها.
لا يوجد فيديو حالياً: صوت + غلاف فقط.

## تدفّق القصة

1. اختيار القالب والراوي والموسيقى والنمط من `GET /templates` و`/narrators` و`/music` و`/art-styles`.
2. `POST /requests/preview` (معاينة) ثم `POST /requests` (مسودة) ثم `POST /requests/{id}/submit` (يخصم رصيداً أو يستخدم الاشتراك).
3. متابعة الحالة بـ`GET /requests/{id}` (استطلاع كل 10 ثوانٍ كافٍ) و`GET /notifications`.
4. عند `published` تظهر في `GET /library` و`GET /stories/{id}`.

## أهم المسارات حسب الشاشة

- **الحساب:** `/auth/register|login|refresh|logout|forgot-password|reset-password`، `/users/me`، `/children`.
- **الكتالوج:** `/categories`، `/interests`، `/narrators`، `/music`، `/art-styles`، `/samples`، `/plans`، `/templates`.
- **القصص:** `/requests`، `/library`، `/stories/{id}` (`/favorite`، `/progress`، `/rate`، `/listen`، `/share`، `/qr.svg`، `/card.svg`).
- **الدفع والرصيد:** `/credits/balance`، `/orders`، `/orders/{id}/pay`، `/subscriptions`، `/gifts/redeem`، `/addresses`.
- **البطاقات المطبوعة:** `/print-cards/mine`.
- **المدارس:** `/schools`، `/classrooms`، `/class/{code}`.
- **الإشعارات:** `/notifications`، `/notifications/unread-count`.
- **الأدمن/المراجع:** `/admin/*`، `/production/queue`، `/production/requests/{id}/...` (اعتماد النص، إعادة التوليد، اعتماد أو رفض الصوت).

القائمة الكاملة مع الحقول وأمثلة الطلبات: Swagger.

## ملاحظات

- الدفع **تجريبي** (محاكاة) وليس بوابة حقيقية.
- توليد النص والصوت يتم عبر n8n. إذا لم يكن n8n شغّالاً تبقى الطلبات `pending`. اسألوا صاحبة الباك إند قبل أي عرض.
- ملف `docs/N8N_Integration.md` فيه تفاصيل الحالات ومن يغيّرها (للمراجعين).
