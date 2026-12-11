/* Multi-class & grade-level aggregation, cross-class comparison, and JSON export/import helpers. */
import { aggregateStudentResults } from "./aggregate";
import type {
  AnswerKeyQuestion,
  AssessmentExportPayload,
  ClassAggregated,
  ClassBatch,
  ClassComparisonMetric,
  GradeComparison,
  QuestionComparisonRow,
  StrandComparisonRow,
  StudentResult,
} from "./types";

const KEITSZ_CLASS_ORDER = ["信", "望", "愛", "德", "智", "仁", "義", "禮"];

export function studentPracticeKey(student: Pick<StudentResult, "student_name" | "class_name">): string {
  return student.class_name ? `${student.class_name}::${student.student_name}` : student.student_name;
}

export function formatStudentDisplayName(student: Pick<StudentResult, "student_name" | "class_name">, showClass: boolean): string {
  return showClass && student.class_name ? `[${student.class_name}] ${student.student_name}` : student.student_name;
}

export function sortClassNames(names: string[]): string[] {
  const rankSuffix = (name: string): number => {
    for (let i = 0; i < KEITSZ_CLASS_ORDER.length; i++) {
      if (name.endsWith(KEITSZ_CLASS_ORDER[i])) return i;
    }
    return 999;
  };
  return [...names].sort((a, b) => {
    const ra = rankSuffix(a);
    const rb = rankSuffix(b);
    if (ra !== rb) return ra - rb;
    return a.localeCompare(b, "zh-Hant", { numeric: true });
  });
}

export function mergeExpectedQuestions(batches: ClassBatch[]): string[] | undefined {
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const batch of batches) {
    for (const ref of batch.expectedQuestions || []) {
      const key = String(ref || "").trim();
      if (key && !seen.has(key)) {
        seen.add(key);
        ordered.push(key);
      }
    }
  }
  return ordered.length ? ordered : undefined;
}

export interface GradeSummary {
  classNames: string[];
  byClass: Record<string, ClassAggregated>;
  gradeAgg: ClassAggregated;
  comparison: GradeComparison;
}

export function buildGradeSummary(batches: ClassBatch[]): GradeSummary {
  const sortedBatches = [...batches].sort((a, b) => {
    const sorted = sortClassNames([a.className, b.className]);
    return sorted[0] === a.className ? -1 : 1;
  });
  const classNames = sortedBatches.map(b => b.className);
  const expectedQuestions = mergeExpectedQuestions(sortedBatches);

  const byClass: Record<string, ClassAggregated> = {};
  const allStudents: StudentResult[] = [];

  for (const batch of sortedBatches) {
    const normalizedStudents = batch.studentResults.map((student, index) => ({
      ...student,
      class_name: student.class_name || batch.className,
      student_index: student.student_index || index + 1,
    }));
    byClass[batch.className] = aggregateStudentResults(
      normalizedStudents,
      batch.expectedQuestions?.length ? batch.expectedQuestions : expectedQuestions,
    );
    allStudents.push(...normalizedStudents);
  }

  const gradeAgg = aggregateStudentResults(allStudents, expectedQuestions);

  const classMetrics: ClassComparisonMetric[] = sortedBatches.map(batch => {
    const agg = byClass[batch.className];
    const valid = Math.max(agg.valid_students, 0);
    const dist = agg.class_distribution || {};
    const excellentCount = dist["優秀(≥85%)"] || 0;
    const goodCount = dist["良好(70-84%)"] || 0;
    const avgCount = dist["一般(55-69%)"] || 0;
    const needAttentionCount = dist["需要改善(<55%)"] || 0;
    const goodOrAboveCount = excellentCount + goodCount;
    const passCount = excellentCount + goodCount + avgCount;
    const pct = (count: number) => (valid ? Math.round((1000 * count) / valid) / 10 : 0);

    return {
      className: batch.className,
      totalStudents: agg.total_students,
      validStudents: agg.valid_students,
      average: agg.class_average,
      excellentCount,
      excellentRate: pct(excellentCount),
      goodOrAboveCount,
      goodOrAboveRate: pct(goodOrAboveCount),
      passCount,
      passRate: pct(passCount),
      needAttentionCount,
      needAttentionRate: pct(needAttentionCount),
      weakQuestionCount: agg.weak_questions.length,
      distribution: dist,
    };
  });

  const strandRows: StrandComparisonRow[] = gradeAgg.strand_stats.map(gradeStrand => {
    const rowByClass: Record<string, number | null> = {};
    for (const className of classNames) {
      const found = byClass[className]?.strand_stats.find(s => s.strand === gradeStrand.strand);
      rowByClass[className] = found ? found.class_average_rate : null;
    }
    return {
      strand: gradeStrand.strand,
      gradeRate: gradeStrand.class_average_rate,
      byClass: rowByClass,
    };
  });

  const questionRows: QuestionComparisonRow[] = gradeAgg.question_stats.map(gradeQ => {
    const rowByClass: Record<string, number | null> = {};
    const rates: number[] = [];
    for (const className of classNames) {
      const found = byClass[className]?.question_stats.find(q => q.question_ref === gradeQ.question_ref);
      const rate = found ? found.class_correct_rate : null;
      rowByClass[className] = rate;
      if (rate !== null) rates.push(rate);
    }
    const spread = rates.length >= 2 ? Math.max(...rates) - Math.min(...rates) : 0;
    return {
      question_ref: gradeQ.question_ref,
      topic: gradeQ.topic,
      strand: gradeQ.strand,
      gradeRate: gradeQ.class_correct_rate,
      byClass: rowByClass,
      spread,
      isCommonWeak: gradeQ.class_correct_rate < 60,
      isClassGap: spread >= 25,
    };
  });

  return {
    classNames,
    byClass,
    gradeAgg,
    comparison: {
      classNames,
      classMetrics,
      strandRows,
      questionRows,
    },
  };
}

export function buildExportPayload(params: {
  grade: string;
  assessmentLabel: string;
  classes: ClassBatch[];
  answerKey?: AnswerKeyQuestion[];
  excludedRefs?: string[];
}): AssessmentExportPayload {
  return {
    format: "keitsz-math-analyzer",
    version: 1,
    exportedAt: new Date().toISOString(),
    grade: params.grade,
    assessmentLabel: params.assessmentLabel,
    answerKey: params.answerKey?.length ? params.answerKey : undefined,
    excludedRefs: params.excludedRefs?.length ? params.excludedRefs : undefined,
    classes: params.classes,
  };
}

export function downloadJsonFile(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function parseAssessmentJson(rawText: string): AssessmentExportPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("檔案不是有效的 JSON 格式。");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("JSON 內容格式不正確。");
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.format !== "keitsz-math-analyzer" || !Array.isArray(obj.classes) || !obj.classes.length) {
    throw new Error("此檔案不是本系統匯出的班級／全級分析數據檔。");
  }

  const grade = typeof obj.grade === "string" && obj.grade.trim() ? obj.grade.trim() : "P4";
  const assessmentLabel = typeof obj.assessmentLabel === "string" ? obj.assessmentLabel.trim() : "";
  const classes: ClassBatch[] = [];

  for (const item of obj.classes) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const className = typeof raw.className === "string" && raw.className.trim() ? raw.className.trim() : "";
    const studentResults = Array.isArray(raw.studentResults) ? (raw.studentResults as StudentResult[]) : [];
    if (!className || !studentResults.length) continue;

    const expectedQuestions = Array.isArray(raw.expectedQuestions)
      ? raw.expectedQuestions.map(q => String(q || "").trim()).filter(Boolean)
      : [];

    classes.push({
      className,
      grade: typeof raw.grade === "string" && raw.grade.trim() ? raw.grade.trim() : grade,
      assessmentLabel: typeof raw.assessmentLabel === "string" ? raw.assessmentLabel : assessmentLabel,
      expectedQuestions,
      studentResults: studentResults.map((student, idx) => ({
        ...student,
        class_name: student.class_name || className,
        student_index: student.student_index || idx + 1,
      })),
      insights: raw.insights && typeof raw.insights === "object" ? (raw.insights as ClassBatch["insights"]) : null,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
    });
  }

  if (!classes.length) {
    throw new Error("數據檔中沒有有效的班級學生成績紀錄。");
  }

  return {
    format: "keitsz-math-analyzer",
    version: 1,
    exportedAt: typeof obj.exportedAt === "string" ? obj.exportedAt : new Date().toISOString(),
    grade,
    assessmentLabel,
    answerKey: Array.isArray(obj.answerKey) ? (obj.answerKey as AnswerKeyQuestion[]) : undefined,
    excludedRefs: Array.isArray(obj.excludedRefs) ? obj.excludedRefs.map(String) : undefined,
    classes,
  };
}

export function mergeClassBatches(existing: ClassBatch[], incoming: ClassBatch[]): {
  merged: ClassBatch[];
  added: string[];
  updated: string[];
} {
  const byName = new Map<string, ClassBatch>();
  for (const batch of existing) {
    byName.set(batch.className, batch);
  }
  const added: string[] = [];
  const updated: string[] = [];
  for (const batch of incoming) {
    if (byName.has(batch.className)) {
      updated.push(batch.className);
    } else {
      added.push(batch.className);
    }
    byName.set(batch.className, batch);
  }
  const orderedNames = sortClassNames([...byName.keys()]);
  return {
    merged: orderedNames.map(name => byName.get(name)!),
    added,
    updated,
  };
}
