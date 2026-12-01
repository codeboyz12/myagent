import { describe, expect, it } from "vitest";

import {
  chatRequestSchema,
  getMessageText,
  sessionHistorySchema,
  toolActivitySchema,
  toUIMessages,
} from "@/lib/chat-shape";
import { completedAnswerStream, parseBackendStreamEvent } from "@/lib/chat-stream";

const sessionId = "8599ee19-5adb-48de-97c1-ac79f3c06391";

describe("session history and AI SDK message conversion", () => {
  it("accepts only web links as citation badge targets", () => {
    expect(toolActivitySchema.safeParse({
      tool_call_id: "search-1",
      tool_name: "searxng_web_search",
      arguments: {},
      status: "completed",
      sources: [{ url: "https://docs.example.org", title: "Docs" }],
    }).success).toBe(true);
    expect(toolActivitySchema.safeParse({
      tool_call_id: "search-2",
      tool_name: "searxng_web_search",
      arguments: {},
      status: "completed",
      sources: [{ url: "javascript:alert(1)" }],
    }).success).toBe(false);
  });

  it("accepts secure image URLs only when a source page is attached", () => {
    expect(toolActivitySchema.safeParse({
      tool_call_id: "image-1",
      tool_name: "searxng_web_search",
      arguments: { categories: "images" },
      status: "completed",
      images: [{
        url: "https://images.example.org/kyoto.jpg",
        source_url: "https://commons.wikimedia.org/wiki/Kyoto",
        title: "Kyoto temple",
      }],
    }).success).toBe(true);
    expect(toolActivitySchema.safeParse({
      tool_call_id: "image-2",
      tool_name: "searxng_web_search",
      arguments: { categories: "images" },
      status: "completed",
      images: [{
        url: "http://images.example.org/kyoto.jpg",
        source_url: "https://commons.wikimedia.org/wiki/Kyoto",
      }],
    }).success).toBe(false);
  });

  it("orders history by message index and preserves roles, content, and stable ids", () => {
    const history = sessionHistorySchema.parse({
      session_id: sessionId,
      messages: [
        {
          index: 2,
          role: "assistant",
          content: "Second",
          tool_events: [{
            tool_call_id: "image-search-1",
            tool_name: "searxng_web_search",
            arguments: { categories: "images" },
            status: "completed",
            images: [{
              url: "https://images.example.org/kyoto.jpg",
              source_url: "https://commons.wikimedia.org/wiki/Kyoto",
              title: "Kyoto temple",
            }],
          }],
        },
        { index: 0, role: "user", content: "First" },
      ],
    });

    const firstConversion = toUIMessages(history);
    expect(toUIMessages(history)).toEqual(firstConversion);
    expect(firstConversion).toEqual([
      {
        id: `${sessionId}-0`,
        role: "user",
        parts: [{ type: "text", text: "First" }],
      },
      {
        id: `${sessionId}-2`,
        role: "assistant",
        parts: [
          { type: "text", text: "Second" },
          {
            type: "data-tool-activity",
            id: "image-search-1",
            data: {
              tool_call_id: "image-search-1",
              tool_name: "searxng_web_search",
              arguments: { categories: "images" },
              status: "completed",
              sources: [],
              images: [{
                url: "https://images.example.org/kyoto.jpg",
                source_url: "https://commons.wikimedia.org/wiki/Kyoto",
                title: "Kyoto temple",
              }],
            },
          },
        ],
      },
    ]);
  });

  it("extracts text parts for the Python API payload", () => {
    expect(
      getMessageText({
        id: "message-1",
        role: "user",
        parts: [
          { type: "text", text: "  hello " },
          { type: "text", text: "world  " },
        ],
      }),
    ).toBe("hello world");
    expect(getMessageText(undefined)).toBe("");
  });

  it("rejects invalid session ids, blank content, and malformed history roles", () => {
    expect(
      chatRequestSchema.safeParse({
        sessionId: "not-a-uuid",
        content: "Hello",
        messageId: "message-1",
      }).success,
    ).toBe(false);
    expect(
      chatRequestSchema.safeParse({
        sessionId,
        content: "  ",
        messageId: "message-1",
      }).success,
    ).toBe(false);
    expect(
      sessionHistorySchema.safeParse({
        session_id: sessionId,
        messages: [{ index: 0, role: "system", content: "hidden" }],
      }).success,
    ).toBe(false);
  });
});

describe("AI SDK UI stream adapter", () => {
  it("accepts known backend events and rejects malformed or unknown events clearly", () => {
    expect(parseBackendStreamEvent('{"type":"text_delta","delta":"hello"}')).toEqual({
      type: "text_delta",
      delta: "hello",
    });
    expect(() => parseBackendStreamEvent("{" )).toThrow("invalid stream event");
    expect(() => parseBackendStreamEvent('{"type":"future_event"}')).toThrow("invalid stream event");
  });

  it("encodes a completed Python answer as a valid text message stream", async () => {
    const response = completedAnswerStream("A durable answer.");
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get("cache-control")).toBe("no-store");

    const body = await response.text();
    expect(body).toContain('"type":"start"');
    expect(body).toContain('"type":"text-start"');
    expect(body).toContain('"type":"text-delta"');
    expect(body).toContain('"delta":"A durable answer."');
    expect(body).toContain('"type":"text-end"');
    expect(body).toContain('"type":"finish"');
    expect(body).toContain("data: [DONE]");
  });
});
