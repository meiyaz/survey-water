// LandWell – app shell: tabs, search, menu, settings, install, service worker.
import { hydrateIcons, sheet, popover, panel, toast, esc, icon, $, $$ } from './ui.js';
import { initMap, map, showOverlays, showLayersPanel, startLocating, toggleMeasure, isMeasuring, flyTo } from './map.js';
import { initLand, landHome, landResume, onLandMapClick, lookup } from './land.js';
import { initBore, placesHome } from './bore.js';
import { openExport } from './io.js';
import { openTools, closeTools } from './tools.js';
import { isWalking } from './walk.js';
import { startTamil } from './i18n.js';
import { getSettings, saveSettings } from './db.js';
import { parseCoords } from './geo.js';

const VERSION = '1.17.0';

/** Light up a tab: 'map', 'places' or 'tools'. */
export function setTab(t) { $$('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === t)); }
function onTab(t) {
  if (t === 'tools') { if (isWalking()) return toast('Finish or close the boundary walk first'); const was = $('.tabbar .active')?.dataset.tab; openTools(was); setTab('tools'); return; }
  closeTools();
  if (isMeasuring()) toggleMeasure();
  if (isWalking()) return toast('Finish or close the boundary walk first');
  if (t === 'places') placesHome(); else landResume();
}

/* ---------- Search ---------- */
let searchMarker;
async function doSearch(q) {
  q = q.trim();
  if (!q) return;
  $('#q').blur();
  const ll = parseCoords(q);
  if (ll) return gotoPoint(ll[0], ll[1], q);
  sheet.show(`<div class="loading"><span class="spinner"></span> Searching…</div>`, 'peek');
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&accept-language=en&q=${encodeURIComponent(q)}`;
    const res = await (await fetch(url, { headers: { Accept: 'application/json' } })).json();
    if (!res.length) {
      sheet.show(`<div class="sh-head"><h2>No places found<span class="sub">Try a village or town name, or paste coordinates like 11.0501, 77.0907</span></h2></div><button class="btn" data-a="back">Back</button>`, 'peek');
      sheet.body.querySelector('[data-a="back"]').onclick = landResume;
      return;
    }
    sheet.show(`<div class="sh-head"><h2>Places<span class="sub">${esc(q)}</span></h2><button class="sh-close" data-a="back" aria-label="Close">${icon('close')}</button></div>
      <ul class="list">${res.map((r, i) => `<li data-i="${i}"><span class="ico">${icon('pin')}</span><div class="grow"><div class="t">${esc(r.name || r.display_name.split(',')[0])}</div><div class="s">${esc(r.display_name)}</div></div></li>`).join('')}</ul>
      <p class="small muted">Search by OpenStreetMap Nominatim</p>`, 'half');
    sheet.body.querySelector('[data-a="back"]').onclick = landResume;
    sheet.body.querySelectorAll('[data-i]').forEach(li => li.onclick = () => {
      const r = res[+li.dataset.i];
      const bb = r.boundingbox?.map(Number);
      if (bb && (bb[1] - bb[0] > 0.01 || bb[3] - bb[2] > 0.01)) {
        landResume();
        map.fitBounds([[bb[0], bb[2]], [bb[1], bb[3]]], { paddingBottomRight: [0, sheet.visible()] });
      } else gotoPoint(+r.lat, +r.lon, r.name);
    });
  } catch {
    toast(navigator.onLine ? 'Search failed. Try again.' : 'Search needs internet', 3500);
    landResume();
  }
}

function gotoPoint(lat, lon, label) {
  if (searchMarker) map.removeLayer(searchMarker);
  searchMarker = L.circleMarker([lat, lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#111827', fillOpacity: 1 }).addTo(map);
  if (label) searchMarker.bindTooltip(esc(label), { direction: 'top', offset: [0, -8] });
  setTimeout(() => { if (searchMarker) { map.removeLayer(searchMarker); searchMarker = null; } }, 60000);
  flyTo([lat, lon], 18); lookup(lat, lon);
}

/* ---------- Menu ---------- */
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; });
window.addEventListener('appinstalled', () => { installEvt = null; toast('LandWell installed'); });
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let lang = 'en';
/** The screens are drawn in English and translated as they appear, so a change of language starts the app afresh. */
async function setLang(l) { if (l === lang) return; await saveSettings({ lang: l }); location.reload(); }

function openMenu() {
  const showInstall = !isStandalone();
  const p = popover(`<ul class="menu-list">
    ${showInstall ? `<li><button data-m="install">${icon('install')}<span><b>Install app</b><br><span class="small muted">Add to home screen, works offline</span></span></button></li>` : ''}
    <li><button data-m="lang" translate="no"><b class="lang-i">${lang === 'ta' ? 'A' : 'அ'}</b><span>${lang === 'ta' ? 'Show in English' : 'தமிழில் காட்டு'}</span></button></li>
    <li><button data-m="export">${icon('download')}<span>Export &amp; backup</span></button></li>
    <li><button data-m="settings">${icon('gear')}<span>Settings</span></button></li>
    <li><button data-m="about">${icon('info')}<span>About &amp; data sources</span></button></li>
  </ul>`);
  p.el.querySelectorAll('[data-m]').forEach(b => b.onclick = () => {
    const m = b.dataset.m;
    p.close();
    setTimeout(() => ({ install, lang: () => setLang(lang === 'ta' ? 'en' : 'ta'), export: openExport, settings: openSettings, about: openAbout })[m](), 50);
  });
}

async function install() {
  if (installEvt) {
    installEvt.prompt();
    const { outcome } = await installEvt.userChoice;
    if (outcome === 'accepted') installEvt = null;
    return;
  }
  popover(`<h3>Install LandWell</h3>${isIOS()
    ? '<p>In Safari, tap the <b>Share</b> button, then <b>Add to Home Screen</b>.</p>'
    : '<p>Open the browser menu (⋮) and tap <b>Install app</b> or <b>Add to Home screen</b>.</p><p class="small muted">If you do not see it, the page must be opened over https (not inside another app\'s browser).</p>'}`);
}

async function openSettings() {
  const s = await getSettings();
  let est = '';
  try { const e = await navigator.storage?.estimate(); if (e) est = `${(e.usage / 1048576).toFixed(1)} MB used on this phone`; } catch { /* ignore */ }
  const persisted = await navigator.storage?.persisted?.();
  const pn = panel({
    title: 'Settings',
    body: `<div class="field"><span>Language</span><div class="seg" id="sLang" translate="no">${[['en', 'English'], ['ta', 'தமிழ்']].map(([v, n]) => `<button data-v="${v}" class="${lang === v ? 'on' : ''}">${n}</button>`).join('')}</div></div>
      ${lang === 'ta' ? '<p class="hint">Some parts stay in English, such as village names and official map words.</p>' : ''}
      <div class="field"><span>Depth unit</span><div class="seg" id="sUnit">${['ft', 'm'].map(u => `<button data-v="${u}" class="${s.depthUnit === u ? 'on' : ''}">${u === 'ft' ? 'Feet' : 'Metres'}</button>`).join('')}</div></div>
      <label class="field"><span>Precise GPS: averaging time</span><select id="sGps">${[20, 30, 45, 60, 90, 120].map(v => `<option value="${v}" ${s.gpsSeconds === v ? 'selected' : ''}>${v} seconds${v === 45 ? ' (recommended)' : ''}</option>`).join('')}</select></label>
      <label class="field"><span>Warn when a new site is closer than (m) to another borewell</span><input id="sSpace" type="number" inputmode="numeric" value="${s.spacingM}"></label>
      <p class="hint">Set this to your local rule of thumb or the distance your district groundwater office asks for.</p>
      <div class="section-title">Storage</div>
      <p class="hint">${esc(est)}${persisted ? ' · protected from automatic cleanup' : ''}</p>
      <button class="btn" style="width:100%" id="sClear">${icon('trash')} Clear saved map tiles</button>
      <p class="hint">Borewell records and saved lands are not affected.</p>`,
  });
  $$('#sLang button', pn.el).forEach(b => { b.onclick = () => setLang(b.dataset.v); });
  $$('#sUnit button', pn.el).forEach(b => b.onclick = async () => {
    $$('#sUnit button', pn.el).forEach(x => x.classList.toggle('on', x === b));
    await saveSettings({ depthUnit: b.dataset.v });
  });
  $('#sGps', pn.el).onchange = e => saveSettings({ gpsSeconds: +e.target.value });
  $('#sSpace', pn.el).onchange = e => saveSettings({ spacingM: Math.max(0, +e.target.value || 0) });
  $('#sClear', pn.el).onclick = async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('lw-tiles')).map(k => caches.delete(k)));
    toast('Map tile cache cleared');
  };
}

function openAbout() {
  panel({
    title: 'About LandWell',
    body: `<p><b>LandWell ${VERSION}</b> – groundwater for your own land.</p>
      <p>Tap your land, walk round it or draw it (in Tamil Nadu, also find it by survey number). The app reads the satellite images, crack lines, landform, ground height and government wells for that plot, and marks the best points for a borewell, with the reasons, the likely depth and the cost.</p>
      <p><b>Colours on the map</b>: zoomed in, the chance of a good bore, field by field. Zoomed out, how deep water stands in summer.</p>
      <p><b>My places</b> keeps your lands and borewells on this phone. <b>Tools</b> tells whether to water today, warns of low water, analyses the pump, sizes pipe, cable and solar, works out the drilling cost, plans rain water saving and logs the drilling day.</p>
      <div class="section-title">Data sources</div>
      <ul style="padding-left:18px;line-height:1.5">
        <li>Summer greenness – Sentinel-2 satellite images, © <b>Copernicus / ESA</b>, through Microsoft Planetary Computer. Crack lines and landform (1:50,000, every state) – <b>NRSC / ISRO Bhuvan</b>. Both are asked for map squares about 4 km wide, never for your exact point.</li>
        <li>Ground height – SRTM (NASA), via AWS Terrain Tiles. Rock type where no government well says – <b>Macrostrat</b> world geology map (CC BY 4.0).</li>
        <li>Ground Water Prospects – <b>NRSC / ISRO Bhuvan</b>.</li>
        <li>Where water was struck, yield and salt in about 7,800 government test borewells – <b>Central Ground Water Board</b> exploration logs, via <b>India-WRIS</b>. Salt and fluoride from about 20,000 groundwater quality stations – CGWB and the state departments, via NWDP.</li>
        <li>Water levels in about 44,000 government observation wells across India – <b>Central Ground Water Board</b> and the state ground water departments of Tamil Nadu, Karnataka, Kerala, Andhra Pradesh, Telangana, Maharashtra, Madhya Pradesh, Rajasthan and West Bengal, published on the National Water Data Portal (NWDP; licences differ by dataset, some non-commercial). Fetched for the area you look at; refreshed when the app is updated.</li>
        <li>Tamil Nadu only: survey parcels, villages, soil, and a landform map that also gives how deep the rock is weathered – <b>TNGIS</b>, Government of Tamil Nadu. Streams and tanks: TNGIS in Tamil Nadu, <b>OpenStreetMap</b> elsewhere.</li>
        <li>Rain, forecast and crop water use – <b>Open-Meteo</b> (CC BY 4.0). Sunshine – <b>NASA POWER</b>. They are sent your position rounded to about 1 km, and nothing else. Crop factors – FAO-56. Solar pump output – MNRE / SECI specification.</li>
        <li>Satellite imagery – Esri World Imagery. Streets – © OpenStreetMap contributors. Place search – Nominatim.</li>
      </ul>
      <p class="note warn">Parcel boundaries and areas are from digitised maps and are not a legal survey. FMB sketches drawn here are not official documents. Groundwater indicators are screening aids only – consult a hydrogeologist and get a resistivity survey before drilling.</p>
      <p class="note">Your borewell records, photos and saved lands are stored only on this phone. Use <b>Export &amp; backup</b> to keep a copy.</p>`,
  });
}

/* ---------- Boot ---------- */
async function boot() {
  // No choice made yet: Tamil when the phone itself is in Tamil
  lang = (await getSettings()).lang || (/^ta\b/i.test(navigator.language) ? 'ta' : 'en');
  if (lang === 'ta') await startTamil().catch(err => { console.error(err); lang = 'en'; });
  hydrateIcons();
  sheet.init();
  await initMap();
  initLand();
  await initBore();
  $$('.tabbar button').forEach(b => { b.onclick = () => onTab(b.dataset.tab); });
  $('#layersBtn').onclick = showLayersPanel;
  $('#finderBtn').onclick = () => import('./locator.js').then(m => m.locateHere());
  $('#locateBtn').onclick = () => startLocating();
  $('#measureBtn').onclick = () => { if (isWalking()) return toast('Finish or close the boundary walk first'); toggleMeasure(landResume); };
  $('#menuBtn').onclick = openMenu;
  $('#searchForm').onsubmit = e => { e.preventDefault(); doSearch($('#q').value); };
  map.on('click', e => {
    if (isMeasuring() || isWalking() || window.__keepGps || !$('#crosshair').hidden) return; // a capture or guide is going on
    onLandMapClick(e);
  });

  await showOverlays();
  if (new URLSearchParams(location.search).get('mode') === 'places') placesHome(); else landHome();

  window.addEventListener('offline', () => toast('Offline – saved records and cached map still work', 3500));
  window.addEventListener('online', () => toast('Back online'));
  let retryToastAt = 0; // one note per slow spell, not one per request
  window.addEventListener('lw:net-retry', () => {
    if (Date.now() - retryToastAt < 10000) return;
    retryToastAt = Date.now();
    toast('Government map server is slow – trying again…', 3500);
  });

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').then(reg => {
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw?.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) toast('Update ready – reopen the app to use it', 4500);
        });
      });
    }).catch(() => {});
  }
  navigator.storage?.persist?.().catch(() => {});
}

boot().catch(err => {
  console.error(err);
  document.body.insertAdjacentHTML('beforeend', `<div class="popover"><b>Could not start the app.</b><p>${esc(err.message)}</p><p class="small">Check your internet connection for the first launch, then reload.</p></div>`);
});
