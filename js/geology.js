// A geologist's reading of one borewell point in hard rock: the rock, the cracks (which way they run, where they
// cross, how many there are), dykes, how thick the soft weathered layer is, the shape of the ground, and how to lay
// out the resistivity survey that should come before drilling. From the clues of clues.js and the government wells
// nearby (groundwater.js). It describes; it does not measure.
import { fmtDist } from './geo.js';
import { LINEAMENT, statesFor } from './states.js';

export const tens = d => (d < 995 ? `${Math.max(10, Math.round(d / 10) * 10)} m` : fmtDist(d));
const NAMES = ['N–S', 'NNE–SSW', 'NE–SW', 'ENE–WSW', 'E–W', 'WNW–ESE', 'NW–SE', 'NNW–SSE'];
/** A line's direction in words, from its bearing (0–180°). */
export const runs = deg => NAMES[Math.round(deg / 22.5) % 8];

// [pattern, sign, rock, what it means for a bore]
const ROCKS = [
  [/alluv|sand|gravel|pebble|conglomerate|aeolian/i, '•', 'sand / alluvium', 'Water between sand grains: a screened tube well, not a rock bore.'],
  [/charnockite|khondalite|granulite/i, '–', 'charnockite', 'Very hard, few joints. Water only where a bore meets a crack.'],
  [/weathered|jointed/i, '+', 'weathered gneiss', 'Already broken: stores and passes water well.'],
  [/gneiss|migmatit/i, '+', 'gneiss', 'Banded, weathers deep: usually more water than granite.'],
  [/acidic|granite|pegmatite|syenite|intrusive|igneous/i, '•', 'granite', 'Massive: water in the top layer and where cracks cross.'],
  [/phyllite|shale|limestone/i, '–', 'phyllite / shale', 'Cracks close with depth: going deeper seldom helps.'],
  [/laterite/i, '•', 'laterite over rock', 'Porous top soaks rain; the rock below decides.'],
  [/basalt|trap|volcanic/i, '•', 'basalt (lava rock)', 'Water in the weathered and bubbly layers between lava flows, and in cracks.'],
  [/sandstone|sedimentary/i, '•', 'sediments / sandstone', 'Water in pores between grains: often steady water.'],
  [/crystalline|metamorphic|archean|basement/i, '•', 'hard crystalline rock', 'Water only where a bore meets a crack.'],
];
const FORMS = [
  [/deep/i, '+', 'Thick soft layer over rock: stores rain. Longer casing.'],
  [/\bmoderate\b/i, '•', 'Medium soft layer over rock.'],
  [/shallow/i, '–', 'Rock near the surface: little storage, short casing.'],
  [/valley|flood|channel|alluv|buried/i, '+', 'Valley fill over rock, often wet.'],
  [/pediment(?! ?- ?pediplain)|inselberg/i, '–', 'Thin soil over rock: water only in cracks.'],
  [/hill|ridge|residual/i, '–', 'Hill: rain runs off.'],
  [/dissected|plateau/i, '•', 'Plateau: rain runs off the cut slopes; flat tops hold some.'],
  [/plain/i, '•', 'Plain: rain soaks in slowly.'],
];
const dirOf = s => ((Math.atan2(s.b[0] - s.a[0], s.b[1] - s.a[1]) * 180) / Math.PI + 360) % 180;

/** [{sign, head, text}] for a point `p` (clues at the point), with `gw` (estimateAt) when known. Short lines only. */
export function geoChecks(p, gw) {
  const out = [], add = (sign, head, text = '') => out.push({ sign, head, text });
  const rock = gw?.rock && ROCKS.find(([re]) => re.test(gw.rock)), world = !rock && gw?.rockMap && ROCKS.find(([re]) => re.test(gw.rockMap));
  if (rock) add(rock[1], `Rock: ${rock[2]} (govt wells nearby)`, rock[3]);
  else if (world) add(world[1], `Rock: ${world[2]} (geology map)`, world[3]);
  if (p.crack !== undefined) {
    if (p.cross && p.cross.d < 300) add('+', `Two crack lines cross ${tens(p.cross.d)} away`, 'Rock is most broken there.');
    if (p.crack && p.crack.d < 600) add(p.crack.d < 150 ? '+' : '•', `Crack line ${tens(p.crack.d)} away, runs ${runs(p.crack.dir)}`, `${p.crack.s.kind === 'stream crack' ? 'A stream runs along it. ' : p.crack.s.kind === 'fault' ? 'A fault: broken over a wide band. ' : ''}Mapped to about ±50 m.`);
    else if (p.lat != null && !statesFor(LINEAMENT, p.lon, p.lat).length) add('•', 'No crack-line map for this area', 'Only a survey can find cracks here.');
    else add('–', 'No mapped crack within 600 m', 'Only a survey can find one here.');
    if (p.density > 0) add(p.density >= 0.5 ? '+' : '•', `Crack lines within 1 km: ${p.density.toFixed(1)} km/km²`, p.density >= 0.5 ? 'More than at 19 in 20 places checked.' : 'Most places have none this close.');
    if (p.dyke && p.dyke.d < 300) add(p.dyke.side === 'up' ? '+' : p.dyke.side === 'down' ? '–' : '•', `Dyke ${tens(p.dyke.d)} away, runs ${runs(dirOf(p.dyke.s))}`,
      p.dyke.side === 'up' ? 'Upper side: water is held back here.' : p.dyke.side === 'down' ? 'Lower side: cut off from the water above it.' : 'Level ground: unclear which side gains.');
  }
  const chain = p.form?.chain || '', form = chain && FORMS.find(([re]) => re.test(chain));
  if (form) add(form[1], `Landform: ${chain.split(' › ').pop()}`, form[2]);
  if (p.ha != null) {
    const acres = p.ha * 2.471, shape = p.low >= 1 ? 'hollow' : p.low <= -1 ? 'rise' : 'level';
    add(p.low >= 1 || acres >= 12 ? '+' : p.low <= -1 ? '–' : '•', `Ground: ${shape}${p.slope > 4 ? `, ${p.slope.toFixed(0)}° slope` : ''}`, acres >= 2 ? `${acres < 250 ? Math.round(acres) : Math.round(acres / 10) * 10} acres drain toward it.` : 'Little land drains toward it.');
  }
  return out;
}

/** Where to lay the resistivity survey at a point: one line. */
export function surveyPlan(p) {
  const c = p.crack && p.crack.d < 300 ? p.crack : null;
  return c
    ? `Lay the resistivity line <b>${runs((c.dir + 90) % 180)}</b>, across the crack, 100 m each side. Drill at the lowest reading.`
    : 'Lay two resistivity lines, <b>N–S and E–W</b>, 100 m each side. Drill at the lowest reading.';
}

/** The section for the land screen: one point at a time, with buttons for the others. */
export function geoHtml(spots, i, gw, esc) {
  const p = spots[i], list = geoChecks(p, gw);
  return `${spots.length > 1 ? `<div class="chips" style="margin:0 0 10px">${spots.map((_, k) => `<button class="chip ${k === i ? 'on' : ''}" data-geo="${k}">Point ${k + 1}</button>`).join('')}</div>` : ''}
    <ul class="geo-list">${list.map(x => `<li><span class="geo-s ${x.sign === '+' ? 'good' : x.sign === '–' ? 'bad' : ''}">${x.sign}</span><div><b>${esc(x.head)}</b>${x.text ? `<p>${esc(x.text)}</p>` : ''}</div></li>`).join('')}</ul>
    <div class="note"><b>Survey:</b> ${surveyPlan(p)}</div>`;
}
