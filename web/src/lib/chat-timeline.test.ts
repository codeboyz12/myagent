import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";

import { projectMessageTimeline, splitAssistantContent } from "@/lib/chat-timeline";

const activity = (id: string, status: "running" | "completed" = "completed") => ({
  type: "data-tool-activity" as const,
  id,
  data: {
    tool_call_id: id,
    tool_name: "searxng_web_search",
    arguments: {},
    status,
    sources: [],
    images: [],
  },
});

function message(parts: UIMessage["parts"]): UIMessage {
  return { id: "assistant-1", role: "assistant", parts };
}

describe("message timeline projection", () => {
  it("preserves live text and tool activity order while merging adjacent text", () => {
    const timeline = projectMessageTimeline(message([
      { type: "text", text: "Before " },
      { type: "text", text: "the search." },
      activity("search-1"),
      { type: "text", text: "After the search." },
    ]));

    expect(timeline.map((part) => part.type)).toEqual(["text", "tool-activities", "text"]);
    expect(timeline[0]).toMatchObject({ type: "text", text: "Before the search." });
    expect(timeline[1]).toMatchObject({ type: "tool-activities", id: "search-1", activities: [{ tool_call_id: "search-1" }] });
    expect(timeline[2]).toMatchObject({ type: "text", text: "After the search." });
    expect(timeline[0]?.id).not.toBe(timeline[2]?.id);
  });

  it("deduplicates repeated tool updates by stable call id without moving the call", () => {
    const timeline = projectMessageTimeline(message([
      { type: "text", text: "Searching." },
      activity("search-1", "running"),
      { type: "text", text: " Still working." },
      activity("search-1", "completed"),
    ]));

    expect(timeline.map((part) => part.type)).toEqual(["text", "tool-activities", "text"]);
    expect(timeline[1]).toMatchObject({ type: "tool-activities", activities: [{ status: "completed" }] });
  });
});

describe("assistant content blocks", () => {
  it("keeps prose on both sides of an OpenUI fence in place", () => {
    const blocks = splitAssistantContent(
      'Before the view.\n```openui-lang\nroot = TextContent("hello")\n```\nAfter the view.',
      "assistant-1",
    );

    expect(blocks.map((block) => block.type)).toEqual(["markdown", "openui", "markdown"]);
    expect(blocks[0]).toMatchObject({ type: "markdown", text: "Before the view.\n" });
    expect(blocks[1]).toMatchObject({ type: "openui", response: expect.stringContaining("root = TextContent") });
    expect(blocks[2]).toMatchObject({ type: "markdown", text: "\nAfter the view." });
  });

  it("keeps an incomplete streamed OpenUI fence as a renderable block", () => {
    const blocks = splitAssistantContent("Before.\n```openui-lang\nroot = Stack(", "assistant-1");
    expect(blocks.map((block) => block.type)).toEqual(["markdown", "openui"]);
    expect(blocks[1]?.type === "openui" && blocks[1].response).toContain("root = Stack(");
  });

  it("uses structural keys so streamed prose growth does not remount content blocks", () => {
    const first = splitAssistantContent('Before.\n```openui-lang\nroot = TextContent("hello")\n```\nA', "assistant-1");
    const updated = splitAssistantContent('Before.\n```openui-lang\nroot = TextContent("hello")\n```\nAfter the view.', "assistant-1");

    expect(updated.map((block) => block.id)).toEqual(first.map((block) => block.id));
    expect(splitAssistantContent("A growing text response", "assistant-2")[0]?.id)
      .toBe(splitAssistantContent("A growing text response with more words", "assistant-2")[0]?.id);
  });

  it("keeps the first OpenUI identity stable during its stream and distinguishes later blocks", () => {
    const partial = splitAssistantContent("```openui-lang\nroot = Stack(\"first\")", "assistant-3");
    const complete = splitAssistantContent('```openui-lang\nroot = Stack("first")\n```\n```openui-lang\nroot = Stack("second")\n```', "assistant-3");

    expect(partial[0]?.id).toBe(complete[0]?.id);
    expect(complete[0]?.id).not.toBe(complete[2]?.id);
  });
});
