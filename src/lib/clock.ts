/**
 * Current clinic-local time as one line for a per-turn system message, so the receptionist can say
 * "we're open now" or "closed today". Kept out of the cached system prompt so caching still hits.
 */
export function clinicTimeNote(now: Date = new Date()): string {
  const formatted = new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(now);
  return `Current date and time at the clinic (Asia/Manila): ${formatted}. Use it to tell whether the clinic is open now and to work out dates like "tomorrow" or "this Saturday". Public holidays are not listed, so if a date might be one, say the clinic will confirm.`;
}
