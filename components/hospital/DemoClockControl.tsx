"use client";

import { DEMO_SHIFT_MAX_MIN, DEMO_SHIFT_STEP_MIN, demoClock } from "@/lib/demo/clock";
import { useHospital } from "./HospitalContext";

/** 시연용 시계 — moves the demo "now" forward within the demo day. Derived views change; no record is touched. */
export function DemoClockControl() {
  const { state, dispatch } = useHospital();
  const clock = demoClock(state.demoShiftMin);
  return (
    <span className="demo-clock" role="group" aria-label="시연용 시계">
      <span>
        시연 시계 <strong className="mono" aria-live="polite">{clock.hhmm}</strong>
        {clock.shiftMin > 0 ? <span> (+{clock.shiftMin / 60}시간)</span> : null}
      </span>
      <button type="button" className="btn btn-sm" disabled={clock.shiftMin >= DEMO_SHIFT_MAX_MIN} onClick={() => dispatch({ type: "setDemoShift", shiftMin: clock.shiftMin + DEMO_SHIFT_STEP_MIN })}>
        +1시간
      </button>
      <button type="button" className="btn btn-sm" disabled={clock.shiftMin === 0} onClick={() => dispatch({ type: "setDemoShift", shiftMin: 0 })}>
        처음으로
      </button>
      <span className="hint">시간만 흐르고 기록은 바뀌지 않습니다</span>
    </span>
  );
}
