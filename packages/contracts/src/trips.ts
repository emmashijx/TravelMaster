import { Type } from "@sinclair/typebox";
import type { Static } from "@sinclair/typebox";

const date = Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "Local calendar date (YYYY-MM-DD)" });

const tripFields = {
  name: Type.String({ minLength: 1, maxLength: 100, pattern: "\\S" }),
  destination: Type.String({ minLength: 1, maxLength: 100, pattern: "\\S" }),
  startDate: date,
  endDate: date,
  timeZone: Type.String({ maxLength: 100, pattern: "^[A-Za-z][A-Za-z0-9_+/-]*$", description: "IANA time-zone identifier" }),
};

export const createTripSchema = Type.Object(tripFields, { additionalProperties: false });
export const tripSchema = Type.Object({
  ...tripFields,
  id: Type.String({ minLength: 1 }),
  role: Type.Union([Type.Literal("owner"), Type.Literal("editor"), Type.Literal("viewer")]),
}, { additionalProperties: false });
export const tripListSchema = Type.Array(tripSchema);
export const apiErrorSchema = Type.Object({
  code: Type.Union([
    Type.Literal("INVALID_INPUT"),
    Type.Literal("UNAUTHENTICATED"),
    Type.Literal("FORBIDDEN"),
  ]),
  message: Type.String(),
}, { additionalProperties: false });

export type CreateTripInput = Static<typeof createTripSchema>;
export type Trip = Static<typeof tripSchema>;
export type ApiError = Static<typeof apiErrorSchema>;

export const tripPath = "/api/v1/trips";
export const unauthenticated: ApiError = { code: "UNAUTHENTICATED", message: "请先登录。" };
export const forbidden: ApiError = { code: "FORBIDDEN", message: "你没有执行此操作的权限。" };

export function validateTripDatesAndZone(input: CreateTripInput): string | undefined {
  for (const value of [input.startDate, input.endDate]) {
    const dateValue = new Date(`${value}T00:00:00Z`);
    if (!Number.isFinite(dateValue.getTime()) || dateValue.toISOString().slice(0, 10) !== value) {
      return "请输入有效的旅行日期。";
    }
  }

  if (input.endDate < input.startDate) return "结束日期不能早于开始日期。";

  try {
    new Intl.DateTimeFormat("en", { timeZone: input.timeZone });
  } catch {
    return "请输入有效的时区，例如 Asia/Shanghai。";
  }
}
