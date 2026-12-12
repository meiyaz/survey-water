// The Tools menu: every calculator and planner in one list, opened from the Land and Borewell home sheets.
// The water tools ask nothing: each finds its own place (placeNow in bore.js) and opens on its result.
import { popover, esc, icon, $$ } from './ui.js';
import { checkSite, depthHere, flowFrom, pumpFrom, waterTodayFrom, lowWaterFrom, sizingFrom, costHere } from './bore.js';
import { openBestSpot } from './bestspot.js';
import { startDrillLog } from './drilllog.js';

const tools = () => [
  ['Run the motor', [
    ['rain', 'Water today', 'Rain or motor? What each crop needs today', waterTodayFrom],
    ['drop', 'Low-water warning', 'What the bore will give in the next 12 months', lowWaterFrom],
    ['well', 'Pump analysis', 'Running hours, water a day, acres and motor size', pumpFrom],
    ['bolt', 'Pipe, cable & solar', 'Right sizes for this bore and motor', sizingFrom],
  ]],
  ['Find the place', [
    ['site', 'Best spot in my land', 'Marks the 3 best places to drill in a field', () => openBestSpot()],
    ['target', 'Check one site', 'Rates a single point for a new bore', checkSite],
    ['drop', 'Water depth', 'How deep water stands, layer by layer', depthHere],
    ['nav', 'Water flow map', 'Which way underground water moves', flowFrom],
  ]],
  ['Drill', [
    ['chart', 'Drilling cost', 'Cost at each depth, with your own rates', costHere],
    ['edit', 'Drilling-day log', 'Record rods, rock and water strikes at the rig', startDrillLog],
  ]],
];

let toBore = async () => {};
/** `bore()` switches the app to Borewell mode, where the tools work. */
export function initTools({ bore }) { toBore = bore; }

export function openTools() {
  const TOOLS = tools(), flat = TOOLS.flatMap(([, list]) => list);
  const p = popover(`<h3>Tools</h3>${TOOLS.map(([head, list]) => `<div class="section-title">${esc(head)}</div><ul class="menu-list">${list.map(t => `<li><button data-t="${flat.indexOf(t)}">${icon(t[0])}<span><b>${esc(t[1])}</b><br><span class="small muted">${esc(t[2])}</span></span></button></li>`).join('')}</ul>`).join('')}`);
  p.el.classList.add('tools-pop');
  $$('[data-t]', p.el).forEach(b => { b.onclick = () => { p.close(); setTimeout(async () => { await toBore(); flat[+b.dataset.t][3](); }, 60); }; });
}
/** Best drilling spots in a land already chosen (from the Land screens). */
export async function bestSpotIn(geometry, name) { await toBore(); openBestSpot(geometry, name); }
