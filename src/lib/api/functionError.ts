function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'The Supabase request could not be completed.';
}

function getResponseContext(error: unknown): Response | null {
  if (typeof error !== 'object' || error === null || !('context' in error)) {
    return null;
  }
  return error.context instanceof Response ? error.context : null;
}

export async function getFunctionErrorMessage(error: unknown): Promise<string> {
  const response = getResponseContext(error);
  if (!response) return getErrorMessage(error);

  try {
    const body: unknown = await response.clone().json();
    if (typeof body === 'object' && body !== null && 'error' in body) {
      const functionError = body.error;
      const requestId = 'requestId' in body && typeof body.requestId === 'string'
        ? ` (Request ID: ${body.requestId})`
        : '';
      if (typeof functionError === 'string') {
        return `HTTP ${response.status}: ${functionError}${requestId}`;
      }
      if (
        typeof functionError === 'object' &&
        functionError !== null &&
        'message' in functionError &&
        typeof functionError.message === 'string'
      ) {
        return `HTTP ${response.status}: ${functionError.message}${requestId}`;
      }
    }
  } catch {
    return `HTTP ${response.status}: ${getErrorMessage(error)}`;
  }

  return `HTTP ${response.status}: ${getErrorMessage(error)}`;
}
