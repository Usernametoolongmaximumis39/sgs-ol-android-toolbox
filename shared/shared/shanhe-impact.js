import season3 from './shanhe-impact-season-3.json' with { type: 'json' };
import season5 from './shanhe-impact-season-5.json' with { type: 'json' };
import season6 from './shanhe-impact-season-6.json' with { type: 'json' };
import { attributes } from './shanhe-attributes.js';

export { attributes };
const impactBySeason = new Map([season3, season5, season6].map(table => [table.season, table]));

export function hasOptionImpactData(season) {
  return impactBySeason.has(Number(season));
}

export function optionImpact(season, option) {
  const table = impactBySeason.get(Number(season)), id = Number(option);
  if (!table || !Number.isSafeInteger(id) || id <= 0) return null;
  const row = table.options[id];
  if (!row) return null;
  const [deltaIndex, samples, consistency = 100] = row;
  const changes = table.deltas[deltaIndex].flatMap((value, index) => value
    ? [`${attributes[table.attributes[index]]} ${value > 0 ? '+' : '−'}${Math.abs(value)}`] : []);
  // An empty change list is a measured result. A missing or inconclusive result is null.
  if (!changes.length && consistency !== 100) return null;
  return { changes, samples, consistency };
}
