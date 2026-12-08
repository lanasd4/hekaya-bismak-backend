# n8n لحكاية باسمك

workflowان جاهزان للاستيراد. يتواصلان مع الباك بمفتاح خدمة، ولا يحتاجان أي حساب خارجي ليشتغلا (الوضع الافتراضي `mock`).

| الملف | يعمل |
|---|---|
| `workflows/hekaya-1-script.json` | كل دقيقة: يحجز الطلبات (`pending`) ويكتب النص ويسلّمه ← `script_review` |
| `workflows/hekaya-2-media.json` | كل دقيقة: يحجز الطلبات الموافَق على نصها (`generating_media`) ويولّد الصوت والغلاف ويسلّمهما ← `media_review` |

المراجعة (الموافقة على النص، ثم نشر القصة) من **الداشبورد**، مو من n8n. العقد الكامل: [docs/N8N_Integration.md](../docs/N8N_Integration.md).

## الوضعان

| الوضع | شو بيصير | بيانات الطفل |
|---|---|---|
| `mock` (الافتراضي) | النص = القالب بعد ملء الأسماء، والصوت لحن قصير، والغلاف صورة بلون الغلاف | **ما بتخرج من n8n** |
| `openai` | نموذج لغة يكتب القصة، وتحويل نص إلى صوت، ونموذج صور للغلاف | الاسم والصديق والحيوان والمدينة والاهتمام **بتروح لـ OpenAI** |

**اللي اتجرّب فعلياً** (n8n 3.5.4 ضد الباك): وضع `mock` بالدورة كاملة: حجز، نص، صوت وغلاف، مراجعة، نشر، ومسار الفشل وإعادة المحاولة، والتشغيل التلقائي كل دقيقة. **وضع `openai` لم يُجرَّب** بمفتاح حقيقي، وهو مكتوب حسب وثائق الخدمة. غيّروا أسماء النماذج بعقدة **Settings** إذا تغيّرت.

## التشغيل

1. `cp .env.example .env` واملؤوا `N8N_ENCRYPTION_KEY` (احفظوه).
2. `docker compose up -d` ثم افتحوا http://localhost:5678 وأنشئوا حساب المالك.
3. **أنشئوا الـ Credential** (مرة وحدة): *Credentials* ثم *Create* ثم **Header Auth**
   - Name: `Hekaya automation key`
   - Header Name: `x-automation-key`
   - Header Value: قيمة `AUTOMATION_API_KEY` (على Render: Environment للخدمة)
4. **استوردوا الـ workflows:** *Workflows* ثم *Import from file*، وكرّروها للملفين.
5. بكل workflow:
   - افتحوا عقدة **Settings** وغيّروا `baseUrl` إذا لزم (الافتراضي: السيرفر المنشور).
   - بالعقد الزرقاء (HTTP) اختاروا الـ Credential `Hekaya automation key`.
   - اضغطوا **Execute workflow** لتجربة، ثم فعّلوا **Active**.

استيراد بسطر واحد بدل الواجهة:
```bash
docker compose exec n8n n8n import:workflow --separate --input=/workflows
```

## قبل ما توجّهوه للسيرفر المنشور
- النسخة الجديدة من الباك لازم تكون منشورة على Render (فيها `/automation`).
- مفتاح الخدمة: Render ← الخدمة ← **Environment** ← `AUTOMATION_API_KEY`.

## للتجربة السريعة
أنشئوا طلباً من الداشبورد (أو `POST /admin/story-requests`)، شغّلوا workflow 1 فبيصير `script_review`. وافقوا على النص، شغّلوا workflow 2 فبيصير `media_review`، عاينوا وانشروا.

## ملاحظات
- **n8n لازم يبقى شغال دايماً** حتى تنأخذ الطلبات. على استضافة بتنيّم الخدمة (متل الخطة المجانية) ما رح يشتغل الجدول الزمني.
- كل workflow يعمل **كل دقيقة** ويحجز حتى `claimLimit` طلبات (3). إذا انهار التشغيل، الباك بيسلّم الطلب لتشغيل تاني بعد 15 دقيقة.
- أي خطأ بالتوليد: عقدة **Report failure** بتبلّغ الباك، والطلب بيصير `failed` مع السبب، والمراجع بيعيد المحاولة من الداشبورد.
- لتعديل الكود: غيّروا `code/*.js` ثم `node build.js`.

## Free AI: Gemini

In the **Settings** node of both workflows set `provider` to `gemini`, and put a free key from <https://aistudio.google.com/apikey> in `.env` as `GEMINI_API_KEY`.
Models are Settings fields (`geminiTextModel`, `geminiTtsModel`, `geminiVoice`, `geminiImageModel`); Google renames preview models often, so change them there if a call returns 404.
A narrator's `voiceId` is used as the Gemini voice when it is a Gemini voice name (for example `Puck`, `Kore`), otherwise `geminiVoice`.

**Status of this provider:** the code is tested against a local mock that returns Gemini's documented response shape (text, PCM audio, inline image). It has **not** been run against the real Gemini API yet: do one real run with a test request first.
**Privacy:** on the free tier Google may use prompts to improve its products. The script prompt contains the child's first name, friend, pet and city, so use fake data for demos.
Free-tier quotas are small (a few requests per minute for TTS and images): keep `claimLimit` at 1-3.

## Hosting n8n online

**Render free does not work:** n8n needs about 550 MB at start (measured); the free plan has 512 MB (n8n was killed for running out of memory with a 400 MB heap cap), it also sleeps after 15 minutes and has no disk. Use Render's paid plan (2 GB) or any VM with at least 1 GB (for example Oracle Cloud Always Free).

The `Dockerfile` here is for such a host. On every start it creates the credential and imports and publishes both workflows from environment variables, so nothing secret is stored in the image:

| Variable | Meaning |
|---|---|
| `N8N_ENCRYPTION_KEY` | any long random text, keep it fixed |
| `AUTOMATION_API_KEY` | the same value as on the backend |
| `HEKAYA_API_URL` | `https://hekaya-api-6e46.onrender.com` |
| `AI_PROVIDER` | `mock` (default) or `gemini` + `GEMINI_API_KEY` |
| `WEBHOOK_URL` | the public address of this n8n (so n8n knows its webhook address) |
| `NODE_OPTIONS` | `--max-old-space-size=700` on a 1 GB host |

Then set `N8N_WEBHOOK_URL=https://<your-n8n>/webhook` on the backend: every 2 minutes the backend checks for waiting requests and, only if there are some, calls `/webhook/hekaya-kick-script` and `/webhook/hekaya-kick-media` (header `x-automation-key`), which also wakes a host that sleeps. The webhook answers 403 without the key (tested).
Tested locally: image build, first start on an empty database, import, publish, and the webhook with and without the key. Not tested: a real hosted deployment and a Postgres-backed n8n (set `DB_TYPE=postgresdb` and `DB_POSTGRESDB_*` for that).

## Demo day (recommended)

Run n8n on your own laptop with `docker compose up -d` (steps above) and keep the provider on `mock`: nothing external is needed and it is the tested path.
