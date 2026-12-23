# Putting Synth KB online

Everything runs on [Railway](https://railway.com) in Amsterdam: the web app, the API, the worker, Postgres and a private bucket. `.railway/railway.ts` describes all of it. Email goes out through [Resend](https://resend.com).

Only the web app is public. The API and the database are reachable from inside the project only.

## Before you start

1. **Railway**: an account on the Pro plan. The cheaper plan blocks SMTP, so no email would go out. Allow it to read the GitHub repository. In the workspace's usage settings, set an email alert (for example $20) and a hard limit (for example $40). At the hard limit Railway stops the whole site.
2. **Resend**: add the domain you send from, choose the Ireland region, and add the DNS records it shows. Leave open and click tracking off: it would rewrite password links. Create an API key that may only send.
3. **OpenRouter and Voyage**: use new keys for production, so that either one can be replaced alone. Set a credit limit on the OpenRouter key as a second line of defence behind `DAILY_LIMIT_USD`.

## First deploy

1. Set `domain` in `.railway/railway.ts` and commit it.

2. Merge `develop` into `main` and push. Railway deploys `main`.

3. Install the tools, from the root of the repository:

   ```console
   brew install railway
   npm install --no-save --no-package-lock railway@3.26.0
   railway login
   railway init --name synth-kb
   ```

4. In the Railway dashboard, open the project's settings and add these **shared variables**. Do this before the next step, because the services refer to them.

   | Name | Value |
   |---|---|
   | `OPENROUTER_API_KEY` | the production key |
   | `VOYAGE_API_KEY` | the production key |
   | `SMTP_URL` | `smtps://resend:YOUR_RESEND_KEY@smtp.resend.com:465` |
   | `EMAIL_FROM` | `Synth KB <hello@your-domain>` |

   The two signing secrets are made by Railway and kept on later deploys.

5. Look at the plan, then apply it:

   ```console
   railway config plan
   railway config apply
   ```

6. Add the DNS records for the site's address. This shows them:

   ```console
   railway domain status your-domain
   ```

   Both the CNAME and the TXT record are needed.

7. Create the first admin. This opens a shell in the running web app; the second command asks for a password.

   ```console
   railway ssh --service web
   node_modules/.bin/auth create-admin --email you@example.com
   ```

## Check that it works

- [ ] The site opens on https, and `/sign-up` says it is invite-only.
- [ ] You can sign in as the admin.
- [ ] Invite another address of yours at `/review/people`. The email arrives, is not marked as spam, and its link works.
- [ ] Upload a manual, approve it, and see it published. This proves the bucket, the worker and Voyage.
- [ ] Ask a question about it. This proves OpenRouter.
- [ ] The API has no public domain in the dashboard, and neither does Postgres.
- [ ] Postgres shows a daily backup schedule.
- [ ] Sign-in limits use the visitor's real address. Enter a wrong password four times quickly; the fourth is refused with "too many requests". A phone on mobile data can still sign in at that moment. Then repeat it from the computer with a made-up address:

  ```console
  for i in 1 2 3 4 5; do curl -s -o /dev/null -w '%{http_code}\n' https://your-domain/api/auth/sign-in/email \
    -H "X-Real-IP: 203.0.113.$i" -H 'Origin: https://your-domain' -H 'Content-Type: application/json' \
    -d '{"email":"nobody@example.com","password":"wrong password"}'; done
  ```

  The last ones must be `429`. If all are `401`, visitors can choose their own address and the limit does not hold.

## Releasing a change

Merge `develop` into `main` and push. Railway waits for CI, builds, runs the migrations, and switches over when the new version is healthy. If any of that fails, the old version keeps running.

Migrations run while the old version is still serving, so a column may only be removed one release after the code stops using it.

After changing `.railway/railway.ts`, run `railway config plan` and `railway config apply` again. Applying **deletes** what is no longer in the file, so read the plan.

## When something is wrong

- **Logs**: `railway logs --service web` (or `api`, `worker`). A version that never becomes healthy logs which settings are missing.
- **Going back**: choose an older deployment of the service in the dashboard and roll back. This does not undo a migration.
- **A manual that must go**: withdraw it at `/review`.
- **Costs**: the review pages show what the models cost in the last 24 hours. Change `DAILY_LIMIT_USD` in `.railway/railway.ts`.

## Backups

Postgres is backed up daily and weekly; restore from the Backups tab of its volume. Try this once before inviting people.

Railway does **not** back up the bucket. Losing it would lose the uploaded PDFs, though not the text and answers made from them. Until there is a copy elsewhere, keep your own copy of the manuals you upload.
