import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase.ts';
import { Card, ErrorNote } from './ui.tsx';

type Page = { width: number; height: number; label: string; draw: (canvas: HTMLCanvasElement) => Promise<void> };

/**
 * Shows the server-rendered PDF (exactly what will be sent); refetched whenever the invoice changes.
 * Pages are drawn with pdf.js rather than an <iframe>, because phones don't display PDFs inside iframes.
 */
export function PdfPreview({ invoiceId, version, error }: { invoiceId: string; version: string; error: string | null }) {
  const [url, setUrl] = useState<string | null>(null);
  const [pages, setPages] = useState<Page[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` changes when the invoice is edited; it is what makes the preview refetch
  useEffect(() => {
    if (error) return;
    let revoked: string | null = null;
    let cancelled = false;
    (async () => {
      const { data } = await supabase.auth.getSession();
      const res = await fetch(`/api/invoices/${invoiceId}/pdf`, { headers: { Authorization: `Bearer ${data.session?.access_token}` } });
      if (!res.ok) {
        if (!cancelled) setFailure("The preview couldn't be loaded. Reload the page to try again.");
        return;
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      if (cancelled) return URL.revokeObjectURL(blobUrl);
      revoked = blobUrl;
      setUrl(blobUrl); // the download works even if drawing the preview doesn't
      try {
        const loaded = await loadPages(await blob.arrayBuffer());
        if (cancelled) return;
        setFailure(null);
        setPages(loaded);
      } catch (e) {
        console.error('PDF preview failed', e);
        if (!cancelled) setFailure("The preview can't be shown here. Use Download PDF to see the invoice.");
      }
    })().catch((e: unknown) => {
      console.error('PDF preview failed', e);
      if (!cancelled) setFailure("The preview couldn't be loaded. Reload the page to try again.");
    });
    return () => {
      cancelled = true;
      if (revoked) setTimeout(() => URL.revokeObjectURL(revoked!), 1000);
    };
  }, [invoiceId, version, error]);

  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between border-b border-line px-4 py-2 text-xs text-muted">
        <span>Preview</span>
        {url && (
          <a href={url} download={`invoice-${invoiceId}.pdf`} className="hover:text-ink">
            Download PDF
          </a>
        )}
      </div>
      {error ? (
        <div className="p-4">
          <ErrorNote error={new Error(error)} />
        </div>
      ) : failure ? (
        <div className="p-4">
          <ErrorNote error={new Error(failure)} />
        </div>
      ) : pages ? (
        <div data-testid="pdf-preview" className="divide-y divide-line bg-white">
          {pages.map((p, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: pages are positional and keyed by document version
            <PdfPage key={`${version}-${i}`} page={p} />
          ))}
        </div>
      ) : (
        <div className="aspect-[8.5/11] w-full animate-pulse bg-canvas" />
      )}
    </Card>
  );
}

function PdfPage({ page }: { page: Page }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) void page.draw(ref.current);
  }, [page]);
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={page.label}
      className="block h-auto w-full"
      style={{ aspectRatio: `${page.width} / ${page.height}` }}
    />
  );
}

/** Parses the PDF and returns a drawer per page; its text becomes the page's accessible name. */
async function loadPages(bytes: ArrayBuffer): Promise<Page[]> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const doc = await pdfjs.getDocument({ data: bytes }).promise;
  const pages: Page[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const { width, height } = page.getViewport({ scale: 1 });
    const text = (await page.getTextContent()).items.map((it) => ('str' in it ? it.str : '')).join(' ');
    pages.push({
      width,
      height,
      label: `Page ${n}: ${text.replace(/\s+/g, ' ').trim()}`,
      draw: async (canvas) => {
        // sharp on high-density screens: draw at the displayed width × device pixel ratio
        const scale = (Math.max(canvas.clientWidth, 300) * (window.devicePixelRatio || 1)) / width;
        const viewport = page.getViewport({ scale });
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvas, viewport }).promise;
      },
    });
  }
  return pages;
}
