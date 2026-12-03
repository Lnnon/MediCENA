# MediCENA SMS and email setup

MediCENA sends account messages to each user's registered email (`User.email`) or registered mobile (`StaffProfile.contact_number` / `PatientProfile.contact_number`). The Gmail account below is the **sender**, not the recipient. Password recovery never sends to an arbitrary replacement contact.

## Configure the sender accounts

Edit `backend/.env`. Do not commit this file or put the credentials in frontend code.

```dotenv
EMAIL_PROVIDER=smtp
DJANGO_EMAIL_HOST=smtp.gmail.com
DJANGO_EMAIL_PORT=587
DJANGO_EMAIL_USE_TLS=True
DJANGO_EMAIL_USE_SSL=False
DJANGO_EMAIL_HOST_USER=your-new-account@gmail.com
DJANGO_EMAIL_HOST_PASSWORD=your-google-app-password
DJANGO_DEFAULT_FROM_EMAIL=your-new-account@gmail.com
DJANGO_EMAIL_TIMEOUT=15
# Local/LAN use: leave DJANGO_FRONTEND_URL unset to follow the browser address.
# Hosted deployment: DJANGO_FRONTEND_URL=https://your-medicena-site.example
LOGIN_VERIFICATION_REQUIRED=True

SMS_PROVIDER=unisms
UNISMS_SECRET_KEY=your-unisms-secret-key
UNISMS_SENDER_ID=your-assigned-sender-id
SMS_TIMEOUT=15
SMS_MAX_ATTEMPTS=3
```

For Gmail, enable 2-Step Verification and create a Google **app password** named MediCENA. Use that app password rather than the Google account's regular sign-in password. Copying spaces in the app password is supported. Keep TLS enabled. See [Google's app password instructions](https://support.google.com/accounts/answer/185833?hl=en) and [Gmail SMTP settings](https://support.google.com/mail/answer/7104828).

For UniSMS, use the API secret key and exact assigned or approved sender ID from its dashboard. Check the balance and the networks supported by the sender ID: default/test sender IDs can have network restrictions. The integration uses `https://unismsapi.com/api/sms` with Basic authentication, as documented in the [official UniSMS SMS API](https://unismsapi.com/docs/sms).

For local/LAN use with `DJANGO_DEBUG=True`, leave `DJANGO_FRONTEND_URL` unset and open the frontend through Vite on port 5173 (4173 for build preview). The proxy preserves the browser's Host and Django validates it before generating reset links, including the current LAN address. Remove any older localhost override if you want this automatic behavior. Restart the backend after switching Wi-Fi so it discovers the new local address. A link already emailed with an old numeric IP does not update automatically.

For a hosted system, set `DJANGO_FRONTEND_URL` to its public HTTPS frontend URL and configure the same secret environment variables on the backend host. The explicit URL always takes priority. Restart the backend after changing settings. `EMAIL_PROVIDER=smtp` deliberately ignores any older Resend credentials.

## Render Free email verification

Render Free blocks outbound SMTP ports 25, 465 and 587, including Gmail's usual SMTP connection. A running API can therefore accept credentials and still return HTTP 503 when it cannot deliver the login code. Choose an HTTPS transport on that host. Existing local SMTP settings do not authorize the Gmail API.

### Gmail sender without a custom domain

The backend supports `EMAIL_PROVIDER=gmail_api`. The same Gmail account sends login codes and password-reset messages through Google's HTTPS API. Only the sender authorizes Google access; recipients do not connect their Google accounts. SMTP app passwords cannot be used as OAuth client secrets or refresh tokens.

1. Open [Google Cloud Console](https://console.cloud.google.com/) with the intended sender account. Create/select a project, open **APIs & Services > Library**, and enable **Gmail API**.
2. Configure the project's Google Auth Platform/OAuth consent settings. For an external app in **Testing**, add the sender Gmail account as a test user. Request only `https://www.googleapis.com/auth/gmail.send` for sending mail.
3. Create an **OAuth client ID**, selecting **Web application**. Set its authorized redirect URI to `https://developers.google.com/oauthplayground`.
4. Open the official [Google OAuth Playground](https://developers.google.com/oauthplayground/). In its configuration panel choose Google's endpoints, server-side flow, offline access, consent prompt, and **Use your own OAuth credentials**. Enter this project's client ID and client secret privately.
5. Enter the scope `https://www.googleapis.com/auth/gmail.send`, authorize using the sender Gmail account, then exchange the authorization code for tokens. Keep the refresh token private. Do not use Playground's default OAuth client, whose refresh tokens are automatically revoked after 24 hours.
6. In **Render > medicena-api > Environment**, set:

```dotenv
EMAIL_PROVIDER=gmail_api
GMAIL_CLIENT_ID=your-google-oauth-client-id
GMAIL_CLIENT_SECRET=your-google-oauth-client-secret
GMAIL_REFRESH_TOKEN=your-sender-refresh-token
GMAIL_SENDER_EMAIL=your-sender@gmail.com
LOGIN_VERIFICATION_REQUIRED=True
```

Use actual values and keep secrets in Render's environment settings or the ignored local `.env`; never in frontend variables, Git, screenshots, or chat. Save and redeploy, then complete a normal login and verify receipt at the account's registered contact. The Gmail sender must match the authorized account or an alias that Google permits it to send as. Google sending limits still apply.

For a local configuration check, select `EMAIL_PROVIDER=gmail_api` in the ignored `.env`. `manage.py check_delivery --connect` refreshes the selected sender's Google access token without sending email; it separately checks UniSMS as before. A successful token refresh is not proof of permission to send or receipt of a message.

Google issues seven-day refresh tokens for external apps in **Testing** when Gmail scopes are requested. Reauthorize when needed during development; follow Google's publishing and verification requirements before relying on this for ongoing deployment. Revocation and password/security changes can also require reauthorization.

References: [Gmail send API](https://developers.google.com/workspace/gmail/api/guides/sending), [server-side OAuth](https://developers.google.com/identity/protocols/oauth2/web-server), [OAuth token expiration](https://developers.google.com/identity/protocols/oauth2#expiration), and [OAuth Playground configuration](https://developers.google.com/oauthplayground/).

### Resend with a verified domain

The existing Resend transport can also be used:

```dotenv
EMAIL_PROVIDER=resend
RESEND_API_KEY=your-resend-api-key
RESEND_FROM_EMAIL=MediCENA <accounts@your-verified-domain.example>
LOGIN_VERIFICATION_REQUIRED=True
```

Set these in **Render > medicena-api > Environment**, then redeploy. Resend requires a sender on a domain you own and have verified in its dashboard to send to users generally. Keep the API key private and use the user's registered email as the recipient. The local Gmail settings can remain separate in the ignored `backend/.env` file.

See [Render Free SMTP restrictions](https://render.com/docs/free#other-limitations) and [Resend verified domains](https://resend.com/docs/dashboard/domains/introduction). Switching to HTTPS does not confirm delivery by itself: complete a normal login and verify receipt at the registered contact.

Login and resend failures return the application code `verification_delivery_failed` with a user-facing explanation. The frontend displays that explanation while retaining generic messages for unrelated server errors. A provider failure does not issue tokens or activate an unconfirmed code.

## Verify configuration and delivery

Run from `backend`, using the project's virtual environment:

```powershell
.\venv\Scripts\python.exe manage.py migrate
.\venv\Scripts\python.exe manage.py check_delivery
.\venv\Scripts\python.exe manage.py check_delivery --connect
```

The configuration check does not send messages or print credentials. Both providers should report `configured: True`. The `--connect` check also authenticates to Gmail and UniSMS without sending messages; a configuration flag alone does not verify credentials. Ensure the selected existing user has a real, accessible email and mobile number saved in their account. Use their actual login User ID, rather than the application's name or SMS sender ID.

To send one test email and one test SMS to that user's registered contacts:

```powershell
.\venv\Scripts\python.exe manage.py check_delivery --username actual-user-id --send both
```

This explicit test uses UniSMS credit. SMTP acceptance and SMS queue acceptance are different from confirmed receipt. Check the user's inbox/spam folder and phone. Check a returned SMS reference without resending:

```powershell
.\venv\Scripts\python.exe manage.py check_delivery --sms-reference msg_reference_from_the_test
```

UniSMS exposes `pending`, `retrying`, `sent`, and `failed`; MediCENA maps these to `queued`, `sending`, `sent`, and `failed`. A UniSMS `sent` result is not relabelled as a handset delivery receipt.

## Test the user flow

Existing accounts explicitly selected for an email reset can have `email_verification_deferred=True` while their email is blank. This per-account exception applies only to CHO, pharmacist, OPD and BHC roles, allows password-authenticated login so the user can reach Profile > Edit Profile, and still requires a verification code for an explicit SMS login. Saving a valid email clears the exception, so the next sign-in requires the normal verification code. New accounts default to `False` and do not inherit the exception from their role. Account creation and public registration still require email. The one-time reset is not a data migration and must never be applied automatically to newly created accounts.

1. Sign in with an existing user's ID and password, selecting **Email**. No access/refresh tokens are issued until the correct six-digit code is submitted. Repeat with **SMS**.
2. Open **Forgot Password**, select **Email**, and use the link sent to that user's saved email. After resetting, the link cannot be reused.
3. Repeat with **SMS**, using the mobile number saved on that same account. Submit the code and matching new passwords. The code cannot be reused.
4. Wrong account/contact combinations return the same generic recovery message and send nothing. Codes expire after 10 minutes, allow five incorrect attempts, and have a 60-second resend interval. A resend invalidates the previous code. Codes are stored hashed.

Requested sign-in/recovery codes are sent immediately and do not require SMS notification opt-in. The code destination remains the registered profile contact, even if notification preferences contain a different number.

## Run SMS notification alerts

Notification alerts still require the user's opt-in in notification settings. Run the outbox worker continuously during local development:

```powershell
.\venv\Scripts\python.exe manage.py process_sms --watch --interval 15
```

For production, run this as a managed worker, or schedule `manage.py process_sms` every minute. A worker is not needed for requested sign-in and password-reset codes.

## Troubleshooting

- **Email sender authentication failed:** generate a new Gmail app password and update `.env`; Google revokes app passwords when the account password changes.
- **Provider not configured:** complete the missing sender credentials and restart the backend. Verification does not silently bypass a missing provider.
- **SMS accepted but not received:** inspect the UniSMS reference/dashboard, balance, sender approval, and sender network restrictions before submitting another message.
- **No contact on account:** CHO/BHC should correct the registered account profile through the existing authorized account workflow. Recovery does not replace the registered contact.
- **Mail goes to the wrong sender/account:** update both `DJANGO_EMAIL_HOST_USER` and `DJANGO_DEFAULT_FROM_EMAIL` to the new Gmail address; use `EMAIL_PROVIDER=smtp`.

Automated tests simulate provider responses and SMTP acceptance; live receipt still requires real provider credentials and confirmation from the registered recipient.
