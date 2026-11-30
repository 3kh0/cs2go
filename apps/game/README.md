# Game frontend

Production runs at <https://cs2go.3kh0.net> as a prebuilt Docker Image application in Coolify. GitHub Actions builds `apps/game/Dockerfile`, smoke-tests it, and publishes `ghcr.io/3kh0/cs2go/client:latest` and `sha-<commit>` tags before requesting deployment. Coolify pulls the image without cloning this repository or building source. The workflow uses a partial, sparse checkout that excludes the asset tree; production assets stay on Cloudflare R2.

## Coolify configuration

Set the image repository to `ghcr.io/3kh0/cs2go/client`, tag to `latest`, container port to `3000`, health-check path to `/healthz`, and public domain to `https://cs2go.3kh0.net`. The image currently targets `linux/amd64`. Authenticate the deployment server to GHCR if the package is private. Configure a valid origin TLS certificate when using Cloudflare Full (strict).

The server honors the runtime `PORT` environment variable. If Coolify sets `PORT=80`, use exposed port `80` and health-check port `80`; alternatively set `PORT=3000` and use `3000` for both. The startup log reports the actual listening port.

Set these runtime environment variables in Coolify for Steam login:

- `STEAM_ORIGIN=https://cs2go.3kh0.net`
- `STEAM_SESSION_SECRET`: a stable secret of at least 32 characters. Preserve the existing value during migration to retain signed sessions.

The Bun server serves `/api/steam`, static files, and `/healthz`. Hashed bundles receive immutable caching; HTML and the service worker require revalidation.

The generated service worker embeds the original built homepage for offline use. Online navigation stays network-first, so Cloudflare can inject per-request markup without breaking installation or changing the offline document. Bundles and assets still require matching revision hashes before they are cached. `bun run --cwd apps/game test:startup service-worker.spec.ts` exercises modified online HTML, cache reuse, offline navigation, and rejection of corrupted bundles in Chromium.

Offline play still requires the needed assets to have been cached online. The generated worker remains large, and Chromium temporary browser contexts can reject its registration with a storage error; those contexts fall back to network loading.

## GitHub Actions configuration

The `deploy.yml` workflow needs these repository secrets:

- `DHI_USERNAME` and `DHI_TOKEN` to pull the Docker base images.
- `COOLIFY_WEBHOOK`: the authenticated Deploy webhook URL from the frontend application's Webhooks tab.
- `COOLIFY_TOKEN`: a Coolify API token with Deploy permission scoped to the frontend and na1 match server. Enable API access in self-hosted Coolify settings. The na2 match server belongs to a separate Coolify team and uses its own token; see [server deployment](../server/README.md#deployment).

Keep the `ASSET_CDN_URL` repository variable pointed at the public R2 asset origin. The workflow waits for the independent asset sync service's verification receipt, and the Docker build checks the published manifest before bundling. See [asset publication](../../packages/assets/README.md).

The deployment request runs only after the client image passes its smoke test and both tags are pushed. Missing Coolify secrets or a failed request fail the workflow; the published image remains available for manual deployment. A successful request means Coolify accepted it, so check the application's deployment log and health status to confirm rollout. The workflow does not wait for rollout completion. To roll back, select a known-good `sha-<commit>` image tag in Coolify and redeploy; restore `latest` for automatic releases.

Vercel is no longer used by the repository deployment workflow. Its old GitHub credentials can be removed, and any remaining Vercel project or external deployment integration can be retired after verifying Coolify.

Turborepo remote caching is disabled in the root configuration so builds do not contact the previously linked Vercel cache. Local task caching and GitHub Actions Docker layer caching remain available.
