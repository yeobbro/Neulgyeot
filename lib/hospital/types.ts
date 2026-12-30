/**
 * Hospital-side domain types for Neulgyeot Hospital (늘곁 요양병원용).
 *
 * All values handled by this prototype are synthetic. These types describe the
 * shape of demo records only; they are not a validated clinical data model.
 */

export type Gender = "남" | "여";
export type AdmissionStatus = "재원" | "퇴원 예정" | "외출·외박";
export type WardId = "2W" | "3W" | "5W";

/** K-ADL item level as recorded: 1 = 자립, 2 = 부분 도움, 3 = 완전 도움 */
export type KAdlLevel = 1 | 2 | 3;

export interface KAdlAssessment {
  eating: KAdlLevel;
  mobility: KAdlLevel;
  toileting: KAdlLevel;
  assessedAt: string; // YYYY-MM-DD
  assessedBy: string;
}

export interface CognitionRecord {
  tool: "K-MMSE";
  score: number | null;
  max: 30;
  assessedAt: string | null;
}

export interface FallRiskRecord {
  tool: "Morse Fall Scale";
  score: number | null;
  assessedAt: string | null;
}

/**
 * Skin observation as recorded by nursing staff. `stage` restates what was written down (0 = no finding);
 * Neulgyeot never infers a stage. Used as history for the "피부·체위 확인 순서" list and, later, as the outcome label.
 */
export type SkinStage = 0 | 1 | 2 | 3 | 4 | "미분류";
export interface SkinCheck {
  id: string;
  at: string; // ISO local (KST)
  site: string | null; // e.g. "천골부"; null when no finding
  stage: SkinStage;
  recordedBy: string;
  /** Set for checks entered through 현장 케어 기록: the "피부 확인" care event this observation belongs to. */
  careEventId?: string;
}

export interface BradenRecord {
  tool: "Braden Scale";
  score: number | null; // 6–23, lower = more risk factors recorded
  assessedAt: string | null;
}

export interface WeightRecord {
  date: string; // YYYY-MM-DD
  kg: number;
}

export interface Diagnosis {
  system: "KCD";
  code: string;
  display: string;
  principal: boolean;
}

export interface Medication {
  id: string;
  name: string;
  dose: string;
  route: "경구" | "피하" | "외용" | "흡입";
  frequency: string;
  startedAt: string;
  /** Record of today's administration entry — presence/status only. */
  todayRecord: "투약 기록 완료" | "기록 없음" | "보류 기록";
}

export type NoteType = "간호" | "요양" | "재활" | "사회복지" | "의사";

export interface CareNote {
  id: string;
  at: string; // ISO local datetime (no timezone; demo clock)
  type: NoteType;
  author: string;
  text: string;
  /** Whether hospital staff have marked the note as appropriate for family sharing. */
  familyShareable: boolean;
}

export interface VitalSign {
  id: string;
  at: string;
  sbp: number | null;
  dbp: number | null;
  pulse: number | null;
  temp: number | null;
  spo2: number | null;
  /** Optional — not every ward records these with each round. Missing means "not recorded", never "normal". */
  rr?: number | null;
  /** ACVPU as recorded by staff: Alert / new Confusion / Voice / Pain / Unresponsive. */
  consciousness?: Consciousness | null;
  /** true = on supplemental oxygen at the time of measurement. */
  onOxygen?: boolean | null;
  source: string;
  recordedBy: string;
}

export type Consciousness = "A" | "C" | "V" | "P" | "U";

/** 연명의료 관련 서류의 조회 결과 기록 (조회 자체는 국가 시스템에서 담당자가 한다 — 여기서는 결과만 적는다). */
export interface AdvanceCareRecord {
  /** 사전연명의료의향서 */
  directive: "등록 확인" | "등록 없음" | "조회 전";
  /** 연명의료계획서 */
  plan: "작성됨" | "작성 안 됨" | "조회 전";
  checkedAt: string | null;
  checkedBy: string | null;
}

/** Explainable change signal versus the person's own synthetic baseline. */
export interface ChangeSignal {
  id: string;
  domain: string;
  title: string;
  value: string;
  baseline: string;
  period: string;
  evidence: string;
  source: string;
  status: "확인 필요" | "관찰 중" | "데이터 부족";
}

export interface DailyLivingRecord {
  date: string;
  mealIntakePct: number | null;
  hydrationMl: number | null;
  sleepHours: number | null;
  activityMinutes: number | null;
  rehabSessions: number;
}

export interface ScheduleItem {
  id: string;
  date: string;
  title: string;
  kind: "진료 예약" | "재활" | "프로그램" | "병원 안내";
}

export type GuardianAuthority = "법정대리인(후견인)" | "환자 지정 보호자" | "권한 확인 전";

export interface Guardian {
  id: string;
  name: string;
  relationship: "배우자" | "자녀" | "형제·자매" | "기타";
  authority: GuardianAuthority;
  phoneMasked: string;
  /** Deterministic mock-delivery outcome for the demo (first attempt). */
  demoDeliveryOutcome: "success" | "fail-first";
}

export interface DischargePlan {
  plannedDate: string | null;
  destination: string;
  socialWorker: string;
  coordinationStatus: "계획 전" | "평가 중" | "연계 준비" | "연계 진행" | "완료";
  municipalityCode: string;
  municipalityName: string;
}

export interface Patient {
  id: string; // synthetic patient id
  name: string;
  initials: string;
  birthDate: string;
  gender: Gender;
  ward: WardId;
  room: string;
  bed: string;
  physician: string;
  primaryNurse: string;
  admissionDate: string;
  status: AdmissionStatus;
  diagnoses: Diagnosis[];
  functionalNote: string;
  kAdl: KAdlAssessment[]; // most recent last
  cognition: CognitionRecord;
  fallRisk: FallRiskRecord;
  /** Optional until every site records them: skin observations, Braden score, monthly weight. */
  skinChecks?: SkinCheck[];
  braden?: BradenRecord;
  weights?: WeightRecord[];
  advanceCare?: AdvanceCareRecord;
  medications: Medication[];
  notes: CareNote[];
  vitals: VitalSign[]; // chronological
  signals: ChangeSignal[];
  dailyLiving: DailyLivingRecord[];
  schedule: ScheduleItem[];
  guardians: Guardian[];
  discharge: DischargePlan;
}

export interface Ward {
  id: WardId;
  name: string;
  floor: string;
  rooms: { room: string; beds: string[] }[];
}

export const K_ADL_LABEL: Record<KAdlLevel, string> = {
  1: "자립",
  2: "부분 도움",
  3: "완전 도움"
};
