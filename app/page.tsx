"use client";
import { useState, useRef, useCallback, useMemo, type ChangeEvent } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist/types/src/display/api";
import { aggregateStudentResults } from "@/lib/aggregate";
import type {
  ClassInsights,
  AnswerKeyQuestion,
  PracticeResult,
  ClassBatch,
  MarkingMode,
} from "@/lib/types";
import { QWEN_VISION_MODEL } from "@/lib/qwen-models";
import { partitionQuestionResults } from "@/lib/question-results";
import {
  buildReviewedResults,
  pendingReview,
  validTeacherMark,
  type GradingPaper,
  type GradingRun,
  type TeacherMark,
} from "@/lib/teacher-review";
import { TeacherReview } from "@/app/components/teacher-review";
import {
  type RenderMode,
  type StudentProgressItem,
  PDF_RENDER_PRESETS,
  STUDENT_STATUS_LABELS,
  loadPdfDocument,
  prepareAnswerKeyPdf,
  imageToBase64,
  renderPdfPagesToImages,
  approxBase64Mb,
  shrinkImagesToFit,
  splitImagesByBudget,
} from "@/lib/pdf";
import { buildClassReportHtml, downloadHtmlFile, formatChineseDate } from "@/lib/report-html";
import {
  buildExportPayload,
  buildGradeSummary,
  downloadJsonFile,
  mergeClassBatches,
  parseAssessmentJson,
  studentPracticeKey,
} from "@/lib/grade-compare";
import {
  TabOverview,
  TabRanking,
  TabAutoMarking,
  TabQuestionStats,
  TabHeatmap,
  TabWeakDiagnosis,
  TabTeaching,
  TabPractice,
} from "@/app/components/tabs";
import { TabClassCompare } from "@/app/components/class-compare";

const DEFAULT_TEXT_MODEL = "qwen-max";
const KEITSZ_SUFFIXES = ["信", "望", "愛", "智"];

type TabId =
  | "overview"
  | "compare"
  | "ranking"
  | "automark"
  | "qstats"
  | "heatmap"
  | "weak"
  | "teaching"
  | "practice"
  | "export";

interface CachedAnswerKey {
  signature: string;
  grade: string;
  questionSchema: AnswerKeyQuestion[];
  excludedRefs: string[];
}

function fileSignature(file: File, renderMode: RenderMode): string {
  return `${file.name}:${file.size}:${file.lastModified}:${renderMode}`;
}

function IconDocument() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="8" y1="13" x2="16" y2="13" />
      <line x1="8" y1="17" x2="13" y2="17" />
    </svg>
  );
}

function IconCheckSheet() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  );
}

export default function MathAnalyzer() {
  // Config state
  const [grade, setGrade] = useState("P4");
  const [className, setClassName] = useState("4信");
  const [pagesPerStudent, setPagesPerStudent] = useState(4);
  const [renderMode, setRenderMode] = useState<RenderMode>("accurate");
  const [markingMode, setMarkingMode] = useState<MarkingMode>("teacher_marked");
  const [assessmentLabel, setAssessmentLabel] = useState("");
  const [namesText, setNamesText] = useState("");

  // File state
  const [studentPdf, setStudentPdf] = useState<File | null>(null);
  const [answerKeyFile, setAnswerKeyFile] = useState<File | null>(null);
  const studentPdfRef = useRef<HTMLInputElement>(null);
  const answerKeyRef = useRef<HTMLInputElement>(null);
  const jsonImportRef = useRef<HTMLInputElement>(null);

  // Shared answer key cache
  const [cachedAnswerKey, setCachedAnswerKey] = useState<CachedAnswerKey | null>(null);

  // Analysis state
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMsg, setStatusMsg] = useState("");
  const [studentProgress, setStudentProgress] = useState<StudentProgressItem[]>([]);
  const runLock = useRef(false);
  const [reviewRun, setReviewRun] = useState<GradingRun | null>(null);
  const [reviewError, setReviewError] = useState("");
  const [publishingReport, setPublishingReport] = useState(false);

  // Multi-class & Grade state
  const [classBatches, setClassBatches] = useState<ClassBatch[]>([]);
  const [activeScope, setActiveScope] = useState<string>("ALL");
  const [gradeInsights, setGradeInsights] = useState<ClassInsights | null>(null);
  const [generatingInsights, setGeneratingInsights] = useState(false);
  const [importNotice, setImportNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Actual model names reported by the API
  const [modelName, setModelName] = useState(QWEN_VISION_MODEL);
  const [textModelName, setTextModelName] = useState(DEFAULT_TEXT_MODEL);

  // Tab
  const [activeTab, setActiveTab] = useState<TabId>("overview");

  // Practice state
  const [practiceNumQ, setPracticeNumQ] = useState(5);
  const [practiceDiff, setPracticeDiff] = useState("適中");
  const [practiceResults, setPracticeResults] = useState<Record<string, PracticeResult>>({});
  const [practiceLoading, setPracticeLoading] = useState<string | null>(null);
  const [batchPracticeRunning, setBatchPracticeRunning] = useState(false);
  const [batchPracticeProgress, setBatchPracticeProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });

  // Estimate student count
  const [totalPdfPages, setTotalPdfPages] = useState(0);
  const handleStudentPdf = useCallback(async (file: File) => {
    setStudentPdf(file);
    try {
      const doc = await loadPdfDocument(file);
      setTotalPdfPages(doc.numPages);
      void doc.destroy();
    } catch {
      setTotalPdfPages(0);
    }
  }, []);

  const estStudents = totalPdfPages ? Math.ceil(totalPdfPages / pagesPerStudent) : 0;
  const gradeNumber = grade.replace(/^P/i, "");
  const quickClassOptions = KEITSZ_SUFFIXES.map(suffix => `${gradeNumber}${suffix}`);

  const answerKeyCacheValid = Boolean(
    cachedAnswerKey &&
    answerKeyFile &&
    cachedAnswerKey.grade === grade &&
    cachedAnswerKey.signature === fileSignature(answerKeyFile, renderMode),
  );

  // Derived grade & class summary
  const gradeSummary = useMemo(
    () => (classBatches.length ? buildGradeSummary(classBatches) : null),
    [classBatches],
  );

  const hasMultipleClasses = classBatches.length >= 2;
  const effectiveScope = useMemo(() => {
    if (!classBatches.length) return "ALL";
    if (activeScope === "ALL" && hasMultipleClasses) return "ALL";
    if (classBatches.some(b => b.className === activeScope)) return activeScope;
    return hasMultipleClasses ? "ALL" : classBatches[0].className;
  }, [activeScope, classBatches, hasMultipleClasses]);

  const isGradeView = effectiveScope === "ALL" && hasMultipleClasses;
  const activeBatch = !isGradeView ? classBatches.find(b => b.className === effectiveScope) ?? null : null;
  const activeAgg = useMemo(() => {
    if (!gradeSummary) return null;
    return isGradeView ? gradeSummary.gradeAgg : gradeSummary.byClass[effectiveScope] ?? null;
  }, [gradeSummary, isGradeView, effectiveScope]);
  const activeInsights = isGradeView ? gradeInsights : activeBatch?.insights ?? null;
  const reportGrade = activeBatch?.grade || classBatches[0]?.grade || grade;
  const reportAssessmentLabel = activeBatch?.assessmentLabel || classBatches[0]?.assessmentLabel || assessmentLabel;

  const tabs: { id: TabId; label: string }[] = useMemo(() => {
    const list: { id: TabId; label: string }[] = [
      { id: "overview", label: "整體概覽" },
    ];
    if (isGradeView) {
      list.push({ id: "compare", label: "班別比較" });
    }
    list.push(
      { id: "ranking", label: "學生成績" },
      { id: "automark", label: "自動批改" },
      { id: "qstats", label: "逐題分析" },
      { id: "heatmap", label: "弱點熱圖" },
      { id: "weak", label: "弱點診斷" },
      { id: "teaching", label: "教學建議" },
      { id: "practice", label: "弱點練習" },
      { id: "export", label: "匯出報告" },
    );
    return list;
  }, [isGradeView]);

  const currentTab: TabId = tabs.some(t => t.id === activeTab) ? activeTab : "overview";

  function handleGradeChange(nextGrade: string) {
    const nextNum = nextGrade.replace(/^P/i, "");
    setGrade(nextGrade);
    setClassName(prev => {
      const m = prev.trim().match(/^\d+(.*)$/);
      if (m && m[1]) return `${nextNum}${m[1]}`;
      return prev;
    });
  }

  function updateStudentProgress(index: number, patch: Partial<StudentProgressItem>) {
    setStudentProgress(prev => prev.map(item => item.index === index ? { ...item, ...patch } : item));
  }

  function prepareNextClass() {
    setStudentPdf(null);
    setTotalPdfPages(0);
    setNamesText("");
    setStudentProgress([]);
    setProgress(0);
    setStatusMsg("");
    if (studentPdfRef.current) studentPdfRef.current.value = "";
    const used = new Set(classBatches.map(b => b.className));
    const nextSuggested = quickClassOptions.find(opt => !used.has(opt));
    if (nextSuggested) setClassName(nextSuggested);
  }

  async function requestAiInsights(params: {
    aggregated: NonNullable<typeof activeAgg>;
    targetGrade: string;
    scopeLabel: string;
    classComparison?: unknown[];
  }): Promise<ClassInsights | null> {
    try {
      const response = await fetch("/api/generate-insights", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          aggregated: params.aggregated,
          grade: params.targetGrade,
          scopeLabel: params.scopeLabel,
          classComparison: params.classComparison,
        }),
      });
      if (!response.ok) return null;
      const data = await response.json();
      if (typeof data?._model === "string") setTextModelName(data._model);
      return data as ClassInsights;
    } catch {
      return null;
    }
  }

  async function generateInsightsForActiveScope() {
    if (!activeAgg || activeAgg.error || generatingInsights) return;
    setGeneratingInsights(true);
    try {
      const scopeLabel = isGradeView
        ? `全級（${gradeSummary?.classNames.join("、") || ""}）`
        : activeBatch?.className || "全班";
      const classComparisonPayload = isGradeView && gradeSummary
        ? gradeSummary.comparison.classMetrics.map(m => ({
            className: m.className,
            validStudents: m.validStudents,
            average: m.average,
            excellentRate: m.excellentRate,
            needAttentionCount: m.needAttentionCount,
            weakQuestionCount: m.weakQuestionCount,
          }))
        : undefined;

      const generated = await requestAiInsights({
        aggregated: activeAgg,
        targetGrade: reportGrade,
        scopeLabel,
        classComparison: classComparisonPayload,
      });

      if (generated && !generated.parse_error) {
        if (isGradeView) {
          setGradeInsights(generated);
        } else if (activeBatch) {
          setClassBatches(prev =>
            prev.map(b => b.className === activeBatch.className ? { ...b, insights: generated } : b),
          );
        }
      }
    } finally {
      setGeneratingInsights(false);
    }
  }

  async function finishReport(run: GradingRun) {
    const { results, expectedQuestions } = buildReviewedResults(run);
    const aggregated = aggregateStudentResults(results, expectedQuestions);
    setStatusMsg(`正在生成 ${run.className} 班級報告…`);
    const classInsights = !aggregated.error
      ? await requestAiInsights({
          aggregated,
          targetGrade: run.grade,
          scopeLabel: run.className,
        })
      : null;

    const newBatch: ClassBatch = {
      className: run.className,
      grade: run.grade,
      assessmentLabel: run.classLabel,
      expectedQuestions,
      studentResults: results,
      insights: classInsights,
      updatedAt: new Date().toISOString(),
    };

    setCachedAnswerKey(prev =>
      prev && prev.grade === run.grade
        ? { ...prev, excludedRefs: [...run.excluded] }
        : prev,
    );

    const { merged, updated } = mergeClassBatches(classBatches, [newBatch]);
    setClassBatches(merged);
    setGradeInsights(null);
    setActiveScope(run.className);
    setActiveTab("overview");
    setImportNotice({
      type: "success",
      text: `${updated.length ? "已更新" : "已加入"} ${run.className}（${results.length} 位學生，平均 ${aggregated.class_average}%）。目前共收錄 ${merged.length} 班${merged.length >= 2 ? "，可隨時切換至「全級總覽」與「班別比較」" : "，繼續批改或匯入其他班別即可自動合併全級數據"}。`,
    });

    setStudentProgress(items => items.map((item, index) => ({
      ...item,
      status: "done",
      detail: `完成 ${results[index].percentage}%`,
    })));
    setProgress(100);
    setStatusMsg(`完成批改 ${run.className}：${results.length} / ${run.papers.length} 份試卷`);
    setReviewRun(null);
  }

  function saveTeacherMark(index: number, ref: string, mark: TeacherMark | null) {
    if (runLock.current) return;
    setReviewRun(current => {
      if (!current) return current;
      return {
        ...current,
        papers: current.papers.map(paper => {
          if (paper.index !== index) return paper;
          const issue = paper.pending.find(item => item.question.question_ref === ref);
          if (!issue || (mark && !validTeacherMark(issue, mark))) return paper;
          const teacherMarks = new Map(paper.teacherMarks);
          if (mark) teacherMarks.set(ref, mark);
          else teacherMarks.delete(ref);
          return { ...paper, teacherMarks };
        }),
      };
    });
  }

  function toggleExcluded(ref: string) {
    if (runLock.current) return;
    setReviewRun(current => {
      if (!current) return current;
      const excluded = new Set(current.excluded);
      if (excluded.has(ref)) excluded.delete(ref);
      else if (current.answerKey.length - excluded.size > 1) excluded.add(ref);
      return { ...current, excluded };
    });
  }

  async function publishReviewedReport() {
    if (runLock.current || !reviewRun || reviewRun.papers.some(paper => pendingReview(paper, reviewRun.excluded).length)) return;
    runLock.current = true;
    setReviewError("");
    setPublishingReport(true);
    try {
      await finishReport(reviewRun);
    } catch (error) {
      setReviewError(error instanceof Error ? error.message : "未能生成報告，請重試。");
    } finally {
      setPublishingReport(false);
      runLock.current = false;
    }
  }

  /* ───────────── JSON IMPORT / EXPORT ───────────── */
  async function handleJsonImport(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (!files.length) return;

    const incomingBatches: ClassBatch[] = [];
    const errors: string[] = [];
    let importedGrade = "";
    let importedLabel = "";

    for (const file of files) {
      try {
        const text = await file.text();
        const payload = parseAssessmentJson(text);
        if (!importedGrade) importedGrade = payload.grade;
        if (!importedLabel && payload.assessmentLabel) importedLabel = payload.assessmentLabel;
        incomingBatches.push(...payload.classes);
      } catch (err) {
        errors.push(`${file.name}：${err instanceof Error ? err.message : "讀取失敗"}`);
      }
    }

    if (!incomingBatches.length) {
      setImportNotice({
        type: "error",
        text: errors.length ? `匯入失敗：${errors.join("；")}` : "沒有可匯入的班級數據。",
      });
      return;
    }

    const existingGrade = classBatches[0]?.grade;
    if (existingGrade && importedGrade && existingGrade !== importedGrade) {
      const ok = window.confirm(`目前已有 ${existingGrade} 數據，匯入檔案為 ${importedGrade}。確定仍要合併嗎？`);
      if (!ok) return;
    }

    const { merged, added, updated } = mergeClassBatches(classBatches, incomingBatches);
    if (!classBatches.length) {
      if (importedGrade) setGrade(importedGrade);
      if (importedLabel) setAssessmentLabel(importedLabel);
    }
    setClassBatches(merged);
    setGradeInsights(null);
    if (merged.length >= 2) {
      setActiveScope("ALL");
      setActiveTab("compare");
    } else if (merged.length === 1) {
      setActiveScope(merged[0].className);
      setActiveTab("overview");
    }

    const parts: string[] = [];
    if (added.length) parts.push(`新增：${added.join("、")}`);
    if (updated.length) parts.push(`更新：${updated.join("、")}`);
    if (errors.length) parts.push(`略過錯誤檔：${errors.join("；")}`);
    setImportNotice({
      type: errors.length ? "error" : "success",
      text: `匯入完成（目前共 ${merged.length} 班）：${parts.join("；")}`,
    });
  }

  function exportSingleClassJson(batch: ClassBatch) {
    const payload = buildExportPayload({
      grade: batch.grade,
      assessmentLabel: batch.assessmentLabel,
      classes: [batch],
      answerKey: cachedAnswerKey?.grade === batch.grade ? cachedAnswerKey.questionSchema : undefined,
      excludedRefs: cachedAnswerKey?.grade === batch.grade ? cachedAnswerKey.excludedRefs : undefined,
    });
    downloadJsonFile(`數學班級數據_${batch.grade}_${batch.className}_${formatChineseDate()}.json`, payload);
  }

  function exportAllClassesJson() {
    if (!classBatches.length) return;
    const payload = buildExportPayload({
      grade: reportGrade,
      assessmentLabel: reportAssessmentLabel,
      classes: classBatches,
      answerKey: cachedAnswerKey?.grade === reportGrade ? cachedAnswerKey.questionSchema : undefined,
      excludedRefs: cachedAnswerKey?.grade === reportGrade ? cachedAnswerKey.excludedRefs : undefined,
    });
    const labelPart = reportAssessmentLabel || "全級";
    downloadJsonFile(`數學全級數據_${reportGrade}_${labelPart}_${formatChineseDate()}.json`, payload);
  }

  function removeClassBatch(targetClassName: string) {
    if (!window.confirm(`確定從本次分析中移除「${targetClassName}」嗎？`)) return;
    const next = classBatches.filter(b => b.className !== targetClassName);
    setClassBatches(next);
    setGradeInsights(null);
    if (activeScope === targetClassName) {
      setActiveScope(next.length >= 2 ? "ALL" : next[0]?.className || "ALL");
    }
  }

  function clearAllBatches() {
    if (!window.confirm("確定清空所有已收錄的班級數據嗎？（建議先匯出 JSON 備份）")) return;
    setClassBatches([]);
    setGradeInsights(null);
    setPracticeResults({});
    setActiveScope("ALL");
    setImportNotice(null);
  }

  /* ───────────── MAIN ANALYSIS ───────────── */
  async function runAnalysis() {
    if (runLock.current || !studentPdf) return;
    if (!answerKeyFile) {
      alert("請先上傳答案鍵。系統需要答案鍵作準確、快速的批改。");
      return;
    }
    const cleanClassName = className.trim() || `${gradeNumber}班${classBatches.length + 1}`;
    if (
      classBatches.some(b => b.className === cleanClassName) &&
      !window.confirm(`「${cleanClassName}」已存在於已收錄清單，重新批改會覆蓋該班舊數據。要繼續嗎？`)
    ) {
      return;
    }
    if (
      reviewRun &&
      (reviewRun.excluded.size > 0 || reviewRun.papers.some(paper => paper.teacherMarks.size > 0)) &&
      !window.confirm("重新批改會清除目前尚未儲存的覆核得分。要繼續嗎？")
    ) {
      return;
    }

    runLock.current = true;
    setAnalyzing(true);
    setReviewRun(null);
    setReviewError("");
    setProgress(0);
    setStatusMsg(`準備批改 ${cleanClassName}…`);
    setStudentProgress([]);
    let studentDoc: PDFDocumentProxy | null = null;

    try {
      setStatusMsg(`正在讀取 ${cleanClassName} 試卷 PDF…`);
      studentDoc = await loadPdfDocument(studentPdf, (message, percent) => {
        setStatusMsg(`正在讀取 ${cleanClassName} 試卷 PDF：${message}`);
        if (typeof percent === "number") setProgress(Math.min(5, Math.max(1, Math.round(percent * 0.05))));
      });
      const totalPages = studentDoc.numPages;
      setTotalPdfPages(totalPages);
      setProgress(5);

      let questionSchema: AnswerKeyQuestion[];
      let initialExcluded: string[] = [];
      const sig = fileSignature(answerKeyFile, renderMode);

      if (cachedAnswerKey && cachedAnswerKey.grade === grade && cachedAnswerKey.signature === sig) {
        questionSchema = cachedAnswerKey.questionSchema;
        initialExcluded = cachedAnswerKey.excludedRefs;
        setStatusMsg(`已沿用共用答案鍵（${questionSchema.length} 題），開始批改 ${cleanClassName}`);
        setProgress(15);
      } else {
        setStatusMsg("正在準備答案鍵…");
        const isPdf = answerKeyFile.type === "application/pdf" || /\.pdf$/i.test(answerKeyFile.name);
        const answerKey = isPdf
          ? await prepareAnswerKeyPdf(
              answerKeyFile,
              renderMode,
              (done, total) => setStatusMsg(`正在轉換答案鍵圖片 ${done}/${total} 頁…`),
              message => setStatusMsg(`正在讀取答案鍵：${message}`),
            )
          : { images: await imageToBase64(answerKeyFile) };
        setStatusMsg("正在分析答案鍵…");
        const keyResp = await fetch("/api/analyze-answer-key", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...answerKey, grade }),
        });
        const keyData = await keyResp.json().catch(() => null);
        if (!keyResp.ok || !keyData || keyData.error) {
          throw new Error(`答案鍵分析失敗：${keyData?.error || `HTTP ${keyResp.status}`}`);
        }
        if (!Array.isArray(keyData.question_schema) || !keyData.question_schema.length) {
          throw new Error("答案鍵未能識別出題目。請確認檔案列有題號及正確答案，並使用清晰的原檔。");
        }
        questionSchema = keyData.question_schema;
        setCachedAnswerKey({ signature: sig, grade, questionSchema, excludedRefs: [] });
        if (typeof keyData._model === "string" && keyData._model) setModelName(keyData._model);
        setStatusMsg(`已從答案鍵識別 ${questionSchema.length} 題`);
        setProgress(15);
      }

      const studentNames = namesText.trim().split("\n").filter(Boolean).map(n => n.trim());
      const chunks: { index: number; startPage: number; endPage: number; name: string }[] = [];
      const pagesPerPaper = Math.max(1, Math.min(20, pagesPerStudent));
      for (let page = 1; page <= totalPages; page += pagesPerPaper) {
        const idx = chunks.length;
        const name = studentNames[idx] || `學生${idx + 1}`;
        chunks.push({ index: idx + 1, startPage: page, endPage: Math.min(page + pagesPerPaper - 1, totalPages), name });
      }
      setStudentProgress(chunks.map(chunk => ({
        ...chunk,
        status: "waiting",
        detail: `第 ${chunk.startPage}-${chunk.endPage} 頁`,
        pageDone: 0,
        pageTotal: chunk.endPage - chunk.startPage + 1,
      })));

      const papers: GradingPaper[] = [];
      const baseProgress = 15;
      const progressPerStudent = (85 - baseProgress) / Math.max(chunks.length, 1);
      const STUDENT_CONCURRENCY = 8;
      let doneCount = 0;

      const processChunk = async (chunk: typeof chunks[number]) => {
        let readError: string | undefined;
        let rows: Record<string, unknown>[] = [];
        const TARGET_MB = 3.6;
        const callApi = async (imgs: string[]): Promise<Record<string, unknown>> => {
          const body = JSON.stringify({ images: imgs, questionSchema, grade, studentName: chunk.name, markingMode });
          let lastErr: unknown = null;
          for (let attempt = 1; attempt <= 2; attempt++) {
            try {
              const resp = await fetch("/api/analyze-student", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body,
              });
              const ct = resp.headers.get("content-type") || "";
              if (!ct.includes("application/json")) {
                const txt = await resp.text();
                throw new Error(`伺服器回傳非 JSON（HTTP ${resp.status}）：${txt.slice(0, 160)}`);
              }
              const data = await resp.json();
              if (!resp.ok || data.parse_error || !Array.isArray(data.question_results)) {
                throw new Error((data.error as string) || "AI 批改結果不完整，請重試。");
              }
              return data as Record<string, unknown>;
            } catch (e) {
              lastErr = e;
              if (attempt === 1) await new Promise(r => setTimeout(r, 800));
            }
          }
          throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
        };

        try {
          updateStudentProgress(chunk.index, { status: "rendering", detail: "正在轉成圖片", pageDone: 0 });
          let chunkImages = await renderPdfPagesToImages(studentDoc!, chunk.startPage, chunk.endPage, renderMode, (done, total) => {
            updateStudentProgress(chunk.index, { pageDone: done, pageTotal: total, detail: `已轉 ${done}/${total} 頁` });
          });

          if (chunkImages.some(image => approxBase64Mb([image]) > TARGET_MB)) {
            updateStudentProgress(chunk.index, { detail: "正在壓縮過大的頁面圖片" });
            const resized: string[] = [];
            for (const image of chunkImages) {
              const [pageImage] = await shrinkImagesToFit([image], TARGET_MB);
              resized.push(pageImage);
            }
            chunkImages = resized;
          }

          const subBatches = splitImagesByBudget(chunkImages, TARGET_MB);

          updateStudentProgress(chunk.index, {
            status: "analyzing",
            detail: subBatches.length > 1 ? `AI 並行批改（${subBatches.length} 段）` : "AI 正在批改",
          });

          const batches = await Promise.allSettled(subBatches.map(callApi));
          const subResults = batches.flatMap(batch => batch.status === "fulfilled" ? [batch.value] : []);
          const failed = batches.find(batch => batch.status === "rejected");
          if (failed) readError = failed.reason instanceof Error ? failed.reason.message : "AI 批改未完成。";
          const partialError = subResults.find(result => typeof result._batch_error === "string")?._batch_error;
          if (!readError && typeof partialError === "string") readError = partialError;
          const reportedModels = [...new Set(subResults.flatMap(result =>
            typeof result._model === "string" ? result._model.split(" / ") : [],
          ))];
          if (reportedModels.length) setModelName(reportedModels.join(" / "));
          rows = subResults.flatMap(result => result.question_results as Record<string, unknown>[]);
        } catch (error) {
          readError = error instanceof Error ? error.message : "未能讀取試卷。";
        } finally {
          const { confirmed, pending } = partitionQuestionResults(questionSchema, rows);
          papers.push({ ...chunk, confirmed, pending, teacherMarks: new Map(), readError });
          updateStudentProgress(chunk.index, pending.length
            ? { status: "review", detail: `${pending.length} 題待覆核` }
            : { status: "done", detail: "AI 批改完成" });
          doneCount++;
          setProgress(Math.min(99, Math.round(baseProgress + doneCount * progressPerStudent)));
          setStatusMsg(`${cleanClassName}：已完成 ${doneCount}/${chunks.length} 位學生（並發 ${STUDENT_CONCURRENCY} 路）`);
        }
      };

      const queue = [...chunks];
      const workers: Promise<void>[] = [];
      for (let w = 0; w < Math.min(STUDENT_CONCURRENCY, queue.length); w++) {
        workers.push((async () => {
          while (queue.length) {
            const c = queue.shift();
            if (!c) break;
            await processChunk(c);
          }
        })());
      }
      await Promise.all(workers);
      papers.sort((a, b) => a.index - b.index);
      const validExcluded = new Set(initialExcluded.filter(ref => questionSchema.some(q => q.question_ref === ref)));
      const run: GradingRun = {
        grade,
        className: cleanClassName,
        classLabel: assessmentLabel,
        studentPdf,
        answerKeyFile,
        answerKey: questionSchema,
        papers,
        excluded: validExcluded,
      };
      if (papers.some(paper => pendingReview(paper, validExcluded).length)) {
        setProgress(100);
        setStatusMsg(`${cleanClassName} 批改完成，等待老師覆核。`);
        setReviewRun(run);
      } else {
        await finishReport(run);
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setStatusMsg(`分析時發生錯誤：${msg}`);
    } finally {
      if (studentDoc) void studentDoc.destroy();
      setAnalyzing(false);
      runLock.current = false;
    }
  }

  /* ───────────── PRACTICE QUESTIONS ───────────── */
  async function generatePractice(
    studentKey: string,
    studentName: string,
    weakQs: Record<string, unknown>[],
    genType: string,
    allQs?: Record<string, unknown>[],
  ) {
    if (!activeAgg) return;
    setPracticeLoading(studentKey);
    try {
      const resp = await fetch("/api/generate-practice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentName,
          grade: reportGrade,
          weakQuestions: genType === "weakness" ? weakQs : undefined,
          allQuestions: genType === "consolidation" ? allQs : undefined,
          numQuestions: practiceNumQ,
          difficulty: practiceDiff,
          genType,
        }),
      });
      const data = await resp.json();
      data._gen_type = genType;
      setPracticeResults(prev => ({ ...prev, [studentKey]: data as PracticeResult }));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setPracticeResults(prev => ({
        ...prev,
        [studentKey]: { student_name: studentName, parse_error: true, error: msg } as unknown as PracticeResult,
      }));
    }
    setPracticeLoading(null);
  }

  async function generateAllPractice() {
    if (!activeAgg) return;
    const targets = activeAgg.student_results
      .filter(s => !s.parse_error)
      .map(s => ({ s, key: studentPracticeKey(s), wrong: (s.question_results || []).filter(q => !q.is_correct) }))
      .filter(({ key, wrong }) =>
        wrong.length > 0 &&
        !(practiceResults[key] && !practiceResults[key].parse_error && (practiceResults[key].practice_questions?.length || 0) > 0),
      );
    if (!targets.length) {
      alert("沒有需要生成的學生（已全部生成或無弱點）。");
      return;
    }
    setBatchPracticeRunning(true);
    setBatchPracticeProgress({ done: 0, total: targets.length });
    const PRACTICE_CONCURRENCY = 3;
    let next = 0;
    let done = 0;
    const workers = Array.from({ length: Math.min(PRACTICE_CONCURRENCY, targets.length) }, async () => {
      while (next < targets.length) {
        const idx = next++;
        const { s, key, wrong } = targets[idx];
        try {
          const resp = await fetch("/api/generate-practice", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              studentName: s.student_name,
              grade: reportGrade,
              weakQuestions: wrong as unknown as Record<string, unknown>[],
              numQuestions: practiceNumQ,
              difficulty: practiceDiff,
              genType: "weakness",
            }),
          });
          const data = await resp.json();
          data._gen_type = "weakness";
          setPracticeResults(prev => ({ ...prev, [key]: data as PracticeResult }));
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          setPracticeResults(prev => ({
            ...prev,
            [key]: { student_name: s.student_name, parse_error: true, error: msg } as unknown as PracticeResult,
          }));
        } finally {
          done++;
          setBatchPracticeProgress({ done, total: targets.length });
        }
      }
    });
    await Promise.all(workers);
    setBatchPracticeRunning(false);
  }

  const scopeText = isGradeView ? "全級" : "全班";
  const scopeDisplayName = isGradeView
    ? `全級（${gradeSummary?.classNames.join("、") || ""}）`
    : effectiveScope;
  const exportLabel = isGradeView
    ? `${reportAssessmentLabel ? `${reportAssessmentLabel}_` : ""}全級`
    : `${reportAssessmentLabel ? `${reportAssessmentLabel}_` : ""}${effectiveScope}`;

  /* ───────────── RENDER ───────────── */
  return (
    <div>
      {/* Institutional Masthead */}
      <header className="masthead">
        <div className="masthead-inner">
          <div className="masthead-brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="中華基督教會基慈小學校徽" className="masthead-crest" />
            <div className="masthead-titles">
              <h1>中華基督教會基慈小學 數學表現分析系統</h1>
              <p className="masthead-subtitle">分班批改、紅筆識別與全級跨班弱點診斷工作台</p>
            </div>
          </div>
          <div className="masthead-meta">
            <span>視覺批改 <strong>{modelName}</strong></span>
            <span>文字分析 <strong>{textModelName}</strong></span>
          </div>
        </div>
      </header>

      <main className="container">
        {/* Asymmetric Two-Column Workbench */}
        <div className="workspace-grid">
          {/* Primary Left Sheet: Upload + Config + Run */}
          <section className="sheet" aria-label="試卷上傳與設定">
            <div className="sheet-top-banner">
              <div>
                <h2>上傳試卷與共用答案鍵</h2>
                <p className="section-desc">同一年級只需分析一次答案鍵，之後逐班上傳學生試卷 PDF 即可。</p>
              </div>
            </div>

            <div className="sheet-section">
              <div className="two-col">
                <div>
                  <div className="upload-field-label">
                    <span>全級共用答案鍵</span>
                    <small>必填，同級只須分析一次</small>
                  </div>
                  <div
                    className={`upload-zone upload-zone-key ${answerKeyFile ? "has-file" : ""}`}
                    onClick={() => answerKeyRef.current?.click()}
                  >
                    <input
                      ref={answerKeyRef}
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                      onChange={e => {
                        if (e.target.files?.[0]) setAnswerKeyFile(e.target.files[0]);
                      }}
                    />
                    <div className="upload-icon"><IconCheckSheet /></div>
                    <div className="upload-copy">
                      <strong>{answerKeyFile ? answerKeyFile.name : "選擇答案鍵檔案"}</strong>
                      <span>{answerKeyFile ? "點擊更換檔案" : "支援 PDF、JPG 或 PNG"}</span>
                    </div>
                  </div>
                  {answerKeyCacheValid && cachedAnswerKey && (
                    <div className="key-cache-bar">
                      <span>
                        已解析 <strong>{cachedAnswerKey.questionSchema.length}</strong> 題
                        {cachedAnswerKey.excludedRefs.length ? `（${cachedAnswerKey.excludedRefs.length} 題不計分）` : ""}，批改下一班將自動沿用。
                      </span>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={analyzing}
                        onClick={() => setCachedAnswerKey(null)}
                      >
                        重新分析
                      </button>
                    </div>
                  )}
                </div>

                <div>
                  <div className="upload-field-label">
                    <span>單班學生試卷 PDF</span>
                    <small>建議彩色掃描</small>
                  </div>
                  <div
                    className={`upload-zone upload-zone-pdf ${studentPdf ? "has-file" : ""}`}
                    onClick={() => studentPdfRef.current?.click()}
                  >
                    <input
                      ref={studentPdfRef}
                      type="file"
                      accept=".pdf"
                      onChange={e => {
                        if (e.target.files?.[0]) void handleStudentPdf(e.target.files[0]);
                      }}
                    />
                    <div className="upload-icon"><IconDocument /></div>
                    <div className="upload-copy">
                      <strong>{studentPdf ? studentPdf.name : "選擇該班試卷 PDF"}</strong>
                      <span>
                        {totalPdfPages > 0
                          ? `共 ${totalPdfPages} 頁，每人 ${pagesPerStudent} 頁，約 ${estStudents} 位學生`
                          : "點擊選擇該班合併 PDF"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="sheet-section">
              <div className="section-header">
                <h2>年級、班別與批改設定</h2>
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label htmlFor="grade-select">年級</label>
                  <select id="grade-select" value={grade} onChange={e => handleGradeChange(e.target.value)}>
                    {["P1", "P2", "P3", "P4", "P5", "P6"].map(g => <option key={g}>{g}</option>)}
                  </select>
                </div>

                <div className="form-group">
                  <label htmlFor="pages-input">每位學生試卷頁數</label>
                  <input
                    id="pages-input"
                    type="number"
                    min={1}
                    max={20}
                    value={pagesPerStudent}
                    onChange={e => setPagesPerStudent(parseInt(e.target.value) || 4)}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="assessment-input">評估名稱（選填）</label>
                  <input
                    id="assessment-input"
                    value={assessmentLabel}
                    onChange={e => setAssessmentLabel(e.target.value)}
                    placeholder="例：2026-27 上學期測驗一"
                  />
                </div>
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label htmlFor="class-name-input">班別</label>
                  <div className="class-input-combo">
                    <div className="segmented segmented-full" role="group" aria-label="快捷班別選擇">
                      {quickClassOptions.map((opt, idx) => (
                        <button
                          key={opt}
                          type="button"
                          className={`tone-${idx % 4}`}
                          aria-pressed={className.trim() === opt}
                          onClick={() => setClassName(opt)}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                    <input
                      id="class-name-input"
                      style={{ width: 92 }}
                      value={className}
                      onChange={e => setClassName(e.target.value)}
                      placeholder={`${gradeNumber}信`}
                      aria-label="自訂班別名稱"
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="render-mode">掃描辨識畫質</label>
                  <select id="render-mode" value={renderMode} onChange={e => setRenderMode(e.target.value as RenderMode)}>
                    {Object.entries(PDF_RENDER_PRESETS).map(([mode, preset]) => (
                      <option key={mode} value={mode}>{preset.label}（{preset.hint}）</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: 16 }}>
                <label>試卷批改模式</label>
                <div className="segmented segmented-full" role="group" aria-label="試卷批改模式">
                  <button
                    type="button"
                    className="mode-red"
                    aria-pressed={markingMode === "teacher_marked"}
                    onClick={() => setMarkingMode("teacher_marked")}
                  >
                    已由老師紅筆批改（優先識別紅筆剔、交叉及部分分）
                  </button>
                  <button
                    type="button"
                    className="mode-ai"
                    aria-pressed={markingMode === "ai_grade"}
                    onClick={() => setMarkingMode("ai_grade")}
                  >
                    未批改原卷（由 AI 按答案鍵批改）
                  </button>
                </div>
                <small>
                  {markingMode === "teacher_marked"
                    ? "以老師紅筆批改記號為得分依據，忽略紅筆改正字樣，同時讀取學生原本錯答作弱點診斷。"
                    : "適用於未經批改的空白原卷，由 AI 直接核對答案鍵評分。"}
                </small>
              </div>

              <div className="form-group full">
                <label htmlFor="names-textarea">該班學生姓名（選填，每行一位）</label>
                <textarea
                  id="names-textarea"
                  rows={3}
                  value={namesText}
                  onChange={e => setNamesText(e.target.value)}
                  placeholder={"陳大文\n李小明\n黃美玲（留空則自動命名為學生1、學生2…）"}
                />
              </div>
            </div>

            <div className="sheet-section action-bar">
              <span style={{ fontSize: "var(--text-sm)", color: "var(--ink-secondary)" }}>
                {studentPdf && answerKeyFile
                  ? `就緒：準備批改「${className.trim() || `${gradeNumber}班`}」`
                  : "請先上傳答案鍵與該班試卷 PDF"}
              </span>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                {classBatches.length > 0 && !analyzing && !reviewRun && (
                  <button type="button" className="btn btn-secondary" onClick={prepareNextClass}>
                    清空並準備下一班
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-crimson btn-lg"
                  disabled={!studentPdf || !answerKeyFile || analyzing || publishingReport}
                  onClick={runAnalysis}
                >
                  {analyzing
                    ? `正在批改 ${className.trim() || "班級"}…`
                    : reviewRun
                      ? `重新批改 ${className.trim() || "本班"}`
                      : `開始批改並加入「${className.trim() || `${gradeNumber}班`}」`}
                </button>
              </div>
            </div>
          </section>

          {/* Right Rail: Class Ledger & JSON Merge */}
          <aside className="sheet ledger-sheet" aria-label="已收錄班別與數據合併">
            <div className="sheet-top-banner-navy">
              <h2>已收錄班別（{classBatches.length}）</h2>
              {classBatches.length > 0 && (
                <button type="button" className="btn btn-danger-ghost btn-sm" onClick={clearAllBatches}>
                  清空全部
                </button>
              )}
            </div>
            <div className="sheet-section">
              <p className="section-desc" style={{ marginTop: 0 }}>
                逐班批改自動收錄於此，或由各班科任老師各自匯出 JSON 後一次多選合併成全級數據。
              </p>

              {importNotice && (
                <div className={importNotice.type === "error" ? "error-box" : "success-box"}>
                  {importNotice.text}
                </div>
              )}

              {classBatches.length > 0 && gradeSummary ? (
                <div className="ledger-list" style={{ marginTop: 12 }}>
                  {classBatches.map((batch, idx) => {
                    const agg = gradeSummary.byClass[batch.className];
                    const isSelected = !isGradeView && effectiveScope === batch.className;
                    return (
                      <div key={batch.className} className={`ledger-row tone-${idx % 4} ${isSelected ? "is-active" : ""}`}>
                        <div className="ledger-row-main" onClick={() => setActiveScope(batch.className)}>
                          <div className="ledger-row-title">
                            <strong>{batch.className}</strong>
                            <span className="ledger-row-score">{agg?.class_average ?? 0}%</span>
                          </div>
                          <div className="ledger-row-meta">
                            {batch.grade}，{agg?.valid_students ?? 0} 人，弱題 {agg?.weak_questions.length ?? 0} 題
                          </div>
                        </div>
                        <div className="ledger-row-actions">
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => exportSingleClassJson(batch)}>
                            匯出
                          </button>
                          <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => removeClassBatch(batch.className)}>
                            移除
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="ledger-empty">
                  尚未收錄任何班級。完成第一班批改，或直接匯入已儲存的班級 JSON 檔案，即可於下方查看分析報表。
                </div>
              )}

              <div className="ledger-footer-actions">
                <input
                  ref={jsonImportRef}
                  type="file"
                  accept=".json,application/json"
                  multiple
                  style={{ display: "none" }}
                  onChange={handleJsonImport}
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={analyzing || publishingReport}
                  onClick={() => jsonImportRef.current?.click()}
                >
                  匯入班級或全級 JSON（支援多檔合併）
                </button>
                {classBatches.length > 0 && (
                  <button type="button" className="btn btn-primary" onClick={exportAllClassesJson}>
                    匯出{classBatches.length >= 2 ? "全級合併" : "本班"}數據 (.json)
                  </button>
                )}
              </div>
            </div>
          </aside>
        </div>

        {/* Teacher Review */}
        {reviewRun && (
          <div style={{ marginTop: 22 }}>
            <TeacherReview
              run={reviewRun}
              busy={publishingReport}
              error={reviewError}
              onMark={saveTeacherMark}
              onToggleExcluded={toggleExcluded}
              onFinish={publishReviewedReport}
            />
          </div>
        )}

        {/* Progress */}
        {!reviewRun && (analyzing || progress > 0) && (
          <div className="card" style={{ marginTop: 22 }}>
            <div className="progress-head">
              <div>{statusMsg}</div>
              <strong>{progress}%</strong>
            </div>
            <div className="progress-bar"><div className="fill" style={{ width: `${progress}%` }} /></div>
            {studentProgress.length > 0 && (
              <div className="student-progress-list">
                {studentProgress.map(item => (
                  <div className={`student-progress-row ${item.status}`} key={item.index}>
                    <div className="student-progress-main">
                      <strong>{item.index}. {item.name}</strong>
                      <span>第 {item.startPage}-{item.endPage} 頁</span>
                    </div>
                    <div className="student-progress-detail">
                      <span className={`student-status ${item.status}`}>{STUDENT_STATUS_LABELS[item.status]}</span>
                      <span>{item.detail}</span>
                    </div>
                    {item.pageTotal ? (
                      <div className="mini-progress">
                        <div style={{ width: `${Math.round(((item.pageDone || 0) / item.pageTotal) * 100)}%` }} />
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ───── RESULTS ───── */}
        {activeAgg && gradeSummary && !activeAgg.error && (
          <section className="results-shell" aria-label="數學表現分析報告">
            <div className="results-header">
              <div>
                <h2 className="results-title">
                  {reportGrade} {scopeDisplayName} 數學表現分析報告
                </h2>
                <p className="results-subtitle">
                  {reportAssessmentLabel ? `${reportAssessmentLabel}，` : ""}
                  共 {activeAgg.valid_students} 位有效學生，平均分 {activeAgg.class_average}%
                  {!hasMultipleClasses ? "（再加入一班即可解鎖全級總覽與班別比較）" : ""}
                </p>
              </div>

              <div className="segmented" role="group" aria-label="切換全級或單班視角">
                {hasMultipleClasses && (
                  <button
                    type="button"
                    aria-pressed={isGradeView}
                    onClick={() => setActiveScope("ALL")}
                  >
                    全級總覽（{classBatches.length} 班）
                  </button>
                )}
                {gradeSummary.classNames.map(cls => {
                  const selected = !isGradeView && effectiveScope === cls;
                  return (
                    <button
                      key={cls}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setActiveScope(cls)}
                    >
                      {cls}
                    </button>
                  );
                })}
              </div>
            </div>

            <nav className="tabs" aria-label="報告分頁">
              {tabs.map(t => (
                <button
                  key={t.id}
                  type="button"
                  className={`tab ${currentTab === t.id ? "active" : ""}`}
                  onClick={() => setActiveTab(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </nav>

            {currentTab === "overview" && (
              <TabOverview
                agg={activeAgg}
                insights={activeInsights}
                scopeText={scopeText}
                onGenerateInsights={generateInsightsForActiveScope}
                generatingInsights={generatingInsights}
              />
            )}
            {currentTab === "compare" && isGradeView && (
              <TabClassCompare
                comparison={gradeSummary.comparison}
                gradeAgg={gradeSummary.gradeAgg}
                onSelectClass={cls => {
                  setActiveScope(cls);
                  setActiveTab("overview");
                }}
              />
            )}
            {currentTab === "ranking" && (
              <TabRanking agg={activeAgg} scopeText={scopeText} showClass={isGradeView} />
            )}
            {currentTab === "automark" && (
              <TabAutoMarking agg={activeAgg} scopeText={scopeText} showClass={isGradeView} />
            )}
            {currentTab === "qstats" && (
              <TabQuestionStats agg={activeAgg} scopeText={scopeText} />
            )}
            {currentTab === "heatmap" && (
              <TabHeatmap agg={activeAgg} scopeText={scopeText} showClass={isGradeView} />
            )}
            {currentTab === "weak" && (
              <TabWeakDiagnosis
                agg={activeAgg}
                insights={activeInsights}
                scopeText={scopeText}
                onGenerateInsights={generateInsightsForActiveScope}
                generatingInsights={generatingInsights}
              />
            )}
            {currentTab === "teaching" && (
              <TabTeaching
                insights={activeInsights}
                scopeText={scopeText}
                onGenerateInsights={generateInsightsForActiveScope}
                generatingInsights={generatingInsights}
              />
            )}
            {currentTab === "practice" && (
              <TabPractice
                agg={activeAgg}
                grade={reportGrade}
                scopeLabel={isGradeView ? "全級" : effectiveScope}
                showClass={isGradeView}
                practiceNumQ={practiceNumQ}
                setPracticeNumQ={setPracticeNumQ}
                practiceDiff={practiceDiff}
                setPracticeDiff={setPracticeDiff}
                practiceResults={practiceResults}
                practiceLoading={practiceLoading}
                generatePractice={generatePractice}
                generateAllPractice={generateAllPractice}
                batchPracticeRunning={batchPracticeRunning}
                batchPracticeProgress={batchPracticeProgress}
              />
            )}
            {currentTab === "export" && (
              <div className="card">
                <h3>匯出分析報告與數據檔</h3>
                <p className="section-desc" style={{ marginBottom: 16 }}>
                  可下載完整 HTML 分析報告供離線閱讀或列印（全級報告自動附帶跨班比較表）；亦可匯出 JSON 數據檔以便日後合併其他班別。
                </p>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() =>
                      downloadHtmlFile(
                        `數學分析報告_${reportGrade}_${exportLabel}_${formatChineseDate()}.html`,
                        buildClassReportHtml(
                          activeAgg,
                          activeInsights,
                          reportGrade,
                          isGradeView
                            ? `${scopeDisplayName}${reportAssessmentLabel ? ` ${reportAssessmentLabel}` : ""}`
                            : `${effectiveScope}${reportAssessmentLabel ? ` ${reportAssessmentLabel}` : ""}`,
                          {
                            isGradeView,
                            comparison: isGradeView ? gradeSummary.comparison : null,
                          },
                        ),
                      )
                    }
                  >
                    下載「{isGradeView ? "全級（含跨班比較）" : effectiveScope}」HTML 報告
                  </button>
                  {activeBatch && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => exportSingleClassJson(activeBatch)}
                    >
                      匯出「{activeBatch.className}」班級數據 (.json)
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={exportAllClassesJson}
                  >
                    匯出全部已收錄班級數據 (.json)
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
