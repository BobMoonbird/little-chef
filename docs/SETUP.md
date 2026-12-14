# Setting up Cheff Guy on the Mac mini

About an hour, once. You need: the Mac mini, your Cloudflare account with `little-cheff.com`, a Google account, a Claude API key and the iPhone.

The result: `https://little-cheff.com` opens Cheff Guy on the iPhone after a Google sign-in, the Mac mini accepts no incoming connections, and a snapshot lands in iCloud Drive every night.

## 1. Prepare the Mac mini

1. **System Settings > Energy**: turn on *Prevent automatic sleeping when the display is off* and *Start up automatically after a power failure*.
2. **System Settings > Privacy & Security > FileVault**: on.
3. **System Settings > General > Software Update > Automatic updates**: turn on *Install Security Responses and system files*.
4. **iCloud Drive** must be on (System Settings > your name > iCloud > iCloud Drive). In iCloud Drive options, turn **off** *Optimise Mac Storage*, so the backups really live on the Mac too.
5. Install the tools in Terminal:

   ```sh
   # Apple's compilers: the database package builds a small native part on install
   xcode-select --install
   # Homebrew, if you don't have it: https://brew.sh
   brew install node@22 pnpm git cloudflared
   brew link --overwrite node@22
   node -v   # 22.12 or newer
   ```

## 2. Get the code and build it

```sh
mkdir -p ~/LittleChef && cd ~/LittleChef
git clone https://github.com/BobMoonbird/little-chef.git app
cd app
git checkout phase-0-1   # only until PR 1 is merged; after that, stay on main
pnpm install
pnpm test
pnpm build
```

If `pnpm install` stops with a `node-gyp` or `gyp` error, check that `xcode-select -p` prints a path (run `xcode-select --install` if not), then run `pnpm install` again. The repo ships its own copy of node-gyp, so no global install is needed.

GitHub will ask you to sign in, since the repo is private. The simplest way is `brew install gh && gh auth login`, then run the clone again.

## 3. Claude API key

1. Go to [platform.claude.com](https://platform.claude.com), sign in, open **Settings > API keys** and create a key named `little-chef`.
2. In **Settings > Limits**, set a monthly spend limit (for example $30). Normal use is expected to be $10 to $25 a month.
3. Keep the key for step 5. It only ever lives in the `.env` file on the Mac mini.

## 4. Cloudflare: tunnel and sign-in

Your domain must be active in Cloudflare (it shows under **Websites** with status *Active*). If it was registered elsewhere, add it to Cloudflare and change the nameservers at your registrar first; that can take a few hours.

### 4a. Google as the sign-in method

1. In [Google Cloud console](https://console.cloud.google.com), create a project named `little-chef`.
2. **APIs & Services > Credentials > Configure Consent Screen > Get started**. App name `Cheff Guy`, your email as support email, audience **External**, then **Create**.
3. **Create OAuth client**: type **Web application**.
   - Authorized JavaScript origins: `https://<your-team-name>.cloudflareaccess.com`
   - Authorized redirect URIs: `https://<your-team-name>.cloudflareaccess.com/cdn-cgi/access/callback`

   Your team name is in Cloudflare under **Zero Trust > Settings > Team name and domain** (you pick one the first time you open Zero Trust; the free plan is enough).
4. Copy the **Client ID** and **Client secret**.
5. In Cloudflare: **Zero Trust > Integrations > Identity providers > Add new identity provider > Google**. Paste the Client ID (labelled *App ID*) and secret, **Save**, then **Test**.

### 4b. The tunnel

1. In Cloudflare: **Networking > Tunnels > Create a tunnel**, name it `little-chef-mac-mini`, **Create Tunnel**.
2. Choose **macOS** and run the install command it shows in Terminal on the Mac mini. It installs `cloudflared` as a service that starts at boot. Wait until the tunnel shows *Connected*, then **Continue**.
3. Open the tunnel, **Routes > Add route > Published application**: leave the subdomain empty, domain `little-cheff.com`, Service URL `http://localhost:8787`, **Add route**.

From now on the site is on the internet, so do 4c straight away. (The app also refuses any request Cloudflare did not sign, so nothing leaks in between.)

### 4c. Allow only you

1. **Zero Trust > Access controls > Applications > Create new application > Self-hosted and private**.
2. Name `Cheff Guy`. **Add public hostname**: domain `little-cheff.com`, no subdomain, no path.
3. **Access policies**: create a policy named `Only me`, action **Allow**, rule **Emails** = your Google address.
4. Identity providers: only **Google**, and turn on **Apply instant authentication**.
5. **Session Duration**: 1 month.
6. **Create**.
7. Open the application again and copy its **Application Audience (AUD) Tag** for step 5.

## 5. Configure the server

```sh
cd ~/LittleChef/app
cp .env.example .env
chmod 600 .env
open -e .env
```

Fill in:

| Setting | Value |
| --- | --- |
| `DATA_DIR` | `/Users/<you>/LittleChef/data` (not inside iCloud Drive) |
| `ANTHROPIC_API_KEY` | the key from step 3 |
| `CF_ACCESS_TEAM_DOMAIN` | `https://<your-team-name>.cloudflareaccess.com` |
| `CF_ACCESS_AUD` | the AUD tag from 4c |
| `ALLOWED_EMAIL` | your Google address |
| `BACKUP_DIR` | `/Users/<you>/Library/Mobile Documents/com~apple~CloudDocs/Little Chef Backups` |
| `VAPID_SUBJECT` | `mailto:` plus your address |

## 6. Start it

```sh
./scripts/install-launchd.sh
curl -s http://127.0.0.1:8787/health
```

`health` should print `"ok":true`. The server now starts at boot and restarts if it crashes. Logs are in `~/Library/Logs/LittleChef/`.

Run the first backup by hand, so macOS asks for permission while you are watching:

```sh
node --env-file=.env apps/server/dist/backup.js
node --env-file=.env apps/server/dist/restore-drill.js
```

Both should end with `done` and `passed`. If macOS says Node can't access iCloud Drive, add the Node binary (`which node`) under **System Settings > Privacy & Security > Full Disk Access** and run them again.

## 7. On the iPhone

1. Open `https://little-cheff.com` in **Safari** and sign in with Google.
2. **Share > Add to Home Screen > Add**. Open Cheff Guy from the Home Screen from now on.
3. In cook mode, start a timer and tap **Tap to ring on the lock screen too**, then **Allow**. Lock the phone and check that the timer rings.

4. **Groceries**, the shopping list as its own app: open `https://little-cheff.com/shop` in Safari, sign in, then **Share > Add to Home Screen > Add**. iOS keeps each Home Screen app's sign-in and storage apart, so Groceries asks for Google sign-in once on its own. Open it once with signal; after that it opens and takes ticks with no signal and sends them when the phone is back online.

Checks for phase 0 done: the app installs from Safari through the Google sign-in, the screen stays on in cook mode, timers ring on the lock screen, and the restore drill passes.

## Updating later

```sh
cd ~/LittleChef/app && ./scripts/deploy.sh
```

It pulls, tests, builds, takes a snapshot, restarts and checks health.

## If something goes wrong

| Symptom | Look at |
| --- | --- |
| The app says *Can't reach the kitchen server* | `launchctl print gui/$(id -u)/com.littlechef.server`, then `~/Library/Logs/LittleChef/server.log` |
| Cloudflare shows an error page | **Networking > Tunnels**: is the tunnel *Connected*? On the Mac: `sudo launchctl list | grep cloudflared` |
| *Sign-in expired* banner | Tap it; Safari goes through the Google sign-in again |
| Imports fail with an API key message | `ANTHROPIC_API_KEY` in `.env`, then `launchctl kickstart -k gui/$(id -u)/com.littlechef.server` |
| *No backup in the last two days* | `~/Library/Logs/LittleChef/backup.log` |

## Restoring from a backup

```sh
launchctl bootout gui/$(id -u)/com.littlechef.server
B="$HOME/Library/Mobile Documents/com~apple~CloudDocs/Little Chef Backups"
ls "$B"                               # pick a date
cp "$B/2026-12-15/little-chef.db" ~/LittleChef/data/little-chef.db
rm -f ~/LittleChef/data/little-chef.db-wal ~/LittleChef/data/little-chef.db-shm
rsync -a "$B/media/" ~/LittleChef/data/media/
./scripts/install-launchd.sh
```
