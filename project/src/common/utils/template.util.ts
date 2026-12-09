/**
 * Story script engine. A template body is plain text with placeholders; there is NO eval and no code execution,
 * only a fixed whitelist of tokens, so a template (or a child's name) can never run anything.
 *
 *   {{child_name}} {{friend_name}} {{pet_name}} {{pet_type}} {{city}} {{age}} {{interest}} {{dedication}}
 *   {{g:بطل|بطلة}}   -> first word for a boy, second for a girl (Arabic grammar is gendered)
 *
 * Values are plain-text cleaned (no HTML / control characters) and length-limited.
 */
export const PERSONALIZATION_KEYS = ['child_name', 'friend_name', 'pet_name', 'pet_type', 'city', 'age', 'interest', 'dedication'] as const;
export type PersonalizationKey = (typeof PERSONALIZATION_KEYS)[number];
export type PersonalizationFields = Partial<Record<PersonalizationKey, string>> & { gender?: 'boy' | 'girl' | null; custom_value?: string };

// What a narrator reads when the parent left an optional field empty (the story still sounds natural)
const FALLBACKS: Record<'ar' | 'en', Record<PersonalizationKey, string>> = {
  ar: { child_name: 'بطلنا الصغير', friend_name: 'صديقه المفضل', pet_name: 'حيوانه الأليف', pet_type: 'حيوان', city: 'مدينته', age: '', interest: 'المغامرات', dedication: '' },
  en: { child_name: 'our little hero', friend_name: 'a best friend', pet_name: 'a faithful pet', pet_type: 'pet', city: 'the city', age: '', interest: 'adventures', dedication: '' },
};

export function cleanText(value: unknown, max = 60): string {
  return String(value ?? '')
    .replace(/<[^>]*>/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** Which optional personalization inputs does this template body use? (shown to the parent in the form) */
export function detectRequiredFields(body: string): PersonalizationKey[] {
  const found = new Set<PersonalizationKey>();
  for (const m of body.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)) {
    if ((PERSONALIZATION_KEYS as readonly string[]).includes(m[1])) found.add(m[1] as PersonalizationKey);
  }
  found.delete('child_name');
  return [...found];
}

export function renderScript(body: string, fields: PersonalizationFields, locale: 'ar' | 'en' = 'ar'): string {
  const fb = FALLBACKS[locale] ?? FALLBACKS.ar;
  const girl = fields.gender === 'girl';
  return body
    .replace(/\{\{\s*g:([^|}]+)\|([^}]+)\}\}/g, (_m, male: string, female: string) => (girl ? female : male).trim())
    .replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, key: string) => {
      if (!(PERSONALIZATION_KEYS as readonly string[]).includes(key)) return m;
      const v = cleanText(fields[key as PersonalizationKey], key === 'dedication' ? 300 : 60);
      return v || fb[key as PersonalizationKey];
    });
}
