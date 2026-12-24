// Language pack diagnostics for the CLI and the server.
export function issueList() {
  const problems = [], warnings = [], issues = [];
  const add = (level, code, text, extra = {}) => {
    (level === 'warning' ? warnings : problems).push(String(text));
    issues.push({ level, code, text: String(text), ...extra });
  };
  return {
    problems, warnings, issues,
    problem: (code, text, extra) => add('problem', code, text, extra),
    warning: (code, text, extra) => add('warning', code, text, extra),
  };
}
