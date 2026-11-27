# Backups

A copy of the live database goes to Google Drive every night at 03:15 UTC (GitHub Actions workflow `.github/workflows/nightly-backup.yml`; Decision 27 Nov 2026). It costs nothing. The folder is **Correspondence Clerk backups** in Tom's Drive. It holds the last 7 nights; older copies are deleted automatically. Each run writes a `backup` line to `routine_heartbeat`. If a run fails, GitHub emails the repo owner.

Each file, `cc-backup-YYYY-MM-DD.tar.gz.gpg`, is encrypted with the backup passphrase. **Without the passphrase the copies can't be opened**, so keep it in a password manager.

What's in each copy: `roles.sql`, `schema.sql`, `data.sql` (everything in the app's tables) and `auth_data.sql` (sign-in accounts). Not included: uploaded files in Supabase Storage (the `business-files` and `resources` buckets).

## One-time setup (Tom)

1. **Install rclone** on this PC: run `winget install Rclone.Rclone` in PowerShell, then open a new PowerShell window.
2. **Connect it to Google Drive:** run `rclone config`, then `n` (new remote), name it `gdrive`, storage `drive`. Leave client id and secret blank. Scope `drive.file` (it can only see the files it makes). Leave the rest blank, choose "y" to sign in with the browser, and sign in as your Google account. Answer "n" to shared drive, then quit.
3. **Copy the config:** run `rclone config file` to see where `rclone.conf` lives, and open it in Notepad.
4. **Get the database address:** in Supabase, open the project, then **Connect → Session pooler**. Copy the URI and put your database password into it.
5. **Make a passphrase:** a long random one, saved in your password manager.
6. **Add three secrets on GitHub:** repo `correspondence-clerk`, then **Settings → Secrets and variables → Actions → New repository secret**:
   - `SUPABASE_DB_URL`: the URI from step 4
   - `BACKUP_PASSPHRASE`: the passphrase from step 5
   - `RCLONE_CONFIG`: the whole of `rclone.conf` from step 3
7. **First run:** once the workflow is on `main`, go to **Actions → Nightly database backup → Run workflow**, then check the file appears in Drive.

## Restoring

Only with Tom's go-ahead. Restore into a **new** Supabase project, or the local copy, first. Never restore over live without checking.

1. Download the file from Drive.
2. Decrypt and unpack, in Git Bash: `gpg -d cc-backup-YYYY-MM-DD.tar.gz.gpg | tar -xzf -` (it asks for the passphrase).
3. Load into the target database with `psql`, in this order: `roles.sql`, then `schema.sql`, then `auth_data.sql` and `data.sql` (both inside `SET session_replication_role = replica;`). This is the same way the local copy is built (plan Log, 21 Oct 2026).
4. Point the app's environment variables at the restored project, and check the regression checklist in `docs/ui-overhaul-plan.md`.
