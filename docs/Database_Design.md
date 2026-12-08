# تصميم قاعدة البيانات

PostgreSQL 16 مع Prisma. المخطط الكامل بكل الأعمدة في [erd.svg](erd.svg)، وهو مولّد من [schema.prisma](../project/prisma/schema.prisma). هذا الملف يشرحه على مراحل: الصورة الأساسية أولاً، ثم كل قسم وحده.

## 1. الصورة الأساسية

الفكرة كلها في سطر: **ولي الأمر يشتري رصيداً، ويطلب به قصة لطفله، فتُنتج وتظهر في مكتبته.**

```mermaid
erDiagram
    users ||--o{ children : "له"
    users ||--o{ orders : "يشتري"
    orders ||--|{ order_items : "تحوي"
    pricing_plans ||--o{ order_items : "باقة"
    users ||--o{ credits : "رصيد"
    children |o--o{ story_requests : "بطل"
    credits |o--o{ story_requests : "يُصرف على"
    story_templates ||--o{ story_requests : "قالب"
    narrators ||--o{ story_requests : "راوٍ"
    story_requests ||--o| stories : "تنتج"
```

طريقة القراءة: `||` تعني واحداً بالضبط، و`o{` تعني صفراً أو أكثر.

## 2. الأقسام

### الحسابات والأطفال

```mermaid
erDiagram
    users ||--o{ sessions : "أجهزة"
    users ||--o{ password_resets : "استعادة"
    users ||--o{ notifications : "إشعارات"
    users ||--o{ children : "أطفال"
    children ||--o{ child_interests : ""
    interests ||--o{ child_interests : ""
```

### الإنتاج

الحالات: `draft` ثم `pending` ثم `generating_script` ثم `script_review` ثم `generating_media` ثم `media_review` ثم `published` (و`failed` و`cancelled`). أعمدة الأتمتة في `story_requests`: `kind` (customer / admin_for_user / sample)، `claimed_at` و`attempts` (حجز n8n)، `script_regens` و`media_regens` و`retries`، `regen_note`، `failed_stage` و`failure_reason`، و`audio_path` و`cover_path` و`audio_duration` (الوسائط المولّدة قبل النشر). و`narrators.voice_id` هو صوت التوليد.


```mermaid
erDiagram
    story_categories ||--o{ story_templates : "تصنف"
    story_templates ||--o{ story_requests : ""
    narrators ||--o{ story_requests : ""
    music_tracks |o--o{ story_requests : ""
    art_styles |o--o{ story_requests : ""
    story_requests ||--o{ request_values : "قيم تربوية"
    story_categories ||--o{ request_values : ""
    story_requests ||--o{ quality_reviews : "مراجعة النص والصوت"
    story_requests ||--o| stories : ""
    stories ||--o{ story_chapters : "فصول"
```

### المال

```mermaid
erDiagram
    orders ||--|{ order_items : ""
    orders ||--o{ payments : "دفعات"
    pricing_plans ||--o{ order_items : ""
    order_items |o--o{ credits : "يمنح"
    order_items |o--o{ gift_cards : "يُنشئ"
    gift_cards |o--o{ credits : "يمنح"
    pricing_plans ||--o{ subscriptions : ""
    children |o--o{ subscriptions : "فارغ في باقة العائلة"
    subscriptions ||--o{ subscription_deliveries : "مرة لكل شهر"
    users ||--o{ shipping_addresses : ""
```

### المدارس

```mermaid
erDiagram
    users ||--o{ organizations : "يملك"
    organizations ||--o{ classrooms : "صفوف"
    classrooms ||--o{ classroom_stories : ""
    stories ||--o{ classroom_stories : ""
    classrooms |o--o{ story_requests : "قصة للصف"
```

### الاستماع والمشاركة

```mermaid
erDiagram
    stories ||--o{ story_shares : "روابط العائلة"
    stories ||--o{ print_cards : "بطاقات QR مطبوعة"
    stories ||--o{ listening_events : "استماع"
    stories ||--o{ reviews : "تقييم"
```

جدولان دون علاقات: `sample_stories` (نماذج الصفحة الرئيسية) و`system_settings` (إعدادات المنصة).

## 3. لماذا هذا العدد من الجداول؟

| الجداول | لماذا لا تُدمج |
|---|---|
| `story_requests` و`stories` | الطلب موجود قبل القصة وقد يُلغى دونها. دمجهما يملأ الجدول بأعمدة فارغة. |
| `orders` و`order_items` و`payments` | الطلب يحوي عدة بنود، وقد تتكرر محاولة الدفع. السعر يُحفظ في البند كما كان وقت الشراء. |
| `credits` | يوحد مصادر الرصيد (شراء، هدية، مدرسة، اشتراك) ويجعل الصرف عملية واحدة آمنة. |
| `gift_cards` | لها مشترٍ ومستلم مختلفان ورمز ودورة حياة مستقلة. |
| `subscription_deliveries` | قيد فريد (اشتراك، شهر) يمنع منح الشهر مرتين. |
| `child_interests` و`request_values` و`classroom_stories` | جداول ربط لعلاقات متعدد لمتعدد. |
| `reviews` و`quality_reviews` | الأول تقييم العائلة، والثاني قرار المحرر أثناء الإنتاج. |
| `story_shares` و`print_cards` | رابط مؤقت يُلغى، مقابل بطاقة مدفوعة تُطبع وتُشحن. |

## 4. تكرار مقصود (Denormalization)

| العمود | يمكن اشتقاقه من | لماذا أُبقي |
|---|---|---|
| `stories.owner_id` و`child_id` | `story_requests` | صفحة المكتبة وفحص الملكية دون JOIN، وعليهما فهارس |
| `narrators.rating_sum` و`rating_count` | `reviews` | عرض التقييم دون تجميع في كل مرة؛ يُحدّث في نفس transaction |
| `order_items.unit_price` | `pricing_plans` | تغيير السعر لا يغير الطلبات القديمة |
| `reviews.narrator_id` | الطلب | تقييمات الراوي مباشرة |

## 5. القواعد التي تحميها قاعدة البيانات

قيود `CHECK` وفهارس فريدة جزئية في [migrations](../project/prisma/migrations)، منها: الرصيد المستخدم لا يتجاوز الممنوح، واشتراك فعال واحد لكل طفل، وباقة عائلة فعالة واحدة لكل مستخدم، وقيم الحالات من قائمة محددة.

## 6. ما يمكن تبسيطه لاحقاً

- دمج `password_resets` في جدول رموز عام إذا أضيف تحقق البريد.
- استبدال أعمدة الهدية في `order_items` بجدول مستقل إذا كثرت.
