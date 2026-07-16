import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  console.error(err);

  if (err instanceof ZodError) {
    const errors: Record<string, string> = {};
    err.errors.forEach((e) => {
      errors[e.path.join(".")] = e.message;
    });
    res.status(400).json({ success: false, message: "Validation error", errors });
    return;
  }

  if (err instanceof Error) {
    res.status(500).json({ success: false, message: err.message });
    return;
  }

  res.status(500).json({ success: false, message: "Internal server error" });
}
