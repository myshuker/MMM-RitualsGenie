# MMM-RitualsGenie

Shows your **Rituals Perfume Genie** on your MagicMirror² in the same style as the app:

- Big round **ON / OFF** button (green glow when on)
- Fan strength (LOW / MEDIUM / HIGH), cartridge fill level ("60-80%"), Wi-Fi strength and cartridge perfume
- Status line like the app: "until 10:12 (1h 59 min)" when a schedule will switch it off, otherwise "on since 19:17 (35 m)"
- A short history ("turned off 09:40") and an offline warning

## ⚠️ Unofficial, terms not verified

Rituals has **no public API**. This module logs in to the same cloud back end as the Rituals app, as the open-source [python-ritualsgenie](https://github.com/frenck/python-ritualsgenie) / [pyrituals](https://github.com/milanmeu/pyrituals) clients (used by Home Assistant) do. I could **not find** Rituals' terms of use for the app, so I don't know whether third-party access is allowed. Use it with your own account and at your own risk, or ask Rituals (service@rituals.com) first. Rituals can change the API at any time.

## Limits you should know

- The mirror **polls** (default every 5 minutes), so on/off times are accurate only to the polling interval. A short on/off between two polls is not seen.
- Rituals limits requests (about 30 per hour) and logins even more. The module logs in once per hour at most, reads all diffusers with one request, and backs off when Rituals says "too many requests". **If the password is wrong it stops** (to avoid locking your account): fix `account.json` and restart.
- History starts from the first time the mirror runs; it only sees changes while it is running.
- Fill level, Wi-Fi and cartridge are read every 30 minutes (3 extra requests), so they change slowly. Which of them show up depends on what your diffuser reports.
- Read-only: it cannot turn the diffuser on or off.

## Install

Copy this folder to `MagicMirror/modules/MMM-RitualsGenie` (Node 18+).

Create `modules/MMM-RitualsGenie/account.json` with your Rituals app login (kept out of `config.js`, which any browser on your network can read):

```json
{ "email": "you@example.com", "password": "your-rituals-password" }
```

Add to `config/config.js`:

```js
{
  module: "MMM-RitualsGenie",
  position: "top_right",
  config: { header: "Diffuser" }
}
```

## Options

| Option | Default | Description |
|---|---|---|
| `header` | `"Rituals Genie"` | Module header |
| `updateInterval` | `300` | Seconds between checks (minimum 120) |
| `sensorInterval` | `1800` | Seconds between Wi-Fi / cartridge / fill-level reads (minimum 600; each is a separate request to Rituals) |
| `showHistory` | `3` | Recent on/off events to list (0 = none) |
| `showNext` | `true` | Show the next scheduled change |
| `timeFormat` | `"HH:mm"` | Time format |
| `colorOn` / `colorOff` | green / gray | Any CSS colour |
| `email` / `password` | | Alternative to `account.json` (less safe) |

## Troubleshooting

Problems appear on screen and in the log (`pm2 logs`, lines starting with `MMM-RitualsGenie`). If your app uses a social login (Google/Apple) instead of e-mail + password, set a password in the Rituals app first.
