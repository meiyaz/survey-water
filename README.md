# LandWell – Survey & Borewell Map

A mobile-first web app (PWA) with two independent tools that share one map:

| Mode | What it does | Data it uses |
|---|---|---|
| **Land** | Tap the map or use *Where I stand* to get the Tamil Nadu survey number, subdivision, village, taluk, district, area, ULPIN and an FMB-style sketch of the whole survey. Search by district → taluk → village → survey no. (e.g. `594/3E`). Save favourite lands. | TNGIS public GeoServer (cadastral `fmb_ulpin`, revenue villages) |
| **Borewell** | GPS-averaged positions for existing borewells and candidate sites, with no survey or FMB linkage. Record depth, every depth where water was struck (and how much), yield, pump, status, water-level readings and photos. Guide yourself back to a bore with compass + distance. *Check new site* rates a spot from landform, soil, slope, nearby streams and tanks, nearby water levels, and spacing to your other bores. **Water depth** shows a layered profile of the ground at any spot, down to the depth you drill to (600 ft by default in hard rock; 300–1500 ft selectable): the open-well water table (dry, seasonal, drought and wet-all-year zones), the water level inside nearby government borewells, hard rock below, and every water strike from your own and your neighbours' borewell records within 5 km. The depth scale is true to size (or stretched near the top), with labelled ticks; tap anywhere on the profile to read the exact depth and what lies there. A table gives each level with the range across the nearby wells, a chart shows the typical level month by month, and your own measured levels and pump-test results are drawn on your bores. **Pump analysis** is calculated from the water level and the motor's HP, with no readings to take: which cracks keep feeding the bore, which the motor pulls dry and which are above the water, at the measured level and through the seasons; how long the motor runs before the water reaches the pump; the dry-run stops; the water per day; the land it irrigates by crop and watering method; and which motor size suits the bore. It works for existing and planned bores, and the main result shows on each borewell's own screen. An optional **pump test** with a water-level sounder can check it and replace the estimated yield with a measured one. In hard rock the profile also shows the **cracked zone** (from the top of the rock down to the depth of nearby government borewells, where most bore water comes from) and the **deep rock** below with fewer cracks; crack lines are blue below the summer water level and grey above it. **Water flow map** draws, for any spot or borewell, which way the shallow groundwater moves (arrows), where it gathers (blue lines), the land whose rain feeds the spot (shaded) and the main path into it, from ground height and nearby water levels. The **Govt-scheme wells (MGNREGA)** layer shows open wells built under the rural job scheme and the recharge pits built beside existing borewells and open wells, colour-coded, from ISRO Bhuvan. | Phone GPS; TNGIS thematic layers; ISRO Bhuvan groundwater-prospect map (visual overlay); 5,166 government observation wells with monthly water levels (TN SW&GW Dept via NWDP, bundled) |

**Tools** (button on both screens). The water tools ask nothing: each finds its own place (the open bore, a bore on screen, the middle of the map, or GPS) and opens on its result:

| Tool | What it does |
|---|---|
| Water today | Whether crops need water today: rain of the last two weeks and the 7-day forecast against crop use, with litres, motor time and acres for 11 crops. |
| Low-water warning | Expected water level and water a day for the next 12 months, the cracks at risk, and how this year's rain compares with usual. |
| Pipe, cable & solar | Pipe size, copper cable size, and solar pump and panel size for the bore. |
| Best spot in my land | Finds the field (saved land, survey parcel, or the land around the spot), compares points all over it and marks the 3 most promising places to drill, with the reasons. Says so when the maps see no real difference. |
| Check one site, Water depth, Water flow map | As in Borewell mode, for any spot. |
| Drilling cost | Total at each depth from your own rates (per foot by depth, casing, motor, pipe), and what going 100 ft deeper costs. |
| Drilling-day log | Tap as the rig drills: rods, rock, water strikes and casing. Shows cost so far and the depths where bores nearby struck water, then fills in the borewell record. |
| Pump analysis | Motor hours, water a day, acres and motor size. |

All your data (borewells, readings, photos, saved lands) stays **on the phone** in IndexedDB. Use *Menu → Export / backup* to save KML, GeoJSON, CSV or a full JSON backup.

## Run it locally

No build step: it is plain HTML, CSS and JS modules.

```powershell
python -m http.server 8765 --bind 127.0.0.1
```

Open http://localhost:8765. GPS, the service worker and *Install* work on `localhost`, but **a phone needs an HTTPS address**.

## Put it on your phone (pick one; all free)

Upload the whole folder: `index.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/`, `icons/`, `data/`.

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

### Refreshing the water-level data

`data/gw-tn.json` is a snapshot of the government observation wells (readings to June 2026 at the time of writing). The departments add readings every month; to refresh:

```powershell
python tools/build_groundwater.py
```

It downloads the two source tables from the National Water Data Portal (about 240 MB of CSV, into `gwraw/`, which git ignores), keeps wells with a reading in the last 30 months, and rewrites `data/gw-tn.json` (~1.6 MB, ~540 KB as served). Then bump `VERSION` and push.

How the depth profile is worked out: open (dug) wells and borewells are kept apart, because in hard rock they tap different water: the weathered-rock water table, and cracks deeper down where water usually stands much lower. For each well, the shallowest and deepest reading of each of the last 3 years gives the typical *after rains* and *summer* levels; the deepest reading of the last 5 years is the *drought* low; the trend is the slope of yearly median levels since 2020. At a point, up to 4 wells of each kind within 6 km (8 km for borewells; or 2.5× the nearest well's distance when that is farther, up to 15 km) are blended by inverse distance², so the nearest well dominates. The depth scale is a square root, so shallow zones stay readable next to deep borewells.

Government borewells are mostly shallower than farm borewells (median 60 m / 200 ft; only 31 of 1,685 deeper than 150 m / 490 ft), so below them the profile relies on your own records: add each borewell you know of with its total depth and each depth where water was struck, and they appear as pipes and blue cracks in the profile.

## Files

| File | Purpose |
|---|---|
| `index.html`, `css/app.css` | App shell and styles (bottom sheet, tabs, panels) |
| `js/app.js` | Boot, mode switching, search, menu, settings |
| `js/map.js` | Leaflet map, basemaps, overlays, locate, pick-on-map, measure |
| `js/land.js`, `js/sketch.js` | Land mode: parcel lookup, survey search, FMB sketch |
| `js/bore.js`, `js/gps.js` | Borewell mode: GPS averaging, records, readings, guide, site check |
| `js/pumptest.js` | Optional pump test: guided water-level log while pumping, and which crack feeds the bore |
| `js/flowmap.js` | Underground water flow map: water table from ground height and well levels, flow paths and feeding area |
| `js/pumpcalc.js` | Pump analysis from water level and HP: day-long simulation, feeding cracks by season, irrigation, motor size |
| `js/tools.js` | The Tools menu |
| `js/weather.js` | Forecast, past rain and sunshine, kept on the phone, with usual values when there is no signal |
| `js/watertoday.js`, `js/lowwater.js`, `js/sizing.js` | Water today, low-water warning, pipe/cable/solar sizing |
| `js/bestspot.js` | Best spot in a field: terrain, landform, streams, tanks and own bores scored on a grid |
| `js/drilllog.js` | Drilling-day log and its strip drawing |
| `js/drillcost.js` | Drilling cost by depth |
| `js/groundwater.js` | Government water-level wells: map layer, well details and chart, depth estimate, layered depth profile |
| `data/gw-tn.json`, `tools/build_groundwater.py` | Bundled water-level snapshot and the script that rebuilds it |
| `js/sources.js` | TNGIS / Bhuvan requests (WMS, WFS, GetFeatureInfo) |
| `js/geo.js` | Projection, area/distance, units (cents, acres, Ha.Are), coordinate parsing |
| `js/db.js`, `js/io.js` | IndexedDB storage, export / backup / restore |
| `js/districts.js` | 38 TN districts with Tamil names and bounding boxes |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline cache and install metadata |

## Limits

- **Not a legal record.** Survey boundaries and the FMB sketch are drawn from TNGIS GIS data, not the certified FMB. Use https://eservices.tn.gov.in for official Patta / Chitta / FMB.
- **Coverage** depends on TNGIS: a few villages have no digitised parcels. Its server sometimes leaves a request hanging, so the app sends a backup request after 6 s (8 s for survey lists) and shows *Try again* only if nothing answers within 25–30 s.
- **Groundwater prospects** from Bhuvan are shown as a coloured map with its legend. Depth and yield values are not readable outside Bhuvan's authorised access. A site rating is a screening aid, not a hydrogeological survey.
- **Water depth is where water *stands*, not where a new bore will strike it.** The profile shows water levels in nearby government wells. In hard rock (most of Tamil Nadu), a new borewell's water comes from cracks whose depth varies from spot to spot, and levels can differ a lot within a few hundred metres. Use it with your own and neighbours' borewell records and a resistivity survey.
- **Pump test** (optional) needs a water-level sounder and readings taken carefully. It finds a crack only as the level passes it, so cracks deeper than the lowest pumping level show up only through the drilling record. Fracture lines (lineaments) are not mapped: there is no public farm-scale fracture map for Tamil Nadu.
- **Water flow map** shows the shallow water in the weathered rock, worked out from ground height (SRTM, about 30 m detail, smoothed) and the depth to water in government wells – a model, not a survey. Deep cracks can carry water along crack lines that no public map shows.
- **Pump analysis** is calculated, not measured. It assumes the driller's inches were measured over a V-notch (1 inch ≈ 600 L/hr), that inflow rises in step with how far the level is drawn down (full yield near the bottom, less when the water level is deeper), that cracks above the water give nothing, and a pump efficiency of 40% (editable). A pump test with a bucket flow gives far better numbers.
- **Best spot** compares places with coarse public maps (ground height about 30 m, landform 1:50,000) and your own records. It cannot see cracks; small fields often score nearly the same everywhere. Have a resistivity survey done at the spots before drilling.
- **Water today** uses a forecast for an area of several kilometres, one average soil (holds 40 mm of rain) and FAO-56 crop factors for full-grown crops. Showers differ from field to field.
- **Low-water warning** is an estimate: usual monthly levels in government wells (moved to fit the bore's own reading), a dry-year correction, and the pump analysis at each level. It does not know how hard nearby bores pump, or that cracks may bring less water in summer.
- **Pipe, cable & solar** are guide sizes: Hazen–Williams friction, 3% voltage drop in copper, and the MNRE/SECI least output per panel watt. The pump maker's chart decides.
- **Location sent out:** the weather tools send the position rounded to 2 decimals (about 1 km) to Open-Meteo and NASA POWER. Nothing else about you or your bores is sent.
- **Drilling cost** starts from rough rates: the per-foot rate follows published Tamil Nadu figures, while casing, motor, pipe and cable are guesses. Enter your driller's and dealer's prices.
- **Govt-scheme wells** shows only works done under MGNREGA (most private borewells and wells are on no public map), and only the pins: Bhuvan does not let other web apps read the details behind each pin.
- **Water-level licence:** the two source datasets are published under a non-commercial licence. Keep the credit in the app, and don't sell it or its data.
- **GPS accuracy** depends on the phone and the sky view: 3–6 m is typical for averaged fixes on a good phone.
- **Offline:** the app and any map tiles you have already viewed work without signal; new survey lookups need a connection. The water-level data downloads the first time you open Borewell mode and is then kept for offline use.

Map imagery © Esri, Maxar, Earthstar; streets © OpenStreetMap contributors; cadastral and thematic data © TNGIS, Government of Tamil Nadu; groundwater prospects © NRSC / ISRO Bhuvan; weather by [Open-Meteo](https://open-meteo.com/) (CC BY 4.0, free for non-commercial use); sunshine from NASA POWER; water levels © Tamil Nadu Surface Water & Ground Water Department, via the National Water Data Portal (NWDP); ground height: SRTM (NASA) via AWS Terrain Tiles; MGNREGA assets © Ministry of Rural Development / NRSC Bhuvan.
