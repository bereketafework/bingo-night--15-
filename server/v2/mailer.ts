// Outgoing email (magic links). Uses SMTP when SMTP_HOST is set. Without it,
// development servers print the link to the server log instead; production
// servers send nothing (a login link in a log file is a credential anyone with
// log access could use).
import nodemailer, { type Transporter } from 'nodemailer';

let transporter: Transporter | null | undefined;

function getTransporter(): Transporter | null {
  if (transporter !== undefined) return transporter;
  const host = process.env.SMTP_HOST;
  if (!host) {
    transporter = null;
    return null;
  }
  const port = Number(process.env.SMTP_PORT) || 587;
  transporter = nodemailer.createTransport({
    host,
    port,
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? '' } : undefined,
  });
  return transporter;
}

export const isEmailConfigured = () => Boolean(process.env.SMTP_HOST);

/** smtp: really sent. console: printed to the log (development). disabled: production without SMTP. */
export const emailDelivery = (): 'smtp' | 'console' | 'disabled' =>
  isEmailConfigured() ? 'smtp' : process.env.NODE_ENV === 'production' ? 'disabled' : 'console';

/** Logs at startup whether email works, and checks the SMTP login so a typo shows up now, not on the first sign-up. */
export async function reportEmailStatus(): Promise<void> {
  const mode = emailDelivery();
  if (mode === 'console') {
    console.log('Email: SMTP is not configured - confirmation and sign-in links are printed here instead of being sent.');
    return;
  }
  if (mode === 'disabled') {
    console.warn('Email: SMTP is not configured, so players cannot confirm emails or sign in by link. Set SMTP_HOST (see .env.example).');
    return;
  }
  try {
    await getTransporter()!.verify();
    console.log(`Email: SMTP ready (${process.env.SMTP_HOST}:${Number(process.env.SMTP_PORT) || 587}).`);
  } catch (err) {
    console.error(`Email: cannot use SMTP server ${process.env.SMTP_HOST} - ${(err as Error).message}. Check the SMTP_* settings.`);
  }
}

/**
 * The public address used in links. In production it must come from
 * APP_BASE_URL: deriving it from the request's Host header would let an
 * attacker get login links pointing at their own site.
 */
export function publicBaseUrl(requestOrigin: string | null): string | null {
  const configured = process.env.APP_BASE_URL?.trim().replace(/\/+$/, '');
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') return null;
  return requestOrigin;
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export async function sendMagicLinkEmail(input: {
  to: string;
  name: string;
  link: string;
  purpose: 'verify' | 'login' | 'reset';
  expiresMinutes: number;
}): Promise<void> {
  const { subject, action, intro } = {
    verify: {
      subject: 'Confirm your email for Night Games',
      action: 'Confirm email',
      intro: 'Confirm this email address for your Night Games account.',
    },
    login: {
      subject: 'Your Night Games sign-in link',
      action: 'Sign in',
      intro: 'Use this link to sign in to your Night Games account.',
    },
    reset: {
      subject: 'Reset your Night Games password',
      action: 'Choose a new password',
      intro: 'Someone asked to reset the password of your Night Games account. Open this link to choose a new one. Until you do, your password stays the same.',
    },
  }[input.purpose];
  const text = `Hi ${input.name},\n\n${intro}\n\n${input.link}\n\nThe link works once and expires in ${input.expiresMinutes} minutes. If you did not ask for it, ignore this email.\n`;
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px;color:#111">
  <h2 style="margin:0 0 12px">Night Games</h2>
  <p>Hi ${escapeHtml(input.name)},</p>
  <p>${intro}</p>
  <p style="margin:24px 0"><a href="${escapeHtml(input.link)}" style="background:#fbbf24;color:#111;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:700">${action}</a></p>
  <p style="color:#555;font-size:13px">The link works once and expires in ${input.expiresMinutes} minutes. If you did not ask for it, ignore this email.</p>
</div>`;

  const transport = getTransporter();
  if (!transport) {
    if (emailDelivery() === 'disabled') throw new Error('SMTP is not configured');
    console.log(`[v2] Email to ${input.to} (SMTP not configured, printing instead):\n  ${subject}\n  ${input.link}`);
    return;
  }
  await transport.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER || 'Night Games <no-reply@localhost>',
    to: input.to,
    subject,
    text,
    html,
  });
}
