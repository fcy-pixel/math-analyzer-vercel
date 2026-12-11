import type { AnswerKeyQuestion, QuestionResult } from "./types";

function cleanAnswer(value: unknown): string {
  return String(value ?? "").normalize("NFKC").trim().replace(/\s+/g, " ");
}

export function questionRefKey(value: unknown): string {
  return cleanAnswer(value).toLowerCase()
    .replace(/^(?:第|q(?:uestion)?[.\s]*)\s*(?=\d)/, "")
    .replace(/^(\d+)\s*題(?=\s*\(|\s*$)/, "$1")
    .replace(/\s+/g, "")
    .replace(/[.。:：、]+$/, "")
    .replace(/^(\d+)\.?([a-z])$/, "$1($2)");
}

function numericAnswer(text: string) {
  const normalized = text.replace(/[−–]/g, "-").replace(/⁄/g, "/").replace(/\s*又\s*/g, " ");
  const match = normalized.match(/^([+-]?(?:\d+\s+)?\d+\s*\/\s*\d+|[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|[+-]?\.\d+)\s*([a-zµ°%\p{Script=Han}]+[23]?)?$/iu);
  if (!match || match[1].length > 100) return null;
  const [, value, unit = ""] = match;
  const fraction = value.match(/^([+-]?)(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/);
  if (fraction) {
    const [, sign, whole, numerator, denominator] = fraction;
    const den = BigInt(denominator);
    if (!den) return null;
    const num = BigInt(numerator);
    let a = num;
    let b = den;
    while (b) [a, b] = [b, a % b];
    return { num: (BigInt(whole ?? "0") * den + num) * (sign === "-" ? BigInt(-1) : BigInt(1)), den, unit, reduced: a === BigInt(1) };
  }
  const [whole, decimal = ""] = value.replace(/,/g, "").split(".");
  return { num: BigInt(`${whole}${decimal}`), den: BigInt(10) ** BigInt(decimal.length), unit, reduced: true };
}

/** Compare a complete scalar answer. Leave formats such as lists and conversions to the marking scheme. */
export function compareFinalAnswers(student: unknown, expected: unknown): boolean | undefined {
  const a = cleanAnswer(student);
  const b = cleanAnswer(expected);
  if (!a || !b) return undefined;
  if (a === b) return true;
  if (/^[A-D]$/i.test(a) && /^[A-D]$/i.test(b)) return a.toUpperCase() === b.toUpperCase();
  const left = numericAnswer(a);
  const right = numericAnswer(b);
  if (!left || !right || left.unit !== right.unit) return undefined;
  if (left.num * right.den !== right.num * left.den) return false;
  return left.reduced ? true : undefined;
}

export function normalizeTeacherPenMark(value: unknown): "tick" | "cross" | "partial" | "none" {
  const raw = String(value ?? "").trim().toLowerCase();
  if (raw === "tick" || raw === "✓" || raw === "✔" || raw === "correct" || raw === "對" || raw === "剔") return "tick";
  if (raw === "cross" || raw === "✗" || raw === "✘" || raw === "×" || raw === "x" || raw === "wrong" || raw === "錯" || raw === "交叉") return "cross";
  if (raw === "partial" || raw === "half" || raw === "半剔" || raw === "部分分") return "partial";
  return "none";
}

export function mergeQuestionResults(questions: Record<string, unknown>[]) {
  const byRef = new Map<string, Record<string, unknown>>();
  for (const question of questions) {
    const ref = questionRefKey(question.question_ref);
    if (!ref) continue;
    const previous = byRef.get(ref);
    if (!previous) {
      byRef.set(ref, question);
      continue;
    }
    if (previous.error_type === "辨識不一致") continue;
    if (question.error_type === "辨識不一致") {
      byRef.set(ref, question);
      continue;
    }
    const prevMark = normalizeTeacherPenMark(previous.teacher_mark);
    const nextMark = normalizeTeacherPenMark(question.teacher_mark);
    if (prevMark !== "none" && nextMark !== "none" && prevMark !== nextMark) {
      byRef.set(ref, { ...previous, error_type: "辨識不一致" });
      continue;
    }
    if (prevMark === "none" && nextMark !== "none") {
      byRef.set(ref, question);
      continue;
    }
    const earlierAnswer = cleanAnswer(previous.student_answer);
    const laterAnswer = cleanAnswer(question.student_answer);
    if (earlierAnswer && laterAnswer && compareFinalAnswers(earlierAnswer, laterAnswer) !== true) {
      byRef.set(ref, { ...previous, error_type: "辨識不一致" });
    } else if (!earlierAnswer && (laterAnswer || question.error_type === "未作答")) {
      byRef.set(ref, question);
    }
  }
  return byRef;
}



export interface QuestionReviewIssue {
  question: AnswerKeyQuestion;
  reason: string;
  extractedAnswer: string;
  marksPossible: number;
}

export function partitionQuestionResults(answerKey: AnswerKeyQuestion[], questions: Record<string, unknown>[]) {
  const byRef = mergeQuestionResults(questions);
  const pending: QuestionReviewIssue[] = [];
  const confirmed: QuestionResult[] = [];
  for (const expected of answerKey) {
    const question = byRef.get(questionRefKey(expected.question_ref));
    const extractedAnswer = cleanAnswer(question?.student_answer);
    const reportedPossible = Number(question?.marks_possible);
    const marksPossible = expected.marks ?? (Number.isFinite(reportedPossible) && reportedPossible > 0 ? reportedPossible : 1);
    const penMark = normalizeTeacherPenMark(question?.teacher_mark);
    const hasTeacherPenMark = penMark === "tick" || penMark === "cross" || penMark === "partial";
    let reason = "";
    if (!question) reason = "AI 未能找到這一題";
    else if (question.error_type === "辨識不一致") reason = "AI 辨識結果不一致";
    else if (!hasTeacherPenMark && (question.error_type === "未能辨識" || (!extractedAnswer && question.error_type !== "未作答"))) reason = "看不清學生作答";
    else if (typeof question.marks_awarded !== "number" || !Number.isFinite(question.marks_awarded) || question.marks_awarded < 0 || question.marks_awarded > marksPossible) reason = "得分資料有誤";

    if (reason) {
      pending.push({ question: expected, reason, extractedAnswer, marksPossible });
      continue;
    }
    confirmed.push({ ...question, question_ref: expected.question_ref } as unknown as QuestionResult);
  }
  return { confirmed, pending };
}
