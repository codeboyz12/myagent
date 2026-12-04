import {
  createUIMessageStream,
  createUIMessageStreamResponse,
} from "ai";
import { z } from "zod";
import { toolActivitySchema, type ToolActivity } from "@/lib/chat-shape";
import { randomUUID } from "@/lib/uuid";

export const backendStreamEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text_delta"), delta: z.string() }),
  z.object({ type: z.literal("tool_activity"), activity: toolActivitySchema }),
  z.object({
    type: z.literal("complete"),
    response: z.string(),
    tool_events: z.array(toolActivitySchema).default([]),
    usage: z.object({
      input_tokens: z.number().int().nonnegative(),
      output_tokens: z.number().int().nonnegative(),
      tokens_per_second: z.number().nonnegative(),
    }).optional(),
  }),
  z.object({ type: z.literal("error"), detail: z.string() }),
  z.object({ type: z.literal("status_update"), message: z.string() }),
]);

export function parseBackendStreamEvent(line: string) {
  let payload: unknown;
  try {
    payload = JSON.parse(line);
  } catch {
    throw new Error("The myagent service returned an invalid stream event.");
  }
  const result = backendStreamEventSchema.safeParse(payload);
  if (!result.success) throw new Error("The myagent service returned an invalid stream event.");
  return result.data;
}

export function completedAnswerStream(
  answer: string,
  toolEvents: ToolActivity[] = [],
): Response {
  const partId = randomUUID();
  const stream = createUIMessageStream({
    execute({ writer }) {
      writer.write({ type: "start" });
      for (const activity of toolEvents) {
        writer.write({ type: "data-tool-activity", data: activity });
      }
      writer.write({ type: "text-start", id: partId });
      writer.write({ type: "text-delta", id: partId, delta: answer });
      writer.write({ type: "text-end", id: partId });
      writer.write({ type: "finish", finishReason: "stop" });
    },
  });

  return createUIMessageStreamResponse({
    stream,
    headers: { "Cache-Control": "no-store" },
  });
}
