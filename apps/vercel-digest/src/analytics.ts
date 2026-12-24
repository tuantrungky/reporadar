import { track } from '@vercel/analytics/react';

type AnalyticsPropertyValue = string | number | boolean | null | undefined;

export function trackSafe(
  eventName: string,
  properties?: Record<string, AnalyticsPropertyValue>,
): void {
  try {
    track(eventName, properties);
  } catch {
    // Ignore analytics failures locally or when blocked by extensions
  }
}
