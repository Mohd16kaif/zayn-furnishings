import type { Response } from "express";
import { z } from "zod";
import { fieldErrors, sendValidationError } from "./adminCatalog";

export const DEFAULT_FOCAL_X = 50;
export const DEFAULT_FOCAL_Y = 50;

const focalMessage = "Choose a whole number from 0 to 100.";

export const focalPointSchema = z
  .number()
  .int(focalMessage)
  .min(0, focalMessage)
  .max(100, focalMessage);

export const focalPointFields = {
  focal_x: focalPointSchema.optional(),
  focal_y: focalPointSchema.optional(),
};

export function isFocalPointIssue(error: z.ZodError): boolean {
  return error.issues.some(
    (issue) => issue.path[0] === "focal_x" || issue.path[0] === "focal_y",
  );
}

export function sendFocalPointValidationError(
  res: Response,
  error: z.ZodError,
): void {
  if (!isFocalPointIssue(error)) {
    sendValidationError(res, error);
    return;
  }

  res.status(422).json({
    error: "The focus point must be a whole number from 0 to 100.",
    fields: fieldErrors(error),
  });
}
