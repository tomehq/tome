---
title: Deploy to Tome Cloud
description: Publish your documentation site to Tome Cloud from a local build. Includes custom domain setup.
icon: cloud
---

Tome Cloud hosts your documentation site with automatic SSL. You need the Cloud or Team plan to add a custom domain or use built-in analytics.

## Prerequisites

- A Tome documentation project (see [Create your first site](./tutorials/first-site))
- Node.js 22.22.2+

## 1. Authenticate

Sign in to the [Tome dashboard](https://www.tome.center/dashboard/settings), copy your API token from **Settings**, then run:

```bash
npx @tomehq/cli login
```

Paste the token when asked. The CLI stores it in `~/.tome/config` for future deployments.

## 2. Build and deploy

Choose a `name` in `tome.config.js` that gives you a unique Tome Cloud address (`Your Project` becomes `your-project.tome.center`).

Tome Cloud serves docs from the root of their address. For production and previews, omit `basePath` or set it to `"/"` in `tome.config.js`.

Run both commands from your project directory after each change.

```bash
npx @tomehq/cli build
npx @tomehq/cli deploy
```

`tome build` writes the site to `out/`. `tome deploy` uploads the last build. The first deployment after the hosting upgrade uploads a full copy. Later production deployments upload only new or changed files. The current version stays online until all files are ready. The CLI retries an interrupted file upload up to three times.

If your build includes `404.html`, Tome serves that file with HTTP 404 for unknown paths. Without it, Tome serves `index.html` with HTTP 200 so the browser can open pages without their own HTML file, such as API references and hidden pages.

After your first successful deployment on the new hosting system, Tome also reads `_redirects`. Use one rule per line, such as `/old /guide 302`. The status defaults to 301. Tome supports 301, 302, 303, 307 and 308. It keeps the visitor’s query string unless the destination has one. Tome ignores comments, rewrites, wildcards, placeholders, forced redirects and conditions.

After deployment, your site is live at:

```
https://your-project.tome.center
```

### Offer AI chat on a public site

Add `ai: { enabled: true }` to `tome.config.js`. Run `tome build` and then `tome deploy` again. Tome Cloud supplies the model and key. Cloud includes 500 answers a month across your account and Team includes 2,000. Previews and sites with passwords or SSO don’t offer chat.

Open the project in your dashboard and choose **AI chat** to check usage and see [which questions your docs leave unanswered](./guides/ai-search).

## 3. Add a custom domain

Custom domains require the Cloud plan (one domain) or the Team plan (unlimited domains). On the free Community plan, skip to [Automatic deploys with CI/CD](#5-automatic-deploys-with-cicd).

To register a domain, run the following command.

```bash
npx @tomehq/cli domains:add docs.example.com
```

Tome returns DNS records you need to configure with your domain registrar:

```text
Type:  CNAME
Name:  docs
Value: your-project.tome.center
```

After configuring DNS, verify the domain:

```bash
npx @tomehq/cli domains:verify docs.example.com
```

SSL is provisioned automatically once DNS propagates.

## 4. Manage domains

List all domains attached to your project:

```bash
npx @tomehq/cli domains:list
```

Remove a domain:

```bash
npx @tomehq/cli domains:remove docs.example.com
```

## 5. Automatic deploys with CI/CD

Projects created with `tome init` include a GitHub Actions workflow (`.github/workflows/deploy.yml`) that deploys automatically:

- **Push to main** → production deploy
- **Pull requests** → preview deploy with a unique URL

### Setup

1. Copy your API token from [Settings](https://www.tome.center/dashboard/settings) in the Tome dashboard
2. In your GitHub repository, go to **Settings → Secrets and variables → Actions**
3. Create a secret named `TOME_TOKEN` with your API token

GitHub Actions withholds repository secrets from pull requests from forks. Those pull requests cannot publish previews. Keep the token private.

### Get preview updates on the pull request

The workflow from `tome init` runs on its own. For updates in a single comment per project and automatic removal on close, install the Tome Deploy GitHub App and connect the repository and target branch in your project dashboard. The app starts builds through `.github/workflows/tome-deploy.yml`. Use this workflow in place of the starter workflow to avoid duplicate deployments. Commit it to the default branch and include it on your preview branches.

For a single npm project with a committed lockfile, use the following workflow. Keep the run name so Tome can match a failed build to the right project and pull request.

```yaml
name: Tome deploy
run-name: "${{ inputs.preview && format('Tome preview {0} #{1}', inputs.project_slug, inputs.pr_number) || 'Tome production' }}"
on:
  workflow_dispatch:
    inputs:
      project_slug:
        required: true
        type: string
      preview:
        type: boolean
        default: false
      pr_number:
        type: string
permissions:
  contents: read
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '24'
      - run: npm ci
      - run: npm run build
      - if: inputs.preview
        run: npx tome deploy --preview
        env:
          TOME_TOKEN: ${{ secrets.TOME_TOKEN }}
      - if: ${{ !inputs.preview }}
        run: npx tome deploy
        env:
          TOME_TOKEN: ${{ secrets.TOME_TOKEN }}
```

The app builds same-repository pull requests when they open, reopen or receive commits. The comment shows the build status, then the preview address and commit or a failure message. The app needs access to Actions and pull requests to report results. Missing permission to comment does not stop a deployment. A missing workflow run event can leave a failed build marked as building. Check the Actions log for details.

Preview URLs follow branch names. By default, previews expire after seven days. Use `--expires` to change the number of days. Expired previews stop serving immediately. Tome schedules file cleanup every 15 minutes.

### GitLab CI

Create `.gitlab-ci.yml`:

```yaml
deploy:
  image: node:24
  script:
    - npm ci
    - npm run build
    - npx @tomehq/cli deploy
  only:
    - main
  variables:
    TOME_TOKEN: $TOME_TOKEN
```

Add `TOME_TOKEN` in **Settings → CI/CD → Variables**.

### Bitbucket Pipelines

Add to `bitbucket-pipelines.yml`:

```yaml
pipelines:
  branches:
    main:
      - step:
          name: Deploy docs
          image: node:24
          script:
            - npm ci
            - npm run build
            - npx @tomehq/cli deploy
```

Add `TOME_TOKEN` in **Repository settings → Pipelines → Variables**.

## Deployment details

Open **Deployments** in the dashboard. Choose **Restore** beside a previous production version and confirm. The site switches to that version, including its chat setting and search index. You can switch back the same way. Restoring uses no monthly deployments. Publish or restore another version before deleting the live one.

Tome keeps the ten production versions that were live most recently. Restoring a version moves it to the front of that list. You cannot restore versions from before the hosting upgrade. Your live site and active previews count toward your plan’s storage. The earlier versions don’t. An unfinished upload counts as failed after one hour. Only successful deployments, including previews, count toward the Community plan’s monthly limit of 10. You can start up to 100 deployments each month. Both limits reset at midnight UTC on the first day of the month.

Browsers can cache public pages for one minute and shared caches for ten minutes. You may see a cached page during that time after a deploy or restore.

| Detail | Value |
|--------|-------|
| CDN | Cloudflare R2 (global edge) |
| SSL | Automatic via Cloudflare |
| Deduplication | Content-hash based |
| Rollback | Restore a retained production snapshot |

## Next steps

- **[Configuration guide](./guides/configuration)** to customize your site before deploying
- **[CLI reference](./reference/cli)** for the full list of deployment commands
