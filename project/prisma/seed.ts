import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { detectRequiredFields } from '../src/common/utils/template.util';

const prisma = new PrismaClient();
const hash = (p: string) => bcrypt.hash(p, 10);

/**
 * Demo data: an admin, an editor, two narrators, a demo parent and a demo school, the catalogue (categories,
 * interests, music, plans) and a set of story templates.  Idempotent: safe to run twice.
 *   npm run db:seed
 */
async function main() {
  // ------------------------------ accounts ------------------------------
  const adminEmail = (process.env.ADMIN_EMAIL ?? 'admin@hekaya.local').toLowerCase();
  const production = process.env.NODE_ENV === 'production';
  // the passwords written below are public (they are in git): a server must bring its own
  if (production && !(process.env.ADMIN_PASSWORD && process.env.DEMO_PASSWORD)) {
    throw new Error('Set ADMIN_PASSWORD and DEMO_PASSWORD before seeding a production server');
  }
  const adminPassword = process.env.ADMIN_PASSWORD || 'Admin@12345';
  const staff = [
    { email: adminEmail, name: 'Admin', role: 'admin', password: adminPassword },
    { email: 'editor@hekaya.local', name: 'Rana Editor', role: 'editor', password: 'Editor@12345' },
    { email: 'narrator1@hekaya.local', name: 'Omar Narrator', role: 'narrator', password: 'Narrator@12345' },
    { email: 'narrator2@hekaya.local', name: 'Salma Narrator', role: 'narrator', password: 'Narrator@12345' },
    { email: 'narrator3@hekaya.local', name: 'Hakim Narrator', role: 'narrator', password: 'Narrator@12345' },
    { email: 'parent@hekaya.local', name: 'Demo Parent', role: 'parent', password: 'Parent@12345' },
    { email: 'school@hekaya.local', name: 'Demo School Admin', role: 'school_admin', password: 'School@12345' },
  ];
  const users: Record<string, number> = {};
  for (const s of staff) {
    const u = await prisma.user.upsert({
      where: { email: s.email },
      update: {},
      create: { email: s.email, name: s.name, role: s.role, passwordHash: await hash(s.role === 'admin' ? s.password : process.env.DEMO_PASSWORD || s.password) },
    });
    users[s.email] = u.id;
  }
  // the three narrator personalities of the design (step 3 of the story form)
  const narrators = [
    ['narrator1@hekaya.local', 'ماما نورة', 'صوت دافئ وحنون يناسب قصص ما قبل النوم', 'فصحى مبسطة'],
    ['narrator2@hekaya.local', 'عمو أحمد', 'صوت مرح وحماسي للمغامرات', 'شامية'],
    ['narrator3@hekaya.local', 'الجد حكيم', 'صوت هادئ وأسطوري يحكي الحكايات القديمة', 'فصحى'],
  ];
  for (const [email, displayName, bio, dialect] of narrators) {
    await prisma.narrator.upsert({ where: { userId: users[email] }, update: {}, create: { userId: users[email], displayName, bio, dialect } });
  }

  // ------------------------------ catalogue ------------------------------
  const categoryDefs = [
    { name: 'مغامرة', nameEn: 'Adventure', kind: 'theme' },
    { name: 'فضاء', nameEn: 'Space', kind: 'theme' },
    { name: 'حيوانات', nameEn: 'Animals', kind: 'theme' },
    { name: 'مدرسة', nameEn: 'School', kind: 'theme' },
    { name: 'الصدق', nameEn: 'Honesty', kind: 'value' },
    { name: 'المشاركة', nameEn: 'Sharing', kind: 'value' },
    { name: 'النظافة', nameEn: 'Hygiene', kind: 'value' },
    { name: 'مساعدة الأصدقاء', nameEn: 'Helping friends', kind: 'value' },
    { name: 'الشجاعة', nameEn: 'Courage', kind: 'value' },
    { name: 'البحر والمحيط', nameEn: 'Ocean', kind: 'theme' },
  ];
  const cat: Record<string, number> = {};
  for (const c of categoryDefs) {
    const row = await prisma.storyCategory.upsert({ where: { name: c.name }, update: {}, create: c });
    cat[c.nameEn] = row.id;
  }
  for (const i of [['ديناصورات', 'Dinosaurs'], ['كرة القدم', 'Football'], ['الرسم', 'Drawing'], ['الفضاء', 'Space'], ['الحيوانات', 'Animals'], ['السيارات', 'Cars'], ['القراءة', 'Reading'], ['بناء الأشياء', 'Building'], ['الموسيقى', 'Music'], ['الاستكشاف', 'Exploring']]) {
    await prisma.interest.upsert({ where: { name: i[0] }, update: {}, create: { name: i[0], nameEn: i[1] } });
  }
  if ((await prisma.musicTrack.count()) === 0) {
    // placeholder paths: upload real files with POST /manage/music
    await prisma.musicTrack.createMany({ data: [{ name: 'Lullaby', mood: 'calm', filePath: '/uploads/music/lullaby.mp3' }, { name: 'Brave Steps', mood: 'adventure', filePath: '/uploads/music/brave.mp3' }] });
  }
  const plans = [
    { code: 'single', kind: 'single_story', name: 'قصة واحدة', description: 'قصة صوتية واحدة باسم طفلك', price: '9.90', storiesIncluded: 1, giftDiscountPercent: 25 },
    { code: 'single-3', kind: 'single_story', name: 'ثلاث قصص', description: 'ثلاث قصص بسعر أقل', price: '24.90', storiesIncluded: 3, giftDiscountPercent: 25 },
    { code: 'monthly', kind: 'subscription', name: 'اشتراك شهري', description: 'قصة جديدة كل شهر', price: '6.90', storiesIncluded: 1, periodDays: 30 },
    { code: 'family-monthly', kind: 'subscription', name: 'باقة العائلة (شهرية)', description: '4 قصص كل شهر لجميع أطفال العائلة', price: '19.90', storiesIncluded: 4, periodDays: 30, isFamily: true },
    { code: 'family-yearly', kind: 'subscription', name: 'باقة العائلة (سنوية)', description: '4 قصص كل شهر لمدة سنة', price: '199.00', storiesIncluded: 4, periodDays: 365, isFamily: true },
    { code: 'school-20', kind: 'school_package', name: 'باقة مدرسة (20 قصة)', description: 'قصص القيم والسلوك للصفوف', price: '99.00', storiesIncluded: 20 },
    { code: 'card', kind: 'print_card', name: 'بطاقة مطبوعة برمز QR', description: 'بطاقة صغيرة بغلاف مرسوم', price: '3.50', storiesIncluded: 0 },
  ];
  for (const p of plans) await prisma.pricingPlan.upsert({ where: { code: p.code }, update: {}, create: p });

  // drawing styles of step 4 (upload previews with POST /manage/upload/image, then PATCH /manage/art-styles/:id)
  const styles = [
    ['pixar-3d', 'ستايل بيكسار ثلاثي الأبعاد', 'Pixar-like 3D', 'شخصيات ثلاثية الأبعاد بألوان زاهية'],
    ['watercolor', 'ألوان مائية حالمة', 'Dreamy watercolour', 'رسم ناعم بألوان مائية'],
    ['cartoon', 'كرتون لطيف ومرح', 'Fun cartoon', 'خطوط واضحة وألوان مرحة'],
    ['storybook', 'واقعي خيالي', 'Storybook fantasy', 'رسوم كتب القصص الكلاسيكية'],
  ];
  for (const [i, [code, name, nameEn, description]] of styles.entries()) {
    await prisma.artStyle.upsert({ where: { code }, update: {}, create: { code, name, nameEn, description, sortOrder: i } });
  }

  // ------------------------------ story templates ------------------------------
  const templates = [
    {
      category: 'Adventure', title: 'الكنز في جزيرة الأحلام', ageMin: 4, ageMax: 9, durationMin: 6,
      summary: 'يبحر {{child_name}} مع صديقه بحثاً عن كنز مخبّأ',
      body: 'في ليلةٍ هادئة، كان {{child_name}} في {{city}} يحلم بسفينةٍ صغيرة تنتظره عند الشاطئ. صعد {{g:البطل|البطلة}} الصغير إلى السفينة ومعه {{friend_name}} و{{pet_name}}. أبحروا بين الأمواج حتى ظهرت جزيرةٌ تلمع كالنجوم. على الجزيرة وجدوا خريطةً قديمة تقول: "الكنز الحقيقي يُوجد عند من يُحب {{interest}}". ضحك {{child_name}} وقال: هذا أنا! تبعوا الخريطة، وتجاوزوا الجسر المتأرجح، وفتحوا الصندوق الكبير، فوجدوا بداخله ألف حكايةٍ جميلة. عاد الجميع إلى البيت سعداء، ونام {{child_name}} وهو يبتسم. {{dedication}}',
    },
    {
      category: 'Space', title: 'رحلة إلى القمر', ageMin: 4, ageMax: 10, durationMin: 5,
      summary: 'صاروخٌ صغير يأخذ {{child_name}} إلى القمر',
      body: 'كان {{child_name}} ينظر من نافذته إلى القمر ويقول: ليتني أزوره. وفجأةً ظهر صاروخٌ صغير أمام بيته في {{city}}. قال الصاروخ: هيا يا {{child_name}}، سنذهب معاً! صعد {{g:رائد|رائدة}} الفضاء الصغير ومعه {{pet_name}}، وانطلقوا بين النجوم. على القمر التقوا بكائنٍ لطيف يحب {{interest}} مثله تماماً. لعبوا وضحكوا، ثم عادوا إلى الأرض قبل أن تستيقظ الشمس. {{dedication}}',
    },
    {
      category: 'Animals', title: 'صديق الغابة', ageMin: 3, ageMax: 7, durationMin: 4,
      summary: 'يتعلم {{child_name}} لغة الحيوانات في الغابة',
      body: 'ذات صباحٍ دخل {{child_name}} غابةً خضراء، فسمع أرنباً يبكي. اقترب منه وسأله: ما بك يا صديقي؟ قال الأرنب: ضاع بيتي! قرر {{child_name}} أن يساعده، وطلب من {{pet_type}} {{pet_name}} أن يبحث معهما. وجدوا البيت تحت شجرة كبيرة، وفرح الأرنب كثيراً وقال: شكراً لأنك {{g:طيب|طيبة}}. وعاد {{child_name}} إلى البيت وقلبه مليءٌ بالسعادة. {{dedication}}',
    },
    {
      category: 'School', title: 'أول يوم في المدرسة', ageMin: 4, ageMax: 7, durationMin: 5,
      summary: 'يتغلب {{child_name}} على خوفه من أول يوم',
      body: 'في صباح أول يومٍ في المدرسة، شعر {{child_name}} بقلبه يدق بسرعة. أمسك بيد أمه وقال: أنا خائف قليلاً. ابتسمت وقالت: كلنا نخاف من الجديد، لكنك {{g:شجاع|شجاعة}}. عند الباب وجد {{friend_name}} ينتظره بابتسامة كبيرة. دخلا الصف معاً، وتعلما أغنيةً جميلة ورسما شمساً كبيرة. عند الظهر قال {{child_name}}: لم يكن الأمر مخيفاً أبداً! {{dedication}}',
    },
    {
      category: 'Honesty', title: 'الصدق يضيء القلب', ageMin: 5, ageMax: 10, durationMin: 5,
      summary: 'قصة عن الصدق لأبطال {{child_name}}',
      body: 'في صفّ {{child_name}} كسر أحد الأولاد مزهريةً جميلة وخاف أن يعترف. قالت المعلمة: لا بأس، الصدق يضيء القلب مثل شمعة. تردد الولد قليلاً، ثم رفع يده وقال: أنا من كسرها وأنا آسف. ابتسمت المعلمة وقالت: شكراً لصدقك، لقد أضأت الصف كله! ومنذ ذلك اليوم قرر {{child_name}} أن يكونوا دائماً صادقين مهما كان الأمر صعباً. {{dedication}}',
    },
    {
      category: 'Sharing', title: 'تفاحة واحدة وأصدقاء كثيرون', ageMin: 4, ageMax: 8, durationMin: 4,
      summary: 'متعة المشاركة مع {{child_name}}',
      body: 'وجد {{child_name}} تفاحةً حمراء كبيرة. أراد أن يأكلها وحده، لكنه رأى {{friend_name}} جائعاً. فكر قليلاً ثم قسم التفاحة نصفين وأعطى صديقه نصفاً. قال {{friend_name}}: شكراً! وكان طعم التفاحة أحلى لأنهما أكلاها معاً. تعلم {{child_name}} أن المشاركة تضاعف الفرح. {{dedication}}',
    },
    {
      category: 'Adventure', title: 'The Dragon Who Lost His Fire', locale: 'en', ageMin: 4, ageMax: 9, durationMin: 5,
      summary: '{{child_name}} helps a little dragon find his fire again',
      body: 'One evening, {{child_name}} heard a tiny sneeze behind the hill near {{city}}. It was a little dragon who had lost his fire! "Do not worry," said {{child_name}}, "my friend {{friend_name}} and I will help." They searched the cave, the river and the old oak tree. At last {{child_name}} laughed out loud, and the dragon laughed too, and a bright warm flame came back to his nose. Everyone cheered, and {{child_name}} walked home feeling very proud. {{dedication}}',
    },
  ];
  for (const t of templates) {
    const exists = await prisma.storyTemplate.findFirst({ where: { title: t.title } });
    if (exists) continue;
    await prisma.storyTemplate.create({
      data: {
        categoryId: cat[t.category], title: t.title, summary: t.summary, body: t.body, locale: (t as { locale?: string }).locale ?? 'ar',
        ageMin: t.ageMin, ageMax: t.ageMax, durationMin: t.durationMin, requiredFields: detectRequiredFields(t.body), isPublished: true,
      },
    });
  }

  // ------------------------------ demo parent + child + credits ------------------------------
  const parentId = users['parent@hekaya.local'];
  if ((await prisma.child.count({ where: { ownerId: parentId } })) === 0) {
    const interest = await prisma.interest.findFirstOrThrow({ where: { name: 'ديناصورات' } });
    await prisma.child.create({
      data: {
        ownerId: parentId, name: 'ليلى', birthYear: new Date().getUTCFullYear() - 5, gender: 'girl', city: 'دمشق',
        bestFriendName: 'سارة', petName: 'ميمي', petType: 'قطة', consentAt: new Date(), consentVersion: '2026-11',
        interests: { create: [{ interestId: interest.id }] },
      },
    });
    await prisma.credit.create({ data: { userId: parentId, source: 'admin_grant', granted: 3 } });
  }
  console.log('Seed done.');
  if (production) return; // never print passwords into server logs
  console.log(`  admin    ${adminEmail} / ${adminPassword}`);
  console.log('  editor   editor@hekaya.local / Editor@12345');
  console.log('  narrator narrator1@hekaya.local / Narrator@12345');
  console.log('  parent   parent@hekaya.local / Parent@12345  (1 child, 3 free credits)');
  console.log('  school   school@hekaya.local / School@12345');
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
