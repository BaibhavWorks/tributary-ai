"use client";

import { cn } from "@/lib/utils";
import JSZip from "jszip";
import {
  Code2Icon,
  EyeIcon,
  FolderArchiveIcon,
  Maximize2Icon,
  Minimize2Icon,
  MonitorIcon,
  RotateCwIcon,
  SmartphoneIcon,
  TabletIcon,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  CodeBlock,
  CodeBlockContainer,
  CodeBlockCopyButton,
  CodeBlockDownloadButton,
  CodeBlockHeader,
  type CustomRendererProps,
} from "streamdown";

type View = "code" | "preview";
type Viewport = "desktop" | "tablet" | "mobile";

export interface VirtualFile {
  path: string;
  content: string;
}

const VIEWPORT_WIDTHS: Record<Viewport, string> = {
  desktop: "100%",
  tablet: "768px",
  mobile: "375px",
};

/**
 * Sandbox flags for the Live Preview iframe. `allow-same-origin` is deliberately
 * absent: previewed pages run on an opaque origin and can never read this app's
 * localStorage (where the user's API keys live).
 */
export const PREVIEW_SANDBOX = "allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock";

const PREVIEW_BRIDGE_SCRIPT = `<script>(function(){document.addEventListener("submit",function(e){e.preventDefault();},true);document.addEventListener("click",function(e){var link=e.target&&e.target.closest?e.target.closest("a[href]"):null;if(!link)return;var href=(link.getAttribute("href")||"").trim();if(!href||href==="#"){e.preventDefault();window.scrollTo({top:0,behavior:"smooth"});return;}if(href.startsWith("#")){e.preventDefault();var target=document.querySelector(href);if(target)target.scrollIntoView({behavior:"smooth",block:"start"});return;}e.preventDefault();var slug=href.replace(/^https?:\\/\\/[^/]+/,"").replace(/^[\\/#]+/,"").split(/[?#]/)[0];var sec=slug&&(document.getElementById(slug)||document.querySelector("[data-section='"+slug+"']"));if(sec){sec.scrollIntoView({behavior:"smooth",block:"start"});return;}var toast=document.getElementById("__tributary_nav_toast");if(!toast){toast=document.createElement("div");toast.id="__tributary_nav_toast";toast.style.cssText="position:fixed;bottom:14px;right:14px;z-index:9999;padding:8px 14px;border-radius:8px;background:#111827;color:#f9fafb;border:1px solid #374151;font:12px/1.4 sans-serif;box-shadow:0 4px 12px rgba(0,0,0,.3);";document.body.appendChild(toast);}toast.textContent="Preview link: "+href;clearTimeout(window.__tributary_toast_t);window.__tributary_toast_t=setTimeout(function(){toast.remove();},2200);},true);})();</script>`;

export function parseVirtualFiles(raw: string, fallbackLang?: string): VirtualFile[] {
  if (!raw) return [];
  const markerRegex = /^---\s*FILE:\s*([^\r\n]+?)\s*---\s*\r?\n/gm;
  const matches = [...raw.matchAll(markerRegex)];

  if (matches.length === 0) {
    const ext =
      fallbackLang === "css"
        ? "styles.css"
        : fallbackLang === "js" || fallbackLang === "javascript"
          ? "app.js"
          : "index.html";
    return [{ path: ext, content: raw.trim() }];
  }

  const files: VirtualFile[] = [];
  for (let i = 0; i < matches.length; i++) {
    const current = matches[i]!;
    const filePath = current[1]!.trim();
    const startIdx = (current.index ?? 0) + current[0].length;
    const endIdx = i + 1 < matches.length ? (matches[i + 1]!.index ?? raw.length) : raw.length;
    const body = raw.slice(startIdx, endIdx).trim();
    if (filePath && body) {
      files.push({ path: filePath, content: body });
    }
  }
  return files;
}

function buildPreviewDocument(files: VirtualFile[], fallbackRaw: string): string {
  const htmlFile =
    files.find((f) => f.path.toLowerCase() === "index.html") ??
    files.find((f) => f.path.toLowerCase().endsWith(".html"));

  let baseHtml = htmlFile ? htmlFile.content : fallbackRaw;
  if (!baseHtml) return "";

  const cssContent = files
    .filter((f) => f.path.toLowerCase().endsWith(".css"))
    .map((f) => f.content)
    .join("\n\n");

  const jsContent = files
    .filter(
      (f) =>
        (f.path.toLowerCase().endsWith(".js") || f.path.toLowerCase().endsWith(".mjs")) &&
        f.path.toLowerCase() !== "app.bundle.js",
    )
    .map((f) => f.content)
    .join("\n\n");

  if (cssContent) {
    const styleBlock = `<style data-tributary-styles="true">\n${cssContent}\n</style>`;
    if (/<\/head>/i.test(baseHtml)) {
      baseHtml = baseHtml.replace(/<\/head>/i, `${styleBlock}\n</head>`);
    } else {
      baseHtml = `${styleBlock}\n${baseHtml}`;
    }
  }

  const scriptsToInject = [
    jsContent ? `<script data-tributary-app="true">\n${jsContent}\n</script>` : "",
    PREVIEW_BRIDGE_SCRIPT,
  ]
    .filter(Boolean)
    .join("\n");

  if (/<\/body>/i.test(baseHtml)) {
    return baseHtml.replace(/<\/body>/i, `${scriptsToInject}\n</body>`);
  }
  return `${baseHtml}\n${scriptsToInject}`;
}

function slugifySiteName(html: string): string {
  const match = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const raw = match?.[1]?.split(/[|\-–—•]/)[0]?.trim() || "tributary-site";
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "tributary-site";
}

async function downloadDeployableZip(files: VirtualFile[], fallbackRaw: string): Promise<void> {
  const resolvedFiles = files.length > 0 ? files : [{ path: "index.html", content: fallbackRaw }];
  const indexHtml =
    resolvedFiles.find((f) => f.path.toLowerCase() === "index.html")?.content ?? fallbackRaw;
  const slug = slugifySiteName(indexHtml);
  const today = new Date().toISOString().slice(0, 10);
  const zip = new JSZip();

  for (const file of resolvedFiles) {
    zip.file(file.path, file.content);
  }

  if (!resolvedFiles.some((f) => f.path.toLowerCase() === "robots.txt")) {
    zip.file("robots.txt", `User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml\n`);
  }
  if (!resolvedFiles.some((f) => f.path.toLowerCase() === "sitemap.xml")) {
    zip.file(
      "sitemap.xml",
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>https://example.com/</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>1.0</priority>\n  </url>\n</urlset>\n`,
    );
  }
  if (!resolvedFiles.some((f) => f.path.toLowerCase() === "readme.md")) {
    zip.file(
      "README.md",
      `# ${slug}\n\nGenerated with **Tributary AI Website Builder**.\n\n## Included Files\n${resolvedFiles
        .map((f) => `- \`${f.path}\``)
        .join("\n")}\n\n## Quick Deploy\n1. Extract this ZIP archive.\n2. Host the folder on Cloudflare Pages, Vercel, or Netlify.\n3. Replace \`https://example.com\` in \`robots.txt\` and \`sitemap.xml\` with your live domain.\n`,
    );
  }

  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${slug}-project.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Live Preview is the default once the block has finished streaming. */
export function resolveView(chosen: View | null, isIncomplete: boolean): View {
  if (chosen) return chosen;
  return isIncomplete ? "code" : "preview";
}

function ToggleButton({
  active,
  onClick,
  icon,
  title,
  children,
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  title?: string;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded px-2 text-xs font-medium transition-colors",
        active
          ? "bg-primary text-primary-foreground"
          : "text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      {icon}
      {children}
    </button>
  );
}

export function HtmlArtifact({ code, language, isIncomplete }: CustomRendererProps) {
  const [chosen, setChosen] = useState<View | null>(null);
  const [viewport, setViewport] = useState<Viewport>("desktop");
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const view = resolveView(chosen, isIncomplete);
  const files = useMemo(() => parseVirtualFiles(code, language), [code, language]);
  const activeFile = useMemo(() => {
    if (files.length === 0) return { path: "index.html", content: code };
    if (selectedFilePath) {
      const found = files.find((f) => f.path === selectedFilePath);
      if (found) return found;
    }
    return files[0]!;
  }, [files, selectedFilePath, code]);

  const previewSrcDoc = useMemo(() => buildPreviewDocument(files, code), [files, code]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFullscreen]);

  const handleZipDownload = async () => {
    if (isZipping || !code) return;
    setIsZipping(true);
    try {
      await downloadDeployableZip(files, code);
    } finally {
      setIsZipping(false);
    }
  };

  const actions = (
    <>
      <div
        role="group"
        aria-label="Code or Live Preview"
        className="flex items-center gap-0.5 rounded-md border border-border bg-background p-0.5"
      >
        <ToggleButton
          active={view === "code"}
          onClick={() => {
            setIsFullscreen(false);
            setChosen("code");
          }}
          icon={<Code2Icon className="size-3.5" />}
        >
          Code
        </ToggleButton>
        <ToggleButton
          active={view === "preview"}
          onClick={() => setChosen("preview")}
          icon={<EyeIcon className="size-3.5" />}
        >
          Live Preview
        </ToggleButton>
      </div>

      {view === "preview" && (
        <>
          <div
            role="group"
            aria-label="Preview screen size"
            className="hidden items-center gap-0.5 rounded-md border border-border bg-background p-0.5 sm:flex"
          >
            <ToggleButton
              active={viewport === "desktop"}
              onClick={() => setViewport("desktop")}
              icon={<MonitorIcon className="size-3.5" />}
              title="Desktop view (100%)"
            />
            <ToggleButton
              active={viewport === "tablet"}
              onClick={() => setViewport("tablet")}
              icon={<TabletIcon className="size-3.5" />}
              title="Tablet view (768px)"
            />
            <ToggleButton
              active={viewport === "mobile"}
              onClick={() => setViewport("mobile")}
              icon={<SmartphoneIcon className="size-3.5" />}
              title="Mobile view (375px)"
            />
          </div>

          <button
            type="button"
            aria-label={isFullscreen ? "Exit fullscreen" : "Expand fullscreen"}
            title={isFullscreen ? "Exit fullscreen (Esc)" : "Expand fullscreen"}
            onClick={() => setIsFullscreen((f) => !f)}
            className="cursor-pointer p-1 text-muted-foreground transition-all hover:text-foreground"
          >
            {isFullscreen ? (
              <Minimize2Icon className="size-3.5" />
            ) : (
              <Maximize2Icon className="size-3.5" />
            )}
          </button>

          <button
            type="button"
            aria-label="Reload preview"
            title="Reload preview"
            onClick={() => setReloadKey((k) => k + 1)}
            className="cursor-pointer p-1 text-muted-foreground transition-all hover:text-foreground"
          >
            <RotateCwIcon className="size-3.5" />
          </button>
        </>
      )}

      {!isIncomplete && (
        <button
          type="button"
          onClick={handleZipDownload}
          disabled={isZipping}
          title="Download multi-file project ZIP"
          aria-label="Download multi-file project ZIP"
          className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border border-border bg-background px-2 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50"
        >
          <FolderArchiveIcon className="size-3.5" />
          <span className="hidden md:inline">{isZipping ? "Zipping…" : "Deploy ZIP"}</span>
        </button>
      )}

      <CodeBlockDownloadButton code={activeFile.content} language={language} />
      <CodeBlockCopyButton code={activeFile.content} />
    </>
  );

  if (view === "code") {
    return (
      <div className="space-y-2">
        {files.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Generated project files">
            {files.map((file) => {
              const isSelected = activeFile.path === file.path;
              return (
                <button
                  key={file.path}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setSelectedFilePath(file.path)}
                  className={cn(
                    "rounded-md border px-2.5 py-1 font-mono text-xs transition-colors",
                    isSelected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  {file.path}
                </button>
              );
            })}
          </div>
        )}
        <CodeBlock code={activeFile.content} language={language} isIncomplete={isIncomplete}>
          {actions}
        </CodeBlock>
      </div>
    );
  }

  return (
    <CodeBlockContainer
      language={language}
      isIncomplete={isIncomplete}
      className={cn(
        isFullscreen && "fixed inset-0 z-50 m-0 flex h-screen w-screen flex-col rounded-none bg-background",
      )}
    >
      <CodeBlockHeader language={language} />
      <div className="pointer-events-none absolute top-2 right-2 z-10 flex items-center">
        <div className="pointer-events-auto flex shrink-0 items-center gap-2 rounded-md border border-sidebar bg-sidebar/90 px-1.5 py-1 backdrop-blur-sm">
          {actions}
        </div>
      </div>
      <div
        className={cn(
          "flex w-full justify-center overflow-x-auto border border-border bg-neutral-950/60 transition-all",
          isFullscreen
            ? "min-h-0 flex-1 rounded-none border-x-0 border-b-0"
            : "h-[480px] min-h-[200px] resize-y overflow-y-hidden rounded-md",
        )}
      >
        <div
          style={{ width: VIEWPORT_WIDTHS[viewport], maxWidth: "100%" }}
          className={cn(
            "h-full transition-[width] duration-200 ease-out",
            viewport !== "desktop" && "border-x border-border/80 shadow-2xl",
          )}
        >
          <iframe
            key={reloadKey}
            title="Live Preview"
            srcDoc={previewSrcDoc}
            sandbox={PREVIEW_SANDBOX}
            className="size-full border-0 bg-preview-canvas"
          />
        </div>
      </div>
    </CodeBlockContainer>
  );
}
