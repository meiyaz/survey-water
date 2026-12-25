# LandWell – Groundwater for your land

A mobile web app (PWA) for farmers, for anywhere in India (and, with less data, anywhere else). Tap your land and it answers one question: **where in this plot should I drill, how deep, and what will it cost?** In English and Tamil.

## What it does that a government site does not

Government sites publish the pieces, each on its own site and at its own scale: survey maps, observation wells, landform, crack lines. LandWell brings them together for one plot and adds what none of them shows:

| | Government sites | LandWell |
|---|---|---|
| Groundwater map | One colour for kilometres (1:50,000 prospects) | A score for every 10–30 m, so fields differ |
| Wells | Levels at wells several km apart | Joined with how green your own field stays in summer |
| Your land | A boundary and an area | The 3 best points in it, with the reasons for each |
| Next step | – | Depth, cost, water a day, rain water lost, and a guide to walk to the point |
| Neighbours' bores | Not recorded | Your own records of depth, water strikes and yield improve the answer |
| Where water comes in | Test-bore logs in PDF reports and a map viewer | A **bore guide** for any point: Water 1, 2, 3, drill depth, casing, yield, dry-bore count, salt |

## How it works

**The map.** Zoomed in, colours show the chance of a good bore, field by field, with crack lines (dashed) and dykes. Zoomed out, they show how deep water stands in summer, with the government readings written on it.

**A land.** Tap it, use *Where I stand*, draw it, or walk round it; in Tamil Nadu also find it by survey number (district → taluk → village → `594/3E`). Outside Tamil Nadu there are no survey maps to read, so a tap analyses the 100 m × 100 m around the spot; draw or walk the land for its real outline. The whole analysis then runs by itself: score and comparison with the land within 1 km, 3 borewell points, water depth and profile, cost, water a day, rain water lost, recorded bores around, and the survey record with an FMB-style sketch. Share it as text.

**Your own bores come first.** Public maps cannot tell apart points 50 m from each other: satellite greenness is smoothed over about 70 m, ground height is on a 50 m grid, and crack lines are mapped at 1:50,000. What really differs between bores that close is what each one struck underground. So the land screen lists your bores there first, with the depths where water came in.

**Compare bores.** With two or more drilled bores within 300 m, *Compare* puts them side by side (depth, main water strike, yield, water level). With three or more that struck the same crack, it works out which way the crack runs and how steeply it dips, from the depth it was struck in each bore (the geologist's three-point method, allowing for ground height). The map then shows lines of equal depth to that crack every 50 ft, so you can see where a new bore would meet it and how deep. It says when the bores stand in a line, when the depths cannot be one crack, and how to test whether two bores share water.

**Where each piece of data comes from.**

| | All of India | Tamil Nadu adds | Outside India |
|---|---|---|---|
| Summer greenness, ground height | Sentinel-2, SRTM | – | same |
| Crack lines | Bhuvan, every state, 1:50,000 | – | none |
| Landform | Bhuvan, every state, 1:50,000 (landform only) | TNGIS: also how deep the rock is weathered | none |
| Government wells | 44,000 wells: CGWB (quarterly) and the state departments of TN, KA, KL, AP, TS, MH, MP, RJ, WB | – | none |
| Rock type | Government wells, where they say; else the Macrostrat world geology map | – | Macrostrat |
| Streams and tanks | OpenStreetMap, when its server answers | TNGIS | OpenStreetMap |
| Survey number, boundary, FMB sketch, village, soil | – | TNGIS | – |

**My places.** Saved lands, borewells and candidate sites. Borewells keep GPS-averaged positions (or a spot picked on the map, or latitude and longitude typed or pasted in: pasting "11.35974, 78.21012" or "Latitude : 11.35 Longitude : 78.21" into either box fills both, a single number fills only its own box, and a Paste button reads the clipboard; the same works in the search box), depth, water strikes, yield, pump, water-level readings and photos, and the compass guide walks you back to them.

### The score (0–100)

| Clue | Weight | Source |
|---|---|---|
| How green the field stays in summer, last 3 years | 40 | Sentinel-2, 10 m |
| Ground shape: low ground and gentle slopes | 22 | SRTM, about 30 m |
| Landform: how deeply the rock is weathered (in Tamil Nadu), or the kind of landform | 20 | TNGIS geomorphology; elsewhere Bhuvan 1:50,000 |
| Nearness to a crack line, above all a stream along one, and to a place where two cross | 18 | NRSC Bhuvan, 1:50,000 |

A dyke (a wall of hard rock) adds 3 points on its upper side, where it holds water back, and takes 3 off on its lower side.

**How far it was tested.** Greenness was checked against 420 government wells in hard rock. Around the greenest third of the open wells, water stood at about 6.0 m in summer; around the driest third, 8.6 m (rank correlation −0.32). It still adds something once nearby wells are taken into account, but not much (−0.15, p = 0.009). Crack lines (all 11,892 mapped in the test areas, with crossings and density) and ground shape were tested on 5,053 wells and did **not** improve the prediction of water *levels* (R² 0.005 for open wells in hard rock); they are kept because they matter for how much a bore *yields*, which no public data allows to be tested. Their weights are judgement. The steps between the five colours are set from 20,200 points across Tamil Nadu; outside it the landform part has less detail, so the same colour means a little less.

Neighbouring fields share nearly the same water *depth*, so the app does not invent a different depth for each field. What changes from field to field is how much a bore gives, and that is what the colours rate.

### What a geologist would look at

For each of the three points, the land screen reads the place the way a hydrogeologist would before a survey:

- **Rock** in the government wells nearby, and what it means: charnockite (massive, water only in cracks), gneiss (banded, weathers deeper, usually better), granite, phyllite or shale (cracks close with depth), laterite, or sand and alluvium (a screened tube well suits better than a rock bore).
- **Crack lines:** the nearest one, which way it runs, whether a stream follows it or it is a fault, and whether two lines **cross** near the point. Crossings are rare: 21 of 5,053 government wells have one within 1 km.
- **Crack density** within 1 km, against the 5,053 Tamil Nadu wells tested (86 in 100 have no mapped line within 1 km).
- **Dykes:** which side of the wall the point is on.
- **Weathered layer** from the landform: thick, medium or thin soft rock over the hard rock, and so how long the casing will be.
- **Ground shape:** hollow, slope or ridge, and how much land drains toward the point.
- **The survey to order:** the direction to lay the resistivity line, across the crack line, centred on the point, at least 100 m each way, and a Schlumberger depth sounding at the lowest reading. With no crack line near, two lines crossing N–S and E–W.

Pink circles on the map mark where crack lines cross.

### Depth, flow and pump

- **Bore guide** gives, for any point, what a borewell surveyor's report gives: the depths where water is likely to come in (Water 1, 2, 3), how deep to drill, casing length, yield (L/h), how many bores nearby came out dry, salt and whether the water is fit to drink, summer water level and rock. It is built only from bores that were really drilled: the nearest 14 CGWB test borewells within 40 km (where each struck water, its yield, depth to hard rock and salt; water depths only from those within 15 km), the nearest groundwater quality stations, and your own bores within 1 km. A bore 2 km away counts half as much as one at the point; your bore 150 m away counts three times as much. Water depths are the peaks of a smoothed count of every strike by depth. With three of your bores on one crack (see *Compare*), the depth where that crack runs under the point counts most of all. A drawing shows the chance of water by depth beside the bores used, each with its strikes and yield, and can be shared as an image. Below it the same screen shows **where water stands** (the layered profile described next), so depth and report are one screen.
- **PDF report** (the PDF button on a land, a bore or any Bore guide) puts everything the app knows about one land, point or bore on 5 to 7 A4 pages, in English or Tamil: a satellite map with the drill point, how many bores near gave water, the numbers to drill by, a drawing of the ground below, the reasons, each source with whether it answered, every detail, survey lines with peg coordinates and compass bearings for the surveyor, the water flow map, the bores behind the depths and the water level by month. It is made on the phone and sent nowhere. Only the satellite picture is fetched, as map tiles, so without signal the report still comes, without the picture. Where no drilled bore is on record near, it says so and gives no depth or cost. **View full report**, beside it under the name of the land or bore, shows the same on screen: the satellite view, the answer, then Ground, Water, Use and cost, Land and Proof with drawings and bars.
- **Borewell point locator** (the Find borewell points button on the map, or first in Tools) finds new points to drill on your land. It scans the field you stand in (your saved land, else the survey parcel, else 100 m around you) with the same scoring as Best spot in my land: summer green and the map, minus points at a stream or tank, too close to a bore of yours (the spacing in Settings), near a dry bore, or near a salty one. On a radar that turns with the compass, the sweep reveals the scores as a colour map of the field and the three best new points pop up with a sonar ping. It walks you to each: turn left, right or straight ahead, the distance, and beeps that come quicker and higher as you close in, like a parking sensor. On the point a chime plays, the phone buzzes and the radar ripples green; Mark this point then takes a steady GPS reading and saves where you stand as a new site, and it moves on to the next point. A sound button turns the sounds off. The screen says plainly that the phone does not sense water: the points come from the maps and your bores, for your surveyor to test. Find it on any saved site or bore opens the same radar to walk there, with Hold still to pin to say where the peg goes ("Peg 1.4 m north-west of where you stand"). Without a compass the radar shows north up; it follows "reduce motion" in the phone's settings.
- **Compare sites** sets two to five places side by side: your saved sites and bores on screen or within 1 km, or the three best points of a field. The top rows are what the ground says at each spot, and these change over tens of metres: map score, summer green, ground height, how much lower it is than the land around, the land draining toward it, slope (on sloping land), the nearest crack line and crack crossing, the depth where your bores' crack runs under it, and the nearest bore of yours. Below them are the rows from government test bores: Water 1–3, drill depth, yield, dry bores, salt and summer level. Those bores are kilometres apart, so for sites close together these rows match; a row that matches, or differs by less than matters, is shown once across all columns (as a range when it differs). The better value is marked green only when the difference is real, and only for the map score, summer green and the rows from bores: ground height, lowness, land draining in, slope and crack lines are shown but not marked, because on 3,195 government test bores in hard rock they did not tell which bore struck water shallower, gave more water or ran dry. (Leave-one-out against the bores within 15 km, and about 1,100 pairs of bores within 6 km of each other: rank correlations under 0.1; more land draining in went with water a few metres deeper and slightly less yield; working out depths from height above sea level instead of depth below ground made them worse, 42 m off on average against 31 m.) One line says which sites lead on the map and why, or that the scores are too close to choose. When nothing but government bores is behind the depths, the screen says so: recording where water came in at 3 drilled bores nearby gives each site its own crack depth. A site that is one of your bores shows its own record in those rows, marked ✓: where water came in, how deep it was drilled, what it gives (or dry), and its salt from TDS or taste. Two rows show your bores at each site (within 15 m) and the nearest one within 100 m: working, low, seasonal, dry or abandoned, with taste or TDS. When every government row comes out the same for all sites, they are not shown as if they were each site's answer: one area line gives them, and says they cannot tell sites 100 m apart. Salt known only from a bore of yours some way off is shown as a guess with its source ("Salty? G-01 41 m"), since water zones can change over tens of metres. Your bores near the sites with nothing recorded get an Edit button each. Your bores count in the report even with no drilled depth entered: their water depths, yield and salt (TDS ÷ 0.65 ≈ EC; a taste alone stands for its class) weigh far more than government bores kilometres away. When your bores within 300 m differ in salt, the report says they draw on different water zones and shows salt between them as "Sweet or salty" instead of guessing. Tap a site's name for its full report.

- **Where water stands** (in the Bore guide) shows a layered profile of the ground at any spot, down to the depth you drill to (600 ft by default in hard rock; 300–1500 ft selectable): the open-well water table (dry, seasonal, drought and wet-all-year zones), the water level inside nearby government borewells, hard rock below, and every water strike from your own and your neighbours' borewell records within 5 km. The depth scale is true to size (or stretched near the top), with labelled ticks; tap anywhere on the profile to read the exact depth and what lies there. A table gives each level with the range across the nearby wells, a chart shows the typical level month by month, and your own measured levels and pump-test results are drawn on your bores. In hard rock the profile also shows the **cracked zone** (from the top of the rock down to the depth of nearby government borewells, where most bore water comes from) as a plain band. Cracks are drawn only where water was really struck in a recorded bore, with that bore's code. It works for existing and planned bores, and the main result shows on each borewell's own screen. An optional **pump test** with a water-level sounder can check it and replace the estimated yield with a measured one.
- **Water flow map** shows which underground stream feeds each borewell. Streams move on a darkened map: each one that feeds a bore of yours has its own colour and letter, with drops running the way the water goes and a branch to the bore; other streams are pale blue and mapped cracks dashed. The list says, for each bore within 2 km (up to 8), which stream it is on, from which side and how far, whether it follows a mapped crack, the depths water came in, and how sure that is. Bores whose own records differ (salt, or depths too far apart for one crack) are never put on one stream: the second gets another stream in reach, or is shown with a crack of its own whose direction is not known. A dry bore shows how far the nearest stream is. Tap a bore, in the list or on the map, for its whole stream and the land whose rain feeds it.
- **Cracks underground** gives, for any point, how deep the cracks with water are and where cracks are mapped. *Depth:* for each 100 ft, how many of the bores that drilled through it met water there (government test bores within 15 to 40 km and yours within 1 km), as a chance, with your own bores drawn beside it, and what bores that went deeper found. *Lines:* the mapped cracks within 2 km (6 km when none is nearer) on a satellite picture, with distance, direction and length, where two cross, and a button to walk there. Your own bores come first: with four or more it says whether they fit one crack; three depths always fit one, so then it says they prove nothing. Bores whose salt differs are never taken as one crack.
- The **Govt-scheme wells (MGNREGA)** layer shows open wells built under the rural job scheme and the recharge pits built beside existing borewells and open wells, colour-coded, from ISRO Bhuvan.

**Tools** (third tab). The water tools ask nothing: each finds its own place (the open bore, a bore on screen, the middle of the map, or GPS) and opens on its result:

| Tool | What it does |
|---|---|
| Water today | Whether crops need water today: rain of the last two weeks and the 7-day forecast against crop use, with litres, motor time and acres for 11 crops. |
| Crop planner | Acres of each crop this bore can carry through its season, the best month to sow, and what the water's salt does to it. |
| Low-water warning | Expected water level and water a day for the next 12 months, the cracks at risk, and how this year's rain compares with usual. |
| Pipe, cable & solar | Pipe size, copper cable size, and solar pump and panel size for the bore. |
| Best spot in my land | The same analysis as tapping a land, for the field in the middle of the map or where you stand. |
| Bore guide | Water 1, 2, 3, drill depth, casing, yield, dry bores, salt and rock for the spot, from drilled bores, and where water stands, layer by layer. |
| Compare sites | Your sites and bores side by side. |
| Check one site | For any single spot. |
| Water flow map | Which underground stream feeds each bore, moving on the map. |
| Borewell point locator | Scans your land for new points to drill and walks you to each, with sounds as you close in. |
| Walk my land | Walk round the boundary and mark each corner: area and side lengths, then the full analysis. |
| Save rain water | Rain that runs off a field in a usual year, with recharge pit and farm pond sizes. |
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

Allow **Location** when asked. For best GPS, stand in the open. Marking a point takes about 5 seconds: it stops by itself once the readings agree (10 seconds at most).

## Updating

Bump `VERSION` in `sw.js` (and `js/app.js`) when you change files. Installed copies download the new files in the background, show "Update ready – reopen the app to use it", and switch over the next time the app is opened.

### Refreshing the water-level data

`data/gw/` holds the government observation wells across India, one file per 1° square (about 110 km), and `index.json` listing the squares. The app fetches only the squares around where you look and keeps them on the phone. The departments add readings every month or quarter; to refresh:

```powershell
python tools/build_groundwater.py
```

It downloads the source tables from the National Water Data Portal (about 600 MB of CSV, into `gwraw/`, which git ignores): the Central Ground Water Board's quarterly readings for every state, and the state departments' readings for Tamil Nadu, Karnataka, Kerala, Andhra Pradesh, Telangana, Maharashtra, Madhya Pradesh, Rajasthan and West Bengal. It keeps wells read since 2020 with a reading in the last 5 years (6 for CGWB, which publishes about two years late) and rewrites `data/gw/` (about 13 MB in 293 squares; a square is 10–200 KB). Then bump `VERSION` and push.

Each well's *after rains* and *summer* levels are worked out from its own last 3 years of readings, so a well whose readings stopped in 2023 still gives its usual levels; the app shows the date of the newest reading, and readings more than two years older than the newest nearby count half. The CGWB tables do not say whether a well is open or a borewell; such wells are blended with the open wells.

How the depth profile is worked out: open (dug) wells and borewells are kept apart, because in hard rock they tap different water: the weathered-rock water table, and cracks deeper down where water usually stands much lower. For each well, the shallowest and deepest reading of each of the last 3 years gives the typical *after rains* and *summer* levels; the deepest reading of the last 5 years is the *drought* low; the trend is the slope of yearly median levels since 2020. At a point, up to 4 wells of each kind within 6 km (8 km for borewells; or 2.5× the nearest well's distance when that is farther, up to 15 km) are blended by inverse distance², so the nearest well dominates. The depth scale is a square root, so shallow zones stay readable next to deep borewells.

Government borewells are mostly shallower than farm borewells (median 60 m / 200 ft; only 31 of 1,685 deeper than 150 m / 490 ft), so below them the profile relies on your own records: add each borewell you know of with its total depth and each depth where water was struck, and they appear as pipes and blue cracks in the profile.

### Refreshing the test-bore and quality data

`data/bh/` holds the CGWB test borewells and groundwater quality stations, in the same 1° squares (about 2.3 MB in all).

```
python tools/build_logs.py
```

It reads the CGWB exploration logs from India-WRIS (wells, zones where water was struck, zones tapped) and the groundwater quality tables from NWDP (CGWB chemical parameters for every state; Tamil Nadu, Kerala, West Bengal and Chhattisgarh state sets) into `bhraw/` (git ignores it), keeps quality samples since 2012 (the median of each station's latest four), and rewrites `data/bh/`. In hard rock, where a log has no struck zones, the tops of its tapped zones are used. Then bump `VERSION` and push.

How good the water depths are was checked on the logs themselves, hiding each test bore and predicting it from the others: a predicted depth fell within ±10 m of a real strike 51% of the time (random depths: 41%). Pairs of bores less than 500 m apart matched 66% of the time (random 47%), 2–4 km apart 53–55%. Salt and depth to hard rock carry over well (nearby bores differ by about 1.5× and 2–6 m); yield does not (2.5–3× even 500 m apart).

## Files

| File | Purpose |
|---|---|
| `index.html`, `css/app.css` | App shell and styles (bottom sheet, tabs, panels) |
| `js/app.js` | Boot, tabs, search, menu, settings, language |
| `js/clues.js` | The 0–100 score: satellite greenness, crack lines, landform and ground height for map squares, kept on the phone |
| `js/gwmap.js` | Groundwater map layer: chance field by field, water depth when zoomed out |
| `js/plot.js` | The analysis screen of one land |
| `js/fullreport.js` | Full report screen and the PDF report, both from the same sections |
| `js/pdf.js`, `js/qr.js` | Writes the PDF on the phone; the QR code on it |
| `js/map.js` | Leaflet map, basemaps, overlays, locate, pick-on-map, measure |
| `js/land.js`, `js/sketch.js` | Start screen, parcel lookup, survey search, FMB sketch |
| `js/bore.js`, `js/gps.js` | My places: GPS averaging, records, readings, guide, site check |
| `js/pumptest.js` | Optional pump test: guided water-level log while pumping, and which crack feeds the bore |
| `js/flowmap.js` | Water flow map: water table from ground height, well levels and cracks; the stream feeding each bore, animated |
| `js/pumpcalc.js` | Pump analysis from water level and HP: day-long simulation, feeding cracks by season, irrigation, motor size |
| `js/tools.js` | The Tools menu |
| `js/weather.js` | Forecast, past rain and sunshine, kept on the phone, with usual values when there is no signal |
| `js/watertoday.js`, `js/lowwater.js`, `js/sizing.js` | Water today, low-water warning, pipe/cable/solar sizing |
| `js/compare.js` | Bores side by side; crack direction and dip from three or more bores; depth lines on the map |
| `js/geology.js` | A geologist's reading of a point: rock, crack lines and crossings, dykes, weathered layer, ground shape, survey layout |
| `js/cracks.js` | Cracks underground: water cracks by depth from drilled bores, mapped crack lines near, your bores' cracks |
| `js/bestspot.js` | Picks the borewell points in a field and gives the reasons; finds or draws the field |
| `js/walk.js` | Walk-the-boundary measuring |
| `js/harvest.js` | Rain run-off, recharge pit and farm pond sizes |
| `js/i18n.js`, `js/ta.js` | Tamil: translator and dictionary. Text without an entry stays in English; add a line to `js/ta.js` to fix a wording |
| `js/drilllog.js` | Drilling-day log and its strip drawing |
| `js/drillcost.js` | Drilling cost by depth |
| `js/groundwater.js` | Government water-level wells: map layer, well details and chart, depth estimate, layered depth profile |
| `data/gw/`, `tools/build_groundwater.py` | Government wells across India in 1° squares, and the script that rebuilds them |
| `js/report.js`, `data/bh/`, `tools/build_logs.py` | Bore guide; CGWB test borewells and quality stations in 1° squares, and the script that rebuilds them |
| `js/states.js` | Which Bhuvan state map (crack lines, landform, prospects) covers which area |
| `js/sources.js` | TNGIS / Bhuvan / OpenStreetMap / Macrostrat requests; `inTN` decides where TNGIS is asked |
| `js/geo.js` | Projection, area/distance, units (cents, acres, Ha.Are), coordinate parsing |
| `js/db.js`, `js/io.js` | IndexedDB storage, export / backup / restore |
| `js/districts.js` | 38 TN districts with Tamil names and bounding boxes |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline cache and install metadata |

## Limits

- **Not a legal record.** Survey boundaries and the FMB sketch are drawn from TNGIS GIS data, not the certified FMB. Use https://eservices.tn.gov.in for official Patta / Chitta / FMB.
- **Survey maps are Tamil Nadu only.** Other states keep their land records on separate Bhunaksha sites with no open map service; there, draw or walk the land. Within Tamil Nadu, a few villages have no digitised parcels. Its server sometimes leaves a request hanging, so the app sends a backup request after 6 s (8 s for survey lists) and shows *Try again* only if nothing answers within 25–30 s.
- **Groundwater prospects** from Bhuvan are shown as a coloured map with its legend. Depth and yield values are not readable outside Bhuvan's authorised access. A site rating is a screening aid, not a hydrogeological survey.
- **Where water stands is not where a new bore will strike it.** The levels part of the report shows water levels in nearby government wells. In hard rock (most of peninsular India), a new borewell's water comes from cracks whose depth varies from spot to spot, and levels can differ a lot within a few hundred metres. Use it with your own and neighbours' borewell records and a resistivity survey.
- **Bore guide depths are where bores nearby struck water, not a reading at your spot.** Cracks change within metres, so each depth can be ±10 m off, and the yield of two bores 500 m apart often differs 3 times. Test bores are dense in Tamil Nadu and Kerala (about 1,800 with struck depths) and sparse elsewhere: in many districts of Karnataka, Madhya Pradesh, Rajasthan and Uttar Pradesh the nearest is 20–40 km away, and there the report gives no water depths. Uttar Pradesh and Rajasthan publish few quality samples on NWDP. Your own bores, with where water came in, make the report far closer: record them.
- **Cracks by depth** is counted from bores that have water depths on record (2,610 in hard rock across India), so bores that found water but did not note the depth are left out. The bores near are mixed with the usual share in Indian hard rock, which counts as 8 bores. Tested by leaving each bore out, with the bores within 25 km, this foretold where it met water a little better than the usual share alone (mean squared error 0.186 against 0.200). It is a chance for the area, not a reading of your spot.
- **Pump test** (optional) needs a water-level sounder and readings taken carefully. It finds a crack only as the level passes it, so cracks deeper than the lowest pumping level show up only through the drilling record. The crack lines on the map are from 1:50,000 mapping, so their place can be off by tens of metres.
- **Water flow map** is a model, not a survey. The water table is ground height (SRTM, about 30 m detail, smoothed over about 250 m) less the depth to water in government wells, set 2 m lower along mapped cracks (Bhuvan, 1:50,000) and 2 m higher along dykes; the 2 m is an assumption. Water is routed downhill on it in 50 m cells. A bore is given the strongest stream (4 ha or more draining through, or a mapped crack) within 150 m, stronger and nearer counting more. Good to about 100 m; deep cracks can run other ways. In the tests above, land shape and crack lines did not tell good bores from poor ones, so it explains where water likely comes from and is not a guide to yield. The drops show direction, not speed: ground water moves metres a day at most.
- **Pump analysis** is calculated, not measured. It assumes the driller's inches were measured over a V-notch (1 inch ≈ 600 L/hr), that inflow rises in step with how far the level is drawn down (full yield near the bottom, less when the water level is deeper), that cracks above the water give nothing, and a pump efficiency of 40% (editable). A pump test with a bucket flow gives far better numbers.
- **The score is a chance, not a promise.** Satellite images and public maps cannot see a crack underground. A field can be green because of a canal, a neighbour's bore or trees. Greenness has a real but modest link with water levels; the other weights are judgement. Have a resistivity survey done at the points before drilling.
- **Walk my land** is as good as the phone's GPS: the app states the likely error. It is not a legal survey.
- **Rain water sizes** use usual monthly rain, run-off by soil and slope, and common ICAR and TNAU shapes. Ask the agricultural engineering department before digging.
- **Tamil** was written without a native-speaker check. Village names and official map words stay in English.
- **Water today** uses a forecast for an area of several kilometres, one average soil (holds 40 mm of rain) and FAO-56 crop factors for full-grown crops. Showers differ from field to field.
- **Crop planner** asks nothing. The bore's water in each of the next 12 months comes from the low-water outlook; what an acre takes each month is FAO-56 crop factor (stage lengths and Kc) × the usual crop water use here, less the rain the soil keeps (FAO effective rain), over drip efficiency 0.9. Sugarcane is the FAO ratoon crop of the tropics (320 days); banana is held at its peak factor (1.2) and fodder grass at 1.0 all year. Paddy is flooded, with 4 mm a day lost into the ground and 150 mm to puddle the field. Coconut uses TNAU's drip schedule (80 litres a palm a day March–September, 50 October–February, 70 palms an acre), as FAO factors assume the whole acre is covered. Acres = water over need in the season's tightest month, tried for all 12 sowing months. Salt: the bore's TDS (÷ 0.65) or taste, else the bore guide's estimate (left out when bores of yours close by disagree), with soil salt taken as 1.5 × water salt against the FAO-29 threshold and slope; banana, coconut and tapioca have only a tolerance class there. Not included: price, labour, soil type, market.
- **Low-water warning** is an estimate: usual monthly levels in government wells (moved to fit the bore's own reading), a dry-year correction, and the pump analysis at each level. It does not know how hard nearby bores pump, or that cracks may bring less water in summer.
- **Pipe, cable & solar** are guide sizes: Hazen–Williams friction, 3% voltage drop in copper, and the MNRE/SECI least output per panel watt. The pump maker's chart decides.
- **Government wells are far apart in many states.** Outside the nine states with their own monitoring data, the only wells are CGWB's, often 10–15 km apart and read four times a year, with readings ending in 2022–2024. The app says how far the nearest well is and the date of its last reading.
- **Streams outside Tamil Nadu** come from OpenStreetMap's public server, which is often busy; the app goes ahead without them then. They only keep bores out of stream beds and add a small plus near a stream.
- **Location sent out:** the weather tools send the position rounded to 2 decimals (about 1 km) to Open-Meteo and NASA POWER, and the rock type lookup sends it rounded the same way to Macrostrat. The satellite, crack-line and stream services are asked for whole map squares about 4 km wide. The survey number, landform and soil at a tapped point come from TNGIS (Tamil Nadu) or Bhuvan, which receive that point. Your records are never sent.
- **Drilling cost** starts from rough rates: the per-foot rate follows published Tamil Nadu figures (rates differ by state), while casing, motor, pipe and cable are guesses. Enter your driller's and dealer's prices.
- **Govt-scheme wells** shows only works done under MGNREGA (most private borewells and wells are on no public map), and only the pins: Bhuvan does not let other web apps read the details behind each pin.
- **Water-level licence:** several source datasets (Tamil Nadu, Andhra Pradesh, West Bengal) are published under a non-commercial licence; the others are open. Keep the credit in the app, and don't sell it or its data.
- **GPS accuracy** depends on the phone and the sky view: 3–6 m is typical for averaged fixes on a good phone.
- **Offline:** the app and any map tiles you have already viewed work without signal; a land analysed before opens again; new places need a connection. Government wells download for each area the first time you look at it and are then kept for offline use.

Satellite greenness: contains modified Copernicus Sentinel data, via [Microsoft Planetary Computer](https://planetarycomputer.microsoft.com/); crack lines © NRSC / ISRO Bhuvan. Pit and pond guidance: [ICAR farm ponds](https://epubs.icar.org.in/index.php/IndFarm/article/view/131369), [ICAR recharge](https://epubs.icar.org.in/index.php/IndFarm/article/download/131379/48716/344629), [TNAU](https://agritech.tnau.ac.in/agriculture/agri_majorareas_dryland_enggmeasures_farm_ponds.html). Map imagery © Esri, Maxar, Earthstar; streets © OpenStreetMap contributors; cadastral and thematic data © TNGIS, Government of Tamil Nadu; groundwater prospects © NRSC / ISRO Bhuvan; weather by [Open-Meteo](https://open-meteo.com/) (CC BY 4.0, free for non-commercial use); sunshine from NASA POWER; water levels © Central Ground Water Board and the state ground water departments (TN, KA, KL, AP, TS, MH, MP, RJ, WB), via the National Water Data Portal (NWDP); test borewell logs © Central Ground Water Board, via [India-WRIS](https://indiawris.gov.in); groundwater quality © CGWB and the state departments (TN, KL, WB, CG), via NWDP; rock type from the [Macrostrat](https://macrostrat.org/) world geology map (CC BY 4.0); streams outside Tamil Nadu © OpenStreetMap contributors; ground height: SRTM (NASA) via AWS Terrain Tiles; MGNREGA assets © Ministry of Rural Development / NRSC Bhuvan.
