import { readFileSync, writeFileSync } from "node:fs";
import { exampleTrip, exampleTripInput } from "./demo.ts";
import { apiErrorSchema, createTripSchema, forbidden, tripPath, tripSchema, unauthenticated } from "./trips.ts";

const errorRef = { $ref: "#/components/schemas/ApiError" };
const tripRef = { $ref: "#/components/schemas/Trip" };
const json = (schema: object, example: unknown) => ({ "application/json": { schema, example } });
const unauthorized = { description: "登录后方可访问", content: json(errorRef, unauthenticated) };

const spec = {
  openapi: "3.1.0",
  info: { title: "TravelMaster API", version: "0.1.0" },
  paths: {
    [tripPath]: {
      get: {
        operationId: "listTrips",
        summary: "列出当前账号所属旅行。没有成员关系时返回空数组。",
        responses: {
          "200": {
            description: "可访问的旅行",
            content: {
              "application/json": {
                schema: { type: "array", items: tripRef },
                examples: { member: { value: [exampleTrip] }, nonMember: { value: [] } },
              },
            },
          },
          "401": unauthorized,
        },
      },
      post: {
        operationId: "createTrip",
        summary: "创建旅行并授予当前账号所有者权限",
        requestBody: {
          required: true,
          content: json({ $ref: "#/components/schemas/CreateTripInput" }, exampleTripInput),
        },
        responses: {
          "201": { description: "已创建", content: json(tripRef, exampleTrip) },
          "400": { description: "字段无效", content: json(errorRef, { code: "INVALID_INPUT", message: "结束日期不能早于开始日期。" }) },
          "401": unauthorized,
        },
      },
    },
  },
  components: {
    schemas: { Trip: tripSchema, CreateTripInput: createTripSchema, ApiError: apiErrorSchema },
    responses: {
      Forbidden: { description: "已登录但无执行指定旅行操作的权限，供后续逐条操作复用", content: json(errorRef, forbidden) },
    },
  },
};

const contractFile = new URL("../openapi.json", import.meta.url);
const content = `${JSON.stringify(spec, null, 2)}\n`;

if (process.argv.includes("--check")) {
  if (readFileSync(contractFile, "utf8").replaceAll("\r\n", "\n") !== content) {
    console.error("OpenAPI 文件需要更新，请运行 pnpm openapi。");
    process.exitCode = 1;
  }
} else {
  writeFileSync(contractFile, content);
}
