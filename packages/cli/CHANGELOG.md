# Changelog

## 0.9.2

### Patch Changes

- 157b756: Fix the GitHub Actions workflow that `tome init` and `npm create tome` add to new projects. The old workflow used pnpm without a version, so it stopped before it could build or deploy.

  Updating Tome does not change the workflow in an existing project. To fix it, open `.github/workflows/deploy.yml` and remove `pnpm/action-setup`. Set `node-version: "^22.22.2"` and `cache: npm` in `actions/setup-node`. Replace the pnpm commands with `npm ci` and `npm run build`. Run `npm install` locally and commit `package-lock.json`.

  - @tomehq/core@0.9.2
