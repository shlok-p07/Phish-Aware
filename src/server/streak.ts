export function computeStreak(lastActiveDate: string | null, todayIso: string, currentStreak: number): number {
  if (lastActiveDate === todayIso) {
    return currentStreak || 1;
  }
  const yesterday = new Date(todayIso);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const yesterdayIso = yesterday.toISOString().slice(0, 10);
  if (lastActiveDate === yesterdayIso) {
    return currentStreak + 1;
  }
  return 1;
}

/**
 * The streak as it stands today, for display.
 *
 * The stored `streak` is only rewritten when an attempt is submitted, so read
 * as-is it never breaks: somebody whose six-day run ended last week was still
 * shown "6 days" until they next practised. A run is alive while the last
 * active day is today or yesterday (yesterday because today can still extend
 * it), and is 0 otherwise. The stored value is left alone; computeStreak
 * restarts it correctly on the next attempt.
 */
export function currentStreak(
  lastActiveDate: string | null | undefined,
  storedStreak: number,
  todayIso: string = new Date().toISOString().slice(0, 10),
): number {
  if (!lastActiveDate) return 0;
  if (lastActiveDate === todayIso) return storedStreak;
  const yesterday = new Date(todayIso);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  return lastActiveDate === yesterday.toISOString().slice(0, 10) ? storedStreak : 0;
}
