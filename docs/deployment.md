# Putting Synth KB online

Everything runs on [Railway](https://railway.com) in Amsterdam: the web app, the API, the worker, Postgres and a private bucket. `.railway/railway.ts` describes all of it. Email goes out through [Resend](https://resend.com).

Only the web app is public. The API and the database are reachable from inside the project only.

## Before you start

1. **Railway**: an account on the Pro plan. The cheaper plan blocks SMTP, so no email would go out. Allow it to read the GitHub repository. In the workspace's usage settings, set an email alert (for example $20) and a hard limit (for example $40). At the hard limit Railway stops the whole site.
2. **Resend**: add the domain you send from, choose the Ireland region, and add the DNS records it shows. Leave open and click tracking off: it would rewrite password links. Create an API key that may only send.
3. **OpenRouter and Voyage**: use new keys for production, so that either one can be replaced alone. Set a credit limit on the OpenRouter key as a second line of defence behind `DAILY_LIMIT_USD`.
4. **Cloudflare Turnstile**: add a widget in the Cloudflare dashboard, in managed mode, with only the site's own domain as its hostname. The site does not need to use Cloudflare for anything else. Keep the site key and the secret key.
5. **Langfuse**: create a project at [cloud.langfuse.com](https://cloud.langfuse.com), which is the EU region. The free plan is enough. Keep its secret key, and the project ID from the project's settings.
6. **A domain** whose DNS records you can edit. A subdomain of one you already own is enough, for the site and for email.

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
   | `TURNSTILE_SITE_KEY` | the site key of the widget |
   | `TURNSTILE_SECRET_KEY` | its secret key |
   | `LANGFUSE_SECRET_KEY` | the secret key of the Langfuse project, or empty to send nothing |
   | `LANGFUSE_PROJECT_ID` | its project ID, or empty |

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

## Add the first manuals

A new site has no manuals, so nothing can be asked yet. For each manual, as the admin:

1. Upload it at `/upload`, approve it at `/review`, and wait until it is published.
2. Check the extracted specs at `/review/specs` against the manual, and confirm them. The rack check only knows confirmed specs; without them the research agent has to ask about every value.

Start with a small rack, because one question can then show the whole site: Pamela's PRO Workout, Maths, Morphagene, Rings and Buff Mult. The files are in your local `manuals/modules/`, and `manuals/sources.csv` has the address to give as the source.

Filling in the forms, extracting specs, answers, patch suggestions and research share `DAILY_LIMIT_USD`. At the limit, questions are refused until older costs are more than 24 hours old. So do this at least a day before showing the site to anyone.

## Check that it works

- [ ] `/robots.txt` and `/sitemap.xml` show the real address of the site, not localhost.
- [ ] The site opens on https, and `/sign-up` shows a form. Create an account with another address of yours; the email arrives and its link works.
- [ ] In a private window, ask a question without signing in. This proves the Turnstile keys. If the box is grey, a key is missing. If every question is refused, the widget's hostname or a key is wrong; `railway logs --service web` says why.
- [ ] Read `/privacy` and correct what is not true for you.
- [ ] You can sign in as the admin.
- [ ] Invite another address of yours at `/review/people`. The email arrives, is not marked as spam, and its link works.
- [ ] Upload a manual, approve it, and see it published. This proves the bucket, the worker and Voyage.
- [ ] Ask a question about it. This proves OpenRouter.
- [ ] That question is a trace called "answer" in Langfuse, with a model and a cost, and without the question itself. If it is missing, `railway logs --service api` says why.
- [ ] Plan a rack at `/racks` with three modules, save it and ask for patches. Compare one jack with the page it quotes.
- [ ] Ask at `/research` whether three of the modules fit in 42 HP and 200 mA. Approve the values it asks about, and see the sums. This proves the saved steps of the agent.
- [ ] The API has no public domain in the dashboard, and neither does Postgres.
- [ ] Postgres shows a daily backup schedule.
- [ ] Sign-in limits use the visitor's real address. Enter a wrong password four times quickly; the fourth is refused with "too many requests". A phone on mobile data can still sign in at that moment. Then repeat it from the computer with a made-up address:

  ```console
  for i in 1 2 3 4 5; do curl -s -o /dev/null -w '%{http_code}\n' https://your-domain/api/auth/sign-in/email \
    -H "X-Real-IP: 203.0.113.$i" -H 'Origin: https://your-domain' -H 'Content-Type: application/json' \
    -d '{"email":"nobody@example.com","password":"wrong password"}'; done
  ```

  The last ones must be `429`. If all are `401`, visitors can choose their own address and the limit does not hold.

- Assistants: allow your own account at `/review/people`, follow the steps at `/assistants` in Claude, and ask it for the width of a module. Then disconnect it and ask again: it must want to sign in. Claude calls from its own servers, so this only works on the public address.

## Releasing a change

Merge `develop` into `main` and push. Railway waits for CI, builds, runs the migrations, and switches over when the new version is healthy. If any of that fails, the old version keeps running.

Migrations run while the old version is still serving, so a column may only be removed one release after the code stops using it.

After changing `.railway/railway.ts`, run `railway config plan` and `railway config apply` again. Applying **deletes** what is no longer in the file, so read the plan.

## When something is wrong

- **Logs**: `railway logs --service web` (or `api`, `worker`). A version that never becomes healthy logs which settings are missing.
- **Going back**: choose an older deployment of the service in the dashboard and roll back. This does not undo a migration.
- **A manual that must go**: withdraw it at `/review`. That keeps the PDF in the bucket. To remove the PDF as well, choose "Edit or delete this manual" there. Backups of Postgres keep its text until they expire.
- **A bad answer**: Langfuse shows which step failed and how long it took. It has no text, only `answer_id`, which is the `id` in the table `answers`.
- **Costs**: the review pages show what the models cost in the last 24 hours. Change `DAILY_LIMIT_USD`, `VISITOR_LIMIT_USD` for people without an account, or `WEB_RESEARCH_LIMIT_USD` for research on the web, in `.railway/railway.ts`.
- **An assistant that uses too much**: choose "Stop assistants" for that person at `/review/people`. It works at once. `railway logs --service api` shows which tools ran, but not for whom; the table `assistant_calls` does, for a day.
- **Bots**: remove `TURNSTILE_SITE_KEY` from the web service and redeploy. Visitors then have to sign in to ask. To close sign-up as well, set `OPEN_SIGN_UP` to `"false"`.

## Backups

Postgres is backed up daily and weekly; restore from the Backups tab of its volume. Try this once before inviting people.

Railway does **not** back up the bucket. Losing it would lose the uploaded PDFs, though not the text and answers made from them. Until there is a copy elsewhere, keep your own copy of the manuals you upload.
