// The Tools menu: every calculator and planner in one list, opened from the Tools tab.
// The water tools ask nothing: each finds its own place (placeNow in bore.js) and opens on its result.
import { popover, esc, icon, $$ } from './ui.js';
import { placeNow, checkSite, reportHere, compareHere, flowFrom, pumpFrom, waterTodayFrom, lowWaterFrom, cropPlanFrom, sizingFrom, costHere } from './bore.js';
import { savedHere } from './bestspot.js';
import { openField, lookup } from './land.js';
import { startDrillLog } from './drilllog.js';
import { openHarvest } from './harvest.js';
import { startWalk } from './walk.js';
import { locateHere } from './locator.js';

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
  ]],
  ['Find the place', [
    ['target', 'Borewell point locator', 'Scans your land for new points to drill and walks you to them', locateHere],
    ['doc', 'Water report', 'Where water comes in and stands, drill depth, yield, salt', reportHere],
    ['chart', 'Compare sites', 'Your sites and bores side by side', compareHere],
    ['site', 'Best spot in my land', 'Marks the 3 best places to drill in a field', analyseHere],
    ['target', 'Check one site', 'Rates a single point for a new bore', checkSite],
    ['nav', 'Water flow map', 'Which underground stream feeds each bore', flowFrom],
  ]],
  ['Land and rain', [
    ['gps', 'Walk my land', 'Measures its area as you walk round it', startWalk],
    ['rain', 'Save rain water', 'Recharge pit and farm pond sizes for a field', () => openHarvest()],
  ]],
  ['Drill', [
    ['chart', 'Drilling cost', 'Cost at each depth, with your own rates', costHere],
    ['edit', 'Drilling-day log', 'Record rods, rock and water strikes at the rig', startDrillLog],
  ]],
];

export function openTools() {
  const TOOLS = tools(), flat = TOOLS.flatMap(([, list]) => list);
  const p = popover(`<h3>Tools</h3>${TOOLS.map(([head, list]) => `<div class="section-title">${esc(head)}</div><ul class="menu-list">${list.map(t => `<li><button data-t="${flat.indexOf(t)}">${icon(t[0])}<span><b>${esc(t[1])}</b><br><span class="small muted">${esc(t[2])}</span></span></button></li>`).join('')}</ul>`).join('')}`);
  p.el.classList.add('tools-pop');
  $$('[data-t]', p.el).forEach(b => { b.onclick = () => { p.close(); setTimeout(flat[+b.dataset.t][3], 60); }; });
}
