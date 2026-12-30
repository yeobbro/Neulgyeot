/**
 * 피부 확인 입력 (skin-check entry) — turns what a staff member writes down at the bedside into SkinCheck records.
 *
 * Rules:
 *  - A skin check is always attached to one "피부 확인" care-tag event (who / when / how it was captured live there).
 *  - Neulgyeot never infers a stage. Only a nurse may write a stage (1–4); every other role can record
 *    "변화 없음" or "변화 있음" — the latter is stored as "미분류" until a nurse records the stage.
 *  - Corrections stay append-only: when the care event is voided, its skin checks stop counting (nothing is deleted).
 *  - The observation is stored apart from the event's free-text notes, so it never leaks into family-facing views.
 */
import type { CareEvent, Staff, StaffRole } from "../care/types";
import type { Patient, SkinCheck, SkinStage } from "./types";

export const SKIN_SITES = [
  "천골부", "꼬리뼈", "좌측 엉덩이 옆", "우측 엉덩이 옆", "좌측 발뒤꿈치", "우측 발뒤꿈치",
  "좌측 복사뼈", "우측 복사뼈", "뒤통수", "어깨뼈", "팔꿈치", "기타"
] as const;
export type SkinSite = (typeof SKIN_SITES)[number];

/** Stages a nurse can write down for a finding (0 = "변화 없음" is a separate choice, never a finding). */
export const SKIN_FINDING_STAGES: readonly Exclude<SkinStage, 0>[] = [1, 2, 3, 4, "미분류"];
export const SKIN_STAGE_LABEL = (s: SkinStage): string => (s === "미분류" ? "미분류" : s === 0 ? "변화 없음" : `${s}단계`);

export const SKIN_STAGE_ROLES: readonly StaffRole[] = ["간호사"];
export const canRecordStage = (role: StaffRole): boolean => SKIN_STAGE_ROLES.includes(role);

export const MAX_SKIN_FINDINGS = 6;

export type SkinEntryError =
  | "SKIN_NOT_SKIN_EVENT"
  | "SKIN_FINDING_REQUIRED"
  | "SKIN_NONE_WITH_FINDINGS"
  | "SKIN_SITE_INVALID"
  | "SKIN_SITE_DUPLICATE"
  | "SKIN_STAGE_INVALID"
  | "SKIN_STAGE_ROLE"
  | "SKIN_TOO_MANY";

export const SKIN_ENTRY_ERROR_TEXT: Record<SkinEntryError, string> = {
  SKIN_NOT_SKIN_EVENT: "피부 확인 기록에만 피부 상태를 남길 수 있어요.",
  SKIN_FINDING_REQUIRED: "변화가 보이는 부위를 하나 이상 선택해 주세요.",
  SKIN_NONE_WITH_FINDINGS: "'변화 없음'에는 부위를 함께 남길 수 없어요.",
  SKIN_SITE_INVALID: "부위를 목록에서 선택해 주세요.",
  SKIN_SITE_DUPLICATE: "같은 부위가 두 번 선택됐어요.",
  SKIN_STAGE_INVALID: "단계를 선택해 주세요.",
  SKIN_STAGE_ROLE: "단계는 간호사만 기록할 수 있어요. '변화 있음'으로 남기고 간호사에게 알려 주세요.",
  SKIN_TOO_MANY: `한 번에 ${MAX_SKIN_FINDINGS}곳까지 기록할 수 있어요.`
};

export interface SkinFindingInput { site: string; stage: SkinStage }
export interface SkinEntryInput {
  result: "none" | "finding";
  findings: SkinFindingInput[];
}

export type SkinEntryResult = { ok: true; value: SkinCheck[] } | { ok: false; error: SkinEntryError };
const fail = (error: SkinEntryError): SkinEntryResult => ({ ok: false, error });

/** Validate the form only (no event needed) — lets the UI refuse before a care event is created. */
export function validateSkinEntry(input: SkinEntryInput, role: StaffRole): SkinEntryError | null {
  if (input.result === "none") return input.findings.length ? "SKIN_NONE_WITH_FINDINGS" : null;
  if (input.findings.length === 0) return "SKIN_FINDING_REQUIRED";
  if (input.findings.length > MAX_SKIN_FINDINGS) return "SKIN_TOO_MANY";
  const seen = new Set<string>();
  for (const f of input.findings) {
    if (!(SKIN_SITES as readonly string[]).includes(f.site)) return "SKIN_SITE_INVALID";
    if (seen.has(f.site)) return "SKIN_SITE_DUPLICATE";
    seen.add(f.site);
    if (!(SKIN_FINDING_STAGES as readonly SkinStage[]).includes(f.stage)) return "SKIN_STAGE_INVALID";
    if (f.stage !== "미분류" && !canRecordStage(role)) return "SKIN_STAGE_ROLE";
  }
  return null;
}

/** Build the SkinCheck records for one accepted "피부 확인" care event. */
export function buildSkinChecks(input: SkinEntryInput, event: CareEvent, staff: Staff): SkinEntryResult {
  if (event.care_type !== "skin_check") return fail("SKIN_NOT_SKIN_EVENT");
  const error = validateSkinEntry(input, staff.role);
  if (error) return fail(error);
  const base = { at: event.performed_at.slice(0, 16), recordedBy: staff.name, careEventId: event.care_event_id };
  if (input.result === "none") return { ok: true, value: [{ ...base, id: `${event.care_event_id}-S1`, site: null, stage: 0 }] };
  return { ok: true, value: input.findings.map((f, i) => ({ ...base, id: `${event.care_event_id}-S${i + 1}`, site: f.site, stage: f.stage })) };
}

/** One-line restatement for staff-facing tables and the audit trail. */
export function skinChecksSummary(checks: SkinCheck[]): string {
  if (checks.length === 0) return "";
  if (checks.every((c) => c.stage === 0)) return "변화 없음";
  return checks.filter((c) => c.stage !== 0).map((c) => `${c.site ?? "부위 미기재"} ${SKIN_STAGE_LABEL(c.stage)}`).join(", ");
}

/** Entered skin checks whose care event still stands (a voided event takes its skin checks with it). */
export function activeSkinChecks(entered: SkinCheck[], events: CareEvent[]): SkinCheck[] {
  const standing = new Set(events.filter((e) => e.confirmation_status !== "voided").map((e) => e.care_event_id));
  return entered.filter((c) => c.careEventId !== undefined && standing.has(c.careEventId));
}

/** Patients with their on-file skin checks plus the ones entered in this session, oldest first. */
export function withEnteredSkinChecks(patients: Patient[], entered: Record<string, SkinCheck[]>, events: CareEvent[]): Patient[] {
  return patients.map((p) => {
    const extra = activeSkinChecks(entered[p.id] ?? [], events);
    if (extra.length === 0) return p;
    return { ...p, skinChecks: [...(p.skinChecks ?? []), ...extra].sort((a, b) => a.at.localeCompare(b.at)) };
  });
}

/**
 * Skin checks waiting to be entered again after a correction voided their care event (drives the "다시 입력" notice; changes no record).
 * A correction adds what it dropped; any new skin check for the resident clears the list.
 */
export function nextSkinReentry(waiting: SkinCheck[], entered: SkinCheck[], upsert: CareEvent[], hasNewChecks: boolean): SkinCheck[] {
  if (hasNewChecks) return [];
  const voided = new Set(upsert.filter((e) => e.confirmation_status === "voided").map((e) => e.care_event_id));
  const dropped = entered.filter((c) => c.careEventId !== undefined && voided.has(c.careEventId));
  return dropped.length ? [...waiting, ...dropped] : waiting;
}

/** Staff-facing notice for skin checks dropped by a correction. Restates what was recorded; suggests no stage. */
export function skinReentryText(dropped: SkinCheck[], role: StaffRole): string {
  const base = `기록을 수정해서 피부 상태(${skinChecksSummary(dropped)})가 확인 순서 표에서 빠졌어요.`;
  return canRecordStage(role)
    ? `${base} 피부 상태가 맞는 기록이었다면 '피부 확인'으로 다시 입력해 주세요.`
    : `${base} 피부 상태가 맞는 기록이었다면 '피부 확인'으로 다시 입력하고, 단계는 간호사에게 확인을 요청해 주세요.`;
}
