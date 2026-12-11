/* Shared TypeScript types for Math Analyzer */

export type MarkingMode = "teacher_marked" | "ai_grade";
export type TeacherPenMark = "tick" | "cross" | "partial" | "none";

export interface QuestionResult {
  question_ref: string;
  topic: string;
  strand: string;
  marks_possible: number;
  marks_awarded: number;
  is_correct: boolean;
  teacher_mark?: TeacherPenMark;
  student_answer: string;
  correct_answer: string;
  error_type: string | null;
  error_description: string | null;
}

export interface StudentResult {
  student_name: string;
  student_index: number;
  class_name?: string;
  total_marks_awarded: number;
  total_marks_possible: number;
  percentage: number;
  performance_level: string;
  question_results: QuestionResult[];
  parse_error?: boolean;
  error?: string;
}

export interface QuestionStat {
  question_ref: string;
  topic: string;
  strand: string;
  marks_possible: number;
  class_correct_count: number;
  class_correct_rate: number;
  class_average_marks: number | null;
  common_errors: string[];
  rank?: number;
}

export interface StrandStat {
  strand: string;
  class_average_rate: number;
  questions: string[];
  status: string;
}

export interface ClassAggregated {
  total_students: number;
  valid_students: number;
  class_average: number;
  class_distribution: Record<string, number>;
  student_results: StudentResult[];
  question_stats: QuestionStat[];
  strand_stats: StrandStat[];
  weak_questions: QuestionStat[];
  student_ranking: Array<{
    rank: number;
    student_name: string;
    class_name?: string;
    percentage: number;
    total_marks_awarded: number | string;
    total_marks_possible: number | string;
    performance_level: string;
  }>;
  error?: string;
}

export interface ClassBatch {
  className: string;
  grade: string;
  assessmentLabel: string;
  expectedQuestions: string[];
  studentResults: StudentResult[];
  insights: ClassInsights | null;
  updatedAt: string;
  updatedBy?: string;
}

export interface CloudClassSummary {
  className: string;
  studentCount: number;
  averageScore: number;
  updatedBy: string;
  updatedAt: string;
}

export interface CloudAssessmentSummary {
  id: string;
  grade: string;
  title: string;
  pagesPerStudent: number;
  markingMode: MarkingMode;
  answerKeyName: string;
  questionCount: number;
  excludedCount: number;
  hasGradeInsights: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  classes: CloudClassSummary[];
  totalStudents: number;
}

export interface CloudAssessmentDetail {
  id: string;
  grade: string;
  title: string;
  pagesPerStudent: number;
  markingMode: MarkingMode;
  answerKeyName: string;
  answerKey: AnswerKeyQuestion[];
  excludedRefs: string[];
  gradeInsights: ClassInsights | null;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  classes: ClassBatch[];
}

export interface AssessmentExportPayload {
  format: "keitsz-math-analyzer";
  version: 1;
  exportedAt: string;
  grade: string;
  assessmentLabel: string;
  answerKey?: AnswerKeyQuestion[];
  excludedRefs?: string[];
  classes: ClassBatch[];
}

export interface ClassComparisonMetric {
  className: string;
  totalStudents: number;
  validStudents: number;
  average: number;
  excellentCount: number;
  excellentRate: number;
  goodOrAboveCount: number;
  goodOrAboveRate: number;
  passCount: number;
  passRate: number;
  needAttentionCount: number;
  needAttentionRate: number;
  weakQuestionCount: number;
  distribution: Record<string, number>;
}

export interface StrandComparisonRow {
  strand: string;
  gradeRate: number;
  byClass: Record<string, number | null>;
}

export interface QuestionComparisonRow {
  question_ref: string;
  topic: string;
  strand: string;
  gradeRate: number;
  byClass: Record<string, number | null>;
  spread: number;
  isCommonWeak: boolean;
  isClassGap: boolean;
}

export interface GradeComparison {
  classNames: string[];
  classMetrics: ClassComparisonMetric[];
  strandRows: StrandComparisonRow[];
  questionRows: QuestionComparisonRow[];
}

export interface ClassInsights {
  overall_diagnosis: string;
  weak_strand_analysis: Array<{
    strand: string;
    class_average_rate: number;
    key_issues: string[];
    misconception: string;
    curriculum_link: string;
  }>;
  error_type_analysis: {
    conceptual: string;
    procedural: string;
  };
  teaching_recommendations: Array<{
    priority: string;
    strand: string;
    strategy: string;
    activities: string[];
    timeline: string;
  }>;
  attention_students_note: string;
  positive_findings: string;
  parse_error?: boolean;
}

export interface AnswerKeyQuestion {
  question_ref: string;
  topic: string;
  strand: string;
  marks: number | null;
  correct_answer: string;
  solution_method: string;
}

export interface PracticeResult {
  student_name: string;
  grade: string;
  weakness_summary: string;
  practice_questions: Array<{
    question_number: number;
    targeted_weakness: string;
    strand: string;
    topic: string;
    question_type: string;
    question_text: string;
    hints: string;
    solution_steps: string[];
    answer: string;
    explanation: string;
  }>;
  study_tips: string[];
  _gen_type?: string;
  parse_error?: boolean;
}
