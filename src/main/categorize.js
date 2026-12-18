// Smart Inbox classification: 'people' | 'notifications' | 'newsletters'
const NOTIFY_LOCAL = /^(no-?reply|do-?not-?reply|notifications?|notify|alerts?|mailer-daemon|postmaster|support|info|updates?|accounts?|security|billing|receipts?|orders?|service|team|hello|bounce[s]?)([+._-].*)?$/i;
const NOTIFY_DOMAINS = /(github\.com|gitlab\.com|atlassian\.net|slack\.com|linkedin\.com|facebookmail\.com|twitter\.com|x\.com|google\.com|amazon\.[a-z.]+|paypal\.[a-z.]+|apple\.com|stripe\.com|uber\.com|calendly\.com|zoom\.us)$/i;
const NEWS_LOCAL = /^(news(letter)?s?|digest|weekly|marketing|promo(tions)?|offers?|deals?|editor|editors|hi)([+._-].*)?$/i;

function header(headers, name) {
  const m = headers.match(new RegExp(`^${name}:\\s*(.*(?:\\r?\\n[ \\t].*)*)`, 'im'));
  return m ? m[1].trim() : '';
}

function categorize(from, rawHeaders = '', ownEmail = '') {
  const address = (from?.address || '').toLowerCase();
  const [local = '', domain = ''] = address.split('@');
  if (ownEmail && address === ownEmail.toLowerCase()) return 'people';

  const listUnsub = header(rawHeaders, 'List-Unsubscribe');
  const listId = header(rawHeaders, 'List-Id');
  const precedence = header(rawHeaders, 'Precedence').toLowerCase();
  const autoSubmitted = header(rawHeaders, 'Auto-Submitted').toLowerCase();
  const feedbackId = header(rawHeaders, 'Feedback-ID');

  if (autoSubmitted && autoSubmitted !== 'no') return 'notifications';
  if (NOTIFY_LOCAL.test(local) || NOTIFY_DOMAINS.test(domain)) {
    return NEWS_LOCAL.test(local) ? 'newsletters' : 'notifications';
  }
  if (NEWS_LOCAL.test(local)) return 'newsletters';
  if (listUnsub || precedence === 'bulk' || precedence === 'list' || feedbackId) {
    // Mailing-list discussions (e.g. Google Groups) with a List-Id but a human sender stay in People.
    if (listId && !listUnsub && precedence !== 'bulk') return 'people';
    return 'newsletters';
  }
  return 'people';
}

module.exports = { categorize };
