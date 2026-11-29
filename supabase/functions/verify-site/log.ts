export type LogDetails = Record<string, string | number | boolean>;
export type VerificationLogger = (event: string, details?: LogDetails) => void;
export type LogSink = (line: string) => void;

export function sanitizeDiagnosticText(value: string, secrets: string[] = []): string {
  let sanitized = value;
  for (const secret of secrets) {
    if (secret) sanitized = sanitized.split(secret).join('[REDACTED]');
  }
  return sanitized
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '[REDACTED_JWT]')
    .replace(/asimply-verification-[0-9a-f]{8,}/gi, 'asimply-verification-[REDACTED]')
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(
      /\b(authorization|api[_-]?key|apikey|secret|token|password)(\s*[:=]\s*)["']?[^\s"',;}]+["']?/gi,
      '$1$2[REDACTED]',
    )
    .slice(0, 2000);
}

export function describeException(error: unknown, secrets: string[] = []): LogDetails {
  if (!(error instanceof Error)) {
    return {
      exception_name: 'UnknownError',
      exception_message: 'A non-Error value was thrown',
      exception_stack: 'unavailable',
    };
  }
  return {
    exception_name: sanitizeDiagnosticText(error.name, secrets),
    exception_message: sanitizeDiagnosticText(error.message, secrets),
    exception_stack: sanitizeDiagnosticText(error.stack ?? 'unavailable', secrets),
  };
}

export function getRequestId(request: Request): string {
  const supplied = request.headers.get('x-request-id') ?? request.headers.get('sb-request-id');
  return supplied && /^[A-Za-z0-9._:-]{1,128}$/.test(supplied) ? supplied : crypto.randomUUID();
}

export function createLogger(
  requestId: string,
  sink: LogSink = (line) => console.log(line),
): VerificationLogger {
  return (event, details = {}) => {
    sink(JSON.stringify({ function: 'verify-site', request_id: requestId, event, ...details }));
  };
}
