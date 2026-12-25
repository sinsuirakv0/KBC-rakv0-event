// 開催中かつ共通JSONが未記録・期限切れの地域だけを正規の読み取り元で確認する。
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mergeObservation } from "./publish-abyss-border.mjs";

const REGIONS = ["jp", "en", "kr", "tw"];
const CACHE_MS = 3600000;
const MAX_BYTES = 256 * 1024;
const EVENTS_URL = "https://kbc-rakv0.pages.dev/api/ranking/grand-abyss-events";
const HISTORY = new URL("../data/abyss-border.json", import.meta.url);
const integer = (n, min, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && min <= n && n <= max;
const check = (condition, error) => { if (!condition) throw Error(error); };

function eventTime(date, time) {
  const d = String(date), t = String(time).padStart(4, "0");
  check(/^\d{8}$/.test(d) && /^\d{4}$/.test(t), "Invalid event date");
  const year = Number(d.slice(0, 4)), month = Number(d.slice(4, 6)), day = Number(d.slice(6));
  const h = Number(t.slice(0, 2)), m = Number(t.slice(2));
  check(integer(year, 2000, 2199) && integer(month, 1, 12) && integer(day, 1, 31) &&
    ((h === 24 && m === 0) || (integer(h, 0, 23) && integer(m, 0, 59))), "Invalid event date");
  const midnight = new Date(Date.UTC(year, month - 1, day));
  check(midnight.getUTCMonth() === month - 1 && midnight.getUTCDate() === day, "Invalid event date");
  return midnight.getTime() + (h * 60 + m - 540) * 60000;
}

function validateHistory(history) {
  check(history?.version === 1 && history.regions && REGIONS.every(region => Array.isArray(history.regions[region])), "Invalid border history");
}
function latestObservedAt(history, region, rankingId, since = 0, until = Number.MAX_SAFE_INTEGER) {
  return history.regions[region].reduce((last, row) =>
    row.rankingId === rankingId && integer(row.observedAtMs, since, until) ? Math.max(last, row.observedAtMs) : last, 0);
}

export function planRefresh(schedule, history, now = Date.now()) {
  validateHistory(history);
  check(Array.isArray(schedule), "Invalid event schedule");
  const targets = [];
  const errors = [];
  for (const region of REGIONS) {
    const entry = schedule.find(row => row?.regionCode === region);
    if (!entry || entry.error || !Array.isArray(entry.events)) { errors.push(region); continue; }
    try {
      const relevant = entry.events.map(event => {
        const rankingId = Number(event.ranking_id);
        const start = eventTime(event.start_date, event.start_time), end = eventTime(event.end_date, event.end_time);
        check(integer(rankingId, 1) && start < end, "Invalid event");
        return { region, rankingId, start, end };
      }).filter(event => event.start <= now && now < event.end).sort((a,b) => b.start - a.start)[0];
      if (!relevant) continue;
      const last = latestObservedAt(history, region, relevant.rankingId, relevant.start, now);
      if (!last || now - last >= CACHE_MS) targets.push(relevant);
    } catch { errors.push(region); }
  }
  return { targets, errors };
}

// 読み取り元は集計済みの観測JSONを1回返す。スコア登録APIを呼ばない。
function observationsFrom(payload) {
  if (Array.isArray(payload?.observations)) return payload.observations;
  if (payload?.regions && typeof payload.regions === "object") {
    return REGIONS.flatMap(region => {
      const state = payload.regions[region];
      const snapshot = state?.active === true ? state.snapshot : null;
      return snapshot?.current ? [{ region, rankingId: snapshot.rankingId, observedAtMs: snapshot.current.observedAtMs, borders: snapshot.current.borders }] : [];
    });
  }
  throw Error("Invalid read-only border source response");
}

export function selectObservations(payload, targets, history, now = Date.now()) {
  const rows = observationsFrom(payload);
  check(rows.length <= 96, "Too many observations");
  const result = [];
  for (const target of targets) {
    const last = latestObservedAt(history, target.region, target.rankingId, target.start, now);
    const matching = rows.filter(row => row?.region === target.region && row.rankingId === target.rankingId &&
      integer(row.observedAtMs, target.start, Math.min(now, target.end - 1)) && row.observedAtMs > last)
      .sort((a,b) => b.observedAtMs - a.observedAtMs);
    if (!matching.length) continue;
    const row = matching[0];
    // 既存の公開処理と同じ検証を通し、許可していないフィールドは保存しない。
    const empty = { version: 1, regions: { jp: [], en: [], kr: [], tw: [] } };
    const clean = mergeObservation(empty, row, now).regions[target.region][0];
    result.push({ region: target.region, ...clean });
  }
  return result;
}

function sourceUrl(value) {
  const url = new URL(value);
  check(url.protocol === "https:" && !url.username && !url.password && !url.hash, "Source must be an approved HTTPS JSON endpoint");
  check(!["kbc-rakv0.pages.dev", "kbc-rakv0.vercel.app"].includes(url.hostname) ||
    url.pathname.replace(/\/+$/, "") !== "/api/ranking/abyss-border", "The shared API cannot be its own observation source");
  return url;
}

async function fetchJson(url, fetcher = fetch) {
  const response = await fetcher(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(15000), headers: { Accept: "application/json" } });
  check(response.ok && response.body, "Read-only JSON request failed");
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      check(size <= MAX_BYTES, "Response too large");
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(all));
}

export async function collectObservations(history, source, fetcher = fetch, clock = Date.now) {
  const schedule = await fetchJson(EVENTS_URL, fetcher);
  const now = clock();
  const { targets, errors } = planRefresh(schedule.regions, history, now);
  if (errors.length) console.warn("開催情報未確認:", errors.join(","));
  if (!targets.length) return [];
  const url = sourceUrl(source);
  // 全地域分の結果が返る提供元を1回だけ取得する。
  const payload = await fetchJson(url.href, fetcher);
  return selectObservations(payload, targets, history, clock());
}

export function applyObservations(history, observations, now = Date.now()) {
  validateHistory(history);
  check(Array.isArray(observations) && observations.length <= REGIONS.length, "Invalid observation batch");
  let changed = false;
  for (const observation of observations) {
    check(REGIONS.includes(observation?.region) && integer(observation.rankingId, 1), "Invalid region");
    // 収集中に管理者が新しい結果を公開した場合、古い結果で上書きしない。
    const last = latestObservedAt(history, observation.region, observation.rankingId);
    if (observation.observedAtMs <= last) continue;
    mergeObservation(history, observation, now);
    changed = true;
  }
  return changed;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, batchPath] = process.argv.slice(2);
  check(batchPath, "Observation batch path required");
  let history;
  try { history = JSON.parse(await readFile(HISTORY, "utf8")); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    history = { version: 1, regions: { jp: [], en: [], kr: [], tw: [] } };
  }
  if (mode === "collect") {
    check(process.env.ABYSS_BORDER_SOURCE_URL, "Approved read-only observation source is not configured");
    const observations = await collectObservations(history, process.env.ABYSS_BORDER_SOURCE_URL);
    await writeFile(batchPath, JSON.stringify(observations));
    console.log("新規観測:", observations.map(row => row.region).join(",") || "なし");
  } else if (mode === "apply") {
    const observations = JSON.parse(await readFile(batchPath, "utf8"));
    if (applyObservations(history, observations)) {
      await writeFile(HISTORY, JSON.stringify(history, null, 2) + "\n");
    }
  } else throw Error("Unknown mode");
}
