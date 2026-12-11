/**
 * Deterministic demo clock. Simulated events advance a tick counter instead of
 * reading the wall clock, so demo runs and tests are reproducible.
 * Base: 2026-11-03 14:00 KST, +3 minutes per tick.
 */
const BASE_MINUTES = 14 * 60;

export function demoNow(tick: number): string {
  const total = BASE_MINUTES + tick * 3;
  const dayOffset = Math.floor(total / (24 * 60));
  const minutes = total % (24 * 60);
  const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
  const mm = String(minutes % 60).padStart(2, "0");
  const day = String(3 + dayOffset).padStart(2, "0");
  return `2026-11-${day}T${hh}:${mm}:00+09:00`;
}

export function formatKst(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  if (!m) return iso || "—";
  return `${m[1]}.${m[2]}.${m[3]} ${m[4]}:${m[5]}`;
}

/**
 * 시연용 시계 (demo time shift). The demo day starts at 14:00 KST; a presenter can move the clock forward within the
 * same day so time-dependent screens (care timeline "기록 누락", next-action card) can be shown changing. It only
 * changes what "now" means for derived views — no record is created, edited or removed by moving the clock.
 */
export const DEMO_DAY = "2026-11-03";
export const DEMO_SHIFT_STEP_MIN = 60;
/** 14:00 + 480 min = 22:00, the last planned care slot of the day is 21:00. */
export const DEMO_SHIFT_MAX_MIN = 480;

export interface DemoClock {
  /** ISO with +09:00 offset. */
  now: string;
  /** YYYY-MM-DD */
  today: string;
  /** HH:MM */
  hhmm: string;
  shiftMin: number;
}

export function clampShift(min: number): number {
  if (!Number.isFinite(min)) return 0;
  return Math.max(0, Math.min(DEMO_SHIFT_MAX_MIN, Math.round(min)));
}

export function demoClock(shiftMin = 0): DemoClock {
  const s = clampShift(shiftMin);
  const total = BASE_MINUTES + s;
  const hhmm = `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  return { now: `${DEMO_DAY}T${hhmm}:00+09:00`, today: DEMO_DAY, hhmm, shiftMin: s };
}
