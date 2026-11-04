# Running the public engine on your own PC (Tailscale Funnel)

The hosted website (Vercel) is only the front end. The analysis engine runs on your PC and is
published to the internet through [Tailscale Funnel](https://tailscale.com/kb/1223/funnel), which
gives a fixed HTTPS address that never changes. Free; no card needed.

## One-time setup

1. **Backend ready.** Follow "Quick start" in the main README (venv, `pip install`,
   `python scripts/download_models.py`). The Funnel only forwards to the engine; it needs all of that.
2. **Install Tailscale** (Windows): `winget install --id Tailscale.Tailscale -e`
   (macOS/Linux: see https://tailscale.com/download).
3. **Sign in:** run `tailscale up` and open the link it prints (a free Google/GitHub/Microsoft login).
4. **Find your address:** `tailscale status --json` -> `Self.DNSName`, e.g. `my-pc.tail1234.ts.net`.
   The engine will be at `https://my-pc.tail1234.ts.net`.
5. **Enable Funnel:** run `tailscale funnel --bg 8001`. The first time it prints a link
   (`https://login.tailscale.com/f/funnel?node=...`); open it and switch Funnel on for your tailnet.
6. **Point the website at it** (Vercel project -> Settings -> Environment Variables):
   - `NEXT_PUBLIC_SONORA_STORAGE` = `browser`
   - `NEXT_PUBLIC_SONORA_API_URL` = `https://my-pc.tail1234.ts.net` (no trailing slash)

   Then redeploy (push to `main`, or Redeploy in the Vercel dashboard).
7. **CORS:** the script allows `https://sonora*.vercel.app`. If your Vercel domain is named
   differently, set `SONORA_CORS_ORIGINS` (exact URL) or `SONORA_CORS_ORIGIN_REGEX` in
   `start-engine.ps1`.

## Every time you want the site to work

```powershell
powershell -ExecutionPolicy Bypass -File deploy\local-engine\start-engine.ps1
```

This (re)enables the Funnel and starts the engine on `127.0.0.1:8001` in public mode with its own
data folder (`backend/data-public`), separate from your personal SONORA on port 8000. Keep the
window open and the PC awake; if you close it, the site still loads but analysis stops.
Check it: open `https://<your-address>/api/health` in a browser.

## Stop sharing

`tailscale funnel --https=443 off`

## Notes

- Visitors only see their own analyses (random per-browser key). Audio is deleted ~15 min after
  analysis, results after 6 h; each visitor's library lives in their own browser.
- Limits: 20 uploads/hour per visitor IP, 2 analyses in flight per visitor, 10 min / 100 MB tracks.
- Anyone on the internet can reach this address (scanners will probe it and get 404s); the engine
  only serves the SONORA API.
- Alternative: `deploy/huggingface/` has a Dockerfile for a Hugging Face Space (needs HF PRO).
