# حكاية باسمك: الباك إند

| متطلب التسليم | المكان |
|---|---|
| System Design | [docs/system-design.svg](docs/system-design.svg) |
| Swagger | [swagger.json](swagger.json) (والنسخة الحية على `/docs`) |
| Project Overview | [docs/Project_Overview.md](docs/Project_Overview.md) |
| ربط n8n ودورة الإنتاج | [docs/N8N_Integration.md](docs/N8N_Integration.md) |
| workflows جاهزة لـ n8n | [n8n](n8n/README.md) |
| Database Design (ERD) | [الشرح والمخططات المبسطة](docs/Database_Design.md) ثم [المخطط الكامل](docs/erd.svg) |
| Testing | [test](test/README.md) |
| CI/CD | [.github/workflows/ci.yml](.github/workflows/ci.yml) (ونسخة GitLab: [.gitlab-ci.yml](.gitlab-ci.yml)) |
| Project Code | [project](project) |
| Performance Optimization | [docs/Performance_Optimization.md](docs/Performance_Optimization.md) |
| Role & Permission Design | [docs/roles-permissions.svg](docs/roles-permissions.svg) |
| AI Tools | [docs/AI_Tools.md](docs/AI_Tools.md) |
| القرارات الهندسية | [docs/Engineering_Decisions.md](docs/Engineering_Decisions.md) |

## البنية

```
docs/            المخططات وملفات التوثيق
project/         الكود المصدري (src, prisma, Docker)
test/            اختبارات unit و e2e
swagger.json     توثيق الـ API
n8n/             workflows جاهزة للاستيراد وتشغيل n8n
.github/         البناء والاختبار والنشر (GitHub Actions)
.gitlab-ci.yml   النسخة المقابلة لـ GitLab
```

## النسخة المنشورة

المنشورة على Render تُبنى من مستودع GitLab، وقد تكون أقدم من هذا المستودع.

- API: https://hekaya-api-6e46.onrender.com
- Swagger: https://hekaya-api-6e46.onrender.com/docs

الخطة المجانية تُنيم السيرفر عند الخمول، فأول طلب قد يتأخر دقيقة.

## التشغيل

المطلوب: Node.js 22 و Docker Desktop.

```bash
cd project
cp .env.example .env        # ثم ضع JWT_SECRET عشوائياً (32 محرفاً على الأقل)
npm ci
npm run infra:up            # PostgreSQL (5434) + Redis (6381) + Mailpit (8025)
npm run db:init             # تطبيق migrations
npm run db:seed             # بيانات تجريبية
npm run start:dev
```

المنفذ يحدده `PORT` في `.env` (الافتراضي 3000)، والتوثيق على `/docs`.

## حسابات تجريبية (للتطوير فقط)

تُنشأ من `project/prisma/seed.ts`. غيّر كلمات المرور أو لا تشغّل الـ seed على سيرفر حقيقي.
