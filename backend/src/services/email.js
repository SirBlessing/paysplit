import { Resend } from 'resend';

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const isProd = process.env.NODE_ENV === 'production';

export async function sendEmail({ to, subject, html }) {
  if (!resend) {
    // No API key: log instead of sending (development only).
    console.log(`[email:dev] to=${to} subject="${subject}"`);
    return;
  }
  const { error } = await resend.emails.send({
    from: process.env.EMAIL_FROM,
    to,
    subject,
    html,
  });
  if (error) {
    console.error('[email] send failed:', error.message);
    throw new Error('Email delivery failed');
  }
}

const layout = (title, body) => `
  <div style="font-family:Inter,Arial,sans-serif;max-width:480px;margin:auto;padding:24px;color:#111">
    <h2 style="margin:0 0 12px">${title}</h2>
    ${body}
    <p style="color:#888;font-size:12px;margin-top:32px">PaySplit · If you didn't request this, ignore this email.</p>
  </div>`;

export async function sendOtpEmail(to, code, purpose) {
  if (!resend && !isProd) console.log(`[email:dev] OTP for ${to}: ${code}`);
  const isReset = purpose === 'reset';
  await sendEmail({
    to,
    subject: isReset ? 'Reset your PaySplit password' : 'Verify your PaySplit email',
    html: layout(
      isReset ? 'Reset your password' : 'Verify your email',
      `<p>Your code is:</p>
       <p style="font-size:32px;letter-spacing:8px;font-weight:700;margin:8px 0">${code}</p>
       <p>It expires in ${process.env.OTP_TTL_MINUTES || 10} minutes.</p>`
    ),
  });
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Used by later batches (split completed, transfer failed, etc.)
export async function sendNotificationEmail(to, title, message) {
  await sendEmail({
    to,
    subject: title,
    html: layout(escapeHtml(title), `<p>${escapeHtml(message)}</p>`),
  });
}
