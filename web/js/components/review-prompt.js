// App Store review prompt (iOS App only): after the reply to the 30th message sent here, then the 40th and the
// 50th, 3 days apart and never within 3 days of a star prompt. iOS shows its own dialog (or nothing, as it decides).
const KEY = 'baton-review';
const DAY = 864e5;
const load = (key) => { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return { shown: 3 }; } };
const save = (patch) => { try { localStorage.setItem(KEY, JSON.stringify({ ...load(KEY), ...patch })); } catch {} };
const native = () => window.webkit?.messageHandlers?.batonReview;
const sentHere = new Set();

export const reviewDue = (s, star, now) => (s.shown || 0) < 3 && (s.sent || 0) >= 30 + 10 * (s.shown || 0)
  && now - (s.at || 0) >= 3 * DAY && now - (star.at || 0) >= 3 * DAY;

export function noteReviewSend(turnId) {
  if (!native()) return;
  const s = load(KEY);
  if ((s.shown || 0) < 3) save({ sent: (s.sent || 0) + 1 });
  sentHere.add(turnId);
}

export async function maybeAskForReview(turnId) {
  if (!sentHere.delete(turnId) || !reviewDue(load(KEY), load('baton-star'), Date.now())) return;
  await new Promise((resolve) => setTimeout(resolve, 2000)); // as the star prompt: let the reply settle first
  if (document.getElementById('msg-input')?.value.trim() || document.querySelector('.has-permission-prompt, .star-card')) return;
  const s = load(KEY);
  if (!reviewDue(s, load('baton-star'), Date.now())) return;
  save({ shown: (s.shown || 0) + 1, at: Date.now() });
  native()?.postMessage({});
}
