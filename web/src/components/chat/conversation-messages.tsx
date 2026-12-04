"use client";

import type { UIMessage } from "ai";
import type { ActionEvent } from "@openuidev/react-lang";
import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { turnUsageSchema, type TurnUsage } from "@/lib/chat-shape";
import { projectMessageTimeline } from "@/lib/chat-timeline";
import { AssistantMessageContent, markdownContentClass } from "./assistant-message-content";
import { StreamedToolActivity } from "./streamed-tool-activity";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Message, MessageContent, MessageHeader } from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";

type ConversationMessagesProps = {
  messages: UIMessage[];
  busy: boolean;
  onOpenUIAction: (event: ActionEvent) => void;
  onRegenerate: () => void;
};

function getTurnUsage(message: UIMessage): TurnUsage | null {
  for (const part of message.parts) {
    if (part.type !== "data-turn-usage") continue;
    const result = turnUsageSchema.safeParse(part.data);
    if (result.success) return result.data;
  }
  return null;
}

export function ConversationMessages({ messages, busy, onOpenUIAction, onRegenerate }: ConversationMessagesProps) {
  const latestAssistant = [...messages].reverse().find((message) => message.role === "assistant");
  const latestAssistantActivities = latestAssistant
    ? projectMessageTimeline(latestAssistant).flatMap((part) => part.type === "tool-activities" ? part.activities : [])
    : [];

  return (
    <MessageScrollerProvider autoScroll>
      <MessageScroller className="min-h-0 flex-1 overflow-y-auto scrollbar-thin [scrollbar-color:var(--border)_transparent]">
        <MessageScrollerViewport>
          <MessageScrollerContent className="gap-6.25 p-[31px_0_24px]">
            {messages.length === 0 ? (
              <MessageScrollerItem messageId="session-empty">
                <Empty className="grid justify-items-center content-center h-full min-h-65 text-center **:data-[slot=empty-title]:m-0 **:data-[slot=empty-title]:text-[21px] **:data-[slot=empty-title]:font-[570] **:data-[slot=empty-title]:tracking-[-.035em] **:data-[slot=empty-description]:m-[10px_0_0] **:data-[slot=empty-description]:text-muted-foreground **:data-[slot=empty-description]:text-[12px] [&_h1]:m-0 [&_h1]:text-[21px] [&_h1]:font-[570] [&_h1]:tracking-[-.035em] [&_p]:m-[10px_0_0] [&_p]:text-muted-foreground [&_p]:text-[12px]">
                  <EmptyHeader>
                    <EmptyTitle>What would you like to work on?</EmptyTitle>
                    <EmptyDescription>Your conversation history stays with this session.</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              </MessageScrollerItem>
            ) : (
              <>
                {messages.map((message, index) => (
                  <ConversationMessage
                    key={message.id}
                    message={message}
                    isStreaming={busy && index === messages.length - 1}
                    onOpenUIAction={onOpenUIAction}
                    canRegenerate={!busy && index === messages.length - 1 && message.role === "assistant"}
                    onRegenerate={onRegenerate}
                  />
                ))}
                {busy && !latestAssistantActivities.some((activity) => activity.status === "running") && (
                  <MessageScrollerItem messageId="assistant-thinking">
                    <div role="status" aria-live="polite">
                      <StreamedToolActivity activities={[]} busy />
                    </div>
                  </MessageScrollerItem>
                )}
              </>
            )}
          </MessageScrollerContent>
        </MessageScrollerViewport>
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

const ConversationMessage = memo(function ConversationMessage({
  message,
  isStreaming,
  onOpenUIAction,
  canRegenerate,
  onRegenerate,
}: {
  message: UIMessage;
  isStreaming: boolean;
  onOpenUIAction: (event: ActionEvent) => void;
  canRegenerate: boolean;
  onRegenerate: () => void;
}) {
  const isUser = message.role === "user";
  const timeline = projectMessageTimeline(message);
  const usage = isUser ? null : getTurnUsage(message);
  const injectionFlagged = isUser && message.parts.some((p) => p.type === "data-injection-flag");
  if (timeline.length === 0) return null;

  return (
    <MessageScrollerItem messageId={message.id} scrollAnchor={isUser}>
      <Message className="flex items-start gap-3" align={isUser ? "end" : "start"}>
        <MessageContent className={`message-content min-w-0 max-w-[84%] text-left max-[760px]:max-w-[91%] max-[560px]:max-w-[94%]${isUser ? " user-message w-fit ml-auto p-[12px_15px] border border-border rounded-[16px_4px_16px_16px] bg-accent" : " assistant-message pt-0"}`}>
          <MessageHeader className="m-[2px_0_7px] flex items-center gap-2 text-[10px] font-[550] tracking-[.02em] text-muted-foreground">
            {isUser ? "You" : "myagent"}
            {injectionFlagged && (
              <span className="inline-flex items-center gap-1 rounded-sm border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-widest text-amber-500" title="This message matched prompt injection patterns and was flagged before reaching the AI.">
                ⚠ Flagged
              </span>
            )}
          </MessageHeader>
          <div className="grid min-w-0 gap-2">
            {timeline.map((part) => part.type === "tool-activities" ? (
              <StreamedToolActivity key={part.id} activities={part.activities} busy={isStreaming && part.activities.some((activity) => activity.status === "running")} />
            ) : isUser ? (
              <Bubble key={part.id} className="max-w-full" align="end" variant="muted">
                <BubbleContent className={markdownContentClass}>
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{part.text}</ReactMarkdown>
                </BubbleContent>
              </Bubble>
            ) : (
              <AssistantMessageContent
                key={part.id}
                text={part.text}
                messageId={part.id}
                isStreaming={isStreaming}
                onAction={onOpenUIAction}
              />
            ))}
          </div>
          {usage && (
            <div className="mt-2 text-[10px] tabular-nums text-muted-foreground" aria-label={`Input ${usage.input_tokens} tokens, output ${usage.output_tokens} tokens, ${usage.tokens_per_second} output tokens per second`}>
              In {usage.input_tokens.toLocaleString()} · Out {usage.output_tokens.toLocaleString()} · {usage.tokens_per_second.toLocaleString()} tok/s
            </div>
          )}
          {!isUser && canRegenerate && <button type="button" className="mt-2 text-xs text-muted-foreground underline" onClick={onRegenerate}>Regenerate response</button>}
        </MessageContent>
      </Message>
    </MessageScrollerItem>
  );
});
