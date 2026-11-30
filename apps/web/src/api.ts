import type { AskResponse, StatusResponse } from "./api-types.js";

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError(
      "offline",
      "Couldn't reach the server. Check your connection and try again.",
      0,
    );
  }
  const body = (await res.json().catch(() => null)) as
    | (T & { error?: undefined })
    | { error: { code: string; message: string } }
    | null;
  if (!res.ok || !body || body.error) {
    const e = body?.error;
    throw new ApiError(
      e?.code ?? "server_error",
      e?.message ?? "Something went wrong. Please try again.",
      res.status,
    );
  }
  return body as T;
}

export const getStatus = () => call<StatusResponse>("/api/status");

export const ask = (question: string) =>
  call<AskResponse>("/api/ask", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question }),
  });
