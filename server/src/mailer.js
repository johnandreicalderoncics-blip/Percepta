const SUBJECTS = {
  email_verification: 'Your Percepta verification code',
  password_reset: 'Your Percepta password reset code',
};

export const emailConfigured = () => Boolean(process.env.RESEND_API_KEY && process.env.MAIL_FROM);

export const sendOtpEmail = async ({ to, code, purpose, ttlMinutes, fetchImpl = fetch }) => {
  if (!emailConfigured()) return false;
  const text = `Your Percepta code is ${code}. It expires in ${ttlMinutes} minutes. If you did not request this, ignore this email.`;
  try {
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from: process.env.MAIL_FROM, to: [to], subject: SUBJECTS[purpose], text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) console.error(`OTP email failed with HTTP ${response.status}`);
    return response.ok;
  } catch (err) {
    console.error('OTP email failed:', err.message);
    return false;
  }
};
