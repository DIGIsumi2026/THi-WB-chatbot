const transientStatuses = new Set([0, 502, 503, 504])

export function isConnectionFailure(error: unknown, status?: number): boolean {
  if (status !== undefined && transientStatuses.has(status)) return true
  if (!error || typeof error !== 'object') return false
  const problem = error as { name?: string; status?: number; code?: string; message?: string; cause?: unknown }
  return problem.name === 'AuthRetryableFetchError' ||
    (problem.status !== undefined && transientStatuses.has(problem.status)) ||
    /^(ECONNRESET|ECONNREFUSED|EAI_AGAIN|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET)$/.test(problem.code ?? '') ||
    /fetch failed|failed to fetch|networkerror|network request failed|load failed|socket hang up|ECONNRESET/i.test(problem.message ?? '') ||
    (problem.cause instanceof Error && isConnectionFailure(problem.cause))
}

export const retryDelay = () => new Promise<void>(resolve => setTimeout(resolve, 200))

export class DashboardRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

export async function getDashboardJson<T>(url: string, token: string, signal: AbortSignal): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal })
  } catch (error) {
    if (signal.aborted || !isConnectionFailure(error)) throw error
    await retryDelay()
    signal.throwIfAborted()
    response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal })
  }
  if (!response.ok) {
    const problem = await response.json().catch(() => null) as { error?: string } | null
    throw new DashboardRequestError(problem?.error || 'Unable to refresh data.', response.status)
  }
  return await response.json() as T
}
