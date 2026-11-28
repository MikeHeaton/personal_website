# Display Specification

## Purpose and current behavior

`/display` is a private, password-authenticated portrait dashboard designed on a 1080 × 1920 SVG surface and scaled uniformly to the browser viewport. It is server-rendered without client-side JavaScript so it remains compatible with the Electric Objects EO1 browser.

The display contains:

- A four-row habit grid covering the seven completed `America/Los_Angeles` calendar dates ending yesterday; today is never included. The 112-design-unit left label column closely fits the user's familiar full-color artwork pairs—dog + toothbrush, bed, flexed biceps + cup with straw, and flexed biceps + person running—whose exact accessible labels are `Keke teeth brushing`, `In bed early`, `Took creatine`, and `Did exercise`, leaving the remaining width to seven equal date columns. Each label is centered horizontally and vertically in its row. The six Twemoji graphics are bundled as minimal inline SVG 1.1-safe shape constants and emitted directly into the server-rendered dashboard SVG, with no native emoji glyphs, webfonts, raster assets, JavaScript, runtime network fetches, external references, data URIs, filters, or masks. Every row retains its full accessible text label. A stored `true` renders as a bold green check, a stored `false` renders as a black X, and a whole-day `{ "status": "sick" }` record renders an accessible inline sick-face illustration in place of every check or X for that date. Sick days are skipped rather than completed or failed. A date with no valid stored record (including unavailable storage) uses a matching git-backed historical annotation when present; otherwise all four cells remain blank.
- A five-day forecast alternating on one-minute UTC boundaries with a gratitude notice board. Even minute slots show weather; odd minute slots query gratitude storage and show up to two distinct records. The rolling window is the 30 local dates ending today in `America/Los_Angeles`; each record's probability is proportional to `2^(-ageDays / 7)`, giving selection a seven-day half-life. Selection is without replacement and seeded per two-minute forecast/gratitude cycle. Both cards show quote text, author, and date. One record is centered; zero records show a clear empty state. Habits, calendars, current conditions, and the hourly chart remain visible.
- Side-by-side agenda lists for today and tomorrow in `America/Los_Angeles`. The server reads the private Google Calendar iCal feed from `GOOGLE_CALENDAR_ICAL_URL`, expands recurrence, includes all-day and multiday events that overlap either day, and handles iCalendar escaping. A list scrolls with native SVG animation only when its contents overflow; the animation dwells at the top and bottom, and browsers without animation support retain a useful static top-of-list view.
- Mission District current temperature and conditions from Open-Meteo, using the address-level forecast point at `37.7565942, -122.4111482`.
- One weather chart spanning exactly 48 hourly points from midnight at the start of today through midnight after tomorrow in `America/Los_Angeles`. It uses six-hour ticks across the full window, dated midnight labels, a prominent thick black divider at the +24-hour boundary, and neutral-gray shading for elapsed time. It uses an orange temperature line and blue rainfall bars with separate labeled °F and inches axes, without a visible legend. Actual Open-Meteo sunrise and sunset times for both displayed local dates appear at their fractional time positions as short, subtle vertical markers centered on the interpolated temperature line. Each marker has a font-independent monochrome inline-SVG sun or crescent on its own line and a compact, suffix-free 12-hour time such as `6:52` directly below it in small type; accessible labels identify the event and time. Missing or malformed solar data omits only the affected markers. The temperature axis preserves padding around every displayed hourly value, then rounds its lower bound down and upper bound up to multiples of 10°F, including flat forecasts and values that fall on a 10°F boundary. The rainfall axis normally tops out at 0.05 inches and expands to a rounded upper bound with headroom when any displayed hourly rainfall exceeds that baseline; an explicit blue line marks zero inches when the full window is dry.
- A footer crediting Google Calendar and Open-Meteo, plus `Last changed` showing the weather refresh time in `America/Los_Angeles`.

The authenticated HTML page refreshes every minute, aligned to minute boundaries. Successful weather and calendar responses are cached in ten-minute slots. If an upstream fails, its panel degrades without preventing the other data from rendering. The standalone `/todos` app and `/api/todos` retain their own durable model, authentication, and storage but are not queried or rendered by `/display`.

## Implementation map

- `next.config.js` rewrites `/display` to the authenticated server-rendered route at `pages/api/display/screen.js`.
- `lib/display-page.mjs` renders the login or display document and schedules refreshes.
- `lib/display/notice-board.mjs` chooses one-minute forecast/gratitude slots and supplies the next refresh boundary.
- `lib/todos.mjs`, `lib/todo-store.mjs`, `lib/todo-auth.mjs`, and `lib/todo-api.mjs` define the shared task model, Redis atomic updates/idempotency, separate bearer credential, and authenticated API. `pages/todos.js` is the iPhone app; `public/todos/` contains its manifest/icons. [To-do specification and setup](docs/todos.md) covers initialization, API examples, concurrency and verification. Backups are deferred.
- `lib/display/scene.mjs` defines the 1080 × 1920 layout and renders the seven-date habit grid, agendas, current conditions, five-day forecast, midnight-based 48-hour chart, and footer.
- `lib/display/drawing.mjs` provides SVG 1.1 drawing primitives compatible with the EO1.
- `lib/display/twemoji.mjs` contains only the six pinned Twemoji v17.0.3 shape constants needed by the habit labels. `THIRD_PARTY_NOTICES.md` records their exact upstream commit, asset names, attribution, modifications, and CC BY 4.0 license.
- `lib/display-calendar.mjs` performs bounded server-only iCal fetching and parsing, recurrence expansion, day-overlap selection, and ten-minute caching.
- `lib/display-data.mjs` fetches and validates bounded Open-Meteo data for the Mission District address-level forecast point, selects the local-midnight 48-hour forecast window and its two dates' sunrise/sunset values, and controls weather caching and refresh clocks.
- `lib/display-habits.mjs` defines the habit/date model and an explicit durable-store provider backed by the Upstash Redis REST API. Each local date is a separate Redis key; the dashboard reads the seven completed dates ending yesterday with `MGET`. Valid durable records take precedence over git-backed historical annotations. Missing, malformed, or unavailable storage falls back to an annotation from `lib/display-habit-seeds.mjs` when one exists, otherwise the date remains blank rather than being treated as false.
- `lib/display-gratitudes.mjs` validates gratitude records, computes the rolling local-date window and exponential weights, samples without replacement, and persists records in the `display:gratitudes` Redis sorted set. The date-derived score permits a bounded `ZREVRANGEBYSCORE` query for only the active window.
- `lib/display-habit-seeds.mjs` records the historical whole-day sick annotations for exactly `2026-10-23`, `2026-10-24`, and `2026-10-25`. This data-layer fallback makes those dates render as sick without requiring production data writes; future valid ordinary or sick records stored for those dates override it.
- `lib/display-auth.mjs`, `pages/api/display/login.js`, `pages/api/display/habits.js`, and `pages/api/display/gratitudes.js` implement display and record-API authentication. Credentials, storage credentials, and the private calendar URL belong only in local and deployment environment configuration and must never be committed, logged, or exposed to the browser.

## Habit record API and persistence

`POST /api/display/habits` accepts either an ordinary habit record:

```json
{
  "date": "2026-09-21",
  "habits": {
    "dogTeeth": true,
    "bed": false,
    "strengthProtein": true,
    "strengthRun": false
  }
}
```

or a whole sick day:

```json
{
  "date": "2026-10-23",
  "status": "sick"
}
```

The date must be a real `YYYY-MM-DD` local calendar date. Ordinary records require all four habit keys and boolean results. Sick-day records require the exact `sick` status. The two forms cannot be combined, and no extra keys are accepted. Existing boolean records remain valid and readable. Authentication may use the existing valid `display_session` HttpOnly cookie from a same-origin request or `Authorization: Bearer <DISPLAY_SESSION_SECRET>` for a server-to-server recorder. Success returns HTTP 200 with the normalized record. Invalid input returns 400, missing/invalid authentication returns 401 (or 403 for a cross-site cookie request), and unconfigured or unavailable durable storage returns 503.

Production persistence requires a free Upstash Redis database connected through Vercel Marketplace with server-only `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Direct Upstash setups may instead use the compatible aliases `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. The dashboard remains renderable if storage is absent: git-backed historical annotations still appear, while other missing dates stay blank. The record endpoint deliberately fails with `habit_storage_unconfigured`; process memory and the serverless filesystem are never used. A stored value overrides a historical annotation only when it is a valid exact sick or four-boolean habit record, so malformed storage cannot suppress the fallback.

## Gratitude record API and persistence

`POST /api/display/gratitudes` accepts one exact gratitude record:

```json
{
  "quote": "I am grateful for dinner together.",
  "author": "Mike",
  "date": "2026-11-28"
}
```

`quote` and `author` are trimmed non-empty strings (maximum 240 and 80 characters respectively), `date` must be a real `YYYY-MM-DD` local calendar date, and extra keys are rejected. Authentication is identical to the habit API: a valid same-origin `display_session` cookie or `Authorization: Bearer <DISPLAY_SESSION_SECRET>`. Success returns HTTP 200 with `{ "ok": true, ...record }`; invalid input returns 400, missing/invalid authentication returns 401 (or 403 for a cross-site cookie request), and unconfigured or unavailable storage returns 503.

Gratitudes use the same Upstash environment variables as habits and are stored as JSON members in the `display:gratitudes` sorted set, scored by record date. Exact duplicate records are idempotent sorted-set members; multiple different records may share a date. If storage is absent or unavailable, the gratitude view displays its empty state and the write API returns `gratitude_storage_unconfigured` or `gratitude_storage_unavailable`.
- `tests/display.test.mjs` covers display and record-API authentication, habit validation/persistence, missing-versus-false rendering, the yesterday-ended local date window, font-independent full-color inline habit artwork, representative source colors, exact icon pairings, accessible labels and bounds, narrow label-column geometry, absence of native emoji and external image/font/network dependencies, pinned license attribution, timing, server rendering, degraded weather behavior, calendar recurrence and boundaries, escaping, conditional scrolling, the 48-hour weather window, solar-data parsing and fallback, fractional solar-marker positioning and temperature interpolation, two-day solar labels, temperature-axis bounds, six-hour ticks, the +24-hour divider, elapsed shading, zero-rain rendering, and layout bounds.

# How To Update

1. Preserve the public home page and the `/display` authentication boundary. Private display routes must continue to require a valid display session and return non-cacheable responses.
2. Keep the display glanceable at a distance: use the named layout frames and 1080 × 1920 design coordinates, retain strong contrast and bold weather typography, allow for long labels, and check that all content remains inside the portrait canvas.
3. Weather and calendar displays must remain time-relative. The local-midnight today-and-tomorrow 48-hour forecast, elapsed-time mask, and today/tomorrow agenda must follow the current time in `America/Los_Angeles`; healthy automatic updates do not require manual edits as time advances.
4. Keep calendar ingestion server-only. Bound response size, component count, recurrence expansion, and fetch duration; treat malformed, missing, or unavailable feeds as a graceful panel failure. Never log, render, commit, or otherwise disclose `GOOGLE_CALENDAR_ICAL_URL`.
5. Preserve the existing weather source and units unless intentionally changing the product: Open-Meteo, Fahrenheit, inches of rainfall, and `America/Los_Angeles` display times.
6. Avoid unnecessary pushes. Make focused changes only when the implementation needs to change, and keep unrelated files out of the commit.
7. Before pushing, run `npm test` and `npm run build`. Visually check `/display` at 1080 × 1920 and a narrow viewport with zero, one, and two gratitude records; empty, normal, and overflowing agendas; plus wet and dry forecast fixtures. Inspect the one-minute forecast/gratitude switch, gratitude quote/date/author layout, seven-date habit grid and exact labels/symbol colors, scroll dwell/fallback, the sole 48-hour chart, elapsed mask, six-hour ticks, dated midnight labels, the thick black +24-hour divider, all available sunrise/sunset markers and labels, the dry-rain line, axes, and footer; confirm nothing clips or overlaps. Verify `/` and the standalone `/todos` app remain unchanged. When available, verify the actual EO1 after refresh; a modern-browser screenshot alone does not prove old-device compatibility.
8. Update this specification whenever intended display behavior, data sources, timing, authentication, layout, or verification changes.
