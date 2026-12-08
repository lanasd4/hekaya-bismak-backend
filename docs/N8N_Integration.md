# ربط n8n بالباك إند (دورة الإنتاج)

هذا الملف هو **الاتفاق بين الباك والداشبورد وn8n والفرونت**: الحالات، الصلاحيات، والـ endpoints. التوثيق التفاعلي: `/docs` (القسم **Automation (n8n)**).

| الجهة | مسؤوليتها |
|---|---|
| **الباك** | البيانات والصلاحيات وحالات الطلب |
| **الداشبورد** | الإدارة والمراجعة (المحرر والأدمن والراوي) |
| **n8n** | توليد النص ثم الصوت والغلاف |
| **الفرونت** | تجربة المستخدم وعرض القصص |

> الفيديو غير مدعوم حالياً. عند إضافته نضيف حقل `videoPath` ومرحلة، وباقي الحالات تبقى كما هي.

## 1. الدخول

**n8n لا يسجّل دخولاً كمستخدم.** يرسل مفتاح الخدمة بكل طلب:

```
x-automation-key: <AUTOMATION_API_KEY>
```

- المفتاح متغير بيئة على السيرفر (`AUTOMATION_API_KEY`، 32 حرفاً فأكثر). على Render تجدونه في **Environment** للخدمة، وصاحب n8n يحفظه بـ Credentials (Header Auth).
- يفتح مسارات `/automation/*` فقط، ولا ينفع بمسارات المستخدمين.
- لا يوجد تجديد توكن: لذلك لا تتعارض عدة workflows تعمل معاً. (تجديد توكن المستخدم يُستخدم مرة واحدة، فالتجديد المتزامن يُنهي كل الجلسات.)
- تبديل المفتاح: غيّروا المتغير ثم حدّثوه في n8n.
- بدون مفتاح على السيرفر: المسارات ترجع **503**. مفتاح خاطئ: **401**.

حسابات الاختبار: `admin@hekaya.local` و`editor@hekaya.local` (المحرر والراوي والأدمن لهم نفس صلاحيات المراجعة).

## 2. الحالات

قيم الحالة في الـ API نصوص صغيرة بالإنجليزي:

| الحالة | المعنى | تظهر في |
|---|---|---|
| `draft` | مسودة عند الأهل (لا رصيد، لا يراها n8n ولا الداشبورد) | الموقع |
| `pending` | أُرسل، ينتظر n8n لكتابة النص | |
| `generating_script` | n8n حجزه وهو يكتب النص | |
| `script_review` | النص جاهز، مراجع يقرأ ويعدّل ويوافق | الداشبورد |
| `generating_media` | وُوفق على النص، n8n يولّد الصوت والغلاف | |
| `media_review` | الصوت والغلاف جاهزان، مراجع يعاين | الداشبورد |
| `published` | نُشرت (في مكتبة المستخدم، أو كنموذج للصفحة الرئيسية) | |
| `failed` | فشل التوليد: `failedStage` (`script` أو `media`) و`failureReason` | الداشبورد |
| `cancelled` | أُلغي والرصيد رجع | |

### الانتقالات ومن ينفذها

| من | إلى | من ينفذه | endpoint |
|---|---|---|---|
| `draft` | `pending` | الأهل | `POST /requests/{id}/submit` (أو `POST /requests`) |
| `pending` | `generating_script` | n8n | `POST /automation/claim` `{stage:"script"}` |
| `generating_script` | `script_review` | n8n | `POST /automation/requests/{id}/script` |
| `script_review` | `generating_media` | مراجع | `POST /production/requests/{id}/script/approve` |
| `script_review` | `pending` | مراجع | `POST /production/requests/{id}/script/regenerate` `{note}` |
| `generating_media` | (حجز) | n8n | `POST /automation/claim` `{stage:"media"}` |
| `generating_media` | `media_review` | n8n | `POST /automation/requests/{id}/media` |
| `media_review` | `published` | مراجع | `POST /production/requests/{id}/media/approve` |
| `media_review` | `generating_media` | مراجع | `POST /production/requests/{id}/media/reject` `{note}` |
| `generating_*` | `failed` | n8n | `POST /automation/requests/{id}/fail` `{reason}` |
| `failed` | المرحلة التي فشلت | مراجع | `POST /production/requests/{id}/retry` |
| `pending` / `script_review` / `media_review` / `failed` | `cancelled` | مراجع، أو الأهل (`pending` و`script_review` و`failed`) | `POST /production/requests/{id}/cancel` أو `POST /requests/{id}/cancel` |

كل انتقال **تحديث شرطي** على الحالة: الضغط المزدوج أو طلبان متزامنان لا يحرّكان الطلب مرتين، والثاني يرجع **409**.

### حدود وقواعد

| القاعدة | القيمة |
|---|---|
| مهلة حجز n8n للطلب | 15 دقيقة (`AUTOMATION_LEASE_MINUTES`). بعدها يُسلَّم لتشغيل آخر |
| حجوزات المرحلة الواحدة قبل الفشل | 5 (`AUTOMATION_MAX_ATTEMPTS`) |
| إعادة توليد النص، وإعادة توليد الوسائط | 3 مرات لكل منهما (`MAX_REGENERATIONS`) |
| إعادة المحاولة لطلب فاشل من الداشبورد | 3 (`MAX_RETRIES`)، بعدها يجب الإلغاء |
| الرصيد | يُصرف عند الإرسال، ويرجع عند الإلغاء. الفشل وحده لا يرجعه (يمكن إعادة المحاولة) |
| طلب الأدمن لمستخدم | لا يصرف من رصيده (إلا `spendCredit: true`) |

## 3. workflowان جاهزان (مجلد [`n8n/`](../n8n/README.md))

جاهزان للاستيراد، واتجرّبا على n8n 3.5.4 ضد الباك: الدورة كاملة، وفشل وإعادة محاولة، والتشغيل التلقائي كل دقيقة. وضعهما الافتراضي `mock` (بدون أي خدمة خارجية). التصميم:

**أ) النص**
1. Schedule Trigger كل دقيقة.
2. HTTP Request: `POST /automation/claim` بـ `{"stage":"script","limit":3}`.
3. Split Out على `data.items`.
4. توليد النص (يأخذ `template.body` و`suggestedScript` و`personalization` و`values` و`reviewerNote`).
5. HTTP Request: `POST /automation/requests/{{requestId}}/script` بـ `{"text":"..."}`.
6. عند أي خطأ: `POST /automation/requests/{{requestId}}/fail` بـ `{"reason":"..."}`.

**ب) الوسائط**
1. Schedule Trigger كل دقيقة.
2. `POST /automation/claim` بـ `{"stage":"media","limit":2}`.
3. تحويل `approvedScript` إلى صوت بصوت `voice.voiceId`، وتوليد غلاف من `artStyle` و`cover.color`.
4. `POST /automation/requests/{{requestId}}/media` كـ `multipart/form-data` بالحقول `audio` و`cover` و`durationSeconds`.
5. عند الخطأ: `fail`.

## 4. الـ Endpoints

### `POST /automation/claim`
يحجز الطلبات التالية لمرحلة. **لا يحصل عليها أحد غيرك**.

```json
{ "stage": "script", "limit": 3 }
```
```json
{
  "stage": "script", "leaseMinutes": 15,
  "items": [{
    "requestId": 60, "status": "generating_script", "stage": "script", "attempt": 1,
    "kind": "admin_for_user", "language": "ar", "durationMinutes": 4,
    "personalization": { "child_name": "ليلى", "gender": "girl", "friend_name": "فهد", "pet_name": "جوجو", "pet_type": "قطة", "city": "دمشق", "interest": "ديناصورات", "dedication": "مع حب جدتها" },
    "template": { "id": 6, "title": "...", "summary": "...", "body": "..." },
    "suggestedScript": "النص الجاهز من القالب بعد ملء الأسماء",
    "values": ["الصدق"],
    "voice": { "id": 3, "displayName": "الجد حكيم", "dialect": "فصحى", "voiceId": null },
    "music": null,
    "artStyle": { "id": 1, "code": "pixar-3d", "name": "...", "description": "..." },
    "cover": { "color": "#3a2fd1", "nameOnCover": true },
    "approvedScript": null,
    "reviewerNote": null,
    "regenerations": { "script": 0, "media": 0 }
  }]
}
```
- `stage: "media"` يرجع نفس الشكل و`approvedScript` فيه النص المعتمد.
- `reviewerNote` ملاحظة المراجع عند طلب الإعادة.
- `kind`: `customer` أو `admin_for_user` أو `sample` (نموذج للصفحة الرئيسية).
- `voice.voiceId` يضبطه الأدمن: `PATCH /manage/narrators/{id}` `{ "voiceId": "..." }`.

### `GET /automation/requests/{id}`
قراءة طلب بدون حجزه (للتحقق من حالته).

### `POST /automation/requests/{id}/script`
```json
{ "text": "النص الكامل (50 حرفاً على الأقل)" }
```
يرجع `{ "requestId": 60, "status": "script_review" }`. إن لم يكن الطلب `generating_script` (ألغي، أو سُلِّم لغيرك بعد المهلة، أو أُجيب سابقاً): **409** مع الحالة الحالية.

### `POST /automation/requests/{id}/media`
`multipart/form-data`:

| الحقل | القيود |
|---|---|
| `audio` | mp3 أو m4a أو wav، حتى 60MB. يُفحص محتوى الملف الفعلي |
| `cover` | jpg أو png أو webp، حتى 8MB |
| `durationSeconds` | عدد صحيح من 10 إلى 3600 (السيرفر لا يقيس الملف) |

```
curl -X POST "$API/automation/requests/60/media" -H "x-automation-key: $KEY" \
  -F "audio=@story.wav" -F "cover=@cover.png" -F "durationSeconds=120"
```
يرجع `{ "status": "media_review" }`. أحد الملفين ناقص أو ملف مزيف: **400**.

### `POST /automation/requests/{id}/fail`
```json
{ "reason": "The text service returned an error" }
```
يرجع `{ "status": "failed", "failedStage": "script" }`.

## 5. للداشبورد (حساب أدمن أو محرر أو راوي)

| الوظيفة | endpoint |
|---|---|
| ما ينتظر مراجعة (نص، وسائط، فاشل) | `GET /production/queue` (و`?status=` و`?kind=`) |
| تفاصيل طلب: النص، الوسائط، الفشل، الإعادات المتبقية، سجل القرارات | `GET /production/requests/{id}` |
| تعديل النص | `PATCH /production/requests/{id}/script` `{scriptText}` |
| الموافقة / إعادة التوليد | `POST .../script/approve` و`POST .../script/regenerate` |
| معاينة الصوت والغلاف | `GET .../audio` و`GET .../cover` (بالتوكن) |
| نشر / رفض الوسائط | `POST .../media/approve` و`POST .../media/reject` |
| إعادة محاولة / إلغاء | `POST .../retry` و`POST .../cancel` |
| كل الطلبات مع النوع والفشل | `GET /admin/story-requests` |
| توليد قصة لمستخدم | `POST /admin/story-requests` `{userId, childId, templateId, narratorId, ...}` |
| توليد نموذج للصفحة الرئيسية | `POST /admin/sample-requests` `{heroName, templateId, narratorId, ...}` |
| إدارة النماذج (إخفاء، إظهار، حذف) | `PATCH` و`DELETE /manage/samples/{id}` |

عند نشر طلب من نوع `sample` يصبح **نموذجاً فعّالاً** في `GET /samples` (ملفاته عامة) بدل مكتبة مستخدم.

## 6. للفرونت

- الطلب يرجع بحالته: `GET /requests/{id}` و`GET /library` (فيه `status` و`phase` من 6 و`failedStage`).
- بعد النشر: `GET /library` و`GET /stories/{id}` فيهما `audioUrl` و`coverUrl` (يحتاجان توكن)، وللتشغيل بدون توكن رابط القصة العام `/l/{code}`.
- النص لا يظهر للأهل إلا بعد النشر.
- زر الإرسال: عطّلوه بعد أول ضغطة. أو استخدموا `submit: false` ثم `POST /requests/{id}/submit` (يرجع 409 عند التكرار).

## 7. البيانات التي تذهب إلى n8n

الاسم والجنس والصديق والحيوان والمدينة والاهتمام والإهداء، مع اختيارات القصة. **لا عمر، ولا اسم الأهل، ولا إيميل أو هاتف.** لأن هذه بيانات أطفال تصل لأدوات خارجية، يجب أن يعرف صاحب n8n أين يعمل ومن يرى سجلاته وإلى أي خدمة يرسل النص، وأن تُحدَّث سياسة الخصوصية.

## 8. تجربة الدورة بدون n8n

```bash
cd project
npm run n8n:simulate -- --create    # ينشئ طلباً تجريبياً ويجيب كأنه n8n
```
ثم من الداشبورد أو Swagger: وافقوا على النص، ثم شغّلوا المحاكي مرة أخرى (`npm run n8n:simulate -- --once`) ليجيب بالصوت والغلاف، وبعدها عاينوا وانشروا. (للتشغيل المحلي فقط: يحتاج المفتاح من `.env`.)

الاختبار الآلي للدورة كاملة: `npm run smoke` و`npm run test:e2e`.

## 9. متغيرات البيئة

| المتغير | الافتراضي | |
|---|---|---|
| `AUTOMATION_API_KEY` | — | مفتاح n8n، 32 حرفاً فأكثر |
| `AUTOMATION_LEASE_MINUTES` | 15 | مهلة الحجز |
| `AUTOMATION_MAX_ATTEMPTS` | 5 | حجوزات المرحلة قبل الفشل |
| `MAX_REGENERATIONS` | 3 | إعادات التوليد |
| `MAX_RETRIES` | 3 | إعادات المحاولة للفاشل |

## 10. حدود النسخة الحالية

- الملفات على قرص السيرفر. على Render المجاني **تُمسح عند كل نشر أو إعادة تشغيل**، فالقصص المنشورة تفقد ملفاتها. للإنتاج: تخزين سحابي أو قرص دائم.
- لا يوجد إشعار لحظي للواجهة: تسأل عن حالة الطلب بشكل دوري (polling).
- نصوص مراجعات النص (النسخ السابقة) لا تُحفظ، فقط القرارات في `quality_reviews`.
