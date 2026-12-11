/**
 * 칸별 작성 주체 (who wrote this field).
 *
 * Free-text fields a local-LLM draft can be applied into remember where their current text came from, so the screen
 * and the printed report never present machine-proposed wording as staff-written before a staff member has looked
 * at it. Judgement fields (assessment choices, requests to the family) are never filled by a draft at all.
 *
 *   undefined / "staff"  typed by staff
 *   "ai_draft"           a local-LLM (or rule-based) draft was applied and nobody has edited or confirmed it yet
 *   "ai_edited"          a draft was applied and staff then changed the text
 *   "ai_confirmed"       a draft was applied and staff confirmed it unchanged
 */
export type TextOrigin = "staff" | "ai_draft" | "ai_edited" | "ai_confirmed";

export const TEXT_ORIGIN_LABEL: Record<TextOrigin, string> = {
  staff: "담당자 작성",
  ai_draft: "초안 적용 · 담당자 확인 전",
  ai_edited: "초안 적용 후 담당자 수정",
  ai_confirmed: "초안 적용 · 담당자 확인함"
};

/** Origin after a staff member types in the field. Clearing the field makes it staff-written again. */
export function originAfterEdit(origin: TextOrigin | undefined, nextText: string): TextOrigin | undefined {
  if (!origin || origin === "staff") return origin;
  return nextText.trim() === "" ? undefined : "ai_edited";
}

/** True while machine-proposed wording is still unreviewed — it must not be approved, sent or printed as final. */
export const needsStaffReview = (origin: TextOrigin | undefined): boolean => origin === "ai_draft";
