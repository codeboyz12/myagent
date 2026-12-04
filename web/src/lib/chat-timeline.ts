import type { UIMessage } from "ai";

import { toolActivitySchema, type ToolActivity } from "@/lib/chat-shape";

export type MessageTimelinePart =
  | { type: "text"; id: string; text: string }
  | { type: "tool-activities"; id: string; activities: ToolActivity[] };

/** Project supported message parts without discarding their source ordering. */
export function projectMessageTimeline(message: UIMessage): MessageTimelinePart[] {
  const timeline: MessageTimelinePart[] = [];
  const activityIndexes = new Map<string, number>();

  for (const part of message.parts) {
    if (part.type === "text") {
      const previous = timeline.at(-1);
      if (previous?.type === "text") previous.text += part.text;
      else timeline.push({ type: "text", id: "", text: part.text });
      continue;
    }

    if (part.type !== "data-tool-activity") continue;
    const parsed = toolActivitySchema.safeParse(part.data);
    if (!parsed.success) continue;

    const id = parsed.data.tool_call_id;
    const existingIndex = activityIndexes.get(id);
    if (existingIndex !== undefined) {
      const existing = timeline[existingIndex];
      if (existing?.type === "tool-activities") {
        const activityIndex = existing.activities.findIndex((activity) => activity.tool_call_id === id);
        if (activityIndex >= 0) existing.activities[activityIndex] = parsed.data;
      }
      continue;
    }

    activityIndexes.set(id, timeline.length);
    timeline.push({ type: "tool-activities", id, activities: [parsed.data] });
  }

  const grouped: MessageTimelinePart[] = [];
  for (const part of timeline) {
    const previous = grouped.at(-1);
    if (part.type === "tool-activities" && previous?.type === "tool-activities") {
      previous.activities.push(...part.activities);
    } else {
      grouped.push(part);
    }
  }

  return grouped.map((part, index) => {
    if (part.type !== "text") return part;
    const previousActivity = [...grouped.slice(0, index)]
      .reverse()
      .find((candidate) => candidate.type === "tool-activities");
    const nextActivity = grouped.slice(index + 1)
      .find((candidate) => candidate.type === "tool-activities");
    return {
      ...part,
      id: `${message.id}:text:${previousActivity?.id ?? "start"}:${nextActivity?.id ?? "end"}`,
    };
  });
}

export type AssistantContentBlock =
  | { type: "markdown"; id: string; text: string }
  | { type: "openui"; id: string; response: string };

function contentHash(value: string): string {
  let hash = 2166136261;
  for (const character of value) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/** Split explicit OpenUI fences from prose while leaving incomplete streamed fences renderable. */
export function splitAssistantContent(text: string, messageId: string): AssistantContentBlock[] {
  const pattern = /```openui(?:-lang)?\b[^\n]*(?:\n|$)[\s\S]*?(?:```|$)/gi;
  const blocks: AssistantContentBlock[] = [];
  let cursor = 0;
  let previousOpenUIId = `${messageId}:start`;

  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    const response = match[0];
    const openUIId = blocks.some((block) => block.type === "openui")
      ? `${messageId}:openui:after:${contentHash(text.slice(0, start))}`
      : `${messageId}:openui:first`;
    if (start > cursor) {
      const markdown = text.slice(cursor, start);
      blocks.push({
        type: "markdown",
        id: `${messageId}:markdown:${previousOpenUIId}:${openUIId}`,
        text: markdown,
      });
    }
    blocks.push({ type: "openui", id: openUIId, response });
    previousOpenUIId = openUIId;
    cursor = start + response.length;
  }

  if (cursor < text.length || blocks.length === 0) {
    const markdown = text.slice(cursor);
    blocks.push({
      type: "markdown",
      id: `${messageId}:markdown:${previousOpenUIId}:end`,
      text: markdown,
    });
  }
  return blocks;
}
