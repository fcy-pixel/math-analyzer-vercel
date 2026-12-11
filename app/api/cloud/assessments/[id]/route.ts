/* Load, update, or delete a single shared cloud assessment (Cloudflare D1). */
import { NextRequest, NextResponse } from "next/server";
import { getSessionClaims, requireAuth } from "@/lib/auth";
import { getD1, safeJsonParse, type D1DatabaseLike } from "@/lib/d1";
import { sortClassNames } from "@/lib/grade-compare";
import type {
  AnswerKeyQuestion,
  ClassBatch,
  ClassInsights,
  CloudAssessmentDetail,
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

interface BatchRow {
  class_name: string;
  expected_questions_json: string;
  student_results_json: string;
  insights_json: string | null;
  updated_by: string;
  updated_at: string;
}

async function loadAssessmentDetail(db: D1DatabaseLike, id: string): Promise<CloudAssessmentDetail | null> {
  const row = await db.prepare(
    `SELECT id, grade, title, pages_per_student, marking_mode, answer_key_name,
            answer_key_json, excluded_refs_json, grade_insights_json,
            created_by, updated_by, created_at, updated_at
     FROM assessments WHERE id = ?`,
  ).bind(id).first<AssessmentRow>();

  if (!row) return null;

  const { results: batchRows } = await db.prepare(
    `SELECT class_name, expected_questions_json, student_results_json, insights_json, updated_by, updated_at
     FROM class_batches WHERE assessment_id = ?`,
  ).bind(id).all<BatchRow>();

  const orderedNames = sortClassNames(batchRows.map(b => b.class_name));
  const classes: ClassBatch[] = orderedNames.map(name => {
    const b = batchRows.find(item => item.class_name === name)!;
    const students = safeJsonParse<StudentResult[]>(b.student_results_json, []).map((s, idx) => ({
      ...s,
      class_name: s.class_name || b.class_name,
      student_index: s.student_index || idx + 1,
    }));
    return {
      className: b.class_name,
      grade: row.grade,
      assessmentLabel: row.title,
      expectedQuestions: safeJsonParse<string[]>(b.expected_questions_json, []),
      studentResults: students,
      insights: safeJsonParse<ClassInsights | null>(b.insights_json, null),
      updatedAt: b.updated_at,
      updatedBy: b.updated_by || "",
    };
  });

  return {
    id: row.id,
    grade: row.grade,
    title: row.title,
    pagesPerStudent: Number(row.pages_per_student) || 4,
    markingMode: row.marking_mode === "ai_grade" ? "ai_grade" : "teacher_marked",
    answerKeyName: row.answer_key_name || "",
    answerKey: safeJsonParse<AnswerKeyQuestion[]>(row.answer_key_json, []),
    excludedRefs: safeJsonParse<string[]>(row.excluded_refs_json, []),
    gradeInsights: safeJsonParse<ClassInsights | null>(row.grade_insights_json, null),
    createdBy: row.created_by || "",
    updatedBy: row.updated_by || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    classes,
  };
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireAuth(req);
  if (denied) return denied;

  const db = getD1();
  if (!db) {
    return NextResponse.json({ error: "雲端資料庫（D1）未連接。" }, { status: 503 });
  }

  try {
    const { id } = await context.params;
    const assessment = await loadAssessmentDetail(db, id);
    if (!assessment) {
      return NextResponse.json({ error: "找不到該雲端評估，可能已被刪除。" }, { status: 404 });
    }
    return NextResponse.json({ assessment });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `載入雲端評估失敗：${msg}` }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireAuth(req);
  if (denied) return denied;

  const db = getD1();
  if (!db) {
    return NextResponse.json({ error: "雲端資料庫（D1）未連接。" }, { status: 503 });
  }

  try {
    const { id } = await context.params;
    const existing = await loadAssessmentDetail(db, id);
    if (!existing) {
      return NextResponse.json({ error: "找不到該雲端評估。" }, { status: 404 });
    }

    const claims = await getSessionClaims(req);
    const actor = claims?.name ? `${claims.name} (${claims.email})` : claims?.email || "教師";
    const body = await req.json();
    const now = new Date().toISOString();

    const title = typeof body.title === "string" && body.title.trim() ? body.title.trim() : existing.title;
    const grade = typeof body.grade === "string" && body.grade.trim() ? body.grade.trim() : existing.grade;
    const pagesPerStudent = body.pagesPerStudent != null
      ? Math.max(1, Math.min(20, Number(body.pagesPerStudent) || existing.pagesPerStudent))
      : existing.pagesPerStudent;
    const markingMode = body.markingMode === "ai_grade"
      ? "ai_grade"
      : body.markingMode === "teacher_marked"
        ? "teacher_marked"
        : existing.markingMode;
    const answerKeyName = typeof body.answerKeyName === "string" ? body.answerKeyName.trim() : existing.answerKeyName;
    const answerKey = Array.isArray(body.answerKey) ? body.answerKey : existing.answerKey;
    const excludedRefs = Array.isArray(body.excludedRefs) ? body.excludedRefs.map(String) : existing.excludedRefs;
    const gradeInsights = "gradeInsights" in body
      ? (body.gradeInsights && typeof body.gradeInsights === "object" ? body.gradeInsights : null)
      : existing.gradeInsights;

    await db.prepare(
      `UPDATE assessments
       SET grade = ?, title = ?, pages_per_student = ?, marking_mode = ?,
           answer_key_name = ?, answer_key_json = ?, excluded_refs_json = ?,
           grade_insights_json = ?, updated_by = ?, updated_at = ?
       WHERE id = ?`,
    ).bind(
      grade,
      title,
      pagesPerStudent,
      markingMode,
      answerKeyName,
      JSON.stringify(answerKey),
      JSON.stringify(excludedRefs),
      gradeInsights ? JSON.stringify(gradeInsights) : null,
      actor,
      now,
      id,
    ).run();

    const updated = await loadAssessmentDetail(db, id);
    return NextResponse.json({ assessment: updated });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `更新雲端評估失敗：${msg}` }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireAuth(req);
  if (denied) return denied;

  const db = getD1();
  if (!db) {
    return NextResponse.json({ error: "雲端資料庫（D1）未連接。" }, { status: 503 });
  }

  try {
    const { id } = await context.params;
    await db.prepare("DELETE FROM class_batches WHERE assessment_id = ?").bind(id).run();
    await db.prepare("DELETE FROM assessments WHERE id = ?").bind(id).run();
    return NextResponse.json({ ok: true, id });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `刪除雲端評估失敗：${msg}` }, { status: 500 });
  }
}
