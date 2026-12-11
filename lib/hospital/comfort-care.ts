/**
 * 임종기 돌봄 체크리스트 — docs/DETERIORATION_WATCH.md §4.
 *
 * The system NEVER predicts or suggests that a patient is dying. A staff member starts the checklist after the care
 * team's own judgement, and can end it at any time. The items are coordination and record-keeping steps only — no
 * treatment, medication or withdrawal decision appears here; those stay with the physician and the statutory
 * 연명의료결정 procedure. The demo keeps the state in memory.
 */
import type { AdvanceCareRecord, Patient } from "./types";

export const COMFORT_ITEMS = [
  { id: "directive", label: "연명의료 관련 서류 조회 결과 확인", help: "사전연명의료의향서·연명의료계획서 등록 여부. 조회는 담당자가 국가 시스템에서 직접 합니다." },
  { id: "physician", label: "담당 의사의 임종 과정 판단·설명 기록 확인", help: "판단과 설명은 의사가 하고, 여기서는 기록이 있는지만 확인합니다." },
  { id: "contacts", label: "보호자 연락 순서와 연락처 확인", help: "야간에 먼저 연락할 사람, 연락이 닿지 않을 때의 다음 사람." },
  { id: "family_talk", label: "가족 면담과 돌봄 희망 사항 기록", help: "환자·가족이 바라는 것(머무는 곳, 함께 있을 사람)을 적습니다." },
  { id: "comfort_plan", label: "통증·불편 증상 관찰 계획 기록", help: "관찰 주기와 보고 기준. 처방은 의사가 합니다." },
  { id: "visit", label: "가족 면회·임종실 이용 안내", help: "면회 시간 예외, 1인실·임종실 이용 가능 여부." },
  { id: "spiritual", label: "종교·영적 돌봄 요청 확인", help: "원하는 경우에만. 요청이 없다는 것도 기록입니다." },
  { id: "after", label: "임종 후 절차 안내 자료 전달", help: "사망진단서 발급, 장례 절차 안내, 유품 인계." },
] as const;
export type ComfortItemId = (typeof COMFORT_ITEMS)[number]["id"];

export interface ComfortCareState { startedAt: string; startedBy: string; done: ComfortItemId[] }

export function comfortProgress(c: ComfortCareState | undefined): { active: boolean; done: number; total: number; remaining: string[] } {
  const total = COMFORT_ITEMS.length;
  if (!c) return { active: false, done: 0, total, remaining: [] };
  return { active: true, done: c.done.length, total, remaining: COMFORT_ITEMS.filter((i) => !c.done.includes(i.id)).map((i) => i.label) };
}

/** One line for the advance-care record. "조회 전" is shown as such — never as "없음". */
export function advanceCareSummary(p: Patient): { text: string; needsLookup: boolean } {
  const a: AdvanceCareRecord | undefined = p.advanceCare;
  if (!a || (a.directive === "조회 전" && a.plan === "조회 전")) return { text: "연명의료 관련 서류: 조회 기록 없음", needsLookup: true };
  return {
    text: `사전연명의료의향서 ${a.directive} · 연명의료계획서 ${a.plan}${a.checkedAt ? ` (조회 ${a.checkedAt}${a.checkedBy ? ` · ${a.checkedBy}` : ""})` : ""}`,
    needsLookup: a.directive === "조회 전" || a.plan === "조회 전",
  };
}
