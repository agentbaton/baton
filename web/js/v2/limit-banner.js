// A banner for an account limit the relay closed this page's socket for (4429), with a Reconnect button when allowed.
import { getLocale, t } from '../i18n/index.js';

const TEXT = { too_many_apps: 'limit.tooManyApps', monthly_limit: 'limit.monthly', daily_limit: 'limit.daily' };
let banner;

export function showLimit(reason, onReconnect) {
  if (typeof document === 'undefined' || !document.body) return;
  if (!reason) return banner?.remove();
  banner ||= document.createElement('div');
  banner.className = 'limit-banner';
  banner.setAttribute('role', 'alert');
  const time = new Date(new Date().setUTCHours(24, 0, 0, 0)).toLocaleTimeString(getLocale(), { hour: 'numeric', minute: '2-digit' }); // the day ends at 00:00 UTC
  banner.textContent = t(TEXT[reason] || 'limit.disconnected', { time });
  if (reason !== 'monthly_limit') {
    const button = document.createElement('button');
    button.textContent = t('limit.reconnect');
    button.onclick = onReconnect;
    banner.append(button);
  }
  document.body.append(banner);
}
