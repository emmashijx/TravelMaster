import { buildDemoApi } from "./app.ts";

const app = buildDemoApi();
const address = await app.listen({ host: "127.0.0.1", port: 3001 });
console.log(`TravelMaster 模拟 API ${address}`);
