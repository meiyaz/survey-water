# LandWell – Survey & Borewell Map

A mobile-first web app (PWA) with two independent tools that share one map:

| Mode | What it does | Data it uses |
|---|---|---|
| **Land** | Tap the map or use *Where I stand* to get the Tamil Nadu survey number, subdivision, village, taluk, district, area, ULPIN and an FMB-style sketch of the whole survey. Search by district → taluk → village → survey no. (e.g. `594/3E`). Save favourite lands. | TNGIS public GeoServer (cadastral `fmb_ulpin`, revenue villages) |
| **Borewell** | GPS-averaged positions for existing borewells and candidate sites, with no survey or FMB linkage. Record depth, yield, pump, status, water-level readings and photos. Guide yourself back to a bore with compass + distance. *Check new site* rates a spot from landform, soil, slope, nearby streams and tanks, and spacing to your other bores. | Phone GPS; TNGIS thematic layers; ISRO Bhuvan groundwater-prospect map (visual overlay) |

All your data (borewells, readings, photos, saved lands) stays **on the phone** in IndexedDB. Use *Menu → Export / backup* to save KML, GeoJSON, CSV or a full JSON backup.

## Run it locally

No build step: it is plain HTML, CSS and JS modules.

```powershell
python -m http.server 8765 --bind 127.0.0.1
```

Open http://localhost:8765. GPS, the service worker and *Install* work on `localhost`, but **a phone needs an HTTPS address**.

## Put it on your phone (pick one; all free)

Upload the whole folder: `index.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/`, `icons/`.

**Netlify Drop** (fastest, no account needed to try)
1. Open https://app.netlify.com/drop on a laptop.
2. Drag this folder onto the page.
3. Open the `https://….netlify.app` link on your phone.

**GitHub Pages**
1. Create a repository and push these files to the `main` branch.
2. Go to *Settings → Pages → Deploy from branch → main / root*.
3. Open `https://<user>.github.io/<repo>/` on your phone.

**Cloudflare Pages**: *Workers & Pages → Create → Pages → Upload assets*, then drop the folder.

All paths are relative, so the app works from a sub-folder such as GitHub Pages.

### Install

- **Android (Chrome / Edge):** open the link → *Menu ⋮ → Install app* (or *Menu → Install* inside LandWell).
- **iPhone (Safari):** *Share → Add to Home Screen*.

Allow **Location** when asked. For best GPS, stand in the open, keep the screen on, and let the capture run 30–60 s (set in *Settings*).

## Updating

Bump `VERSION` in `sw.js` (and `js/app.js`) when you change files. Installed copies download the new files in the background, show "Update ready – reopen the app to use it", and switch over the next time the app is opened.

## Files

| File | Purpose |
|---|---|
| `index.html`, `css/app.css` | App shell and styles (bottom sheet, tabs, panels) |
| `js/app.js` | Boot, mode switching, search, menu, settings |
| `js/map.js` | Leaflet map, basemaps, overlays, locate, pick-on-map, measure |
| `js/land.js`, `js/sketch.js` | Land mode: parcel lookup, survey search, FMB sketch |
| `js/bore.js`, `js/gps.js` | Borewell mode: GPS averaging, records, readings, guide, site check |
| `js/sources.js` | TNGIS / Bhuvan requests (WMS, WFS, GetFeatureInfo) |
| `js/geo.js` | Projection, area/distance, units (cents, acres, Ha.Are), coordinate parsing |
| `js/db.js`, `js/io.js` | IndexedDB storage, export / backup / restore |
| `js/districts.js` | 38 TN districts with Tamil names and bounding boxes |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline cache and install metadata |

## Limits

- **Not a legal record.** Survey boundaries and the FMB sketch are drawn from TNGIS GIS data, not the certified FMB. Use https://eservices.tn.gov.in for official Patta / Chitta / FMB.
- **Coverage** depends on TNGIS: a few villages have no digitised parcels. Its server sometimes leaves a request hanging, so the app sends a backup request after 6 s (8 s for survey lists) and shows *Try again* only if nothing answers within 25–30 s.
- **Groundwater prospects** from Bhuvan are shown as a coloured map with its legend. Depth and yield values are not readable outside Bhuvan's authorised access. A site rating is a screening aid, not a hydrogeological survey.
- **GPS accuracy** depends on the phone and the sky view: 3–6 m is typical for averaged fixes on a good phone.
- **Offline:** the app and any map tiles you have already viewed work without signal; new survey lookups need a connection.

Map imagery © Esri, Maxar, Earthstar; streets © OpenStreetMap contributors; cadastral and thematic data © TNGIS, Government of Tamil Nadu; groundwater prospects © NRSC / ISRO Bhuvan.
