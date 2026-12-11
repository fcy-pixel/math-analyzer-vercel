/* Upsert or delete class batches inside a shared cloud assessment (Cloudflare D1). */
import { NextRequest, NextResponse } from "next/server";
import { getSessionClaims, requireAuth } from "@/lib/auth";
import { getD1 } from "@/lib/d1";
import { aggregateStudentResults } from "@/lib/aggregate";
import type { ClassBatch, StudentResult } from "@/lib/types";

export const runtime = "edge";

export async function PUT(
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
    const exists = await db.prepare("SELECT id FROM assessments WHERE id = ?").bind(id).first();
    if (!exists) {
      return NextResponse.json({ error: "找不到該雲端評估。" }, { status: 404 });
    }

    const claims = await getSessionClaims(req);
    const actor = claims?.name ? `${claims.name} (${claims.email})` : claims?.email || "教師";
    const body = await req.json();
    const batches: ClassBatch[] = Array.isArray(body.classes)
      ? body.classes
      : body.batch
        ? [body.batch]
        : [];
    const excludedRefs: string[] | undefined = Array.isArray(body.excludedRefs)
      ? body.excludedRefs.map(String)
      : undefined;
    const keepGradeInsights = Boolean(body.keepGradeInsights);

    if (!batches.length) {
      return NextResponse.json({ error: "缺少要儲存的班級資料。" }, { status: 400 });
    }

    const now = new Date().toISOString();
    const savedNames: string[] = [];

    for (const batch of batches) {
      const clsName = String(batch.className || "").trim();
      const students: StudentResult[] = Array.isArray(batch.studentResults) ? batch.studentResults : [];
      if (!clsName || !students.length) continue;

      const normalizedStudents = students.map((s, idx) => ({
        ...s,
        class_name: s.class_name || clsName,
        student_index: s.student_index || idx + 1,
      }));
      const expected = Array.isArray(batch.expectedQuestions) ? batch.expectedQuestions : [];
      const agg = aggregateStudentResults(normalizedStudents, expected.length ? expected : undefined);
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
        JSON.stringify(normalizedStudents),
        batch.insights ? JSON.stringify(batch.insights) : null,
        agg.valid_students,
        agg.class_average,
        actor,
        now,
      ).run();
      savedNames.push(clsName);
    }

    if (excludedRefs !== undefined) {
      await db.prepare(
        keepGradeInsights
          ? "UPDATE assessments SET excluded_refs_json = ?, updated_by = ?, updated_at = ? WHERE id = ?"
          : "UPDATE assessments SET excluded_refs_json = ?, grade_insights_json = NULL, updated_by = ?, updated_at = ? WHERE id = ?",
      ).bind(JSON.stringify(excludedRefs), actor, now, id).run();
    } else {
      await db.prepare(
        keepGradeInsights
          ? "UPDATE assessments SET updated_by = ?, updated_at = ? WHERE id = ?"
          : "UPDATE assessments SET grade_insights_json = NULL, updated_by = ?, updated_at = ? WHERE id = ?",
      ).bind(actor, now, id).run();
    }

    return NextResponse.json({ ok: true, savedClasses: savedNames, updatedBy: actor, updatedAt: now });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `同步班級至雲端失敗：${msg}` }, { status: 500 });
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
    const className = req.nextUrl.searchParams.get("className")?.trim() || "";
    if (!className) {
      return NextResponse.json({ error: "請指定要移除的班別。" }, { status: 400 });
    }
    const claims = await getSessionClaims(req);
    const actor = claims?.name ? `${claims.name} (${claims.email})` : claims?.email || "教師";
    const now = new Date().toISOString();

    await db.prepare("DELETE FROM class_batches WHERE assessment_id = ? AND class_name = ?").bind(id, className).run();
    await db.prepare("UPDATE assessments SET grade_insights_json = NULL, updated_by = ?, updated_at = ? WHERE id = ?")
      .bind(actor, now, id)
      .run();

    return NextResponse.json({ ok: true, removedClass: className });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `從雲端移除班級失敗：${msg}` }, { status: 500 });
  }
}
