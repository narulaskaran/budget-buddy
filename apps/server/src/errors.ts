export type ErrorBody = {
  error: {
    code: string;
    message: string;
    fields?: Record<string, string>;
  };
};

export function errorBody(
  code: string,
  message: string,
  fields?: Record<string, string>,
): ErrorBody {
  return fields
    ? { error: { code, message, fields } }
    : { error: { code, message } };
}

export class ApiError extends Error {
  status: number;
  body: ErrorBody;
  constructor(
    status: number,
    code: string,
    message: string,
    fields?: Record<string, string>,
  ) {
    super(message);
    this.status = status;
    this.body = errorBody(code, message, fields);
  }
}

export function fieldErrors(
  issues: { path: PropertyKey[]; message: string }[],
): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of issues) {
    const name = issue.path.length
      ? issue.path.map(String).join(".")
      : "request";
    if (!fields[name]) fields[name] = plainIssue(name, issue.message);
  }
  return fields;
}

function plainIssue(field: string, message: string) {
  if (/required/i.test(message)) return "Enter " + field + ".";
  if (/uuid|invalid/i.test(message)) return "Enter a valid " + field + ".";
  return message.endsWith(".") ? message : message + ".";
}
