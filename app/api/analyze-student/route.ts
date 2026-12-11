/* Analyze one student's exam paper via Qwen Vision API */
import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { parseJson as parseJsonBase, repairTruncatedQuestionResults } from "@/lib/json-parse";
import { performanceLevel } from "@/lib/grading";
import { requireAuth } from "@/lib/auth";
import { QWEN_VISION_MODEL } from "@/lib/qwen-models";
import { createVisionCompletion } from "@/lib/qwen-vision";
import { compareFinalAnswers, mergeQuestionResults, questionRefKey } from "@/lib/question-results";
import type { MarkingMode } from "@/lib/types";

export const runtime = "edge";

const BASE_URL = "https://dashscope-intl.aliyuncs.com/compatible-mode/v1";
const BATCH_SIZE = 2;

/** Parse a student-grading reply, with a last-resort repair for output that was
 * truncated mid `question_results` array. */
function parseJson(text: string): Record<string, unknown> {
  const parsed = parseJsonBase(text);
  if (!parsed.parse_error) return parsed;
  return repairTruncatedQuestionResults(text) ?? parsed;
}

type SchemaEntry = { marks: number | null; topic: string; strand: string; correct_answer: string };

function buildSchemaMap(questionSchema: Record<string, unknown>[]) {
  const map = new Map<string, SchemaEntry>();
  for (const q of questionSchema || []) {
    const ref = questionRefKey(q.question_ref);
    if (!ref) continue;
    const rawMarks = Number(q.marks);
    map.set(ref, {
      marks: Number.isFinite(rawMarks) && rawMarks > 0 ? rawMarks : null,
      topic: String(q.topic ?? ""),
      strand: String(q.strand ?? ""),
      correct_answer: String(q.correct_answer ?? ""),
    });
  }
  return map;
}

/**
 * Make grading consistent across students: rescale each question's marks to the
 * answer key's authoritative `marks` value (proportional to the model's score),
 * fall back to schema topic/strand/correct_answer, and recompute totals from the
 * normalized per-question marks (model-reported totals can be wrong or truncated).
 */
function normalizeResults(
  questionResults: Record<string, unknown>[],
  schemaMap: Map<string, SchemaEntry>,
): { results: Record<string, unknown>[]; totalAwarded: number; totalPossible: number } {
  let totalAwarded = 0;
  let totalPossible = 0;
  const results = (questionResults || []).map((q) => {
    const schema = schemaMap.get(questionRefKey(q.question_ref));
    const modelPossible = Number(q.marks_possible);
    const modelAwarded = q.marks_awarded == null ? NaN : Number(q.marks_awarded);

    // Ratio of marks earned according to the model (0..1).
    let ratio: number;
    if (Number.isFinite(modelPossible) && modelPossible > 0 && Number.isFinite(modelAwarded)) {
      ratio = Math.max(0, Math.min(1, modelAwarded / modelPossible));
    } else {
      ratio = q.is_correct === true ? 1 : 0;
    }

    const possible = schema?.marks ?? (Number.isFinite(modelPossible) && modelPossible > 0 ? modelPossible : 1);
    const correctAnswer = schema?.correct_answer || String(q.correct_answer ?? "").trim();
    const studentAnswer = String(q.student_answer ?? "").trim();
    const errorType: string | null = q.error_type == null ? null : String(q.error_type);
    const comparison = compareFinalAnswers(studentAnswer, correctAnswer);
    const wrongFullMark = Boolean(schema?.correct_answer) && comparison === false && ratio === 1;
    const unreadable = errorType === "未能辨識" || errorType === "辨識不一致";
    const blank = errorType === "未作答" && !studentAnswer;
    if (unreadable || blank || wrongFullMark) ratio = 0;
    else if (comparison === true && ratio === 0 &&
             (!errorType || compareFinalAnswers(q.correct_answer, correctAnswer) === false)) ratio = 1;

    const awarded = Math.min(possible, Math.round(ratio * possible * 10) / 10);
    totalAwarded += awarded;
    totalPossible += possible;
    const isCorrect = ratio === 1;
    return {
      ...q,
      student_answer: studentAnswer,
      marks_possible: possible,
      marks_awarded: awarded,
      is_correct: isCorrect,
      error_type: isCorrect ? null : errorType,
      error_description: isCorrect ? null : wrongFullMark ? "學生答案與答案鍵不同" : (q.error_description ?? null),
      topic: q.topic || schema?.topic || "",
      strand: q.strand || schema?.strand || "",
      correct_answer: correctAnswer,
    };
  });
  return { results, totalAwarded: Math.round(totalAwarded * 10) / 10, totalPossible: Math.round(totalPossible * 10) / 10 };
}

export async function POST(req: NextRequest) {
  const denied = await requireAuth(req);
  if (denied) return denied;
  try {
    const { images, questionSchema, grade, studentName, apiKey, model, markingMode: rawMode } = await req.json();
    const markingMode: MarkingMode = rawMode === "ai_grade" ? "ai_grade" : "teacher_marked";
    const key = apiKey || process.env.QWEN_API_KEY;
    const visionModel = (typeof model === "string" && model.trim()) ? model.trim() : QWEN_VISION_MODEL;
    if (!key) return NextResponse.json({ error: "缺少 API Key" }, { status: 400 });
    if (!Array.isArray(images) || !images.length || images.some(image => typeof image !== "string" || !image)) {
      return NextResponse.json({ error: "請提供有效的頁面圖片。" }, { status: 400 });
    }

    const client = new OpenAI({ apiKey: key, baseURL: BASE_URL });
    const nPages = images.length;
    const name = studentName || "學生";

    const ignoreRedPenRules = markingMode === "teacher_marked"
      ? `
【嚴格避開老師紅筆規則】
試卷上可能已有老師用紅筆（或批改色筆）留下的剔號（✓）、交叉（✗）、半剔、圈畫、得分數字、評語，或寫在旁邊的正確答案／改正字樣。
1. 請完全無視並避開所有紅筆筆跡與紅筆批改記號！不要根據紅筆剔號或交叉來判斷對錯，判斷對錯與計分一律只以「答案鍵」為準。
2. student_answer 只能記錄學生原本用鉛筆、藍筆或黑筆寫下的作答；切勿把老師用紅筆寫出的正確答案或改正當成學生答案！
3. 若學生原本沒有作答（答案欄沒有鉛筆／藍黑筆字跡），即使老師用紅筆打了交叉或寫上正確答案，仍須判定為未作答（student_answer 填空字串，error_type 填「未作答」）。
4. 若學生原本字跡因被紅筆完全遮蓋致無法辨認，student_answer 填空字串，error_type 填「未能辨識」，交由老師覆核。`
      : "";

    const systemMsg = `你是一位香港小學數學教師，批改掃描試卷。先逐題辨認學生原本寫在答案欄的最終答案，再嚴格按答案鍵與評分準則判斷對錯及給分。${ignoreRedPenRules}
只輸出目前圖片所見的題目，保留完整題號和子題。忽略算草、已劃掉的答案、頁碼及總分欄。
答案欄清楚可見而且確定留白時，student_answer 填空字串，error_type 填「未作答」。
手寫模糊、答案欄被裁切或文字無法辨認時，student_answer 填空字串，error_type 填「未能辨識」。不要猜測學生答案。
選擇、圖形、填表和作圖題，以簡短文字記錄學生實際選取或畫出的內容。保留單位、百分號、小數點及分數分母。
帶分數和假分數若數值相等、已約至最簡且符合題目指定格式，按同一答案處理。若題目有步驟分，按答案鍵的評分準則給分。
輸出純 JSON，分數用 3/4，帶分數用 1 又 3/4，保留原文的答案和單位。`;

    const outSchema = `{"student_name":"...","total_marks_awarded":數字,"total_marks_possible":數字,"percentage":數字,"performance_level":"優秀(≥85%) / 良好(70-84%) / 一般(55-69%) / 需要改善(<55%)","question_results":[{"question_ref":"題號","topic":"考核主題","strand":"課程範疇","question_type":"純計算題/文字應用題/填充題/選擇題/判斷題/作圖題/其他","marks_possible":分值,"marks_awarded":得分,"is_correct":true/false,"student_answer":"學生原本作答（避開紅筆改正）","correct_answer":"正確答案","error_type":"概念性誤解/程序性錯誤/粗心大意/未作答/未能辨識/null","error_description":"錯誤描述或null"}],"overall_remarks":"簡短評語"}`;

    const hasSchema = Array.isArray(questionSchema) && questionSchema.length > 0;
    const schemaMap = buildSchemaMap(hasSchema ? questionSchema : []);

    const prompt = hasSchema
      ? `按以下答案鍵批改 ${grade} 試卷。答案鍵中的題號、正確答案及已列明的分值以原文為準。
題目只有出現在這批圖片時才可輸出。題號沿用答案鍵，包括部別和子題。看不見的題目留給其他批次處理。
${markingMode === "teacher_marked" ? "請避開並忽略試卷上所有老師紅筆（剔號、交叉、給分及紅字改正），只讀取學生原本的鉛筆／藍黑筆作答，並嚴格以答案鍵核對 student_answer 判斷對錯及給分。" : "以答案鍵核對 student_answer，保留合法的等值表達及明示的步驟分。"}答案鍵未列分值時用試卷上該題的分值，兩者都未列則用 1 分。
${JSON.stringify(questionSchema)}
`
      : `批改 ${grade} 試卷，使用圖片的題號及明示分值，未標分時每題 1 分。${markingMode === "teacher_marked" ? "忽略所有紅筆批改記號及紅筆改正，只讀取學生原本作答並自行驗算批改。" : "先驗算正確答案，再批改學生原文。"}`;

    const batches: string[][] = [];
    for (let i = 0; i < nPages; i += BATCH_SIZE) batches.push(images.slice(i, i + BATCH_SIZE));
    const settledBatches = await Promise.allSettled(batches.map(async (batch, i) => {
      const startPage = i * BATCH_SIZE + 1;
      const endPage = startPage + batch.length - 1;
      const content: OpenAI.Chat.Completions.ChatCompletionContentPart[] = batch.map(b64 => ({
        type: "image_url",
        image_url: { url: `data:${b64.startsWith("/9j") ? "image/jpeg" : "image/png"};base64,${b64}` },
      }));
      content.push({
        type: "text",
        text: `${prompt}\n目前只提供這段試卷的第 ${startPage}–${endPage} 頁。沒有可批改的題目時，question_results 填空陣列。\n輸出格式：${outSchema}`,
      });
      const { completion, model: usedModel } = await createVisionCompletion(client, {
        model: visionModel,
        messages: [{ role: "system", content: systemMsg }, { role: "user", content }],
        temperature: 0.1,
        max_tokens: 8192,
      });
      const result = parseJson(completion.choices[0]?.message.content || "");
      if (result.parse_error || !Array.isArray(result.question_results)) {
        throw new Error(`第 ${startPage}–${endPage} 頁的批改結果無法讀取，請重試。`);
      }
      const questions = result.question_results.filter(question => question && typeof question === "object");
      return { questions, usedModel, repaired: Boolean(result._repaired) };
    }));

    const batchResults = settledBatches.flatMap(batch => batch.status === "fulfilled" ? [batch.value] : []);
    const failed = settledBatches.find(batch => batch.status === "rejected");
    if (!batchResults.length && failed) throw failed.reason;
    const merged = mergeQuestionResults(batchResults.flatMap(batch => batch.questions));
    const { results, totalAwarded, totalPossible } = normalizeResults([...merged.values()], schemaMap);
    const percentage = totalPossible ? Math.round(1000 * totalAwarded / totalPossible) / 10 : 0;
    return NextResponse.json({
      student_name: name,
      total_marks_awarded: totalAwarded,
      total_marks_possible: totalPossible,
      percentage,
      performance_level: performanceLevel(percentage),
      question_results: results,
      _repaired: batchResults.some(batch => batch.repaired),
      ...(failed && { _batch_error: failed.reason instanceof Error ? failed.reason.message : "部分頁面未能完成批改。" }),
      _model: [...new Set(batchResults.map(batch => batch.usedModel))].join(" / ") || visionModel,
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: msg, parse_error: true }, { status: 500 });
  }
}

export const maxDuration = 120;
