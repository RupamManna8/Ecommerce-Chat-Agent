import { Annotation, END, START, StateGraph } from "@langchain/langgraph";

const state = Annotation.Root({
  run: Annotation(),
  next: Annotation(),
  reply: Annotation(),
});

export const shoppingGraph = new StateGraph(state)
  .addNode("screen", async ({ run }) => ({ next: await run.screen() }))
  .addNode("plan", async ({ run }) => ({ next: await run.plan() }))
  .addNode("tools", async ({ run }) => ({ next: await run.tools() }))
  .addNode("respond", async ({ run }) => ({ reply: await run.respond() }))
  .addEdge(START, "screen")
  .addConditionalEdges("screen", ({ next }) => next, ["plan", "tools", "respond"])
  .addConditionalEdges("plan", ({ next }) => next, ["tools", "respond"])
  .addConditionalEdges("tools", ({ next }) => next, ["plan", "respond"])
  .addEdge("respond", END)
  .compile();
