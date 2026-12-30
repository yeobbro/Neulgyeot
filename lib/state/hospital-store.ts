/**
 * In-memory demo state for the Hospital workspace. Nothing is persisted;
 * reloading the page resets the demo. Audit events are recorded in memory only
 * to demonstrate which actions a production system must audit.
 */
import { clampShift, demoNow } from "../demo/clock";
import { PATIENTS } from "../demo/hospital-data";
import type { Patient, SkinCheck } from "../hospital/types";
import { nextSkinReentry } from "../hospital/skin-check-entry";
import type { ComfortCareState, ComfortItemId } from "../hospital/comfort-care";
import { initialAssessment, initialConsent } from "../integrations/municipal-referral/defaults";
import type { ConsentRecord, SocialWorkAssessment, TransferRecord } from "../integrations/municipal-referral/types";
import { defaultSharingSetting } from "../family-report/build";
import type { FamilyReport, GuardianSharingSetting } from "../family-report/types";
import type { AuditEntry, CareEvent } from "../care/types";
import type { LocalDraftKind } from "../local-llm/types";
import { SEED_CARE_EVENTS } from "../demo/care-data";

export type View = "summary" | "ward" | "records" | "quickcare" | "caretimeline" | "medication" | "discharge" | "family" | "alerts";

export type AuditCategory = "지역연계" | "동의" | "보호자 리포트" | "공유 설정" | "관찰 검토" | "기록 불일치" | "시연 시계" | "악화 조기경보" | "임종기 돌봄";

export interface AuditEvent {
  id: string;
  at: string;
  actor: string;
  category: AuditCategory;
  action: string;
  patientId: string;
  detail: string;
}

export interface HospitalState {
  tick: number;
  view: View;
  selectedPatientId: string;
  assessments: Record<string, SocialWorkAssessment>;
  consents: Record<string, ConsentRecord>;
  transfers: TransferRecord[];
  sharing: Record<string, GuardianSharingSetting>;
  reports: FamilyReport[];
  reviewedSignals: string[];
  audit: AuditEvent[];
  /** Quick Tagging (2026-11-06): care events (append-only; corrections void + replace) and their audit trail. */
  careEvents: CareEvent[];
  careAudit: AuditEntry[];
  /** 피부 확인 입력: skin observations entered this session, by patient id. Each belongs to a care event (careEventId). */
  skinEntries: Record<string, SkinCheck[]>;
  /** Skin checks dropped by a correction and not entered again yet, by patient id (notice only). */
  skinReentry: Record<string, SkinCheck[]>;
  /** Record-conflict candidates a staff member has marked as checked (ids from lib/hospital/conflicts.ts). */
  reviewedConflicts: string[];
  /** 시연용 시계: minutes added to the 14:00 demo "now" (same day only). Changes derived views, never records. */
  demoShiftMin: number;
  /** 빠른 작업: the draft panel that should open and prepare its draft once. `nonce` makes repeated clicks distinct. */
  quickDraft: { kind: LocalDraftKind; nonce: number } | null;
  /** 인수인계 "담당자 판단·전달 사항" per patient — staff-only text; no draft is ever applied into it. */
  handoverStaffNotes: Record<string, string>;
  /** 악화 조기경보: vital-sign record ids a staff member marked "환자 직접 확인함". A newer reading asks again. */
  checkedVitals: string[];
  /** 임종기 돌봄 체크리스트 per patient — started and ended by staff only; the system never starts it. */
  comfortCare: Record<string, ComfortCareState>;
}

/** Which screen holds the draft panel for each quick action. */
export const QUICK_DRAFT_VIEW: Record<LocalDraftKind, View> = { handover: "records", discharge_note: "discharge", family_message: "family" };

export const CURRENT_ACTOR = "정다은 (의료사회복지사 · DEMO)";

export const sharingKey = (patientId: string, guardianId: string) => `${patientId}:${guardianId}`;

export function initialState(patients: Patient[] = PATIENTS): HospitalState {
  const sharing: Record<string, GuardianSharingSetting> = {};
  patients.forEach((p) => p.guardians.forEach((g) => (sharing[sharingKey(p.id, g.id)] = defaultSharingSetting(p, g))));
  return {
    tick: 0,
    view: "summary",
    selectedPatientId: patients[0].id,
    assessments: {},
    consents: {},
    transfers: [],
    sharing,
    reports: [],
    reviewedSignals: [],
    audit: [],
    careEvents: SEED_CARE_EVENTS,
    careAudit: [],
    skinEntries: {},
    skinReentry: {},
    reviewedConflicts: [],
    checkedVitals: [],
    comfortCare: {},
    demoShiftMin: 0,
    quickDraft: null,
    handoverStaffNotes: {}
  };
}

export function getAssessment(state: HospitalState, patient: Patient): SocialWorkAssessment {
  return state.assessments[patient.id] ?? initialAssessment(patient);
}
export function getConsent(state: HospitalState, patient: Patient): ConsentRecord {
  return state.consents[patient.id] ?? initialConsent(patient);
}

export type HospitalAction =
  | { type: "setView"; view: View }
  | { type: "selectPatient"; patientId: string }
  | { type: "updateAssessment"; patient: Patient; patch: Partial<SocialWorkAssessment> }
  | { type: "saveAssessment"; patient: Patient }
  | { type: "updateConsent"; patient: Patient; patch: Partial<ConsentRecord> }
  | { type: "setConsentWithdrawn"; patient: Patient; withdrawn: boolean }
  | { type: "upsertTransfer"; record: TransferRecord; action: string }
  | { type: "reviewSignal"; patientId: string; signalId: string }
  | { type: "updateSharing"; setting: GuardianSharingSetting; action: string | null }
  | { type: "upsertReport"; report: FamilyReport; action: string | null }
  | { type: "careCommit"; upsert: CareEvent[]; audit: AuditEntry; skin?: { patientId: string; checks: SkinCheck[] } }
  | { type: "reviewConflict"; patientId: string; conflictId: string }
  | { type: "checkVital"; patientId: string; vitalId: string }
  | { type: "startComfortCare"; patientId: string }
  | { type: "endComfortCare"; patientId: string }
  | { type: "toggleComfortItem"; patientId: string; itemId: ComfortItemId }
  | { type: "setDemoShift"; shiftMin: number }
  | { type: "quickDraft"; kind: LocalDraftKind }
  | { type: "clearQuickDraft" }
  | { type: "setHandoverStaffNote"; patientId: string; text: string };

function audit(state: HospitalState, category: AuditCategory, action: string, patientId: string, detail = ""): HospitalState {
  const at = demoNow(state.tick);
  return {
    ...state,
    tick: state.tick + 1,
    audit: [{ id: `AUD-${String(state.audit.length + 1).padStart(4, "0")}`, at, actor: CURRENT_ACTOR, category, action, patientId, detail }, ...state.audit]
  };
}

export function hospitalReducer(state: HospitalState, action: HospitalAction): HospitalState {
  switch (action.type) {
    case "setView":
      return { ...state, view: action.view };
    case "selectPatient":
      return { ...state, selectedPatientId: action.patientId };
    case "updateAssessment": {
      const cur = getAssessment(state, action.patient);
      // Any edit invalidates the saved draft until it is saved again.
      return { ...state, assessments: { ...state.assessments, [action.patient.id]: { ...cur, ...action.patch, savedAt: null } } };
    }
    case "saveAssessment": {
      const cur = getAssessment(state, action.patient);
      const at = demoNow(state.tick);
      const next = { ...state, assessments: { ...state.assessments, [action.patient.id]: { ...cur, savedAt: at } } };
      return audit(next, "지역연계", "사회복지 평가 임시저장", action.patient.id);
    }
    case "updateConsent": {
      const cur = getConsent(state, action.patient);
      return { ...state, consents: { ...state.consents, [action.patient.id]: { ...cur, ...action.patch } } };
    }
    case "setConsentWithdrawn": {
      const cur = getConsent(state, action.patient);
      const next = { ...state, consents: { ...state.consents, [action.patient.id]: { ...cur, withdrawn: action.withdrawn } } };
      return audit(next, "동의", action.withdrawn ? "제3자 제공 동의 철회 기록" : "동의 철회 기록 취소", action.patient.id);
    }
    case "upsertTransfer": {
      const exists = state.transfers.some((t) => t.transferId === action.record.transferId);
      const transfers = exists
        ? state.transfers.map((t) => (t.transferId === action.record.transferId ? action.record : t))
        : [action.record, ...state.transfers];
      return audit({ ...state, transfers }, "지역연계", action.action, action.record.patientId, `${action.record.transferId} · ${action.record.status}`);
    }
    case "reviewSignal": {
      if (state.reviewedSignals.includes(action.signalId)) return state;
      return audit({ ...state, reviewedSignals: [...state.reviewedSignals, action.signalId] }, "관찰 검토", "관찰 변화 검토 완료 표시", action.patientId, action.signalId);
    }
    case "updateSharing": {
      const key = sharingKey(action.setting.patientId, action.setting.guardianId);
      const next = { ...state, sharing: { ...state.sharing, [key]: action.setting } };
      return action.action ? audit(next, "공유 설정", action.action, action.setting.patientId, action.setting.guardianId) : next;
    }
    case "upsertReport": {
      const exists = state.reports.some((r) => r.id === action.report.id);
      const reports = exists ? state.reports.map((r) => (r.id === action.report.id ? action.report : r)) : [action.report, ...state.reports];
      const next = { ...state, reports };
      return action.action ? audit(next, "보호자 리포트", action.action, action.report.patientId, `${action.report.id} · ${action.report.status}`) : next;
    }
    case "careCommit": {
      const ids = new Set(action.upsert.map((e) => e.care_event_id));
      const kept = state.careEvents.filter((e) => !ids.has(e.care_event_id));
      const skinEntries = action.skin
        ? { ...state.skinEntries, [action.skin.patientId]: [...(state.skinEntries[action.skin.patientId] ?? []), ...action.skin.checks] }
        : state.skinEntries;
      const pid = action.skin?.patientId ?? action.upsert[0]?.resident_id;
      const waiting = pid ? state.skinReentry[pid] ?? [] : [];
      const nextWaiting = pid ? nextSkinReentry(waiting, state.skinEntries[pid] ?? [], action.upsert, Boolean(action.skin?.checks.length)) : waiting;
      const skinReentry = pid && nextWaiting !== waiting ? { ...state.skinReentry, [pid]: nextWaiting } : state.skinReentry;
      return { ...state, careEvents: [...kept, ...action.upsert], careAudit: [action.audit, ...state.careAudit], skinEntries, skinReentry };
    }
    case "checkVital": {
      if (state.checkedVitals.includes(action.vitalId)) return state;
      return audit({ ...state, checkedVitals: [...state.checkedVitals, action.vitalId] }, "악화 조기경보", "환자 직접 확인 표시", action.patientId, action.vitalId);
    }
    case "startComfortCare": {
      if (state.comfortCare[action.patientId]) return state;
      const next = { ...state, comfortCare: { ...state.comfortCare, [action.patientId]: { startedAt: demoNow(state.tick), startedBy: CURRENT_ACTOR, done: [] } } };
      return audit(next, "임종기 돌봄", "임종기 돌봄 체크리스트 시작 (담당자 판단)", action.patientId);
    }
    case "endComfortCare": {
      if (!state.comfortCare[action.patientId]) return state;
      const rest = { ...state.comfortCare };
      delete rest[action.patientId];
      return audit({ ...state, comfortCare: rest }, "임종기 돌봄", "임종기 돌봄 체크리스트 종료", action.patientId);
    }
    case "toggleComfortItem": {
      const c = state.comfortCare[action.patientId];
      if (!c) return state;
      const on = !c.done.includes(action.itemId);
      const done = on ? [...c.done, action.itemId] : c.done.filter((i) => i !== action.itemId);
      return audit({ ...state, comfortCare: { ...state.comfortCare, [action.patientId]: { ...c, done } } }, "임종기 돌봄", on ? "체크리스트 항목 완료 표시" : "체크리스트 항목 완료 취소", action.patientId, action.itemId);
    }
    case "reviewConflict": {
      if (state.reviewedConflicts.includes(action.conflictId)) return state;
      return audit({ ...state, reviewedConflicts: [...state.reviewedConflicts, action.conflictId] }, "기록 불일치", "기록 불일치 후보 확인 완료 표시", action.patientId, action.conflictId);
    }
    case "setDemoShift": {
      const shiftMin = clampShift(action.shiftMin);
      if (shiftMin === state.demoShiftMin) return state;
      return audit({ ...state, demoShiftMin: shiftMin }, "시연 시계", shiftMin === 0 ? "시연 시계 처음으로" : "시연 시계 이동", "-", `+${shiftMin}분`);
    }
    case "quickDraft":
      return { ...state, view: QUICK_DRAFT_VIEW[action.kind], quickDraft: { kind: action.kind, nonce: (state.quickDraft?.nonce ?? 0) + 1 } };
    case "setHandoverStaffNote":
      return { ...state, handoverStaffNotes: { ...state.handoverStaffNotes, [action.patientId]: action.text.slice(0, 500) } };
    case "clearQuickDraft":
      return state.quickDraft ? { ...state, quickDraft: null } : state;
  }
}
