import { config } from '../config.js';

export interface SmsResult {
  ok: boolean;
  provider: string;
  error?: string;
}

/**
 * SMS delivery. Configure SMS_PROVIDER=twilio with TWILIO_* variables for production.
 * The 'console' provider only logs the message: for development, or a small private server whose admin
 * reads the codes in the log and passes them on.
 */
export async function sendSms(to: string, body: string, log: (m: string) => void): Promise<SmsResult> {
  if (config.sms.provider === 'twilio') {
    const { twilioAccountSid: sid, twilioAuthToken: token, twilioFrom: from, twilioMessagingServiceSid: mss } = config.sms;
    if (!sid || !token || (!from && !mss)) return { ok: false, provider: 'twilio', error: 'twilio_not_configured' };
    const form = new URLSearchParams({ To: to, Body: body });
    if (mss) form.set('MessagingServiceSid', mss);
    else form.set('From', from);
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form,
    });
    if (!res.ok) return { ok: false, provider: 'twilio', error: `twilio_${res.status}` };
    return { ok: true, provider: 'twilio' };
  }
  log(`[SMS:console] to ${to}: ${body}`);
  return { ok: true, provider: 'console' };
}
