"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist/types/src/display/api";
import { loadPdfDocument, renderPdfPagesToImages } from "@/lib/pdf";
import type { QuestionReviewIssue } from "@/lib/question-results";
import { pendingReview, validTeacherMark, type GradingRun, type TeacherMark } from "@/lib/teacher-review";

function ReviewSource({ file, label, firstPage, lastPage }: {
  file: File;
  label: string;
  firstPage: number;
  lastPage?: number;
}) {
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  const [url, setUrl] = useState("");
  const [page, setPage] = useState(firstPage);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [loadError, setLoadError] = useState("");
  const [preview, setPreview] = useState<{ page: number; image?: string; error?: string } | null>(null);

  useEffect(() => {
    const sourceUrl = URL.createObjectURL(file);
    setUrl(sourceUrl);
    let disposed = false;
    let opened: PDFDocumentProxy | undefined;
    if (isPdf) {
      loadPdfDocument(file).then(pdf => {
        if (disposed) {
          void pdf.destroy().catch(() => undefined);
          return;
        }
        opened = pdf;
        setDoc(pdf);
      }).catch(() => { if (!disposed) setLoadError("無法預覽 PDF。可開啟原檔核對。"); });
    }
    return () => {
      disposed = true;
      URL.revokeObjectURL(sourceUrl);
      if (opened) void opened.destroy().catch(() => undefined);
    };
  }, [file, isPdf]);

  useEffect(() => {
    if (!doc) return;
    let disposed = false;
    renderPdfPagesToImages(doc, page, page, "accurate").then(([image]) => {
      if (!disposed) setPreview({ page, image });
    }).catch(() => {
      if (!disposed) setPreview({ page, error: "無法預覽這一頁。可開啟原檔核對。" });
    });
    return () => { disposed = true; };
  }, [doc, page]);

  const end = lastPage ?? doc?.numPages ?? firstPage;
  const visible = preview?.page === page ? preview : null;
  const imageUrl = isPdf ? (visible?.image ? `data:image/jpeg;base64,${visible.image}` : "") : url;
  const error = loadError || visible?.error;
  return (
    <div className="review-source">
      <div className="review-source-bar">
        {isPdf && <div className="review-paging">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPage(page - 1)} disabled={page <= firstPage}>上一頁</button>
          <span aria-live="polite">{label}第 {page} 頁{doc && ` / ${end}`}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPage(page + 1)} disabled={!doc || page >= end}>下一頁</button>
        </div>}
        {url && <a href={isPdf ? `${url}#page=${page}` : url} target="_blank" rel="noreferrer">開啟{label}原檔</a>}
      </div>
      <div className="review-document" aria-busy={!error && !imageUrl}>
        {imageUrl ? <img src={imageUrl} alt={isPdf ? `${label}第 ${page} 頁` : label} /> :
          <p role="status">{error || "正在載入預覽…"}</p>}
      </div>
    </div>
  );
}

function ReviewItem({ issue, mark, excluded, canExclude, busy, onSave, onEdit, onToggleExcluded }: {
  issue: QuestionReviewIssue;
  mark?: TeacherMark;
  excluded: boolean;
  canExclude: boolean;
  busy: boolean;
  onSave: (mark: TeacherMark) => void;
  onEdit: () => void;
  onToggleExcluded: () => void;
}) {
  const { question } = issue;
  const [answer, setAnswer] = useState(mark?.studentAnswer ?? issue.extractedAnswer);
  const [awarded, setAwarded] = useState(mark ? String(mark.marksAwarded) : "");
  const [possible, setPossible] = useState(String(mark?.marksPossible ?? issue.marksPossible));
  const [error, setError] = useState("");
  const max = question.marks ?? Number(possible);

  function save(blank: boolean) {
    const result: TeacherMark = {
      marksPossible: max,
      marksAwarded: blank ? 0 : Number(awarded),
      studentAnswer: blank ? "" : answer.trim(),
      blank,
    };
    if ((!blank && !awarded.trim()) || !validTeacherMark(issue, result)) {
      setError("請輸入 0 至滿分之間嘅得分，滿分須大於 0。");
      return;
    }
    setError("");
    if (blank) {
      setAnswer("");
      setAwarded("0");
    }
    onSave(result);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save(false);
  }

  return (
    <article className="review-item">
      <div className="review-item-title">
        <h4>第 {question.question_ref} 題</h4>
        <span className={mark || excluded ? "review-tag is-resolved" : "review-tag"}>
          {excluded ? "全班不計分" : mark ? `已確認 ${mark.marksAwarded} / ${mark.marksPossible}` : issue.reason}
        </span>
      </div>
      <p className="review-answer-key"><strong>答案鍵</strong> {question.correct_answer || "—"}</p>
      {issue.detail && <div className="warn-box" style={{ marginBlock: "8px 10px" }}>{issue.detail}</div>}
      {!excluded && mark && (
        <div className="review-saved">
          <p>{mark.blank ? "老師確認未作答" : mark.studentAnswer || "已記錄老師給分"}</p>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={onEdit}>修改得分</button>
        </div>
      )}
      {!excluded && !mark && (
        <form onSubmit={submit} className="review-mark-form">
          <label className="form-group">
            <span>學生答案（選填）</span>
            <input type="text" value={answer} disabled={busy} onChange={e => setAnswer(e.target.value)} />
          </label>
          <div className="review-mark-fields">
            <label className="form-group">
              <span>第 {question.question_ref} 題得分</span>
              <input type="number" min="0" max={Number.isFinite(max) && max > 0 ? max : undefined} step="any" inputMode="decimal" required value={awarded} disabled={busy} onChange={e => setAwarded(e.target.value)} />
            </label>
            <label className="form-group">
              <span>滿分</span>
              <input type="number" min="0.01" step="any" inputMode="decimal" required value={question.marks ?? possible} readOnly={question.marks !== null} disabled={busy} onChange={e => setPossible(e.target.value)} />
            </label>
          </div>
          {error && <p role="alert" className="review-validation">{error}</p>}
          <div className="review-actions">
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>儲存得分</button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => save(true)}>確認未作答</button>
          </div>
        </form>
      )}
      <button type="button" className="review-text-button" disabled={busy || (!excluded && !canExclude)} onClick={onToggleExcluded}>
        {excluded ? "恢復全班計分" : "設定為全班不計分"}
      </button>
    </article>
  );
}

export function TeacherReview({ run, busy, error, onMark, onToggleExcluded, onFinish }: {
  run: GradingRun;
  busy: boolean;
  error: string;
  onMark: (index: number, questionRef: string, mark: TeacherMark | null) => void;
  onToggleExcluded: (questionRef: string) => void;
  onFinish: () => void;
}) {
  const reviewPapers = run.papers.filter(paper => paper.pending.length);
  const [activeIndex, setActiveIndex] = useState(reviewPapers[0]?.index);
  const [view, setView] = useState<"paper" | "key">("paper");
  const paper = reviewPapers.find(item => item.index === activeIndex) ?? reviewPapers[0];
  const left = reviewPapers.map(item => ({ index: item.index, issues: pendingReview(item, run.excluded).length }));
  const incomplete = left.filter(item => item.issues > 0);
  const next = incomplete.find(item => item.index > paper.index) ?? incomplete.find(item => item.index !== paper.index);
  const ready = incomplete.length === 0;

  function select(index: number) {
    setActiveIndex(index);
    setView("paper");
  }

  return (
    <section className="card teacher-review" aria-labelledby="teacher-review-title">
      <div className="review-header">
        <div>
          <h2 id="teacher-review-title">老師覆核{run.className ? ` — ${run.className}` : ""}</h2>
          <p role="status">{ready ? "覆核完成，可以加入班級並生成報告。" : `仲有 ${incomplete.length} 份試卷 · ${incomplete.reduce((sum, item) => sum + item.issues, 0)} 題待覆核`}</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={onFinish} disabled={busy || !ready}>
          {busy ? "正在生成報告…" : `完成覆核並加入${run.className || "班級"}`}
        </button>
      </div>
      {error && <p className="error-box" role="alert">{error}</p>}
      <div className="review-student-bar">
        <label className="form-group">
          <span>選擇學生</span>
          <select value={paper.index} onChange={e => select(Number(e.target.value))} disabled={busy}>
            {reviewPapers.map((item, i) => <option key={item.index} value={item.index}>{item.name}（{left[i].issues ? `${left[i].issues} 題待覆核` : "已完成"}）</option>)}
          </select>
        </label>
        {next && <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => select(next.index)}>下一位待覆核</button>}
      </div>
      {run.excluded.size > 0 && (
        <div className="review-exclusions">
          <strong>全班不計分</strong>
          {[...run.excluded].map(ref => <button key={ref} type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onToggleExcluded(ref)}>恢復第 {ref} 題</button>)}
        </div>
      )}
      <div className="review-workspace">
        <div className="review-viewer">
          <div className="review-view-toggle" aria-label="預覽檔案">
            <button type="button" className="btn btn-secondary btn-sm" aria-pressed={view === "paper"} onClick={() => setView("paper")}>學生試卷</button>
            <button type="button" className="btn btn-secondary btn-sm" aria-pressed={view === "key"} onClick={() => setView("key")}>
              {run.answerKeyFile ? "答案鍵原檔" : "雲端共用答案鍵"}
            </button>
          </div>
          {view === "paper" ? (
            <ReviewSource key={`paper-${paper.index}`} file={run.studentPdf} label="試卷" firstPage={paper.startPage} lastPage={paper.endPage} />
          ) : run.answerKeyFile ? (
            <ReviewSource key="key" file={run.answerKeyFile} label="答案鍵" firstPage={1} />
          ) : (
            <div className="review-source">
              <div className="review-source-bar">
                <span>雲端共用答案鍵（共 {run.answerKey.length} 題）</span>
              </div>
              <div className="review-document" style={{ background: "#FFFFFF" }}>
                <table>
                  <thead>
                    <tr><th>題號</th><th>分值</th><th>範疇／主題</th><th>正確答案</th></tr>
                  </thead>
                  <tbody>
                    {run.answerKey.map(q => (
                      <tr key={q.question_ref}>
                        <td><strong>{q.question_ref}</strong></td>
                        <td>{q.marks ?? "—"}</td>
                        <td>{q.strand}{q.topic ? ` / ${q.topic}` : ""}</td>
                        <td>{q.correct_answer || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
        <div className="review-questions">
          {paper.readError && <p className="info-box">部分頁面未能完成 AI 批改。{paper.readError}</p>}
          {paper.pending.map(issue => {
            const ref = issue.question.question_ref;
            return <ReviewItem key={`${paper.index}-${ref}`} issue={issue} mark={paper.teacherMarks.get(ref)} excluded={run.excluded.has(ref)}
              canExclude={run.answerKey.length - run.excluded.size > 1} busy={busy}
              onSave={mark => onMark(paper.index, ref, mark)} onEdit={() => onMark(paper.index, ref, null)} onToggleExcluded={() => onToggleExcluded(ref)} />;
          })}
        </div>
      </div>
    </section>
  );
}
