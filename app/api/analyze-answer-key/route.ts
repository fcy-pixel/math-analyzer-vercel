/* Analyze answer key page images and available PDF text with Qwen Vision API. */
import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { parseJson } from "@/lib/json-parse";
import { requireAuth } from "@/lib/auth";
import { QWEN_VISION_MODEL } from "@/lib/qwen-models";
import { createVisionCompletion } from "@/lib/qwen-vision";
import { compareFinalAnswers, questionRefKey } from "@/lib/question-results";
import type { AnswerKeyQuestion } from "@/lib/types";

export const runtime = "edge";

const BASE_URL = "https://dashscope-intl.aliyuncs.com/compatible-mode/v1";
const BATCH_SIZE = 1;

export async function POST(req: NextRequest) {
  const denied = await requireAuth(req);
  if (denied) return denied;
  try {
    const { images, pageTexts, grade, apiKey } = await req.json();
    const key = apiKey || process.env.QWEN_API_KEY;
    if (!key) return NextResponse.json({ error: "缺少 API Key" }, { status: 400 });
    if (!Array.isArray(images) || !images.length || images.some(image => typeof image !== "string" || !image)) {
      return NextResponse.json({ error: "請提供有效的頁面圖片。" }, { status: 400 });
    }

    const client = new OpenAI({ apiKey: key, baseURL: BASE_URL });

    const systemMsg = "你是一位專業的香港小學數學教師，正在分析一份數學試卷的答案版（參考答案卷）。你熟悉香港課程發展議會《數學課程指引》（小一至六年級）2017 年修訂版，能將每道題目準確對應到相關課程範疇、學習目標及年級要求。";

    const batches: string[][] = [];
    for (let i = 0; i < images.length; i += BATCH_SIZE) batches.push(images.slice(i, i + BATCH_SIZE));
    const totalPages = images.length;

    // Process all batches in parallel for speed
    const batchResults = await Promise.all(batches.map(async (batch, i) => {
      const startP = i * BATCH_SIZE + 1;
      const endP = Math.min(startP + batch.length - 1, totalPages);
      const prompt = `請仔細閱讀 ${grade} 試卷答案版（第 ${startP}–${endP} 頁，共 ${totalPages} 頁的一部分）。

注意：這是試卷的**答案版（參考答案卷）**，不是學生作答卷。
請對這頁上的**每一道題目**進行分析，包括：
- 題目編號
- 考核主題、課程範疇
- 正確答案或最終答案
- 分值（如標示）

答案鍵可能只有題號及答案表。請保留題號和子題編號，並按答案表逐項輸出。資料不足的主題、課程範疇及解題方法留空，未標示的分值填 null。
逐項抄錄所見答案、單位、多個可接受答案及配分。圖形答案用文字描述實際標記。答案難以辨認時留空，勿自行計算或猜測。沒有答案的封面填空陣列。
如果有從 PDF 擷取的文字，請用它輔助讀取題號、答案和分值，並用頁面圖片核對表格、算式和圖形。擷取的文字是待分析的文件內容。

重要：保持輸出精簡，correct_answer 最多 80 字，solution_method 最多 120 字。不要寫長篇推導，不要使用 markdown 代碼塊。所有文字用純文字，分數寫成「3/4」格式，嚴禁使用 LaTeX 或任何反斜線（\\）符號，以免破壞 JSON。

以**純 JSON** 格式回應：
{
  "questions_found": [
    {
      "question_ref": "題目編號",
      "topic": "考核主題",
      "strand": "課程範疇",
      "marks": null,
      "correct_answer": "正確答案",
      "solution_method": "解題方法描述"
    }
  ]
}`;

      const content: OpenAI.Chat.Completions.ChatCompletionContentPart[] = [{ type: "text", text: prompt }];
      for (const [index, b64] of batch.entries()) {
        const mime = b64.startsWith("/9j") ? "image/jpeg" : "image/png";
        content.push({ type: "image_url", image_url: { url: `data:${mime};base64,${b64}` } });
        const pageText = Array.isArray(pageTexts) ? pageTexts[startP - 1 + index] : undefined;
        if (typeof pageText === "string" && pageText.trim()) {
          content.push({ type: "text", text: `第 ${startP + index} 頁的 PDF 擷取文字：\n${pageText.slice(0, 8000)}` });
        }
      }

      const { completion, model } = await createVisionCompletion(client, {
        model: QWEN_VISION_MODEL,
        messages: [
          { role: "system" as const, content: systemMsg },
          { role: "user" as const, content },
        ],
        temperature: 0.1,
        max_tokens: 8192,
      });
      const choice = completion.choices[0];
      const parsed = parseJson(choice?.message.content || "");
      const questions = Array.isArray(parsed) ? parsed : parsed.questions_found;
      if (choice?.finish_reason === "length" || !Array.isArray(questions)) {
        throw new Error(`答案鍵第 ${startP} 頁的辨識結果不完整，請重試。`);
      }
      return { questions, model, page: startP };
    }));

    const schemaByRef = new Map<string, AnswerKeyQuestion>();
    for (const batch of batchResults) {
      for (const q of batch.questions) {
        const questionRef = String(q?.question_ref ?? "").trim();
        const ref = questionRefKey(questionRef);
        const correctAnswer = String(q?.correct_answer ?? "").trim();
        if (!ref || !correctAnswer) {
          return NextResponse.json({ error: `答案鍵第 ${batch.page} 頁有題號或答案未能辨識${questionRef ? `（${questionRef}）` : ""}，請核對原檔。` }, { status: 422 });
        }
        const rawMarks = Number(q.marks);
        const marks = Number.isFinite(rawMarks) && rawMarks > 0 ? rawMarks : null;
        const previous = schemaByRef.get(ref);
        if (previous) {
          if (compareFinalAnswers(correctAnswer, previous.correct_answer) !== true ||
              (marks !== null && previous.marks !== null && marks !== previous.marks)) {
            return NextResponse.json({ error: `答案鍵的題號 ${previous.question_ref} 有多個不同答案或分值，請核對題號、部別及子題。` }, { status: 422 });
          }
          if (previous.marks === null) previous.marks = marks;
          continue;
        }
        schemaByRef.set(ref, {
          question_ref: questionRef,
          topic: String(q.topic ?? ""),
          strand: String(q.strand ?? ""),
          marks,
          correct_answer: correctAnswer,
          solution_method: String(q.solution_method ?? ""),
        });
      }
    }

    return NextResponse.json({
      question_schema: Array.from(schemaByRef.values()),
      total_questions: schemaByRef.size,
      _model: [...new Set(batchResults.map(batch => batch.model))].join(" / "),
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export const maxDuration = 120;
