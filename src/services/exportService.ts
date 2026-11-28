import * as XLSX from 'xlsx';
import { ExamResult } from '../types/models';

function formatRows(results: ExamResult[]) {
  return results.map((r) => ({
    'Registration No': r.studentRegistrationNumber,
    'Student Name': r.studentName,
    'Assigned Set': `Set #${r.assignedSetNumber}`,
    'Obtained Score': r.obtainedScore,
    'Total Marks': r.totalMarks,
    'Percentage (%)': r.percentage,
    Correct: r.correctCount,
    Incorrect: r.incorrectCount,
    Skipped: r.skippedCount,
    'Completion Time (s)': r.completionTimeSeconds,
    'Submitted At': r.submittedAt?.toDate ? r.submittedAt.toDate().toISOString() : '',
  }));
}

export function exportResultsToCsv(results: ExamResult[], filenamePrefix: string) {
  const rows = formatRows(results);
  const ws = XLSX.utils.json_to_sheet(rows);
  const csv = XLSX.utils.sheet_to_csv(ws);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenamePrefix}_results.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

export function exportResultsToExcel(results: ExamResult[], filenamePrefix: string) {
  const rows = formatRows(results);
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Results');
  XLSX.writeFile(wb, `${filenamePrefix}_results.xlsx`);
}
