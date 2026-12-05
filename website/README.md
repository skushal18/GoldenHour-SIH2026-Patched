# GoldenHour product website

The public product site: pitch, how it works, recorded demos, showcase of every screen, about, developers and contact.

```bash
cd website
node build.mjs          # writes ./public (no dependencies)
python3 -m http.server --directory public 8088   # preview
```

Deploy `./public` to Netlify (it contains `netlify.toml` with security headers and caching).

- Screenshots in `assets/shots/` and videos in `assets/video/` are recorded from the running system (memory-mode demo server, Playwright).
- GSAP 3.12.5 (`assets/vendor/`) drives the scroll and hero animations; everything degrades to static content with `prefers-reduced-motion`.
- Google Sans is bundled under the SIL Open Font License (`assets/fonts/LICENSE-GoogleSans.txt`).
