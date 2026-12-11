/* Cloud shared assessments list & creation (Cloudflare D1). */
import { NextRequest, NextResponse } from "next/server";
import { getActorLabel, getAdminSession, requireAuth } from "@/lib/auth";
import { getD1, makeAssessmentId, safeJsonParse } from "@/lib/d1";
import { aggregateStudentResults } from "@/lib/aggregate";
import { sortClassNames } from "@/lib/grade-compare";
import type {
  AnswerKeyQuestion,
  ClassBatch,
  ClassInsights,
  CloudAssessmentDetail,
  CloudAssessmentSummary,
  CloudClassSummary,
  MarkingMode,
  StudentResult,
} from "@/lib/types";

export const runtime = "edge";

interface AssessmentRow {
  id: string;
  grade: string;
  title: string;
  pages_per_student: number;
  marking_mode: string;
  answer_key_name: string | null;
  answer_key_json: string;
  excluded_refs_json: string;
  grade_insights_json: string | null;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

interface BatchSummaryRow {
  assessment_id: string;
  class_name: string;
  student_count: number;
  average_score: number;
  updated_by: string;
  updated_at: string;
}

export async function GET(req: NextRequest) {
  const denied = await requireAuth(req);
  if (denied) return denied;

  const db = getD1();
  const admin = await getAdminSession(req);
  if (!db) {
    return NextResponse.json({ available: false, isAdmin: Boolean(admin), adminUsername: admin?.username || null, assessments: [] });
  }

  try {
    const [{ results: assessmentRows }, { results: batchRows }] = await Promise.all([
      db.prepare(
        `SELECT id, grade, title, pages_per_student, marking_mode, answer_key_name,
                answer_key_json, excluded_refs_json, grade_insights_json,
                created_by, updated_by, created_at, updated_at
         FROM assessments
         ORDER BY updated_at DESC
         LIMIT 50`,
      ).all<AssessmentRow>(),
      db.prepare(
        `SELECT assessment_id, class_name, student_count, average_score, updated_by, updated_at
         FROM class_batches`,
      ).all<BatchSummaryRow>(),
    ]);

    const batchesByAssessment = new Map<string, CloudClassSummary[]>();
    for (const row of batchRows) {
      const list = batchesByAssessment.get(row.assessment_id) ?? [];
      list.push({
        className: row.class_name,
        studentCount: Number(row.student_count) || 0,
        averageScore: Number(row.average_score) || 0,
        updatedBy: row.updated_by || "",
        updatedAt: row.updated_at || "",
      });
      batchesByAssessment.set(row.assessment_id, list);
    }

    const assessments: CloudAssessmentSummary[] = assessmentRows.map(row => {
      const key = safeJsonParse<AnswerKeyQuestion[]>(row.answer_key_json, []);
      const excluded = safeJsonParse<string[]>(row.excluded_refs_json, []);
      const rawClasses = batchesByAssessment.get(row.id) ?? [];
      const orderedNames = sortClassNames(rawClasses.map(c => c.className));
      const classes = orderedNames
        .map(name => rawClasses.find(c => c.className === name)!)
        .filter(Boolean);
      const totalStudents = classes.reduce((sum, c) => sum + c.studentCount, 0);

      return {
        id: row.id,
        grade: row.grade,
        title: row.title,
        pagesPerStudent: Number(row.pages_per_student) || 4,
        markingMode: row.marking_mode === "ai_grade" ? "ai_grade" : "teacher_marked",
        answerKeyName: row.answer_key_name || "",
        questionCount: key.length,
        excludedCount: excluded.length,
        hasGradeInsights: Boolean(row.grade_insights_json),
        createdBy: row.created_by || "",
        updatedBy: row.updated_by || "",
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        classes,
        totalStudents,
      };
    });

    return NextResponse.json({
      available: true,
      isAdmin: Boolean(admin),
      adminUsername: admin?.username || null,
      assessments,
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `讀取雲端評估失敗：${msg}` }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const denied = await requireAuth(req);
  if (denied) return denied;

  const db = getD1();
  if (!db) {
    return NextResponse.json({ error: "雲端資料庫（D1）未連接。" }, { status: 503 });
  }

  try {
    const actor = await getActorLabel(req);
    const body = await req.json();

    const grade = typeof body.grade === "string" && body.grade.trim() ? body.grade.trim() : "P4";
    const title = typeof body.title === "string" && body.title.trim()
      ? body.title.trim()
      : `${grade} 數學評估 (${new Date().toISOString().slice(0, 10)})`;
    const pagesPerStudent = Math.max(1, Math.min(20, Number(body.pagesPerStudent) || 4));
    const markingMode: MarkingMode = body.markingMode === "ai_grade" ? "ai_grade" : "teacher_marked";
    const answerKeyName = typeof body.answerKeyName === "string" ? body.answerKeyName.trim() : "";
    const answerKey: AnswerKeyQuestion[] = Array.isArray(body.answerKey) ? body.answerKey : [];
    const excludedRefs: string[] = Array.isArray(body.excludedRefs) ? body.excludedRefs.map(String) : [];
    const gradeInsights: ClassInsights | null = body.gradeInsights && typeof body.gradeInsights === "object"
      ? (body.gradeInsights as ClassInsights)
      : null;
    const initialClasses: ClassBatch[] = Array.isArray(body.classes) ? body.classes : [];

    if (!answerKey.length && !initialClasses.length) {
      return NextResponse.json({ error: "建立雲端評估至少需要答案鍵或班級成績資料。" }, { status: 400 });
    }

    const id = makeAssessmentId();
    const now = new Date().toISOString();

    await db.prepare(
      `INSERT INTO assessments (
         id, grade, title, pages_per_student, marking_mode,
         answer_key_name, answer_key_json, excluded_refs_json, grade_insights_json,
         created_by, updated_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id,
      grade,
      title,
      pagesPerStudent,
      markingMode,
      answerKeyName,
      JSON.stringify(answerKey),
      JSON.stringify(excludedRefs),
      gradeInsights ? JSON.stringify(gradeInsights) : null,
      actor,
      actor,
      now,
      now,
    ).run();

    const savedClasses: ClassBatch[] = [];
    for (const batch of initialClasses) {
      const clsName = String(batch.className || "").trim();
      const students: StudentResult[] = Array.isArray(batch.studentResults) ? batch.studentResults : [];
      if (!clsName || !students.length) continue;
      const expected = Array.isArray(batch.expectedQuestions) ? batch.expectedQuestions : [];
      const agg = aggregateStudentResults(students, expected.length ? expected : undefined);
      const batchId = `${id}::${clsName}`;
      await db.prepare(
        `INSERT INTO class_batches (
           id, assessment_id, class_name, expected_questions_json,
           student_results_json, insights_json, student_count, average_score,
           updated_by, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(assessment_id, class_name) DO UPDATE SET
           expected_questions_json = excluded.expected_questions_json,
           student_results_json = excluded.student_results_json,
           insights_json = excluded.insights_json,
           student_count = excluded.student_count,
           average_score = excluded.average_score,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`,
      ).bind(
        batchId,
        id,
        clsName,
        JSON.stringify(expected),
        JSON.stringify(students),
        batch.insights ? JSON.stringify(batch.insights) : null,
        agg.valid_students,
        agg.class_average,
        actor,
        now,
      ).run();

      savedClasses.push({
        className: clsName,
        grade,
        assessmentLabel: title,
        expectedQuestions: expected,
        studentResults: students,
        insights: batch.insights ?? null,
        updatedAt: now,
        updatedBy: actor,
      });
    }

    const detail: CloudAssessmentDetail = {
      id,
      grade,
      title,
      pagesPerStudent,
      markingMode,
      answerKeyName,
      answerKey,
      excludedRefs,
      gradeInsights,
      createdBy: actor,
      updatedBy: actor,
      createdAt: now,
      updatedAt: now,
      classes: savedClasses,
    };

    return NextResponse.json({ assessment: detail });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `儲存雲端評估失敗：${msg}` }, { status: 500 });
  }
}
