/** Tiny User-Agent parser: enough to show "Chrome on Windows" in the device list (no dependency). */
export function describeDevice(userAgent?: string | null, explicitName?: string | null): string {
  if (explicitName) return explicitName.slice(0, 100);
  if (!userAgent) return 'Unknown device';
  const ua = userAgent;

  let os = 'Unknown OS';
  if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iOS/i.test(ua)) os = 'iOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Unknown client';
  if (/okhttp|Dart|Flutter|Expo|ReactNative/i.test(ua)) browser = 'Mobile app';
  else if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua)) browser = 'Safari';
  else if (/PostmanRuntime|curl|axios|node/i.test(ua)) browser = 'API client';

  const mobile = /Mobile|Android|iPhone/i.test(ua) ? ' (mobile)' : '';
  return `${browser} on ${os}${mobile}`;
}
