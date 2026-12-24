import { NextResponse } from "next/server";
import { ZodError } from "zod";

// ============================================
// TYPED ERRORS
// ============================================
export type ErrorCode =
  | "bad_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "invalid_transition"
  | "role_mismatch"
  | "unavailable"
  | "internal";

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new AppError(400, "bad_request", message, details);

export const unauthorized = (message = "Unauthorized: Please login") =>
  new AppError(401, "unauthorized", message);

export const forbidden = (message = "Forbidden") =>
  new AppError(403, "forbidden", message);

export const notFound = (message = "Not found") =>
  new AppError(404, "not_found", message);

export const conflict = (message: string, details?: unknown) =>
  new AppError(409, "conflict", message, details);

// A status change the workflow does not allow from the case's current status.
export const invalidTransition = (message: string) =>
  new AppError(409, "invalid_transition", message);

// Right password, wrong sign-in tab (POST /api/auth/login).
export const roleMismatch = (message: string) =>
  new AppError(403, "role_mismatch", message);

// The server is missing configuration the action needs (e.g. an env var).
export const unavailable = (message: string) =>
  new AppError(503, "unavailable", message);

// ============================================
// ERROR -> HTTP RESPONSE (the only place errors are mapped)
// ============================================
export function toErrorResponse(error: unknown): NextResponse {
  if (error instanceof AppError) {
    return NextResponse.json(
      {
        error: error.message,
        code: error.code,
        ...(error.details !== undefined && { details: error.details }),
      },
      { status: error.status }
    );
  }

  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        error: "Invalid request",
        code: "bad_request",
        details: error.issues.map((issue) => ({
          path: issue.path.map(String).join("."),
          message: issue.message,
        })),
      },
      { status: 400 }
    );
  }

  console.error("Unhandled API error:", error);
  return NextResponse.json(
    { error: "Internal server error", code: "internal" },
    { status: 500 }
  );
}
