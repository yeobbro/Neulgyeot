/**
 * 악화 조기경보 점수 — NEWS2 (National Early Warning Score 2, Royal College of Physicians 2017) 방식. docs/DETERIORATION_WATCH.md
 *
 * What this is: the published NEWS2 table applied to the vital signs staff already recorded, shown with every item's
 * value and points so a nurse can check the arithmetic. Plus one personal-baseline rule for a fall in systolic pressure.
 *
 * What this is NOT: a diagnosis, a prediction, an emergency determination, or a replacement for the hospital's own
 * rapid-response / emergency call procedure. No model takes part. A missing item is "not recorded" — it never counts
 * as normal, and the total is then labelled as a partial score.
 *
 * DEMO limits: vitals are synthetic manual-entry records with no device connection; SpO₂ uses NEWS2 "scale 1" only
 * (scale 2 for hypercapnic respiratory failure needs a clinician's prescription per patient and is not supported);
 * the band actions and the blood-pressure-drop thresholds are PROVISIONAL until reviewed by the hospital's clinicians.
 */
import { daysBetween } from "./derive";
import type { Consciousness, Patient, VitalSign } from "./types";

export const DETERIORATION_VERSION = "news2-demo-1";

export const NEWS_ITEMS = ["rr", "spo2", "oxygen", "sbp", "pulse", "consciousness", "temp"] as const;
export type NewsItemKey = (typeof NEWS_ITEMS)[number];
export const NEWS_ITEM_LABEL: Record<NewsItemKey, string> = {
  rr: "호흡수", spo2: "산소포화도", oxygen: "산소 투여", sbp: "수축기 혈압", pulse: "맥박", consciousness: "의식 수준", temp: "체온",
};
const CONSCIOUSNESS_LABEL: Record<Consciousness, string> = { A: "명료(A)", C: "새로운 혼돈(C)", V: "음성 반응(V)", P: "통증 반응(P)", U: "무반응(U)" };

/** NEWS2 chart. Each row: [upper bound inclusive, points]; the last row is the open-ended top range. */
const BANDS: Record<"rr" | "spo2" | "sbp" | "pulse" | "temp", [number, number][]> = {
  rr: [[8, 3], [11, 1], [20, 0], [24, 2], [Infinity, 3]],
  spo2: [[91, 3], [93, 2], [95, 1], [Infinity, 0]],
  sbp: [[90, 3], [100, 2], [110, 1], [219, 0], [Infinity, 3]],
  pulse: [[40, 3], [50, 1], [90, 0], [110, 1], [130, 2], [Infinity, 3]],
  temp: [[35.0, 3], [36.0, 1], [38.0, 0], [39.0, 1], [Infinity, 2]],
};
const points = (key: keyof typeof BANDS, value: number) => BANDS[key].find(([upTo]) => value <= upTo)![1];

export type NewsBand = "데이터 부족" | "낮음 구간" | "낮음-중간 구간" | "중간 구간" | "높음 구간";
/** What the NEWS2 chart asks for at each band, worded as a prompt to staff. PROVISIONAL wording — the hospital sets its own response. */
export const NEWS_BAND_PROMPT: Record<NewsBand, string> = {
  "데이터 부족": "점수를 낼 만큼 기록이 없습니다. 활력징후를 측정해 기록해 주세요.",
  "낮음 구간": "정해진 주기대로 측정을 이어 갑니다.",
  "낮음-중간 구간": "한 항목이 3점입니다. 담당 간호사가 환자를 직접 확인하고 의사 보고 여부를 정합니다.",
  "중간 구간": "담당 간호사가 지금 환자를 확인하고 의사에게 알립니다. 측정 주기를 줄입니다.",
  "높음 구간": "병원의 응급 대응 절차에 따라 즉시 의사에게 알립니다. 이 화면은 그 절차를 대신하지 않습니다.",
};

export interface NewsItem { key: NewsItemKey; label: string; value: string | null; points: number | null }
export interface NewsScore {
  version: string;
  vitalId: string;
  at: string;
  items: NewsItem[];
  /** Sum over recorded items only. */
  total: number;
  recorded: number;
  missing: NewsItemKey[];
  complete: boolean;
  band: NewsBand;
}

/** Fewer recorded items than this → no band at all. */
export const MIN_ITEMS_FOR_BAND = 3;

export function newsScore(v: VitalSign): NewsScore {
  const num = (key: keyof typeof BANDS, value: number | null | undefined, show: (n: number) => string): NewsItem =>
    value === null || value === undefined ? { key, label: NEWS_ITEM_LABEL[key], value: null, points: null } : { key, label: NEWS_ITEM_LABEL[key], value: show(value), points: points(key, value) };
  const items: NewsItem[] = [
    num("rr", v.rr, (n) => `${n}회/분`),
    num("spo2", v.spo2, (n) => `${n}%`),
    v.onOxygen === null || v.onOxygen === undefined
      ? { key: "oxygen", label: NEWS_ITEM_LABEL.oxygen, value: null, points: null }
      : { key: "oxygen", label: NEWS_ITEM_LABEL.oxygen, value: v.onOxygen ? "투여 중" : "없음(실내 공기)", points: v.onOxygen ? 2 : 0 },
    num("sbp", v.sbp, (n) => `${n}mmHg`),
    num("pulse", v.pulse, (n) => `${n}회/분`),
    v.consciousness === null || v.consciousness === undefined
      ? { key: "consciousness", label: NEWS_ITEM_LABEL.consciousness, value: null, points: null }
      : { key: "consciousness", label: NEWS_ITEM_LABEL.consciousness, value: CONSCIOUSNESS_LABEL[v.consciousness], points: v.consciousness === "A" ? 0 : 3 },
    num("temp", v.temp, (n) => `${n.toFixed(1)}℃`),
  ];
  const scored = items.filter((i) => i.points !== null);
  const total = scored.reduce((s, i) => s + (i.points as number), 0);
  const missing = items.filter((i) => i.points === null).map((i) => i.key);
  const band: NewsBand =
    scored.length < MIN_ITEMS_FOR_BAND ? "데이터 부족" : total >= 7 ? "높음 구간" : total >= 5 ? "중간 구간" : scored.some((i) => i.points === 3) ? "낮음-중간 구간" : "낮음 구간";
  return { version: DETERIORATION_VERSION, vitalId: v.id, at: v.at, items, total, recorded: scored.length, missing, complete: missing.length === 0, band };
}

/** PROVISIONAL — 의료진 검토 전 임시 기준. */
export const BP_DROP_RULES = {
  reviewed: false,
  /** Earlier readings used as "usual": the same person's own, within this many days. */
  baselineDays: 14,
  minBaselineReadings: 3,
  /** Both must hold: at least this many mmHg below usual … */
  dropMmHg: 20,
  /** … and at least this share of usual. */
  dropRatio: 0.15,
} as const;

export interface BpDrop { latest: number; usual: number; dropMmHg: number; dropPct: number; baselineReadings: number; latestVitalId: string }

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Latest systolic pressure versus the median of the same person's earlier readings. null = no drop, or not enough history. */
export function bpDrop(vitals: VitalSign[]): BpDrop | null {
  const withBp = vitals.filter((v) => v.sbp !== null);
  const last = withBp[withBp.length - 1];
  if (!last) return null;
  const day = last.at.slice(0, 10);
  const earlier = withBp.slice(0, -1).filter((v) => daysBetween(v.at.slice(0, 10), day) <= BP_DROP_RULES.baselineDays).map((v) => v.sbp as number);
  if (earlier.length < BP_DROP_RULES.minBaselineReadings) return null;
  const usual = Math.round(median(earlier));
  const drop = usual - (last.sbp as number);
  if (drop < BP_DROP_RULES.dropMmHg || drop / usual < BP_DROP_RULES.dropRatio) return null;
  return { latest: last.sbp as number, usual, dropMmHg: drop, dropPct: Math.round((drop / usual) * 100), baselineReadings: earlier.length, latestVitalId: last.id };
}

const hasAny = (v: VitalSign) => v.sbp !== null || v.pulse !== null || v.temp !== null || v.spo2 !== null || (v.rr ?? null) !== null;

/** A reading older than this (hours) is shown as stale rather than as the current state. */
export const STALE_AFTER_HOURS = 24;
/** Both are local (KST) clock strings "YYYY-MM-DDTHH:MM…"; compare the wall-clock part only. */
const wall = (iso: string) => Date.parse(`${iso.slice(0, 16)}:00Z`);
const hoursBetween = (fromIso: string, toIso: string) => (wall(toIso) - wall(fromIso)) / 3_600_000;

export interface DeteriorationView {
  patientId: string;
  /** null = no vital sign on record at all. */
  score: NewsScore | null;
  previous: NewsScore | null;
  /** total − previous total, only when both are complete on the same items. */
  change: number | null;
  bpDrop: BpDrop | null;
  stale: boolean;
  hoursSince: number | null;
  /** true when a staff member should look now: 중간/높음 band, a single 3-point item, or a pressure drop — and the reading is not stale. */
  needsCheck: boolean;
  /** Plain sentences, each naming the record value it came from. */
  reasons: string[];
}

export function deteriorationFor(p: Patient, nowIso: string): DeteriorationView {
  const recorded = p.vitals.filter(hasAny);
  const last = recorded[recorded.length - 1] ?? null;
  const prev = recorded[recorded.length - 2] ?? null;
  const score = last ? newsScore(last) : null;
  const previous = prev ? newsScore(prev) : null;
  const sameItems = score && previous && score.missing.join() === previous.missing.join();
  const drop = bpDrop(recorded);
  const hoursSince = last ? Math.max(0, Math.round(hoursBetween(last.at, nowIso))) : null;
  const stale = hoursSince !== null && hoursSince > STALE_AFTER_HOURS;
  const reasons: string[] = [];
  if (score) {
    for (const i of score.items) if (i.points) reasons.push(`${i.label} ${i.value} → ${i.points}점`);
    if (score.missing.length) reasons.push(`기록 없음: ${score.missing.map((k) => NEWS_ITEM_LABEL[k]).join(", ")} (정상으로 계산하지 않음)`);
  }
  if (drop) reasons.push(`수축기 혈압 ${drop.latest}mmHg — 본인 평소(직전 ${drop.baselineReadings}회 중앙값 ${drop.usual}mmHg)보다 ${drop.dropMmHg}mmHg(${drop.dropPct}%) 낮음`);
  const flagged = Boolean(score && (score.band === "중간 구간" || score.band === "높음 구간" || score.band === "낮음-중간 구간")) || Boolean(drop);
  return { patientId: p.id, score, previous, change: sameItems ? score!.total - previous!.total : null, bpDrop: drop, stale, hoursSince, needsCheck: flagged && !stale, reasons };
}

const BAND_ORDER: NewsBand[] = ["높음 구간", "중간 구간", "낮음-중간 구간", "낮음 구간", "데이터 부족"];

/** Ward list order: band first, then pressure drop, then total. Stale and unrecorded readings go last but stay listed. */
export function deteriorationBoard(patients: Patient[], nowIso: string): DeteriorationView[] {
  const rank = (d: DeteriorationView) => (d.score && !d.stale ? BAND_ORDER.indexOf(d.score.band) : BAND_ORDER.length);
  return patients
    .map((p) => deteriorationFor(p, nowIso))
    .sort((a, b) => rank(a) - rank(b) || Number(Boolean(b.bpDrop)) - Number(Boolean(a.bpDrop)) || (b.score?.total ?? -1) - (a.score?.total ?? -1) || a.patientId.localeCompare(b.patientId));
}
