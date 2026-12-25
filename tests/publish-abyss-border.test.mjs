import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeObservation } from "../tools/publish-abyss-border.mjs";
const now = 1800000000000;
const row = (time, rankingId = 123) => ({region:"jp",rankingId,observedAtMs:time,borders:[{percentile:10,floor:28,remainingCharacters:13}]});
test("自動共有の競合を抑止し、10分経過後・別開催は記録する", () => {
  const history={version:1,regions:{jp:[],en:[],kr:[],tw:[]}};
  mergeObservation(history,row(now-600000),now,600000);
  mergeObservation(history,row(now-1),now,600000);
  assert.equal(history.regions.jp.length,1);
  mergeObservation(history,row(now),now,600000);
  assert.equal(history.regions.jp.length,2);
  mergeObservation(history,row(now-300000),now,600000);
  assert.equal(history.regions.jp.length,2);
  mergeObservation(history,row(now,124),now,600000);
  assert.equal(history.regions.jp.length,3);
  mergeObservation(history,row(now-120000,124),now);
  assert.equal(history.regions.jp.length,4);
});
