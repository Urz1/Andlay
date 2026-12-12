# Deploy: Render (API) + Netlify (site)

Why this split: the API is a long-running Node server with live streams (SSE) and
in-memory state. That fits Render, not serverless functions. The site is static
and fits Netlify. The database stays on Neon.

## 1. API on Render
1. Push the repo to GitHub. In Render choose New > Blueprint and select the repo (`render.yaml`).
2. When asked, paste `DB_URL` (the Neon connection string) and choose `IM_SEED_ADMIN_PIN` and `IM_SEED_DRIVER_PIN` (4 to 8 digits each). They replace the demo PINs listed in the README, so the published ones stop working. `IM_ADMIN_JWT_SECRET` and `IM_SECRETS_KEY` are generated.
3. When it is live, open `https://<name>.onrender.com/health`. Expect `{"status":"ok"}`.
4. Admin login is `UN-SUPER-01` with the PIN you chose in step 2. Share it only with judges who need it.

## 2. Site on Netlify
1. New site from Git, same repo. `netlify.toml` sets the build.
2. Environment variable: `API_URL` = the Render address (no trailing slash).
3. Deploy. Check `/`, `/admin/login` and `/admin/`.

Or without Git: run `pnpm build && API_URL=https://<name>.onrender.com node scripts/build-site.mjs`, then drag the `site/` folder onto app.netlify.com/drop.

## 3. What will not work in the cloud
- The language model (Ollama), natural voice (Kokoro/Whisper) and runtime translation run on the team laptop. In the cloud the assistant uses its built-in rules and the phone's own voice; free-form phrasing and non-bundled languages fall back to English.
- To keep them, run the laptop services behind a tunnel and set `OLLAMA_URL`; not done.

## 4. Phone app
Rebuild the APK with `EXPO_PUBLIC_API_URL=https://<name>.onrender.com` so the phone and share links use the public API.

## 5. Pre-flight checklist
- [ ] Render: `/health` returns `{"status":"ok"}`.
- [ ] Netlify: `/`, `/admin/login`, and `https://<site>/v1/cities` (proxied to Render) all load.
- [ ] Admin login works with the new PIN and the old `9999` is refused.
- [ ] Rebuild the APK with the public API URL (section 4) and install it once to confirm the assistant answers.
- [ ] Restrict the Google Maps key to the Android package `org.inclusivemobility.app`.
- [ ] Do one dry run of the demo before filming: the first model answer on the laptop is slow.
