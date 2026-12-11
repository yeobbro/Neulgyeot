import { test } from "node:test";
import assert from "node:assert/strict";
import { PATIENTS } from "../lib/demo/hospital-data";
import { BP_DROP_RULES, bpDrop, deteriorationBoard, deteriorationFor, newsScore } from "../lib/hospital/deterioration";
import { COMFORT_ITEMS, advanceCareSummary, comfortProgress } from "../lib/hospital/comfort-care";
import { nextActions } from "../lib/hospital/next-actions";
import type { VitalSign } from "../lib/hospital/types";
import { hospitalReducer, initialState } from "../lib/state/hospital-store";

const NOW = "2026-11-03T14:00:00+09:00";
const v = (o: Partial<VitalSign>): VitalSign => ({ id: "V", at: "2026-11-03T13:00", sbp: 120, dbp: 70, pulse: 70, temp: 36.5, spo2: 97, rr: 16, consciousness: "A", onOxygen: false, source: "t", recordedBy: "t", ...o });
const pts = (o: Partial<VitalSign>, key: string) => newsScore(v(o)).items.find((i) => i.key === key)!.points;
const patient = (id: string) => PATIENTS.find((p) => p.id === id)!;

test("NEWS2 chart boundaries match the published table", () => {
  const table: [Partial<VitalSign>, string, number][] = [
    [{ rr: 8 }, "rr", 3], [{ rr: 9 }, "rr", 1], [{ rr: 11 }, "rr", 1], [{ rr: 12 }, "rr", 0], [{ rr: 20 }, "rr", 0], [{ rr: 21 }, "rr", 2], [{ rr: 24 }, "rr", 2], [{ rr: 25 }, "rr", 3],
    [{ spo2: 91 }, "spo2", 3], [{ spo2: 92 }, "spo2", 2], [{ spo2: 93 }, "spo2", 2], [{ spo2: 94 }, "spo2", 1], [{ spo2: 95 }, "spo2", 1], [{ spo2: 96 }, "spo2", 0],
    [{ onOxygen: true }, "oxygen", 2], [{ onOxygen: false }, "oxygen", 0],
    [{ sbp: 90 }, "sbp", 3], [{ sbp: 91 }, "sbp", 2], [{ sbp: 100 }, "sbp", 2], [{ sbp: 101 }, "sbp", 1], [{ sbp: 110 }, "sbp", 1], [{ sbp: 111 }, "sbp", 0], [{ sbp: 219 }, "sbp", 0], [{ sbp: 220 }, "sbp", 3],
    [{ pulse: 40 }, "pulse", 3], [{ pulse: 41 }, "pulse", 1], [{ pulse: 50 }, "pulse", 1], [{ pulse: 51 }, "pulse", 0], [{ pulse: 90 }, "pulse", 0], [{ pulse: 91 }, "pulse", 1], [{ pulse: 110 }, "pulse", 1], [{ pulse: 111 }, "pulse", 2], [{ pulse: 130 }, "pulse", 2], [{ pulse: 131 }, "pulse", 3],
    [{ consciousness: "A" }, "consciousness", 0], [{ consciousness: "C" }, "consciousness", 3], [{ consciousness: "V" }, "consciousness", 3], [{ consciousness: "U" }, "consciousness", 3],
    [{ temp: 35.0 }, "temp", 3], [{ temp: 35.1 }, "temp", 1], [{ temp: 36.0 }, "temp", 1], [{ temp: 36.1 }, "temp", 0], [{ temp: 38.0 }, "temp", 0], [{ temp: 38.1 }, "temp", 1], [{ temp: 39.0 }, "temp", 1], [{ temp: 39.1 }, "temp", 2],
  ];
  for (const [o, key, want] of table) assert.equal(pts(o, key), want, `${JSON.stringify(o)} → ${want}`);
});

test("bands: 0–4 low, a single 3 → low-medium, 5–6 medium, 7+ high", () => {
  assert.equal(newsScore(v({})).total, 0);
  assert.equal(newsScore(v({})).band, "낮음 구간");
  assert.equal(newsScore(v({ rr: 21, spo2: 93 })).band, "낮음 구간"); // 4, no single 3
  assert.equal(newsScore(v({ sbp: 90 })).band, "낮음-중간 구간"); // 3 from one item
  assert.equal(newsScore(v({ sbp: 90, rr: 21 })).band, "중간 구간"); // 5
  assert.equal(newsScore(v({ sbp: 90, rr: 21, spo2: 93 })).band, "높음 구간"); // 7
});

test("a missing item is never counted as normal: partial score is labelled, too few items → no band", () => {
  const partial = newsScore(v({ rr: null, consciousness: null }));
  assert.equal(partial.complete, false);
  assert.deepEqual(partial.missing, ["rr", "consciousness"]);
  assert.equal(partial.recorded, 5);
  const bare = newsScore(v({ rr: undefined, consciousness: undefined, onOxygen: undefined, sbp: null, pulse: null, temp: null }));
  assert.equal(bare.recorded, 1);
  assert.equal(bare.band, "데이터 부족");
});

test("blood-pressure drop: both thresholds, own baseline only, needs history", () => {
  const series = (...sbps: (number | null)[]) => sbps.map((sbp, i) => v({ id: `V${i}`, at: `2026-10-${String(20 + i).padStart(2, "0")}T06:00`, sbp }));
  assert.equal(bpDrop(series(112, 110, 114, 92))?.dropMmHg, 20);
  assert.equal(bpDrop(series(112, 110, 114, 93)), null, "19 mmHg is under the mmHg threshold");
  assert.equal(bpDrop(series(150, 150, 150, 129)), null, "21 mmHg but under 15% of usual");
  assert.equal(bpDrop(series(112, 110, 92)), null, `needs ${BP_DROP_RULES.minBaselineReadings} earlier readings`);
  assert.equal(bpDrop(series(112, null, 110, 114, 92))?.baselineReadings, 3, "unrecorded rounds are skipped, not treated as zero");
  assert.equal(bpDrop(series(92, 112, 110, 114)), null, "a rise is not a drop");
});

test("demo: SYN-P-0009 afternoon reading is 높음 구간 with a pressure drop, and every reason names its record value", () => {
  const d = deteriorationFor(patient("SYN-P-0009"), NOW);
  assert.equal(d.score!.total, 7);
  assert.equal(d.score!.band, "높음 구간");
  assert.equal(d.bpDrop!.latest, 92);
  assert.equal(d.needsCheck, true);
  assert.ok(d.reasons.some((r) => r.includes("92mmHg")) && d.reasons.some((r) => r.includes("22회/분")));
  assert.ok(d.change !== null && d.change > 0);
  assert.doesNotMatch(d.reasons.join(" "), /진단|패혈|쇼크|임종|사망|위험/);
});

test("stale readings are not presented as the current state; board keeps everyone listed", () => {
  const leave = deteriorationFor(patient("SYN-P-0004"), NOW);
  assert.equal(leave.stale, true);
  assert.equal(leave.needsCheck, false);
  const board = deteriorationBoard(PATIENTS, NOW);
  assert.equal(board.length, PATIENTS.length);
  assert.equal(board[0].patientId, "SYN-P-0009");
  assert.ok(board.findIndex((b) => b.patientId === "SYN-P-0004") > board.findIndex((b) => b.patientId === "SYN-P-0001"), "stale goes after current readings");
  const partial = deteriorationFor(patient("SYN-P-0002"), NOW);
  assert.equal(partial.score!.complete, false);
});

test("next action: 'check the patient' comes first and clears once a staff member marks it; a newer reading would ask again", () => {
  const p = patient("SYN-P-0009");
  let state = initialState();
  const first = nextActions(p, state)[0];
  assert.equal(first.kind, "활력징후 확인");
  assert.match(first.title, /7점/);
  const vitalId = deteriorationFor(p, NOW).score!.vitalId;
  state = hospitalReducer(state, { type: "checkVital", patientId: p.id, vitalId });
  assert.ok(!nextActions(p, state).some((a) => a.kind === "활력징후 확인"));
  assert.equal(state.audit[0].category, "악화 조기경보");
  assert.ok(!state.checkedVitals.includes(`${p.id}-V99`));
  assert.ok(!nextActions(patient("SYN-P-0001"), initialState()).some((a) => a.kind === "활력징후 확인"), "a low score asks for nothing");
});

test("임종기 돌봄: never started by the system; staff start / tick / end are audited; '조회 전' is not '없음'", () => {
  let state = initialState();
  assert.deepEqual(state.comfortCare, {}, "no patient starts in comfort care, whatever their score");
  assert.equal(comfortProgress(state.comfortCare["SYN-P-0009"]).active, false);
  state = hospitalReducer(state, { type: "toggleComfortItem", patientId: "SYN-P-0009", itemId: "contacts" });
  assert.deepEqual(state.comfortCare, {}, "an item cannot be ticked before staff start the checklist");
  state = hospitalReducer(state, { type: "startComfortCare", patientId: "SYN-P-0009" });
  state = hospitalReducer(state, { type: "toggleComfortItem", patientId: "SYN-P-0009", itemId: "contacts" });
  const prog = comfortProgress(state.comfortCare["SYN-P-0009"]);
  assert.equal(prog.done, 1);
  assert.equal(prog.remaining.length, COMFORT_ITEMS.length - 1);
  assert.ok(nextActions(patient("SYN-P-0009"), state).some((a) => a.kind === "임종기 돌봄"));
  assert.deepEqual(state.audit.slice(0, 2).map((a) => a.category), ["임종기 돌봄", "임종기 돌봄"]);
  state = hospitalReducer(state, { type: "endComfortCare", patientId: "SYN-P-0009" });
  assert.equal(state.comfortCare["SYN-P-0009"], undefined);
  assert.equal(advanceCareSummary(patient("SYN-P-0009")).needsLookup, false);
  const none = advanceCareSummary(patient("SYN-P-0001"));
  assert.equal(none.needsLookup, true);
  assert.match(none.text, /조회 기록 없음/);
  for (const i of COMFORT_ITEMS) assert.doesNotMatch(`${i.label}${i.help}`, /중단|투여량|진정제/, "no treatment decision in the checklist");
});
