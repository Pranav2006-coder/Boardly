import { config } from '../config/env.js';

export const BREVO_EMAIL_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Basic email validation. Keeps the check small and predictable.
 */
export function isValidEmail(email) {
  return typeof email === 'string' && email.length <= 254 && EMAIL_PATTERN.test(email);
}

export function isBrevoConfigured(brevo = config.brevo) {
  return Boolean(brevo && brevo.apiKey && isValidEmail(brevo.senderEmail));
}

function normalizeRecipient(to, toName) {
  if (typeof to === 'string') {
    return { email: to.trim().toLowerCase(), ...(toName ? { name: String(toName) } : {}) };
  }
  const recipient = { email: String(to?.email || '').trim().toLowerCase() };
  if (to?.name) recipient.name = String(to.name);
  return recipient;
}

/**
 * Send one transactional email through Brevo's official API.
 *
 * Returns a plain result object and never throws. Callers decide what to do
 * when success is false. Logs never include API keys, tokens or email bodies.
 */
export async function sendTransactionalEmail(message, options = {}) {
  const brevo = options.brevo || config.brevo;
  const fetchImpl = options.fetchImpl || globalThis.fetch;

  if (!isBrevoConfigured(brevo)) {
    return { success: false, error: 'BREVO_NOT_CONFIGURED' };
  }

  const recipient = normalizeRecipient(message?.to, message?.toName);
  const subject = typeof message?.subject === 'string' ? message.subject.trim() : '';
  const htmlContent = typeof message?.htmlContent === 'string' ? message.htmlContent : '';
  const textContent = typeof message?.textContent === 'string' ? message.textContent : '';

  if (!isValidEmail(recipient.email) || !subject || /[\r\n]/.test(subject) || !htmlContent) {
    return { success: false, error: 'INVALID_EMAIL_MESSAGE' };
  }
  if (typeof fetchImpl !== 'function') {
    return { success: false, error: 'BREVO_NETWORK_ERROR' };
  }

  const payload = {
    sender: {
      email: brevo.senderEmail.trim().toLowerCase(),
      name: (brevo.senderName || 'Boardly').trim() || 'Boardly',
    },
    to: [recipient],
    subject,
    htmlContent,
  };
  if (textContent) payload.textContent = textContent;
  if (message?.replyTo && isValidEmail(message.replyTo)) {
    payload.replyTo = { email: message.replyTo.trim().toLowerCase() };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs || 10000);

  try {
    const res = await fetchImpl(BREVO_EMAIL_ENDPOINT, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-key': brevo.apiKey,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    let data = null;
    try {
      const text = await res.text();
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }

    if (!res.ok) {
      console.error(
        `[brevo] send failed status=${res.status}${data?.code ? ` code=${data.code}` : ''}`
      );
      return {
        success: false,
        status: res.status,
        error: 'BREVO_REQUEST_FAILED',
        details: { code: data?.code || null, message: data?.message || null },
      };
    }

    const messageId = data?.messageId || null;
    console.log(`[brevo] email accepted status=${res.status} messageId=${messageId || 'none'}`);
    return { success: true, status: res.status, messageId };
  } catch (err) {
    const aborted = err?.name === 'AbortError';
    console.error(`[brevo] request failed reason=${aborted ? 'timeout' : 'network'}`);
    return { success: false, error: aborted ? 'BREVO_TIMEOUT' : 'BREVO_NETWORK_ERROR' };
  } finally {
    clearTimeout(timeout);
  }
}

export default { sendTransactionalEmail, isBrevoConfigured, isValidEmail, BREVO_EMAIL_ENDPOINT };
