'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { v4 as uuidv4 } from 'uuid';
import type { Annotation, TextAnnotation, HighlightAnnotation, Tool } from '@/types';
import PaymentModal from './PaymentModal';

// Local worker — copied to public/ so no CDN dependency (see package.json postinstall)
if (typeof window !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.js';
}

// pdfjs-dist 3.x doesn't export TextItem directly — define it here
interface PdfJsTextItem {
  str: string;
  transform: number[]; // [a,b,c,d,tx,ty]
  width: number;
  height: number;
  fontName: string;
  hasEOL: boolean;
}

// Stored per text item so we can cover + redraw at download time
interface PdfTextItem {
  str: string;   // original text
  pdfX: number;  // X in PDF user units (bottom-left origin)
  pdfY: number;  // Y in PDF user units
  pdfH: number;  // font height in PDF user units
}

interface Props {
  file: File;
  onBack: () => void;
}

interface DragState {
  active: boolean;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

// ─── Main Editor ─────────────────────────────────────────────────────────────

export default function PdfEditor({ file, onBack }: Props) {
  const [pdfDoc, setPdfDoc]         = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [scale, setScale]           = useState(1.2);

  const [activeTool, setActiveTool] = useState<Tool>('select');
  const [textColor, setTextColor]   = useState('#000000');
  const [fontSize, setFontSize]     = useState(14);

  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [editingId, setEditingId]   = useState<string | null>(null);
  const [drag, setDrag]             = useState<DragState>({
    active: false, startX: 0, startY: 0, currentX: 0, currentY: 0,
  });

  const [showPayment, setShowPayment]   = useState(false);
  const [isExporting, setIsExporting]   = useState(false);
  const [loadError, setLoadError]       = useState('');
  const [editStamp, setEditStamp]       = useState(0); // triggers re-render when ref changes

  const canvasRef    = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const overlayRef   = useRef<HTMLDivElement>(null);

  const pdfBytesRef    = useRef<ArrayBuffer | null>(null);
  const renderTaskRef  = useRef<pdfjsLib.RenderTask | null>(null);
  const pageItemsRef   = useRef<Record<number, PdfTextItem[]>>({});   // page → items
  const textEditsRef   = useRef<Record<string, string>>({});          // `${page}-${idx}` → newText
  const isMountedRef   = useRef(true);
  useEffect(() => () => { isMountedRef.current = false; }, []);

  // ── Load PDF ────────────────────────────────────────────────────────────────
  useEffect(() => {
    setLoadError('');
    const load = async () => {
      try {
        const buf = await file.arrayBuffer();
        pdfBytesRef.current = buf;
        const doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
        if (!isMountedRef.current) return;
        setPdfDoc(doc);
        setTotalPages(doc.numPages);
      } catch (err) {
        if (!isMountedRef.current) return;
        setLoadError(
          err instanceof Error ? err.message : 'Failed to load PDF. Please try a different file.'
        );
      }
    };
    load();
  }, [file]);

  // ── Render page canvas + interactive PDF.js text layer ──────────────────────
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current || !textLayerRef.current) return;
    let cancelled = false;

    const render = async () => {
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }

      const page = await pdfDoc.getPage(currentPage);
      if (cancelled) return;

      const viewport = page.getViewport({ scale });

      // 1. Draw PDF onto canvas
      const canvas = canvasRef.current!;
      const ctx    = canvas.getContext('2d')!;
      canvas.width  = viewport.width;
      canvas.height = viewport.height;
      const task = page.render({ canvasContext: ctx, viewport });
      renderTaskRef.current = task;
      try { await task.promise; } catch { /* cancelled */ }
      if (cancelled) return;

      // 2. Extract text items + store PDF-space coordinates for download
      const textContent = await page.getTextContent();
      const textItems = (textContent.items as Array<PdfJsTextItem | { type: string }>)
        .filter((item): item is PdfJsTextItem => 'str' in item);

      pageItemsRef.current[currentPage] = textItems.map(item => ({
        str:  item.str,
        pdfX: item.transform[4],
        pdfY: item.transform[5],
        pdfH: item.height || 12,
      }));

      // 3. Render PDF.js text layer — creates precisely-positioned <span> elements
      const container = textLayerRef.current!;
      container.innerHTML = '';
      container.style.width  = `${viewport.width}px`;
      container.style.height = `${viewport.height}px`;

      const textDivs: HTMLElement[] = [];
      const layerTask = pdfjsLib.renderTextLayer({
        textContentSource: textContent,
        container,
        viewport,
        textDivs,
      });
      await layerTask.promise;
      if (cancelled) return;

      // 4. Make each span click-to-edit
      textDivs.forEach((div, idx) => {
        const item = textItems[idx];
        if (!item || item.str.trim() === '') return;

        const key         = `${currentPage}-${idx}`;
        const wasEdited   = textEditsRef.current[key] !== undefined;

        // Restore a previous edit after re-render (zoom/page change)
        if (wasEdited) div.textContent = textEditsRef.current[key];

        // Transparent by default — canvas text shows through
        div.style.color        = 'transparent';
        div.style.cursor       = 'text';
        div.style.borderRadius = '2px';
        if (wasEdited) div.style.backgroundColor = 'rgba(37,99,235,0.10)';

        div.addEventListener('mouseenter', () => {
          if (document.activeElement !== div) {
            div.style.backgroundColor = 'rgba(37,99,235,0.15)';
            div.style.outline = '1px dashed rgba(37,99,235,0.45)';
          }
        });
        div.addEventListener('mouseleave', () => {
          if (document.activeElement !== div) {
            div.style.backgroundColor = textEditsRef.current[key] !== undefined
              ? 'rgba(37,99,235,0.10)' : '';
            div.style.outline = '';
          }
        });
        div.addEventListener('click', (e) => {
          e.stopPropagation();
          div.contentEditable = 'true';
          div.style.color           = '#111';
          div.style.backgroundColor = 'rgba(255,248,80,0.55)';
          div.style.outline         = '2px solid #2563eb';
          div.style.zIndex          = '20';
          div.style.caretColor      = '#2563eb';
          div.focus();
          // Select all for easy replacement
          const sel = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(div);
          sel?.removeAllRanges();
          sel?.addRange(range);
        });
        div.addEventListener('blur', () => {
          const newText = (div.textContent ?? '').trim();
          div.contentEditable   = 'false';
          div.style.color       = 'transparent';
          div.style.outline     = '';
          div.style.zIndex      = '';
          if (newText && newText !== item.str) {
            textEditsRef.current[key] = newText;
            div.style.backgroundColor = 'rgba(37,99,235,0.10)';
          } else {
            delete textEditsRef.current[key];
            div.style.backgroundColor = '';
          }
          if (isMountedRef.current) setEditStamp(s => s + 1);
        });
        div.addEventListener('keydown', (e) => {
          if ((e as KeyboardEvent).key === 'Escape') {
            div.textContent = textEditsRef.current[key] ?? item.str;
            div.blur();
          }
          if ((e as KeyboardEvent).key === 'Enter' && !(e as KeyboardEvent).shiftKey) {
            e.preventDefault();
            div.blur();
          }
        });
      });
    };

    render();
    return () => { cancelled = true; };
  }, [pdfDoc, currentPage, scale]);

  // ── Overlay helpers ──────────────────────────────────────────────────────────
  const pct = (e: React.MouseEvent) => {
    const r = overlayRef.current!.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width)  * 100,
      y: ((e.clientY - r.top)  / r.height) * 100,
    };
  };

  const onMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool !== 'highlight') return;
    e.preventDefault();
    const p = pct(e);
    setDrag({ active: true, startX: p.x, startY: p.y, currentX: p.x, currentY: p.y });
  };

  const onMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!drag.active) return;
    const p = pct(e);
    setDrag(d => ({ ...d, currentX: p.x, currentY: p.y }));
  };

  const onMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!drag.active) return;
    const p = pct(e);
    const x = Math.min(drag.startX, p.x);
    const y = Math.min(drag.startY, p.y);
    const w = Math.abs(p.x - drag.startX);
    const h = Math.abs(p.y - drag.startY);
    if (w > 0.5 && h > 0.5) {
      setAnnotations(prev => [...prev, {
        id: uuidv4(), type: 'highlight', page: currentPage,
        x, y, width: w, height: h, color: '#FFFF00',
      } as HighlightAnnotation]);
    }
    setDrag({ active: false, startX: 0, startY: 0, currentX: 0, currentY: 0 });
  };

  const onClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool !== 'text') return;
    if ((e.target as HTMLElement).closest('[data-ann]')) return;
    const p = pct(e);
    const ann: TextAnnotation = {
      id: uuidv4(), type: 'text', page: currentPage,
      x: p.x, y: p.y, text: '', fontSize, color: textColor,
    };
    setAnnotations(prev => [...prev, ann]);
    setEditingId(ann.id);
    setActiveTool('select');
  }, [activeTool, currentPage, fontSize, textColor]);

  const updateText = (id: string, text: string) =>
    setAnnotations(prev => prev.map(a => a.id === id ? { ...a, text } as Annotation : a));

  const deleteAnn = (id: string) =>
    setAnnotations(prev => prev.filter(a => a.id !== id));

  const finishEditing = (id: string) => {
    setEditingId(null);
    const ann = annotations.find(a => a.id === id);
    if (ann?.type === 'text' && !(ann as TextAnnotation).text.trim()) deleteAnn(id);
  };

  // ── Download — applies text edits (white-box + redraw) + annotation overlays
  const performDownload = async () => {
    if (!pdfBytesRef.current) return;
    setIsExporting(true);
    try {
      const doc  = await PDFDocument.load(pdfBytesRef.current);
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const pages = doc.getPages();

      // Apply inline text edits: cover original with white rect then redraw
      for (const [key, newText] of Object.entries(textEditsRef.current)) {
        if (!newText.trim()) continue;
        const [pageStr, idxStr] = key.split('-');
        const item = pageItemsRef.current[parseInt(pageStr)]?.[parseInt(idxStr)];
        const pg   = pages[parseInt(pageStr) - 1];
        if (!item || !pg) continue;

        const fh  = item.pdfH;
        const estW = Math.max(
          item.str.length * fh * 0.55,
          newText.length  * fh * 0.55,
          20,
        );
        // Cover original text
        pg.drawRectangle({
          x: item.pdfX - 1, y: item.pdfY - 2,
          width: estW + 4,  height: fh + 4,
          color: rgb(1, 1, 1), opacity: 1,
        });
        // Draw replacement
        pg.drawText(newText, {
          x: item.pdfX, y: item.pdfY,
          size: Math.max(fh, 6),
          font, color: rgb(0, 0, 0),
        });
      }

      // Apply annotation overlays
      for (const ann of annotations) {
        const pg = pages[ann.page - 1];
        if (!pg) continue;
        const { width: pw, height: ph } = pg.getSize();

        if (ann.type === 'text' && ann.text.trim()) {
          const hex = ann.color.replace('#', '');
          const r = parseInt(hex.slice(0, 2), 16) / 255;
          const g = parseInt(hex.slice(2, 4), 16) / 255;
          const b = parseInt(hex.slice(4, 6), 16) / 255;
          pg.drawText(ann.text, {
            x: (ann.x / 100) * pw,
            y: ph - (ann.y / 100) * ph,
            size: ann.fontSize, font, color: rgb(r, g, b),
          });
        }
        if (ann.type === 'highlight') {
          pg.drawRectangle({
            x: (ann.x / 100) * pw,
            y: ph - ((ann.y + ann.height) / 100) * ph,
            width:  (ann.width  / 100) * pw,
            height: (ann.height / 100) * ph,
            color: rgb(1, 0.92, 0.2), opacity: 0.45,
          });
        }
      }

      const rawBytes = await doc.save();
      const blob = new Blob([new Uint8Array(rawBytes)], { type: 'application/pdf' });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href     = url;
      a.download = `edited-${file.name}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } finally {
      setIsExporting(false);
    }
  };

  const getCursor = () => {
    if (activeTool === 'text')      return 'text';
    if (activeTool === 'highlight') return 'crosshair';
    return 'default';
  };

  const pageAnnotations = annotations.filter(a => a.page === currentPage);
  const totalEdits = annotations.length + Object.keys(textEditsRef.current).length;
  void editStamp; // read to avoid lint warning; triggers re-render for edit count

  return (
    <div className="flex flex-col h-screen bg-gray-100 overflow-hidden">

      {/* ── Toolbar ─────────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-2 px-4 py-2 bg-white border-b border-gray-200 shadow-sm flex-wrap">
        <button onClick={onBack}
          className="text-gray-500 hover:text-gray-800 text-sm transition-colors">
          ← Back
        </button>
        <div className="w-px h-5 bg-gray-200 mx-1" />
        <span className="text-sm font-medium text-gray-700 truncate max-w-[160px]" title={file.name}>
          {file.name}
        </span>
        <div className="w-px h-5 bg-gray-200 mx-1" />

        {/* Tool buttons */}
        <div className="flex gap-1 bg-gray-100 rounded-lg p-1">
          <ToolBtn active={activeTool === 'select'} onClick={() => setActiveTool('select')}>
            ✏️ Edit Text
          </ToolBtn>
          <ToolBtn active={activeTool === 'text'} onClick={() => setActiveTool('text')}>
            <span className="font-bold">T</span> Add Text
          </ToolBtn>
          <ToolBtn active={activeTool === 'highlight'} onClick={() => setActiveTool('highlight')}>
            🖊 Highlight
          </ToolBtn>
        </div>

        {activeTool === 'text' && (
          <>
            <label className="text-xs text-gray-500">Color:</label>
            <input type="color" value={textColor} onChange={e => setTextColor(e.target.value)}
              className="w-7 h-7 rounded cursor-pointer border border-gray-300" />
            <label className="text-xs text-gray-500">Size:</label>
            <select value={fontSize} onChange={e => setFontSize(Number(e.target.value))}
              className="text-sm border border-gray-300 rounded px-1 py-0.5">
              {[10, 12, 14, 16, 18, 20, 24, 28, 32].map(s => (
                <option key={s} value={s}>{s}px</option>
              ))}
            </select>
          </>
        )}

        <div className="w-px h-5 bg-gray-200 mx-1" />

        {/* Page nav */}
        <div className="flex items-center gap-1">
          <button onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
            disabled={currentPage <= 1}
            className="px-2 py-1 rounded hover:bg-gray-100 disabled:opacity-30">‹</button>
          <span className="text-sm text-gray-600 min-w-[60px] text-center">
            {currentPage} / {totalPages}
          </span>
          <button onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
            disabled={currentPage >= totalPages}
            className="px-2 py-1 rounded hover:bg-gray-100 disabled:opacity-30">›</button>
        </div>

        {/* Zoom */}
        <select value={scale} onChange={e => setScale(Number(e.target.value))}
          className="text-sm border border-gray-300 rounded px-2 py-1">
          <option value={0.75}>75%</option>
          <option value={1}>100%</option>
          <option value={1.2}>120%</option>
          <option value={1.5}>150%</option>
          <option value={2}>200%</option>
        </select>

        <div className="ml-auto flex items-center gap-2">
          {totalEdits > 0 && (
            <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full">
              {totalEdits} edit{totalEdits !== 1 ? 's' : ''}
            </span>
          )}
          <button onClick={() => setShowPayment(true)} disabled={isExporting}
            className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white px-4 py-1.5 rounded-lg text-sm font-semibold transition-colors shadow-sm">
            {isExporting ? 'Exporting…' : 'Download — ₹10'}
          </button>
        </div>
      </div>

      {/* ── Context hint ────────────────────────────────────────────────────── */}
      <div className="bg-blue-50 border-b border-blue-100 px-4 py-1.5 text-xs text-blue-700 text-center">
        {activeTool === 'select' && (
          <><strong>Click any existing text</strong> in the PDF to edit it in-place · Blue tint = editable text</>
        )}
        {activeTool === 'text'      && '🖱 Click on an empty area to place a new text box'}
        {activeTool === 'highlight' && '🖱 Click and drag to draw a yellow highlight'}
      </div>

      {/* ── PDF Canvas + Layers ─────────────────────────────────────────────── */}
      <div className="flex-1 overflow-auto flex justify-center items-start p-8 bg-gray-200">
        {loadError ? (
          <div className="flex flex-col items-center gap-4 text-center mt-20 max-w-sm">
            <div className="w-14 h-14 bg-red-100 rounded-full flex items-center justify-center">
              <svg className="w-7 h-7 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <div>
              <p className="font-semibold text-gray-800">Failed to load PDF</p>
              <p className="text-sm text-red-600 mt-1">{loadError}</p>
            </div>
            <button onClick={onBack}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700">
              Try another file
            </button>
          </div>
        ) : !pdfDoc ? (
          <div className="flex flex-col items-center gap-3 text-gray-500 mt-20">
            <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
            <span>Loading PDF…</span>
          </div>
        ) : (
          <div className="relative shadow-2xl" style={{ display: 'inline-block' }}>

            {/* Layer 1 — rendered PDF */}
            <canvas ref={canvasRef} className="block" />

            {/* Layer 2 — PDF.js text spans (click to edit existing text)
                Only active in "Edit Text" mode to avoid blocking drawing tools */}
            <div
              ref={textLayerRef}
              className="absolute top-0 left-0 overflow-hidden"
              style={{ pointerEvents: activeTool === 'select' ? 'auto' : 'none' }}
            />

            {/* Layer 3 — annotation overlay (Add Text / Highlight tools) */}
            <div
              ref={overlayRef}
              className="absolute inset-0"
              style={{
                cursor: getCursor(),
                pointerEvents: activeTool !== 'select' ? 'auto' : 'none',
              }}
              onClick={onClick}
              onMouseDown={onMouseDown}
              onMouseMove={onMouseMove}
              onMouseUp={onMouseUp}
              onMouseLeave={() => drag.active && setDrag(d => ({ ...d, active: false }))}
            >
              {/* Highlight drag preview */}
              {drag.active && (
                <div className="absolute border-2 border-yellow-400 bg-yellow-200/30 pointer-events-none"
                  style={{
                    left:   `${Math.min(drag.startX, drag.currentX)}%`,
                    top:    `${Math.min(drag.startY, drag.currentY)}%`,
                    width:  `${Math.abs(drag.currentX - drag.startX)}%`,
                    height: `${Math.abs(drag.currentY - drag.startY)}%`,
                  }}
                />
              )}

              {/* Annotation items for current page */}
              {pageAnnotations.map(ann => (
                <AnnotationItem
                  key={ann.id}
                  annotation={ann}
                  isEditing={editingId === ann.id}
                  onStartEdit={() => setEditingId(ann.id)}
                  onTextChange={text => updateText(ann.id, text)}
                  onBlur={() => finishEditing(ann.id)}
                  onDelete={() => deleteAnn(ann.id)}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {showPayment && (
        <PaymentModal
          onClose={() => setShowPayment(false)}
          onSuccess={() => { setShowPayment(false); performDownload(); }}
        />
      )}
    </div>
  );
}

// ─── Annotation item renderer ────────────────────────────────────────────────

interface AnnProps {
  annotation: Annotation;
  isEditing: boolean;
  onStartEdit: () => void;
  onTextChange: (text: string) => void;
  onBlur: () => void;
  onDelete: () => void;
}

function AnnotationItem({ annotation, isEditing, onStartEdit, onTextChange, onBlur, onDelete }: AnnProps) {
  if (annotation.type === 'text') {
    return (
      <div data-ann className="absolute group"
        style={{ left: `${annotation.x}%`, top: `${annotation.y}%`, transform: 'translateY(-50%)' }}>
        {isEditing ? (
          <input autoFocus value={annotation.text}
            onChange={e => onTextChange(e.target.value)}
            onBlur={onBlur}
            onKeyDown={e => { if (e.key === 'Escape') onBlur(); }}
            className="outline-none bg-yellow-50/80 border border-blue-400 rounded px-1 shadow-sm min-w-[80px]"
            style={{ fontSize: annotation.fontSize, color: annotation.color }}
          />
        ) : (
          <div data-ann onClick={(e) => { e.stopPropagation(); onStartEdit(); }}
            className="cursor-text border border-transparent group-hover:border-blue-300 group-hover:bg-blue-50/30 rounded px-1 whitespace-nowrap"
            style={{ fontSize: annotation.fontSize, color: annotation.color }}>
            {annotation.text || <span className="text-gray-400 italic text-xs">click to type…</span>}
          </div>
        )}
        <button data-ann onClick={(e) => { e.stopPropagation(); onDelete(); }}
          className="absolute -top-2.5 -right-2.5 hidden group-hover:flex w-5 h-5 bg-red-500 hover:bg-red-600 text-white rounded-full items-center justify-center text-xs z-10">
          ×
        </button>
      </div>
    );
  }

  if (annotation.type === 'highlight') {
    return (
      <div data-ann className="absolute group"
        style={{
          left:   `${annotation.x}%`,
          top:    `${annotation.y}%`,
          width:  `${annotation.width}%`,
          height: `${annotation.height}%`,
          backgroundColor: 'rgba(255,230,0,0.45)',
          border: '1px solid rgba(220,180,0,0.5)',
        }}>
        <button data-ann onClick={(e) => { e.stopPropagation(); onDelete(); }}
          className="absolute -top-2.5 -right-2.5 hidden group-hover:flex w-5 h-5 bg-red-500 hover:bg-red-600 text-white rounded-full items-center justify-center text-xs z-10">
          ×
        </button>
      </div>
    );
  }
  return null;
}

// ─── Toolbar button ──────────────────────────────────────────────────────────

function ToolBtn({ children, active, onClick }: {
  children: React.ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button onClick={onClick}
      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-all ${
        active
          ? 'bg-white shadow text-blue-600 ring-1 ring-blue-200'
          : 'text-gray-600 hover:text-gray-800 hover:bg-white/60'
      }`}>
      {children}
    </button>
  );
}
