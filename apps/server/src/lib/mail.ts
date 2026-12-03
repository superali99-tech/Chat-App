import nodemailer from 'nodemailer';
import { config } from '../config.js';

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;

export const mailConfigured = () => !!config.mail.smtpUrl;

export async function sendMail(to: string, subject: string, text: string, log: (m: string) => void) {
  if (!config.mail.smtpUrl) {
    log(`[MAIL:console] to ${to}: ${subject}\n${text}`);
    return { ok: true, provider: 'console' };
  }
  transport ??= nodemailer.createTransport(config.mail.smtpUrl);
  await transport.sendMail({ from: config.mail.from, to, subject, text });
  return { ok: true, provider: 'smtp' };
}
