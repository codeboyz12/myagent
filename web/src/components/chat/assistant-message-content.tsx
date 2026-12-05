"use client";

import type { ActionEvent, OpenUIError, ParseResult } from "@openuidev/react-lang";
import { Renderer } from "@openuidev/react-lang";
import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronDown } from "lucide-react";
import { myagentOpenUILibrary } from "@/lib/openui";
import { normalizeEscapedNewlines, normalizeOpenUIEscapedNewlines, normalizeOpenUIResponse } from "@/lib/openui-text";
import { splitAssistantContent, type AssistantContentBlock } from "@/lib/chat-timeline";

type RichTextBlock =
  | { type: "markdown"; id: string; text: string }
  | { type: "details"; id: string; summary: string; text: string; open: boolean };

function contentHash(value: string): string {
  let hash = 2166136261;
  for (const character of value) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function markdownTableFromTabs(text: string): string {
  const lines = text.split("\n");
  const output: string[] = [];
  for (let index = 0; index < lines.length;) {
    if (!lines[index].includes("\t")) {
      output.push(lines[index]);
      index += 1;
      continue;
    }
    const rows: string[][] = [];
    while (index < lines.length && lines[index].includes("\t")) {
      rows.push(lines[index].split("\t").map((cell) => cell.trim().replaceAll("|", "\\|")));
      index += 1;
    }
    const columnCount = Math.max(...rows.map((row) => row.length));
    const formatRow = (row: string[]) => `| ${Array.from({ length: columnCount }, (_, cell) => row[cell] ?? "").join(" | ")} |`;
    output.push(formatRow(rows[0]));
    output.push(formatRow(Array.from({ length: columnCount }, () => "---")));
    output.push(...rows.slice(1).map(formatRow));
  }
  return output.join("\n");
}

function stripHtmlComments(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, "");
}

function splitRichText(text: string): RichTextBlock[] {
  text = stripHtmlComments(text);
  const blocks: RichTextBlock[] = [];
  const detailsPattern = /<details\b([^>]*)>([\s\S]*?)<\/details\s*>/gi;
  let cursor = 0;
  for (const match of text.matchAll(detailsPattern)) {
    const start = match.index ?? 0;
    const summaryMatch = match[2].match(/<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i);
    const summary = summaryMatch?.[1].replace(/<[^>]*>/g, "").trim() || "Details";
    const blockId = `details:${contentHash(`${summary}:${match[2].slice(0, 32)}`)}`;
    if (start > cursor) {
      const precedingDetails = blocks.at(-1);
      blocks.push({
        type: "markdown",
        id: `markdown:${precedingDetails?.id ?? "start"}:${blockId}`,
        text: text.slice(cursor, start),
      });
    }
    const body = summaryMatch
      ? match[2].slice(summaryMatch.index! + summaryMatch[0].length)
      : match[2];
    blocks.push({
      type: "details",
      id: blockId,
      summary,
      text: markdownTableFromTabs(body.trim()),
      open: /\bopen\b/i.test(match[1]),
    });
    cursor = start + match[0].length;
  }
  if (cursor < text.length || blocks.length === 0) {
    const precedingDetails = blocks.at(-1);
    blocks.push({
      type: "markdown",
      id: `markdown:${precedingDetails?.id ?? "start"}:end`,
      text: text.slice(cursor),
    });
  }
  return blocks;
}

export const markdownContentClass = "w-full min-w-0 text-[14px] leading-[1.72] text-left wrap-anywhere *:first:mt-0 *:last:mb-0 [&_p]:m-[0_0_.8em] [&_ul]:m-[.25em_0_.8em] [&_ul]:pl-[1.45em] [&_ol]:m-[.25em_0_.8em] [&_ol]:pl-[1.45em] [&_ul]:list-disc [&_ol]:list-decimal [&_li]:pl-[.15em] [&_li+li]:mt-[.15em] [&_h1]:m-[1.1em_0_.45em] [&_h1]:font-semibold [&_h1]:leading-[1.3] [&_h2]:m-[1.1em_0_.45em] [&_h2]:font-semibold [&_h2]:leading-[1.3] [&_h3]:m-[1.1em_0_.45em] [&_h3]:font-semibold [&_h3]:leading-[1.3] [&_h1]:text-[1.35em] [&_h2]:text-[1.2em] [&_h3]:text-[1.08em] [&_blockquote]:m-[.6em_0] [&_blockquote]:pl-[1em] [&_blockquote]:border-l-2 border-border [&_blockquote]:text-muted-foreground [&_:not(pre)_>_code]:rounded-lg [&_:not(pre)_>_code]:p-[.12em_.35em] [&_:not(pre)_>_code]:bg-accent [&_:not(pre)_>_code]:text-[.9em] [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_pre]:border [&_pre]:border-border [&_pre]:rounded-md [&_pre]:p-3 [&_pre]:text-[12px] [&_pre]:leading-[1.55] [&_pre_code]:wrap-normal [&_pre_code]:whitespace-pre [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_table]:border-collapse [&_table]:text-[12px] [&_th]:border [&_th]:border-border [&_th]:p-[5px_8px] [&_th]:text-left [&_td]:border [&_td]:border-border [&_td]:p-[5px_8px] [&_td]:text-left text-foreground [&_pre]:bg-muted";

function RichAssistantText({ text }: { text: string }) {
  return (
    <>
      {splitRichText(text).map((block) => block.type === "markdown" ? (
        <ReactMarkdown key={block.id} remarkPlugins={[remarkGfm]}>{markdownTableFromTabs(block.text)}</ReactMarkdown>
      ) : (
        <Collapsible className="my-3 min-w-0" defaultOpen={block.open} key={block.id}>
          <CollapsibleTrigger className="group flex w-full items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 p-3 text-left text-[13px] font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span>{block.summary}</span>
            <ChevronDown aria-hidden="true" className="size-4 shrink-0 transition-transform group-aria-expanded:rotate-180" />
          </CollapsibleTrigger>
          <CollapsibleContent className="overflow-hidden px-3 pt-3 data-ending-style:h-0 data-starting-style:h-0">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{block.text}</ReactMarkdown>
          </CollapsibleContent>
        </Collapsible>
      ))}
    </>
  );
}

function GeneratedOpenUIBlock({
  response,
  isStreaming,
  onAction,
}: {
  response: string;
  isStreaming: boolean;
  onAction: (event: ActionEvent) => void;
}) {
  const [showPlaceholder, setShowPlaceholder] = useState(true);
  const [renderFailed, setRenderFailed] = useState(false);
  const rendererRoot = useRef<HTMLDivElement>(null);
  const openUIResponse = normalizeOpenUIResponse(response);
  const plainText = normalizeEscapedNewlines(
    openUIResponse.replace(/```openui(?:-lang)?[^\n]*\n[\s\S]*?```/gi, "").trim(),
  );

  const handleParseResult = useCallback((result: ParseResult | null) => {
    const ready = Boolean(result?.root && result.meta.unresolved.length === 0 && result.meta.errors.length === 0);
    setShowPlaceholder(!ready);
  }, []);

  const handleError = useCallback((errors: OpenUIError[]) => {
    if (!isStreaming && errors.length > 0) setRenderFailed(true);
  }, [isStreaming]);

  useEffect(() => {
    const root = rendererRoot.current;
    if (!root) return;
    const revealSelectedTabs = () => {
      root.querySelectorAll<HTMLElement>(".openui-tabs-list").forEach((list) => {
        const selected = list.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
        if (!selected) return;
        const listRect = list.getBoundingClientRect();
        const tabRect = selected.getBoundingClientRect();
        if (tabRect.left < listRect.left || tabRect.right > listRect.right) {
          list.scrollTo({
            left: Math.max(0, selected.offsetLeft - list.clientWidth / 2 + selected.offsetWidth / 2),
            behavior: "auto",
          });
        }
      });
    };
    let frame = 0;
    const scheduleReveal = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(revealSelectedTabs);
    };
    const observer = new MutationObserver(scheduleReveal);
    observer.observe(root, { attributes: true, childList: true, subtree: true, attributeFilter: ["data-state"] });
    scheduleReveal();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  if (renderFailed) {
    return plainText ? <RichAssistantText text={plainText} /> : <p role="alert">I couldn’t render that interactive view. Please try asking again.</p>;
  }

  return (
    <div className="openui-generated-response min-w-0 text-[15px] leading-[1.65] [&_.openui-text-content-markdown]:text-[15px] [&_.openui-text-content-markdown]:leading-[1.75] [&_.openui-text-content-markdown_p]:text-[15px] [&_.openui-text-content-markdown_p]:leading-[1.75] [&_.openui-text-content-markdown_h1]:leading-[1.35] [&_.openui-text-content-markdown_h1]:mt-[1.2em] [&_.openui-text-content-markdown_h2]:leading-[1.35] [&_.openui-text-content-markdown_h2]:mt-[1.2em] [&_.openui-text-content-markdown_h3]:leading-[1.35] [&_.openui-text-content-markdown_h3]:mt-[1.2em] [&_.openui-text-content-markdown_h3]:mb-[0.6em]">
      {showPlaceholder && (
        <div className="grid content-center gap-4 w-full min-h-36 m-[2px_0_12px] p-6 rounded-xl bg-muted/40 text-muted-foreground" role="status" aria-label="Building interactive interface">
          <p className="m-0 text-xs">Building your interactive view…</p>
          <div className="grid gap-3" aria-hidden="true">
            <span className="h-5 w-[42%] animate-pulse rounded-full bg-muted" />
            <span className="h-3.5 w-[72%] animate-pulse rounded-full bg-muted" />
            <span className="h-3.5 w-[52%] animate-pulse rounded-full bg-muted" />
          </div>
        </div>
      )}
      <div aria-hidden={showPlaceholder} className={showPlaceholder ? "hidden" : ""}>
        <div ref={rendererRoot}>
          <Renderer
            library={myagentOpenUILibrary}
            response={normalizeOpenUIEscapedNewlines(openUIResponse)}
            isStreaming={isStreaming}
            onAction={onAction}
            onParseResult={handleParseResult}
            onError={handleError}
          />
        </div>
      </div>
    </div>
  );
}

export function AssistantMessageContent({
  text,
  messageId,
  isStreaming,
  onAction,
}: {
  text: string;
  messageId: string;
  isStreaming: boolean;
  onAction: (event: ActionEvent) => void;
}) {
  const normalizedText = normalizeEscapedNewlines(text);
  const normalizedResponse = normalizeOpenUIResponse(normalizedText);
  const blocks: AssistantContentBlock[] = splitAssistantContent(normalizedResponse, messageId);
  return (
    <div className="grid min-w-0 gap-2">
      {blocks.map((block) => block.type === "markdown" ? (
        <Bubble key={block.id} className="max-w-full" align="start" variant="ghost">
          <BubbleContent className={markdownContentClass} style={{ border: "none" }}>
            <RichAssistantText text={block.text} />
          </BubbleContent>
        </Bubble>
      ) : (
        <GeneratedOpenUIBlock key={block.id} response={block.response} isStreaming={isStreaming} onAction={onAction} />
      ))}
    </div>
  );
}
