# Gmail SMTP password recovery

Group Expense uses Better Auth Email OTP, with six digits, five-minute expiry,
five attempts, hashed storage, and session revocation after reset. The browser
then signs in with the new password and keeps the 365-day rolling session.
Other email OTP routes are disabled. No email is sent on normal sign-in.

## Configuration

1. Use a dedicated Gmail address. Enable Google 2-Step Verification and create an App Password at https://myaccount.google.com/apppasswords .
2. In local .env.local or Vercel Settings > Environment Variables, set SMTP_USER
   to the sender address and SMTP_PASSWORD to the 16-character App Password.
   Never commit these or paste them in chat. Spaces in an App Password are removed.
3. Scope credentials to Preview/develop first. Redeploy Staging, then test using
   a dedicated test account whose mailbox you control. Production is not enabled
   until a separate approved release and environment configuration.
4. SMTP uses smtp.gmail.com:465, implicit TLS with certificate verification.
   No custom domain or paid mail server is required. Gmail delivery and quotas
   are not guaranteed; serverless network/SMTP access must be tested.

Mail attempts are limited across instances using reserved hashed identifiers in
the existing verification table: one per minute per account, five per hour per
account, 100 per rolling 24 hours per environment. A send attempt consumes quota
even if SMTP fails. There is also Better Auth's per-IP limiter. No OTP, email,
credential or exception detail is printed in logs. The recovery UI does not
disclose whether an email belongs to an account.

If sender configuration is absent, OTP plugin routes are not enabled and login
remains available. No migration is needed. The CI test uses an in-memory mail
capture, not Gmail credentials; it does not establish live SMTP deliverability.
