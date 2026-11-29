import Fastify from "fastify";
import { apiErrorSchema, createTripSchema, tripListSchema, tripPath, tripSchema } from "@travelmaster/contracts";
import { createDemoTripStore, demoUserHeader } from "@travelmaster/contracts/demo";
import type { CreateTripInput } from "@travelmaster/contracts";

export function buildDemoApi() {
  if (process.env.NODE_ENV === "production") throw new Error("模拟 API 仅供本地开发使用。");

  const app = Fastify({
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  });
  const store = createDemoTripStore();

  app.addHook("onRequest", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
  });

  app.get(tripPath, {
    schema: { response: { 200: tripListSchema, 401: apiErrorSchema } },
  }, (request, reply) => {
    const result = store.list(request.headers[demoUserHeader]);
    return reply.code(result.status).send(result.body);
  });

  app.post<{ Body: CreateTripInput }>(tripPath, {
    attachValidation: true,
    schema: { body: createTripSchema, response: { 201: tripSchema, 400: apiErrorSchema, 401: apiErrorSchema } },
  }, (request, reply) => {
    const result = store.create(request.headers[demoUserHeader], request.validationError ? undefined : request.body);
    return reply.code(result.status).send(result.body);
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof Error && "statusCode" in error && error.statusCode === 400) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: "请求正文格式错误。" });
    }
    return reply.send(error);
  });

  return app;
}
