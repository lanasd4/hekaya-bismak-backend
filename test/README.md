# الاختبارات

| النوع | المكان | النطاق | يحتاج خدمات؟ |
|---|---|---|---|
| Unit (Jest) | `test/unit/` | محرك نص القصة، الأكواد والمبالغ، أمان رفع الملفات، صلاحيات الأدوار، إعادة استخدام refresh token، حذف الحساب | لا |
| E2E (Jest) | `test/e2e/` | معاينة القصة، تبويبات المكتبة، رابط وبطاقات الصف، جداول الأدمن، تصدير وحذف الحساب | نعم |
| Smoke | `scripts/smoke-test.js` | المسار الكامل: دخول، طلب قصة، إنتاج، نشر، مشغّل، دفع، هدية | نعم |
| Concurrency | `test-concurrency.js` | عدم صرف الرصيد أو الدفع أو الهدية مرتين | نعم |

## التشغيل

تُشغَّل الأوامر من داخل مجلد `project`.

```bash
npm test                          # unit
npm run infra:up                  # PostgreSQL + Redis + Mailpit
npm run db:init && npm run db:seed
npm run build && npm run start:prod
API_URL=http://localhost:3005 npm run test:e2e
API_URL=http://localhost:3005 npm run smoke
API_URL=http://localhost:3005 npm run test:concurrency
```

**ملاحظة:** حدود المعدل محفوظة بذاكرة السيرفر (دخول 5 بالدقيقة، تسجيل 3 بالساعة)، لذلك أعد تشغيل السيرفر بين مجموعة اختبارات وأخرى، وشغّلها على قاعدة بيانات تجريبية فقط.

## غير مغطى

إرسال البريد الفعلي، المهام المجدولة (nightly / cleanup)، الاشتراك الشهري عبر الزمن، واختبارات الحمل.
