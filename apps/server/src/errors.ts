export type ErrorBody = {
  error: {
    code: string;
    message: string;
    fields?: Record<string, string>;
  };
};

export type Issue = {
  path: PropertyKey[];
  code?: string;
  message: string;
  expected?: string;
  origin?: string;
  maximum?: number | bigint;
  minimum?: number | bigint;
  inclusive?: boolean;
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

export function fieldErrors(issues: Issue[]): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of issues) {
    const name = issue.path.length
      ? issue.path.map(String).join(".")
      : "request";
    if (!fields[name]) fields[name] = plainIssue(name, issue);
  }
  return fields;
}

function plainIssue(field: string, issue: Issue) {
  switch (issue.code) {
    case "invalid_type":
      if (issue.expected === "undefined") return "Enter " + field + ".";
      return field + " must be a " + (issue.expected ?? "valid value") + ".";
    case "too_big":
      return (
        field +
        " must be " +
        (issue.inclusive === false ? "less than " : "at most ") +
        String(issue.maximum) +
        "."
      );
    case "too_small":
      return (
        field +
        " must be " +
        (issue.inclusive === false ? "greater than " : "at least ") +
        String(issue.minimum) +
        "."
      );
    case "invalid_format":
      return "Enter a valid " + field + ".";
    case "not_multiple_of":
      return field + " must be a whole number.";
    case "unrecognized_keys":
      return "Remove the extra " + field + " values.";
    case "invalid_value":
      return "Enter a valid " + field + ".";
    default:
      return "Check " + field + ".";
  }
}

export function httpError(status: number) {
  if (status === 400)
    return errorBody("bad_request", "That request could not be read.");
  if (status === 404)
    return errorBody("not_found", "That path does not exist.");
  if (status === 413)
    return errorBody("payload_too_large", "That request is too large.");
  if (status === 415)
    return errorBody("unsupported_media_type", "Send this request as JSON.");
  if (status === 403)
    return errorBody("forbidden", "This request is not allowed.");
  return errorBody("request_failed", "That request could not be completed.");
}
