// The Tools menu: every calculator and planner in one list, opened from the Tools tab.
// The water tools ask nothing: each finds its own place (placeNow in bore.js) and opens on its result.
import { popover, esc, icon, $$, rise } from './ui.js';
import { placeNow, checkSite, reportHere, compareHere, flowFrom, cracksFrom, pumpFrom, waterTodayFrom, lowWaterFrom, cropPlanFrom, sizingFrom, costHere } from './bore.js';
import { savedHere } from './bestspot.js';
import { openField, lookup } from './land.js';
import { startDrillLog } from './drilllog.js';
import { openHarvest } from './harvest.js';
import { startWalk } from './walk.js';
import { locateHere } from './locator.js';
import { setTab } from './app.js';

/** The analysis of the land in the middle of the map, or where you stand. */
async function analyseHere() {
  const at = await placeNow(), own = await savedHere(at);
  if (own) openField(own); else lookup(at.lat, at.lon, { acc: at.acc });
}

// [icon, name, what it is for, what it does]
const tools = () => [
  ['Run the motor', [
    ['rain', 'Water today', 'Rain or motor? What each crop needs today', waterTodayFrom],
    ['leaf', 'Crop planner', 'Which crops, how many acres and when to sow', cropPlanFrom],
    ['drop', 'Low-water warning', 'What the bore will give in the next 12 months', lowWaterFrom],
    ['well', 'Pump analysis', 'Running hours, water a day, acres and motor size', pumpFrom],
    ['bolt', 'Pipe, cable & solar', 'Right sizes for this bore and motor', sizingFrom],
  ], 'blue'],
  ['Find the place', [
    ['target', 'Borewell point locator', 'Scans your land for new points to drill and walks you to them', locateHere],
    ['doc', 'Bore guide', 'Where water comes in and stands, drill depth, yield, salt', reportHere],
    ['chart', 'Compare sites', 'Your sites and bores side by side', compareHere],
    ['site', 'Best spot in my land', 'Marks the 3 best places to drill in a field', analyseHere],
    ['target', 'Check one site', 'Rates a single point for a new bore', checkSite],
    ['nav', 'Water flow map', 'Which underground stream feeds each bore', flowFrom],
    ['layers', 'Cracks underground', 'How deep the water cracks are, and which way they run', cracksFrom],
  ], 'orange'],
  ['Land and rain', [
    ['gps', 'Walk my land', 'Measures its area as you walk round it', startWalk],
    ['rain', 'Save rain water', 'Recharge pit and farm pond sizes for a field', () => openHarvest()],
  ], 'green'],
  ['Drill', [
    ['chart', 'Drilling cost', 'Cost at each depth, with your own rates', costHere],
    ['edit', 'Drilling-day log', 'Record rods, rock and water strikes at the rig', startDrillLog],
  ], 'earth'],
];

let open = null;
/** Closes the Tools page if it is showing. */
export function closeTools() { open?.close(); open = null; }
export function openTools(was = 'map') {
  if (document.body.classList.contains('tools-on')) return;
  const TOOLS = tools(), flat = TOOLS.flatMap(([, list]) => list);
  document.body.classList.add('tools-on');
  const p = popover(`<h2>Tools</h2><p class="tp-s">For your land and your bores</p>${TOOLS.map(([head, list, tint]) => `<div class="section-title">${esc(head)}</div><div class="tool-grid">${list.map(t => `<button class="tool" data-t="${flat.indexOf(t)}"><span class="tint ${tint}">${icon(t[0])}</span><b class="s">${esc(t[1])}</b><span class="s">${esc(t[2])}</span></button>`).join('')}</div>`).join('')}`,
    { onClose: () => { document.body.classList.remove('tools-on'); setTab(was); } });
  p.el.classList.add('tools-pop'); open = p; rise($$('.tool', p.el), 22);
  $$('[data-t]', p.el).forEach(b => { b.onclick = () => { p.close(); setTimeout(flat[+b.dataset.t][3], 60); }; });
}
