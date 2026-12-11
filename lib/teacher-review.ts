import { performanceLevel } from "./grading";
import type { QuestionReviewIssue } from "./question-results";
import type { AnswerKeyQuestion, QuestionResult, StudentResult } from "./types";

export interface TeacherMark {
  marksPossible: number;
  marksAwarded: number;
  studentAnswer: string;
  blank: boolean;
}

export interface GradingPaper {
  index: number;
  name: string;
  startPage: number;
  endPage: number;
  confirmed: QuestionResult[];
  pending: QuestionReviewIssue[];
  teacherMarks: Map<string, TeacherMark>;
  readError?: string;
}

export interface GradingRun {
  grade: string;
  className: string;
  classLabel: string;
  studentPdf: File;
  answerKeyFile?: File | null;
  answerKey: AnswerKeyQuestion[];
  papers: GradingPaper[];
  excluded: Set<string>;
}

export function pendingReview(paper: GradingPaper, excluded: Set<string>): QuestionReviewIssue[] {
  return paper.pending.filter(({ question }) => !excluded.has(question.question_ref) && !paper.teacherMarks.has(question.question_ref));
}

export function validTeacherMark(issue: QuestionReviewIssue, mark: TeacherMark): boolean {
  return Number.isFinite(mark.marksPossible) && mark.marksPossible > 0 &&
    (issue.question.marks === null || issue.question.marks === mark.marksPossible) &&
    Number.isFinite(mark.marksAwarded) && mark.marksAwarded >= 0 && mark.marksAwarded <= mark.marksPossible &&
    (!mark.blank || (mark.marksAwarded === 0 && !mark.studentAnswer));
}

export function buildReviewedResults(run: GradingRun) {
  const scoringKey = run.answerKey.filter(question => !run.excluded.has(question.question_ref));
  if (!scoringKey.length) throw new Error("請保留至少一道計分題目。");

  const results: StudentResult[] = run.papers.map(paper => {
    const byRef = new Map(paper.confirmed.map(question => [question.question_ref, question]));
    for (const issue of paper.pending) {
      const { question } = issue;
      if (run.excluded.has(question.question_ref)) continue;
      const mark = paper.teacherMarks.get(question.question_ref);
      if (!mark || !validTeacherMark(issue, mark)) throw new Error(`${paper.name} 第 ${question.question_ref} 題尚待覆核。`);
      const fullMarks = mark.marksAwarded === mark.marksPossible;
      byRef.set(question.question_ref, {
        question_ref: question.question_ref,
        topic: question.topic,
        strand: question.strand,
        marks_possible: mark.marksPossible,
        marks_awarded: mark.marksAwarded,
        is_correct: fullMarks,
        student_answer: mark.studentAnswer.trim(),
        correct_answer: question.correct_answer,
        error_type: fullMarks ? null : mark.blank ? "未作答" : "老師覆核",
        error_description: fullMarks ? null : mark.blank ? "老師確認未作答" : "分數經老師覆核",
      });
    }
    const questionResults = scoringKey.map(question => {
      const result = byRef.get(question.question_ref);
      if (!result) throw new Error(`${paper.name} 第 ${question.question_ref} 題缺少得分。`);
      return result;
    });
    const totalAwarded = Math.round(questionResults.reduce((sum, question) => sum + question.marks_awarded, 0) * 100) / 100;
    const totalPossible = Math.round(questionResults.reduce((sum, question) => sum + question.marks_possible, 0) * 100) / 100;
    const percentage = Math.round(1000 * totalAwarded / totalPossible) / 10;
    return {
      student_name: paper.name,
      student_index: paper.index,
      class_name: run.className,
      total_marks_awarded: totalAwarded,
      total_marks_possible: totalPossible,
      percentage,
      performance_level: performanceLevel(percentage),
      question_results: questionResults,
    };
  });
  return { results, expectedQuestions: scoringKey.map(question => question.question_ref) };
}
