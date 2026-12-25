// 運用者が取得済みの観測結果を公開する。公式ランキングへの通信は行わない。
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const KEYS = ["jp", "en", "kr", "tw"];
const TARGETS = [100, 90, 80, 70, 60, 50, 40, 30, 20, 10, 5, 4, 3, 2, 1];
const integer = (n, min, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && n >= min && n <= max;
const requireValid = (condition) => { if (!condition) throw Error("Invalid abyss border observation"); };

export function mergeObservation(history, input, now = Date.now(), minimumIntervalMs = 0) {
  requireValid(history?.version === 1 && history.regions && KEYS.every(key => Array.isArray(history.regions[key])));
  requireValid(input && KEYS.includes(input.region) && integer(input.rankingId, 1) && integer(input.observedAtMs, 1, now));
  requireValid(Array.isArray(input.borders) && input.borders.length > 0 && input.borders.length <= TARGETS.length);
  const seen = new Set();
  for (const row of input.borders) {
    requireValid(row && TARGETS.includes(row.percentile) && !seen.has(row.percentile) &&
      integer(row.floor, 1, 100) && (row.remainingCharacters === null || integer(row.remainingCharacters, 0, 999)));
    seen.add(row.percentile);
  }
  // 未解決の行や別の開催の観測を混ぜない。入力の識別子以外は保存しない。
  const { region, rankingId, observedAtMs } = input;
  const observation = { rankingId, observedAtMs, borders: input.borders.map(({ percentile, floor, remainingCharacters }) => ({ percentile, floor, remainingCharacters })) };
  const previous = history.regions[region];
  const duplicate = previous.find(row => row.rankingId === rankingId && row.observedAtMs === observedAtMs);
  if (duplicate) {
    requireValid(JSON.stringify(duplicate) === JSON.stringify(observation));
    return history;
  }
  // Webの自動共有は、別の実行が先に保存していた場合も最新を上書きしない。
  if (minimumIntervalMs > 0 && previous.some(row => row.rankingId === rankingId &&
    Number.isSafeInteger(row.observedAtMs) && observedAtMs - row.observedAtMs < minimumIntervalMs)) {
    return history;
  }
  history.regions[region] = [observation, ...previous].sort((a, b) => b.observedAtMs - a.observedAtMs).slice(0, 24);
  return history;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const path = new URL("../data/abyss-border.json", import.meta.url);
  const history = JSON.parse(await readFile(path, "utf8"));
  const raw = process.env.ABYSS_BORDER_OBSERVATION;
  requireValid(raw && raw.length <= 16000);
  const minimumIntervalMs = process.env.ABYSS_BORDER_AUTO_PUBLISH === "true" ? 600000 : 0;
  const result = mergeObservation(history, JSON.parse(raw), Date.now(), minimumIntervalMs);
  await writeFile(path, JSON.stringify(result, null, 2) + "\n");
}
