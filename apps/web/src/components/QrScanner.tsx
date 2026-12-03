import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { ImageUp } from 'lucide-react';
import { Modal } from './ui';

function decode(source: CanvasImageSource, w: number, h: number): string | null {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 800 / Math.max(w, h));
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(img.data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' })?.data ?? null;
}

export function QrScanner({ onClose, onResult, title = 'QR-Code scannen', hint }: { onClose: () => void; onResult: (text: string) => void; title?: string; hint?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const done = useRef(onResult);
  done.current = onResult;
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stream: MediaStream | null = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
        if (stopped) return stream.getTracks().forEach((t) => t.stop());
        const v = video.current!;
        v.srcObject = stream;
        await v.play().catch(() => {});
        const tick = () => {
          if (stopped) return;
          if (v.readyState >= 2 && v.videoWidth) {
            const text = decode(v, v.videoWidth, v.videoHeight);
            if (text) {
              stopped = true;
              navigator.vibrate?.(30);
              done.current(text);
              return;
            }
          }
          timer = setTimeout(tick, 180);
        };
        tick();
      } catch {
        setError('Kein Zugriff auf die Kamera. Erlaube den Kamerazugriff oder wähle ein Foto des QR-Codes aus.');
      }
    })();
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  const fromFile = async (f: File) => {
    try {
      const bmp = await createImageBitmap(f);
      const text = decode(bmp, bmp.width, bmp.height);
      if (text) done.current(text);
      else setError('Im Bild wurde kein QR-Code gefunden.');
    } catch {
      setError('Bild konnte nicht gelesen werden.');
    }
  };
  return (
    <Modal title={title} onClose={onClose} footer={<button className="btn secondary" onClick={() => file.current?.click()}><ImageUp size={18} /> Foto auswählen</button>}>
      <div style={{ position: 'relative', borderRadius: 16, overflow: 'hidden', background: '#000', aspectRatio: '1', maxWidth: 420, margin: '0 auto' }}>
        <video ref={video} muted playsInline style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        <div style={{ position: 'absolute', inset: '15%', border: '3px solid rgba(255,255,255,.85)', borderRadius: 18, boxShadow: '0 0 0 999px rgba(0,0,0,.35)' }} />
      </div>
      {hint && <p className="small muted center" style={{ textAlign: 'center' }}>{hint}</p>}
      {error && <p className="small danger-text">{error}</p>}
      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && fromFile(e.target.files[0])} />
    </Modal>
  );
}
