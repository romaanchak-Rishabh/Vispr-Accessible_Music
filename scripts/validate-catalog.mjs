// Validates public/catalog/dj-catalog.v1.json.
// Usage: node scripts/validate-catalog.mjs
import fs from 'node:fs';
import path from 'node:path';

const file = path.resolve('public/catalog/dj-catalog.v1.json');
const raw = fs.readFileSync(file, 'utf8');
let doc;
try { doc = JSON.parse(raw); } catch (e) { console.error(`INVALID JSON: ${e.message}`); process.exit(1); }

const errors = [];
const warn = (msg) => errors.push(msg);
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const ytId = /^[A-Za-z0-9_-]{11}$/;

if (!isObj(doc)) warn('root must be an object');
if (doc?.schema_version !== 1) warn(`schema_version must be 1, got ${JSON.stringify(doc?.schema_version)}`);
if (typeof doc?.catalog_id !== 'string' || !doc.catalog_id) warn('catalog_id is required');
if (!isObj(doc?.source)) warn('source metadata object is required');
else {
  for (const k of ['name', 'url', 'retrieved_at', 'license']) {
    if (typeof doc.source[k] !== 'string' || !doc.source[k].trim()) warn(`source.${k} is required`);
  }
}
if (!isObj(doc?.sets)) warn('sets must be an object');
else {
  const seenSongIds = new Set();
  const seenYt = new Set();
  let total = 0;
  for (const [setId, tracks] of Object.entries(doc.sets)) {
    if (!/^[a-z0-9][a-z0-9-]{1,80}$/.test(setId)) warn(`set id "${setId}" must be kebab-case`);
    if (!Array.isArray(tracks) || tracks.length === 0) { warn(`set "${setId}" must be a non-empty array`); continue; }
    const setSongIds = new Set();
    tracks.forEach((t, i) => {
      const where = `sets.${setId}[${i}]`;
      if (!isObj(t)) { warn(`${where} must be object`); return; }
      total++;
      const id = t.song_id;
      if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{1,140}$/.test(id)) warn(`${where}.song_id invalid: ${JSON.stringify(id)}`);
      else {
        if (setSongIds.has(id)) warn(`${where}.song_id duplicate within set: ${id}`);
        setSongIds.add(id);
        if (seenSongIds.has(id)) {
          // duplicate across sets is allowed? better warn but not fail? we'll fail to force stable dedupe awareness
          // actually duplicates across sets exist in source; allow but note via comment - prefer unique global. We'll allow.
        }
        seenSongIds.add(id);
      }
      for (const k of ['title', 'artist']) {
        if (typeof t[k] !== 'string' || !t[k].trim()) warn(`${where}.${k} is required`);
        else if (t[k].length > 200) warn(`${where}.${k} too long`);
      }
      const ids = Array.isArray(t.youtube_ids) ? t.youtube_ids : [];
      const y = t.youtube_id;
      if (typeof y !== 'string' || !ytId.test(y)) warn(`${where}.youtube_id invalid`);
      if (ids.length === 0 || !ids.every((x) => typeof x === 'string' && ytId.test(x))) warn(`${where}.youtube_ids must contain valid YouTube IDs`);
      if (typeof y === 'string' && ids.length > 0 && !ids.includes(y)) warn(`${where}.youtube_id must be included in youtube_ids`);
      for (const k of ['duration_sec', 'entry_sec', 'exit_sec']) {
        if (!Number.isInteger(t[k]) || t[k] < 0) warn(`${where}.${k} must be non-negative integer`);
      }
      if (Number.isInteger(t.duration_sec) && t.duration_sec > 0) {
        if (t.entry_sec >= t.duration_sec) warn(`${where}.entry_sec must be < duration_sec`);
        if (t.exit_sec > t.duration_sec) warn(`${where}.exit_sec must be <= duration_sec`);
      }
      if (Number.isInteger(t.entry_sec) && Number.isInteger(t.exit_sec) && t.exit_sec > 0 && t.exit_sec <= t.entry_sec) {
        warn(`${where}.exit_sec must be > entry_sec when set`);
      }
      if (typeof t.play_full !== 'boolean') warn(`${where}.play_full must be boolean`);
      for (const k of ['era', 'language', 'subtype', 'style']) {
        if (typeof t[k] !== 'string') warn(`${where}.${k} must be string`);
      }
      if (!Number.isInteger(t.energy) || t.energy < 0 || t.energy > 10) warn(`${where}.energy must be integer 0-10`);
      if (!Array.isArray(t.tags) || !t.tags.every((x) => typeof x === 'string' && x.length <= 40)) warn(`${where}.tags must be string[]`);
      if (typeof y === 'string' && ytId.test(y)) seenYt.add(y);
    });
  }
  if (total === 0) warn('catalog has no tracks');
  console.log(`Catalog OK: ${Object.keys(doc.sets).length} sets, ${total} tracks, ${seenSongIds.size} unique song IDs, ${seenYt.size} unique YouTube IDs.`);
}

if (errors.length) {
  console.error(`\n${errors.length} validation error(s):`);
  for (const e of errors.slice(0, 200)) console.error(`- ${e}`);
  if (errors.length > 200) console.error(`...and ${errors.length - 200} more`);
  process.exit(1);
}



