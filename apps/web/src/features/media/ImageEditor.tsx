import { useCallback, useEffect, useRef, useState } from 'react';
import { Crop, Pencil, RotateCw, Type, Undo2, Wand2, X, Check } from 'lucide-react';
import { promptDialog } from '../../components/ui';
import { toast } from '../../lib/store';

type Stroke = { color: string; size: number; pts: [number, number][] };
type TextItem = { id: number; text: string; color: string; x: number; y: number; size: number };
type Rect = { x: number; y: number; w: number; h: number };

const FILTERS: [string, string][] = [
  ['Original', 'none'],
  ['Lebhaft', 'saturate(1.45) contrast(1.08)'],
  ['S/W', 'grayscale(1) contrast(1.1)'],
  ['Sepia', 'sepia(0.85)'],
  ['Warm', 'sepia(0.25) saturate(1.3) hue-rotate(-10deg)'],
  ['Kühl', 'saturate(1.1) hue-rotate(18deg) brightness(1.03)'],
  ['Kontrast', 'contrast(1.35)'],
  ['Hell', 'brightness(1.18)'],
];
const COLORS = ['#ffffff', '#000000', '#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa'];
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function CropBox({ crop, onChange, aspect }: { crop: Rect; onChange: (r: Rect) => void; aspect: number | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: 'move' | 'resize'; sx: number; sy: number; start: Rect } | null>(null);
  const down = (mode: 'move' | 'resize') => (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { mode, sx: e.clientX, sy: e.clientY, start: crop };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || !ref.current?.parentElement) return;
    const p = ref.current.parentElement.getBoundingClientRect();
    const dx = (e.clientX - d.sx) / p.width;
    const dy = (e.clientY - d.sy) / p.height;
    const c = { ...d.start };
    if (d.mode === 'move') {
      c.x = clamp(d.start.x + dx, 0, 1 - c.w);
      c.y = clamp(d.start.y + dy, 0, 1 - c.h);
    } else {
      c.w = clamp(d.start.w + dx, 0.05, 1 - c.x);
      c.h = aspect ? clamp((c.w * p.width) / aspect / p.height, 0.05, 1 - c.y) : clamp(d.start.h + dy, 0.05, 1 - c.y);
      if (aspect) c.w = (c.h * p.height * aspect) / p.width;
    }
    onChange(c);
  };
  return (
    <div
      ref={ref}
      className="crop-box"
      style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }}
      onPointerDown={down('move')}
      onPointerMove={move}
      onPointerUp={() => (drag.current = null)}
    >
      <span className="crop-handle" onPointerDown={down('resize')} onPointerMove={move} onPointerUp={() => (drag.current = null)} />
    </div>
  );
}

/** Lightweight photo editor: crop, rotate, filters, drawing and text (all on-device). */
export function ImageEditor({ file, onDone, onCancel }: { file: Blob; onDone: (blob: Blob) => void; onCancel: () => void }) {
  const [base, setBase] = useState<HTMLCanvasElement | null>(null);
  const [tool, setTool] = useState<'none' | 'crop' | 'draw' | 'text' | 'filter'>('none');
  const [filter, setFilter] = useState('none');
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [texts, setTexts] = useState<TextItem[]>([]);
  const [color, setColor] = useState('#e53935');
  const [size, setSize] = useState(8);
  const [crop, setCrop] = useState<Rect>({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
  const [aspect, setAspect] = useState<number | null>(null);
  const view = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<Stroke | null>(null);
  const dragText = useRef<number | null>(null);

  useEffect(() => {
    (async () => {
      const bmp = await createImageBitmap(file);
      const c = document.createElement('canvas');
      const scale = Math.min(1, 4096 / Math.max(bmp.width, bmp.height));
      c.width = Math.round(bmp.width * scale);
      c.height = Math.round(bmp.height * scale);
      c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
      setBase(c);
    })().catch(() => {
      toast('Bild konnte nicht geladen werden', 'error');
      onCancel();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  const render = useCallback(
    (target: HTMLCanvasElement) => {
      if (!base) return;
      if (target.width !== base.width) target.width = base.width;
      if (target.height !== base.height) target.height = base.height;
      const ctx = target.getContext('2d')!;
      ctx.save();
      if (filter !== 'none') ctx.filter = filter;
      ctx.drawImage(base, 0, 0);
      ctx.restore();
      const W = base.width;
      const H = base.height;
      const unit = Math.max(W, H) / 1000;
      for (const s of [...strokes, ...(drawing.current ? [drawing.current] : [])]) {
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.size * unit;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        s.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * W, y * H) : ctx.moveTo(x * W, y * H)));
        if (s.pts.length === 1) ctx.lineTo(s.pts[0][0] * W + 0.5, s.pts[0][1] * H);
        ctx.stroke();
      }
      for (const t of texts) {
        ctx.font = `700 ${t.size * unit}px system-ui, -apple-system, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = Math.max(2, (t.size * unit) / 7);
        ctx.strokeStyle = t.color === '#000000' ? '#ffffff' : '#000000';
        ctx.strokeText(t.text, t.x * W, t.y * H);
        ctx.fillStyle = t.color;
        ctx.fillText(t.text, t.x * W, t.y * H);
      }
    },
    [base, filter, strokes, texts],
  );

  useEffect(() => {
    if (view.current) render(view.current);
  }, [render]);

  const flatten = () => {
    const c = document.createElement('canvas');
    render(c);
    setStrokes([]);
    setTexts([]);
    setFilter('none');
    return c;
  };
  const rotate = () => {
    const src = flatten();
    const c = document.createElement('canvas');
    c.width = src.height;
    c.height = src.width;
    const ctx = c.getContext('2d')!;
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(src, -src.width / 2, -src.height / 2);
    setBase(c);
  };
  const applyCrop = () => {
    const src = flatten();
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(crop.w * src.width));
    c.height = Math.max(1, Math.round(crop.h * src.height));
    c.getContext('2d')!.drawImage(src, crop.x * src.width, crop.y * src.height, crop.w * src.width, crop.h * src.height, 0, 0, c.width, c.height);
    setBase(c);
    setCrop({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
    setTool('none');
  };
  const setAspectPreset = (a: number | null) => {
    setAspect(a);
    if (!a || !base) return;
    const imgA = base.width / base.height;
    let w = 0.9;
    let h = (w * imgA) / a;
    if (h > 0.9) {
      h = 0.9;
      w = (h * a) / imgA;
    }
    setCrop({ x: (1 - w) / 2, y: (1 - h) / 2, w, h });
  };

  const pos = (e: React.PointerEvent): [number, number] => {
    const r = view.current!.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1)];
  };
  const onDown = async (e: React.PointerEvent) => {
    if (tool === 'draw') {
      (e.target as Element).setPointerCapture(e.pointerId);
      drawing.current = { color, size, pts: [pos(e)] };
      render(view.current!);
    } else if (tool === 'text') {
      const [x, y] = pos(e);
      const hit = texts.findLast((t) => Math.abs(t.x - x) < 0.15 && Math.abs(t.y - y) < 0.05);
      if (hit) {
        (e.target as Element).setPointerCapture(e.pointerId);
        dragText.current = hit.id;
        return;
      }
      const text = await promptDialog('Text hinzufügen', { placeholder: 'Text oder Emoji' });
      if (text) setTexts((l) => [...l, { id: Date.now(), text, color, x, y, size: size * 6 }]);
    }
  };
  const onMove = (e: React.PointerEvent) => {
    if (drawing.current) {
      drawing.current.pts.push(pos(e));
      render(view.current!);
    } else if (dragText.current !== null) {
      const [x, y] = pos(e);
      setTexts((l) => l.map((t) => (t.id === dragText.current ? { ...t, x, y } : t)));
    }
  };
  const onUp = () => {
    if (drawing.current) {
      const s = drawing.current;
      drawing.current = null;
      setStrokes((l) => [...l, s]);
    }
    dragText.current = null;
  };
  const done = () => {
    const c = document.createElement('canvas');
    render(c);
    const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    c.toBlob((b) => (b ? onDone(b) : toast('Export fehlgeschlagen', 'error')), type, 0.92);
  };

  return (
    <div className="editor">
      <div className="editor-bar">
        <button className="icon-btn" onClick={onCancel} aria-label="Abbrechen">
          <X size={22} />
        </button>
        <div className="grow" />
        <button className={`icon-btn${tool === 'crop' ? ' active' : ''}`} onClick={() => setTool(tool === 'crop' ? 'none' : 'crop')} title="Zuschneiden">
          <Crop size={20} />
        </button>
        <button className="icon-btn" onClick={rotate} title="Drehen">
          <RotateCw size={20} />
        </button>
        <button className={`icon-btn${tool === 'filter' ? ' active' : ''}`} onClick={() => setTool(tool === 'filter' ? 'none' : 'filter')} title="Filter">
          <Wand2 size={20} />
        </button>
        <button className={`icon-btn${tool === 'draw' ? ' active' : ''}`} onClick={() => setTool(tool === 'draw' ? 'none' : 'draw')} title="Zeichnen">
          <Pencil size={20} />
        </button>
        <button className={`icon-btn${tool === 'text' ? ' active' : ''}`} onClick={() => setTool(tool === 'text' ? 'none' : 'text')} title="Text">
          <Type size={20} />
        </button>
        <button className="icon-btn" onClick={() => (texts.length && tool === 'text' ? setTexts(texts.slice(0, -1)) : setStrokes(strokes.slice(0, -1)))} title="Rückgängig">
          <Undo2 size={20} />
        </button>
        <button className="btn small" onClick={tool === 'crop' ? applyCrop : done}>
          <Check size={16} /> {tool === 'crop' ? 'Zuschneiden' : 'Fertig'}
        </button>
      </div>
      <div className="editor-stage">
        <div style={{ position: 'relative', display: 'inline-block', lineHeight: 0 }}>
          <canvas
            ref={view}
            className="editor-canvas"
            style={{ cursor: tool === 'draw' ? 'crosshair' : tool === 'text' ? 'text' : 'default', touchAction: tool === 'draw' || tool === 'text' ? 'none' : 'auto' }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
          />
          {tool === 'crop' && <CropBox crop={crop} onChange={setCrop} aspect={aspect} />}
        </div>
      </div>
      <div className="editor-tools">
        {tool === 'crop' && (
          <div className="chips">
            {([['Frei', null], ['1:1', 1], ['4:3', 4 / 3], ['3:4', 3 / 4], ['16:9', 16 / 9]] as [string, number | null][]).map(([l, a]) => (
              <button key={l} className={`chip${aspect === a ? ' active' : ''}`} onClick={() => setAspectPreset(a)}>
                {l}
              </button>
            ))}
          </div>
        )}
        {tool === 'filter' && (
          <div className="chips">
            {FILTERS.map(([l, f]) => (
              <button key={l} className={`chip${filter === f ? ' active' : ''}`} onClick={() => setFilter(f)}>
                {l}
              </button>
            ))}
          </div>
        )}
        {(tool === 'draw' || tool === 'text') && (
          <div className="row" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
            {COLORS.map((c) => (
              <button key={c} className={`color-dot${color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={c} />
            ))}
            <input type="range" min={2} max={30} value={size} onChange={(e) => setSize(Number(e.target.value))} aria-label="Stärke" />
          </div>
        )}
        {tool === 'none' && <p className="tiny" style={{ textAlign: 'center', opacity: 0.7, margin: 0 }}>Zuschneiden, drehen, Filter, Zeichnen und Text – alles direkt auf deinem Gerät.</p>}
      </div>
    </div>
  );
}
