# latexdo.org

This repository hosts the public LatexDo website at `https://latexdo.org`. It includes the marketing pages, documentation, store, blog, legal pages, and the desktop downloads.

## Repository Role

- Serves the public website.
- Serves desktop downloads under `https://latexdo.org/downloads/` and update metadata under `https://latexdo.org/updates/`.

## Requirements

- Node.js 20 or newer.
- npm.
- Wrangler for Cloudflare deploys through `npx wrangler`.

## Run Locally

```sh
npm install
npm run build
python3 -m http.server 4173
```

Open `http://127.0.0.1:4173`. The build compiles `src/site.ts` into `assets/site.js`.

## Common Commands

```sh
npm run build      # Compile website TypeScript.
npm run test       # Type-check and validate shared shells plus download/update metadata.
npm run typecheck  # Check TypeScript without emitting files.
```

## Volunteering

The shared footer links to `/volunteering/`. Positions are managed in
`volunteering/positions.json`; HTML pages and sitemap entries are generated during
`npm run build` (or `npm run build:volunteering`). No page code needs to be copied.

To add a position:

1. Copy the object from `volunteering/position.example.json` into the array in
   `volunteering/positions.json`.
2. Set a unique `slug`, title, languages, summary,
   description, responsibilities, and requirements. Text is escaped automatically.
3. Set `published` to `true` and run `npm run build:volunteering`. Commit the data,
   generated `volunteering/` HTML files, and `sitemap.xml` together.

Each published position appears on the volunteering index and has its own page at
`/volunteering/<slug>/`, which asks interested people to write to the hello mailbox. Set `published` to `false`
or remove an entry to withdraw it; rebuild to remove its generated page and
sitemap entry. Drafts and the example file are not published. Until real roles
are added, the volunteering page shows an empty state.

The shared page layout is `scripts/volunteer-page.template.html`. Keep these changes
in the main app's website source too if using the source sync described below.

## Email addresses

Pages never contain the association's email addresses, so spam bots cannot
collect them. Each address is a `<button data-email="hello|sponsors|security">`;
clicking it runs a Cloudflare Turnstile check, and `POST /api/email` in
`worker/index.ts` returns the addresses only when Cloudflare confirms the check.
`npm run check:seo` fails if a page contains a plain address.

Setup (once): in the Cloudflare dashboard, open Turnstile, add a widget for
`latexdo.org`, paste its site key into `TURNSTILE_SITE_KEY` in `src/site.ts`, and
store the secret key with `npx wrangler secret put TURNSTILE_SECRET_KEY`. Until
both are set, the buttons say the addresses are unavailable.

## Admin console

`https://latexdo.org/admin/` shows the health of the services and the update
feed, triages crash reports, keeps their GitHub issues in step, and writes
reports (PDF, Markdown, CSV). The page is `admin/` and `src/admin/`; its API and
login check are `worker/admin/`. It fits in Cloudflare's free plan.

- **Deciding on a crash** (fixed, ignored, reopened) closes or reopens its issue.
- **Create GitHub issue** first looks for one that already has the problem's
  fingerprint. The issue is public: people's private notes are left out.
- **A crash that comes back** after its fix reopens its issue, checked every
  30 minutes. An issue closed on GitHub is pointed out, not copied: only you know
  which version has the fix.

- **People using LatexDo** (`worker/usage.ts`) counts installer downloads and
  the app's update checks in a Durable Object. Only daily totals are kept.
  "Still using it" and "Stopped using it" need the app to send
  `X-LatexDo-Last-Used: never` or `YYYY-MM-DD` (its previous day of use, UTC) with
  its first successful request to `/updates/latest.json` each UTC day.

Setup (once). Until all of it is done, `/admin/` answers 503 and shows nothing.

1. Cloudflare dashboard → Zero Trust → Access → Applications: add a self-hosted
   application for `latexdo.org`, path `admin`, with a policy that allows your
   email address. Copy its Audience (AUD) tag.
2. Store the settings as secrets (this repository is public). Each command asks
   for the value:

   ```sh
   npx wrangler secret put ACCESS_TEAM_DOMAIN     # yourteam.cloudflareaccess.com
   npx wrangler secret put ACCESS_AUD
   npx wrangler secret put ADMIN_EMAILS           # comma separated
   npx wrangler secret put REPORTS_ADMIN_TOKEN    # ADMIN_TOKEN of reports.latexdo.org
   npx wrangler secret put GITHUB_APP_ID          # the latexdo-bot App
   npx wrangler secret put GITHUB_APP_PRIVATE_KEY < latexdo-bot.private-key.pem
   ```

3. The App must be installed on `latexdo/latexdo-desktop` with Issues (write),
   and Pull requests, Actions and Contents (read).

`npm run test:admin` tests all of it against in-memory services.

## Deploy

GitHub Actions validates this repository and deploys `main` to Cloudflare Workers with Wrangler. The Workers static assets deployment is configured in `wrangler.jsonc`.

```sh
npm run build
npx wrangler deploy
```

The Wrangler config publishes static files from the repository root. `_redirects` defines product subdomain redirects, `.assetsignore` keeps development-only files out of the asset upload, and `worker/index.ts` applies the runtime headers needed by the JSON download and update feeds. Pull requests validate only; pushes to `main` and manual workflow dispatches validate and then deploy the Worker.

The deploy workflow expects `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` to be configured as GitHub repository secrets.

## Sources

- `downloads/` and `updates/` are published by the release workflow of
  `latexdo/latexdo-desktop`.
- Everything else is edited here.
