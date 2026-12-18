# Setup guide

This guide gets you every value the dashboard's setup screens ask for (the same help is built into them). Do the App Store part, the Google Play part, or both.

---

## App Store

You need: **Issuer ID**, **Key ID**, the **.p8 key file** and your **Vendor number**.

### 1. Create an API key

1. Open [App Store Connect → Users and Access → Integrations → App Store Connect API](https://appstoreconnect.apple.com/access/integrations/api).
2. If you see **Request Access**, click it, read the terms, tick the box and submit. The Account Holder has to do this once. It's usually approved straight away.
3. On the **Team Keys** tab, click **Generate API Key** (or the **+** button).
4. Name: `App Dashboard`. Access: **Sales and Reports**. That role is read-only and covers everything the dashboard needs.
5. Click **Generate**.
6. Copy the **Issuer ID** shown above the table and the **Key ID** in the new row.
7. Click **Download** and keep the `AuthKey_XXXXXXXXXX.p8` file safe. **Apple only lets you download it once.**

### 2. Find your vendor number

Open [Payments and Financial Reports](https://appstoreconnect.apple.com/itc/payments_and_financial_reports). The vendor number is in the top-left corner under your company name ("Vendor # 12345678").

### 3. App IDs

You don't need to look these up: the setup screens list your apps through the API and let you tick the ones to include. If you edit `config.json` by hand, the Apple ID is the number in an app's App Store URL (`apps.apple.com/app/id`**`1234567890`**).

---

## Google Play

You need: a way to sign in (**option A or B**), your **reports bucket** and your apps' **package names**.

### 1. Create a Google Cloud project and turn on the APIs

1. Open [console.cloud.google.com/projectcreate](https://console.cloud.google.com/projectcreate), name it `App Dashboard` and click **Create**.
2. With that project selected, turn on both APIs. Open each link and click **Enable**:
   - [Google Play Android Developer API](https://console.cloud.google.com/apis/library/androidpublisher.googleapis.com)
   - [Google Play Developer Reporting API](https://console.cloud.google.com/apis/library/playdeveloperreporting.googleapis.com)

### 2A. Sign in with Google (recommended)

The dashboard reads your Play data as you. There's no key file and no Play Console invite to set up.

1. Open [Google Auth Platform → Overview](https://console.cloud.google.com/auth/overview) and click **Get started**.
2. App name `App Dashboard`. Support email and contact email are your own.
3. Audience:
   - **Internal** if your Google account belongs to a Google Workspace organisation.
   - Otherwise **External**. Then, under **Audience**, click **Publish app**. If you leave it in "Testing", Google signs you out every 7 days. You don't need to submit the app for verification; you'll just see an "unverified app" notice when you sign in.
4. Agree to the user data policy and click **Create**.
5. Go to **Clients → Create client**. Application type **Desktop app**, name `App Dashboard`, then **Create**.
6. Click **Download JSON** in the dialog and keep the `client_secret_….json` file. This is the "OAuth client file" setup asks for.
7. After `npm start`, open the dashboard and click **Connect Google**. Sign in with an account that can see your apps in Play Console.

> Hosting the dashboard on a server? Choose **Web application** instead of Desktop app. Add `https://YOUR-HOST/oauth/google/callback` as an authorised redirect URI, and set `server.publicUrl` in `config.json`.

### 2B. Service account (alternative)

Use this for servers, or if you'd rather not sign in. Some organisations block service account keys; if Google says "Service account key creation is disabled", use option A.

1. Open [IAM & Admin → Service accounts](https://console.cloud.google.com/iam-admin/serviceaccounts) and click **Create service account**. Name it `app-dashboard` and click **Done**. It doesn't need any Cloud roles.
2. Open the account and go to **Keys → Add key → Create new key → JSON**. Keep the downloaded file.
3. Copy the account's email (`app-dashboard@….iam.gserviceaccount.com`).
4. In [Play Console → Users and permissions](https://play.google.com/console/users-and-permissions), click **Invite new users** and paste the email. Under **Account permissions**, tick:
   - **View app information and download bulk reports (read-only)**
   - **View financial data, orders, and cancellation survey responses** (for revenue)
5. Click **Invite user**. Access to the report files can take up to 24 hours to start working.

### 3. Find your reports bucket

In Play Console, open **Download reports → Statistics** and click **Copy Cloud Storage URI**. You get something like `gs://pubsite_prod_1234567890123456789/stats/installs/`. Setup only needs the `pubsite_prod_1234567890123456789` part, but pasting the whole URI also works.

### 4. Package names

Each app's package name is under its title in the Play Console app list (e.g. `com.example.mygame`). Once you've signed in to Google, setup lists your Play apps and pairs each with its iPhone version, so you only type a package name if you skip the sign-in.

---

## Branding

Set these in the first setup screen or under **Settings**, or edit `config.json`:

```json
"brand": {
  "name": "Acme Games",
  "logoUrl": "https://acme.example/logo.png",
  "accentColor": "#e4572e"
},
"currency": "USD"
```

The accent colour is used for buttons and highlights. The chart colours stay fixed (blue = App Store, orange = Google Play) because they're picked to stay readable for colour-blind people and in dark mode.

---

## Opening it from your other computers

Once setup is done on the computer that runs the dashboard, you can open it from your other computers over [Tailscale](https://tailscale.com), free and with nothing open to the internet. The steps are in the README under [Opening it from your other computers](../README.md#opening-it-from-your-other-computers).
