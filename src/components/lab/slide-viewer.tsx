"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { RichTextRenderer } from "@/components/lab/rich-text-renderer";
import { CodeBlock } from "@/components/lab/code-block";
import { FlowDiagram } from "@/components/lab/flow-diagram";
import type { CodeSnippet, DownloadButton, FlowNode, Module, Step, StepBlock } from "@/lib/types";
import { DOWNLOAD_BUTTON_BG, hasOverviewSlide, parseDownloadButtons } from "@/lib/types";
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Presentation,
  ListOrdered,
  Flag,
  ScrollText,
  Workflow,
  Terminal,
  Image as ImageIcon,
  CloudDownload,
} from "lucide-react";
import { cn } from "@/lib/utils";

type Slide =
  | { kind: "title"; title: string; explanation: string | null }
  | { kind: "overview"; overview: string | null; flow: FlowNode[] | null }
  | { kind: "step"; step: Step; index: number; total: number }
  | { kind: "output"; output: string | null; outputCode: string | null; outputCodeLang: string | null; outputImage: string | null; outputImageCaption: string | null };

type Props = {
  module: Module & { steps?: Step[] };
  courseTitle?: string;
  labTitle?: string;
  accent?: string;
};

function parseFlow(flow: string | null): FlowNode[] | null {
  if (!flow) return null;
  try {
    const parsed = JSON.parse(flow);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function SlideViewer({ module, courseTitle, labTitle, accent = "#0d9488" }: Props) {
  const downloadButtons = useMemo<DownloadButton[]>(
    () => parseDownloadButtons(module.downloadButtons),
    [module.downloadButtons]
  );

  const slides = useMemo<Slide[]>(() => {
    // Admins can hide the explanation, the flow diagram and/or the whole
    // output slide from the public view (per-module flags). When the flow is
    // hidden and the module has no overview text, the entire "Overview &
    // Flow" slide is skipped.
    const flow = module.flowHidden ? null : parseFlow(module.flow);
    const steps = module.steps ?? [];
    const list: Slide[] = [];
    if (!module.explanationHidden) {
      list.push({ kind: "title", title: module.title, explanation: module.explanation });
    }
    if (hasOverviewSlide(module)) {
      list.push({ kind: "overview", overview: module.overview, flow });
    }
    list.push(
      ...steps.map<Slide>((s, i) => ({ kind: "step", step: s, index: i, total: steps.length }))
    );
    if (!module.outputHidden) {
      list.push({
        kind: "output",
        output: module.output,
        outputCode: module.outputCode,
        outputCodeLang: module.outputCodeLang,
        outputImage: module.outputImage,
        outputImageCaption: module.outputImageCaption,
      });
    }
    return list;
  }, [module]);

  const [index, setIndex] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);

  // Reset to first slide when the module changes (adjusting state during render)
  const [prevModuleId, setPrevModuleId] = useState(module.id);
  if (module.id !== prevModuleId) {
    setPrevModuleId(module.id);
    setIndex(0);
  }

  const go = useCallback(
    (dir: number) => setIndex((i) => Math.min(slides.length - 1, Math.max(0, i + dir))),
    [slides.length]
  );

  // Keyboard navigation
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === " ") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "f" || e.key === "F") setFullscreen((f) => !f);
      else if (e.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [go]);

  const slide = slides[index];
  const progress = ((index + 1) / slides.length) * 100;

  return (
    <div
      className={cn(
        "flex flex-col bg-card border rounded-2xl overflow-hidden shadow-sm ",
        fullscreen ? "fixed inset-0 z-50 rounded-none border-0" : ""
      )}
      style={{ ["--accent" as string]: accent } as React.CSSProperties}
    >
      {/* Top bar */}
      <div className="flex items-center justify-between gap-3 border-b bg-muted/30 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <Presentation className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <span className="truncate font-medium">{module.title}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="hidden text-xs text-muted-foreground sm:inline">
            Slide {index + 1} / {slides.length}
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 hover:text-white"
            onClick={() => setFullscreen((f) => !f)}
            title={fullscreen ? "Exit fullscreen (Esc)" : "Fullscreen (F)"}
          >
            {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </Button>
        </div>
      </div>

      {/* Progress bar */}
      <div className="h-1 w-full bg-muted">
        <motion.div
          className="h-full bg-[var(--accent)]"
          animate={{ width: `${progress}%` }}
          transition={{ type: "spring", stiffness: 200, damping: 30 }}
        />
      </div>

      {/* Slide canvas */}
      <div
        className={cn(
          "relative flex-1 overflow-y-auto",
          fullscreen ? "p-6 md:p-12" : "p-5 md:p-8"
        )}
      >
        {/* Download buttons — top-right of the procedure slides, styled per
            the admin's spec (#7700ff bg, white text, cloud-download icon) */}
        {slide?.kind === "step" && downloadButtons.length > 0 && (
          <div className="absolute right-3 top-3 z-20 flex max-w-[220px] flex-col items-stretch gap-1.5 md:right-5 md:top-5">
            {downloadButtons
              .filter((b) => b.name.trim() && b.url.trim())
              .map((b) => (
                <a
                  key={b.id}
                  href={b.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={b.url}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-white shadow-md transition hover:opacity-90"
                  style={{ background: DOWNLOAD_BUTTON_BG }}
                >
                  <CloudDownload className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{b.name}</span>
                </a>
              ))}
          </div>
        )}
        <AnimatePresence mode="wait">
          <motion.div
            key={index}
            initial={{ opacity: 0, x: 30 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -30 }}
            transition={{ duration: 0.25 }}
            className="mx-auto max-w-3xl"
          >
            <SlideContent slide={slide} courseTitle={courseTitle} labTitle={labTitle} accent={accent} />
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Bottom controls */}
      <div className="flex items-center justify-between gap-3 border-t bg-muted/30 px-4 py-2.5">
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5 hover:text-white"
          onClick={() => go(-1)}
          disabled={index === 0}
        >
          <ChevronLeft className="h-4 w-4 " /> Prev
        </Button>

        {/* Slide dots */}
        <div className="flex max-w-[60%] flex-wrap items-center justify-center gap-1.5">
          {slides.map((s, i) => (
            <button
              key={i}
              onClick={() => setIndex(i)}
              title={`Slide ${i + 1}: ${slideLabel(s)}`}
              className={cn(
                "h-2 rounded-full transition-all",
                i === index ? "w-6 bg-[var(--accent)]" : "w-2 bg-muted-foreground/30 hover:bg-muted-foreground/50"
              )}
            />
          ))}
        </div>

        <Button
          variant="default"
          size="sm"
          className="gap-1.5"
          onClick={() => go(1)}
          disabled={index === slides.length - 1}
        >
          Next <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

function slideLabel(s: Slide): string {
  switch (s.kind) {
    case "title": return "Title & Explanation";
    case "overview": return "Overview & Flow";
    case "step": return `Step ${s.index + 1}`;
    case "output": return "Output";
    // case "conclusion": return "Conclusion";
  }
}

function SectionTag({ icon: Icon, label, accent = "#0d9488" }: { icon: typeof Flag; label: string; accent?: string }) {
  return (
    <div className="mb-4 inline-flex items-center gap-2 rounded-full border bg-muted/50 px-3 py-1 text-xs font-medium uppercase tracking-wide text-muted-foreground" style={{ borderColor: accent + "33" }}>
      <Icon className="h-3.5 w-3.5" style={{ color: accent }} />
      {label}
    </div>
  );
}

function SlideContent({
  slide,
  courseTitle,
  labTitle,
  accent = "#0d9488",
}: {
  slide: Slide;
  courseTitle?: string;
  labTitle?: string;
  accent?: string;
}) {
  switch (slide.kind) {
    case "title":
      return (
        <div className="space-y-4">
          {(courseTitle || labTitle) && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {courseTitle && <span className="rounded bg-muted px-2 py-0.5">{courseTitle}</span>}
              {labTitle && (
                <>
                  <ChevronRight className="h-3 w-3" />
                  <span className="rounded bg-muted px-2 py-0.5">{labTitle}</span>
                </>
              )}
            </div>
          )}
          <SectionTag icon={ScrollText} label="Title & Explanation" accent={accent} />
          <h1 className="text-3xl font-bold tracking-tight md:text-4xl" style={{ color: accent }}>{slide.title}</h1>
          <div className="border-l-2 pl-4" style={{ borderColor: accent + "66" }}>
            <RichTextRenderer html={slide.explanation} />
          </div>
        </div>
      );

    case "overview":
      return (
        <div className="space-y-6">
          <SectionTag icon={Workflow} label="Lab Overview & Flow" accent={accent} />
          <div>
            <RichTextRenderer html={slide.overview} />
          </div>
          {slide.flow && slide.flow.length > 0 && (
            <div className="rounded-xl border bg-muted/20 p-4">
              <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Flow Diagram
              </p>
              <FlowDiagram flow={slide.flow} />
            </div>
          )}
        </div>
      );

    case "step":
      return (
        <div className="space-y-4">
          <SectionTag icon={ListOrdered} label={`Procedure · Step ${slide.index + 1} of ${slide.total}`} accent={accent} />
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-base font-bold text-white" style={{ background: accent }}>
              {slide.index + 1}
            </span>
            <h2 className="text-xl font-semibold md:text-2xl" style={{ color: accent }}>{slide.step.title}</h2>
          </div>
          <StepContentBlocks step={slide.step} />
        </div>
      );

    case "output":
      return (
        <OutputSlide slide={slide} accent={accent} />
      );

    // case "conclusion": removed
  }
}

// Render a step's content from the unified `blocks` array when present
// (supports multiple descriptions, snippets, and images in any order).
// Falls back to legacy single description / snippets / image fields otherwise.
function StepContentBlocks({ step }: { step: Step }) {
  // Try to resolve blocks from the step. `blocks` may be a JSON string (from
  // the server) or an already-parsed array.
  let blocks: StepBlock[] | null = null;
  if (step.blocks) {
    if (typeof step.blocks === "string") {
      try {
        const arr = JSON.parse(step.blocks as unknown as string);
        if (Array.isArray(arr)) blocks = arr;
      } catch {
        blocks = null;
      }
    } else if (Array.isArray(step.blocks)) {
      blocks = step.blocks;
    }
  }

  // ── Blocks path: render each block in order ──
  if (blocks && blocks.length > 0) {
    // Precompute a running snippet number for each block so we can label
    // "Code 1", "Code 2", ... without mutating a counter during render.
    let snipCount = 0;
    const snippetNumbers = new Map<string, number>();
    for (const b of blocks) {
      if (b.type === "snippet") {
        snipCount += 1;
        snippetNumbers.set(b.id, snipCount);
      }
    }
    return (
      <>
        {blocks.map((block) => {
          if (block.type === "description") {
            if (!block.html) return null;
            return (
              <div key={block.id} className="rounded-lg bg-muted/30 p-4">
                <RichTextRenderer html={block.html} />
              </div>
            );
          }
          if (block.type === "snippet") {
            if (!block.code) return null;
            const num = snippetNumbers.get(block.id) ?? 1;
            return (
              <div key={block.id}>
                <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <Terminal className="h-3.5 w-3.5" /> {block.title || `Code ${num}`}
                </div>
                <CodeBlock code={block.code} language={block.lang ?? "text"} />
              </div>
            );
          }
          // image block
          if (!block.url) return null;
          return (
            <figure key={block.id} className="space-y-2">
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <ImageIcon className="h-3.5 w-3.5" /> Image
              </div>
              <img
                src={block.url}
                alt={block.caption ?? "Step illustration"}
                className="w-full rounded-xl border"
              />
              {block.caption && (
                <figcaption className="text-center text-xs text-muted-foreground">
                  {block.caption}
                </figcaption>
              )}
            </figure>
          );
        })}
      </>
    );
  }

  // ── Legacy fallback: single description → snippets/code → single image ──
  return (
    <>
      {step.description && (
        <div className="rounded-lg bg-muted/30 p-4">
          <RichTextRenderer html={step.description} />
        </div>
      )}
      {(() => {
        const snippets: CodeSnippet[] | null = step.snippets;
        const parsedSnippets: CodeSnippet[] | null = snippets
          ? (typeof snippets === "object" && Array.isArray(snippets)
            ? snippets
            : (() => { try { const a = JSON.parse(snippets as unknown as string); return Array.isArray(a) ? a : null; } catch { return null; } })())
          : null;
        if (parsedSnippets && parsedSnippets.length > 0) {
          return parsedSnippets.map((snip, si) => (
            <div key={si}>
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Terminal className="h-3.5 w-3.5" /> {snip.title || `Code ${si + 1}`}
              </div>
              <CodeBlock code={snip.code} language={snip.lang ?? "text"} />
            </div>
          ));
        }
        if (step.code) {
          return (
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Terminal className="h-3.5 w-3.5" /> Code
              </div>
              <CodeBlock code={step.code} language={step.codeLang ?? "text"} />
            </div>
          );
        }
        return null;
      })()}
      {step.image && (
        <figure className="space-y-2">
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <ImageIcon className="h-3.5 w-3.5" /> Image
          </div>
          <img
            src={step.image}
            alt={step.imageCaption ?? "Step illustration"}
            className="w-full rounded-xl border"
          />
          {step.imageCaption && (
            <figcaption className="text-center text-xs text-muted-foreground">
              {step.imageCaption}
            </figcaption>
          )}
        </figure>
      )}
    </>
  );
}

function OutputSlide({ slide, accent = "#0d9488" }: { slide: { kind: "output"; output: string | null; outputCode?: string | null; outputCodeLang?: string | null; outputImage?: string | null; outputImageCaption?: string | null }; accent?: string }) {
  return (
    <div className="space-y-4">
      <SectionTag icon={Terminal} label="Expected Output" accent={accent} />
      <h2 className="text-2xl font-semibold" style={{ color: accent }}>Output</h2>
      {slide.output && (
        <div className="rounded-xl border bg-muted/20 p-5">
          <RichTextRenderer html={slide.output} />
        </div>
      )}
      {slide.outputCode && (
        <div>
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Terminal className="h-3.5 w-3.5" /> Output Code
          </div>
          <CodeBlock code={slide.outputCode} language={slide.outputCodeLang ?? "text"} />
        </div>
      )}
      {slide.outputImage && (
        <figure className="space-y-2">
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <ImageIcon className="h-3.5 w-3.5" /> Output Image
          </div>
          <img
            src={slide.outputImage}
            alt={slide.outputImageCaption ?? "Output illustration"}
            className="w-full rounded-xl border"
          />
          {slide.outputImageCaption && (
            <figcaption className="text-center text-xs text-muted-foreground">
              {slide.outputImageCaption}
            </figcaption>
          )}
        </figure>
      )}
    </div>
  );
}
