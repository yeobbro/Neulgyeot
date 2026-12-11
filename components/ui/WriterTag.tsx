import { TEXT_ORIGIN_LABEL, type TextOrigin } from "@/lib/hospital/field-origin";

/** Who fills a field: "emr" = copied from an EMR record, "staff-only" = judgement field no draft ever fills, or a free-text origin. */
export type Writer = "emr" | "emr-changed" | "staff-only" | TextOrigin;

const TEXT: Record<Writer, string> = {
  emr: "EMR 기록에서 가져옴",
  "emr-changed": "EMR 값에서 담당자 변경",
  "staff-only": "담당자가 작성 · 초안 없음",
  ...TEXT_ORIGIN_LABEL
};
const CLASS: Record<Writer, string> = {
  emr: "fact",
  "emr-changed": "staff",
  "staff-only": "staff",
  staff: "staff",
  ai_draft: "auto",
  ai_edited: "staff",
  ai_confirmed: "staff"
};

export function WriterTag({ writer }: { writer: Writer }) {
  return <span className={`origin ${CLASS[writer]}`}>{TEXT[writer]}</span>;
}
