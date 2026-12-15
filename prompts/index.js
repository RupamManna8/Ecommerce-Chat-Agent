import { readFileSync } from "node:fs";

export const plannerPrompt = readFileSync(new URL("./planner.md", import.meta.url), "utf8").trim();
export const responsePrompt = readFileSync(new URL("./response.md", import.meta.url), "utf8").trim();
