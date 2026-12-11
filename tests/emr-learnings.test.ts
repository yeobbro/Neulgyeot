/**
 * 기록 불일치 후보 (rules only), 다음 할 일, 칸별 작성 주체, 시연용 시계.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { clampShift, demoClock, DEMO_SHIFT_MAX_MIN } from "../lib/demo/clock";
import { PATIENTS } from "../lib/demo/hospital-data";
import { CARE_PLAN } from "../lib/demo/care-data";
import { buildDailyTimeline, isFuture } from "../lib/care/timeline";
import { patientConflicts, reviewNotices } from "../lib/hospital/alerts";
import { MEAL_DIFF_MIN, recordConflicts } from "../lib/hospital/conflicts";
import { needsStaffReview, originAfterEdit } from "../lib/hospital/field-origin";
import { nextActions } from "../lib/hospital/next-actions";
import { approvalChecks, defaultSharingSetting } from "../lib/family-report/build";
import type { FamilyReport } from "../lib/family-report/types";
import { initialAssessment, initialConsent } from "../lib/integrations/municipal-referral/defaults";
import { buildReferralEnvelope, draftStatus, readinessChecks } from "../lib/integrations/municipal-referral/validation";
import { getAssessment, hospitalReducer, initialState, type HospitalState } from "../lib/state/hospital-store";

const P = (id: string) => PATIENTS.find((p) => p.id === id)!;
const TODAY = "2026-11-03";
const rulesOf = (id: string, s: HospitalState) => recordConflicts(P(id), { assessment: s.assessments[id], careEvents: s.careEvents, today: TODAY }).map((c) => c.rule);

test("conflicts: seed data yields the expected rule hits, each with two cited sources", () => {
  const s = initialState(PATIENTS);
  assert.deepEqual(rulesOf("SYN-P-0001", s), []);
  assert.deepEqual(rulesOf("SYN-P-0002", s), ["med-record-tag"]);
  assert.deepEqual(rulesOf("SYN-P-0005", s), ["rehab-count"]);
  assert.deepEqual(rulesOf("SYN-P-0007", s), ["meal-note-daily"]);
  for (const p of PATIENTS)
    for (const c of recordConflicts(p, { careEvents: s.careEvents, today: TODAY })) {
      assert.ok(c.a.source && c.b.source && c.a.text && c.b.text, c.id);
      assert.notEqual(c.a.source, c.b.source);
      assert.ok(c.caveat.length > 0);
    }
});

test("conflicts: the meal rule needs a figure in the note and a gap of at least the threshold", () => {
  const base = P("SYN-P-0007");
  const day = base.dailyLiving.find((d) => d.date === "2026-11-01")!; // 65%
  const withNote = (text: string) => ({ ...base, notes: [{ id: "T-N", at: "2026-11-01T12:00", type: "간호" as const, author: "t", text, familyShareable: false }] });
  const hit = (text: string) => recordConflicts(withNote(text), { careEvents: [], today: TODAY }).some((c) => c.rule === "meal-note-daily");
  assert.equal(hit(`점심 식사 약 ${day.mealIntakePct! - MEAL_DIFF_MIN}% 섭취`), true);
  assert.equal(hit(`점심 식사 약 ${day.mealIntakePct! - MEAL_DIFF_MIN + 1}% 섭취`), false);
  assert.equal(hit("점심 식사 잘 하심"), false, "no figure, no candidate");
  assert.equal(hit("SpO2 30% 아님. 식사 기록 없음"), false, "a percentage that is not about the meal is ignored");
});

test("conflicts: an untouched assessment prefill never conflicts; a changed K-ADL or fall band does", () => {
  const p = P("SYN-P-0001");
  let s = initialState(PATIENTS);
  assert.equal(rulesOf(p.id, s).includes("adl-assessment"), false);
  s = hospitalReducer(s, { type: "updateAssessment", patient: p, patch: { kAdl: { ...getAssessment(s, p).kAdl, mobility: 1 }, fallRisk: "low" } });
  const got = recordConflicts(p, { assessment: s.assessments[p.id], careEvents: s.careEvents, today: TODAY });
  assert.deepEqual(got.map((c) => c.rule).sort(), ["adl-assessment", "fall-assessment"]);
  assert.match(got.find((c) => c.rule === "adl-assessment")!.b.text, /이동 자립/);
});

test("conflicts: discharge status vs planned date", () => {
  const p = P("SYN-P-0001");
  const run = (patch: Partial<typeof p>) => recordConflicts({ ...p, ...patch }, { careEvents: [], today: TODAY }).filter((c) => c.rule === "discharge-status").map((c) => c.id.split(":").pop());
  assert.deepEqual(run({}), []);
  assert.deepEqual(run({ status: "재원" }), ["status"]);
  assert.deepEqual(run({ discharge: { ...p.discharge, plannedDate: null } }), ["no-date"]);
  assert.deepEqual(run({ discharge: { ...p.discharge, plannedDate: "2026-11-01" } }), ["past"]);
});

test("conflicts: marking one as checked moves it out of the open list and writes an audit entry", () => {
  const p = P("SYN-P-0002");
  let s = initialState(PATIENTS);
  const [c] = patientConflicts(p, s).open;
  assert.ok(reviewNotices(PATIENTS, s).some((n) => n.id === c.id && n.kind === "기록 불일치"));
  s = hospitalReducer(s, { type: "reviewConflict", patientId: p.id, conflictId: c.id });
  assert.deepEqual(patientConflicts(p, s).open, []);
  assert.equal(patientConflicts(p, s).checked.length, 1);
  assert.equal(s.audit[0].category, "기록 불일치");
  assert.equal(reviewNotices(PATIENTS, s).some((n) => n.id === c.id), false);
});

test("next actions: fixed work order, and the list follows the state", () => {
  const p = P("SYN-P-0002");
  let s = initialState(PATIENTS);
  const kinds = nextActions(p, s).map((a) => a.kind);
  assert.equal(kinds[0], "기록 불일치");
  assert.ok(kinds.indexOf("기록 불일치") < kinds.indexOf("관찰 변화"));
  assert.ok(kinds.indexOf("관찰 변화") < kinds.indexOf("투약 기록"), kinds.join(","));
  assert.equal(nextActions(P("SYN-P-0001"), s).some((a) => a.kind === "퇴원 준비"), true);
  const c = patientConflicts(p, s).open[0];
  s = hospitalReducer(s, { type: "reviewConflict", patientId: p.id, conflictId: c.id });
  assert.equal(nextActions(p, s).some((a) => a.kind === "기록 불일치"), false);
  assert.equal(nextActions(p, s)[0].kind, "관찰 변화");
});

test("demo clock: clamped to the demo day; moving it changes derived care-timeline counts, not records", () => {
  assert.equal(demoClock(0).now, "2026-11-03T14:00:00+09:00");
  assert.equal(demoClock(120).hhmm, "16:00");
  assert.equal(clampShift(-5), 0);
  assert.equal(clampShift(99999), DEMO_SHIFT_MAX_MIN);
  assert.equal(demoClock(99999).today, "2026-11-03");

  const p = P("SYN-P-0001");
  let s = initialState(PATIENTS);
  const missing = (st: HospitalState) => {
    const c = demoClock(st.demoShiftMin);
    return buildDailyTimeline(p.id, c.today, CARE_PLAN, st.careEvents, c.now).filter((x) => !isFuture(x, c.now) && x.status === "Missing").length;
  };
  const before = missing(s);
  const events = s.careEvents;
  s = hospitalReducer(s, { type: "setDemoShift", shiftMin: 300 });
  assert.equal(s.careEvents, events, "no record is touched");
  assert.ok(missing(s) > before, "slots planned after 14:00 with no record become missing as time passes");
  assert.equal(s.audit[0].category, "시연 시계");
  const care = nextActions(p, s).find((a) => a.kind === "케어 기록");
  assert.ok(care && /누락/.test(care.title));
});

test("field origin: an applied draft blocks sending and approval until staff confirm or edit it", () => {
  assert.equal(needsStaffReview("ai_draft"), true);
  assert.equal(originAfterEdit("ai_draft", "고친 문장"), "ai_edited");
  assert.equal(originAfterEdit("ai_draft", "  "), undefined);
  assert.equal(originAfterEdit(undefined, "직접 씀"), undefined);

  const p = P("SYN-P-0001");
  const complete = {
    ...initialAssessment(p), cognition: "partialSupport" as const, livingArrangement: "spouse" as const, housingType: "apartment" as const,
    requestedServices: ["visitingNursing" as const], socialWorkerNote: "초안 문장", savedAt: "2026-11-03T14:00:00+09:00"
  };
  const consent = { ...initialConsent(p), categories: [...initialConsent(p).categories, "socialWorkerNote" as const] };
  assert.equal(readinessChecks(complete, consent).some((c) => c.id === "noteReviewed"), false);
  const draft = { ...complete, noteOrigin: "ai_draft" as const };
  assert.equal(readinessChecks(draft, consent).find((c) => c.id === "noteReviewed")?.ok, false);
  assert.equal(draftStatus(draft, consent), "작성 중");
  const ctx = { facilityId: "F", transferId: "T" };
  assert.equal(buildReferralEnvelope(p, draft, consent, ctx).livingNeeds?.socialWorkerNote, undefined, "unreviewed draft text is never sent");
  assert.equal(buildReferralEnvelope(p, { ...draft, noteOrigin: "ai_confirmed" }, consent, ctx).livingNeeds?.socialWorkerNote, "초안 문장");

  const g = p.guardians[0];
  const report: FamilyReport = {
    id: "R", patientId: p.id, guardianId: g.id, period: { kind: "weekly", from: "2026-10-28", to: TODAY }, categories: ["communication"], items: [],
    careTeamMessage: "초안 메시지", careTeamMessageOrigin: "ai_draft", familyRequests: "", contactDepartment: "", status: "작성 중", createdAt: "", createdBy: "",
    reviewConfirmed: true, approvedBy: null, approvedAt: null, deliveries: [], openedAt: null
  };
  const setting = defaultSharingSetting(p, g);
  assert.equal(approvalChecks(report, setting).find((c) => c.id === "messageReviewed")?.ok, false);
  assert.equal(approvalChecks({ ...report, careTeamMessageOrigin: "ai_edited" }, setting).some((c) => c.id === "messageReviewed"), false);
});

test("quick draft: opens the screen that holds the draft panel and is cleared after use", () => {
  let s = initialState(PATIENTS);
  s = hospitalReducer(s, { type: "quickDraft", kind: "handover" });
  assert.equal(s.view, "records");
  assert.deepEqual(s.quickDraft, { kind: "handover", nonce: 1 });
  s = hospitalReducer(s, { type: "clearQuickDraft" });
  assert.equal(s.quickDraft, null);
});
