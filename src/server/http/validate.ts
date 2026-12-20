import { z } from "zod";
import { badRequest } from "@/server/errors";

// Parsers throw ZodError on invalid input; toErrorResponse maps it to 400.

export async function parseBody<T extends z.ZodType>(
  request: Request,
  schema: T
): Promise<z.output<T>> {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    throw badRequest("Request body must be valid JSON");
  }
  return schema.parse(json);
}

export function parseQuery<T extends z.ZodType>(
  request: Request,
  schema: T
): z.output<T> {
  const { searchParams } = new URL(request.url);
  return schema.parse(Object.fromEntries(searchParams));
}

export function parseParams<T extends z.ZodType>(
  params: unknown,
  schema: T
): z.output<T> {
  return schema.parse(params);
}
