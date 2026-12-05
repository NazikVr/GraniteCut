import { useState, type RefObject } from 'react';
import { createDrawingFile, download, type DrawingFormat } from './drawing-export';

interface Props {
  drawing: RefObject<SVGSVGElement | null>;
  cutsList: RefObject<HTMLDetailsElement | null>;
  dimensions: string;
}

export function DrawingShare({ drawing, cutsList, dimensions }: Props) {
  const [open, setOpen] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState('');

  async function prepare(format: DrawingFormat) {
    const source = drawing.current;
    if (!source) return;
    const cuts = Array.from(cutsList.current?.querySelectorAll('li') ?? [],
      (item) => item.textContent ?? '');
    setPreparing(true);
    setFile(null);
    setStatus('');
    try {
      setFile(await createDrawingFile(source, format, dimensions, cuts));
    } catch {
      setStatus('Не вдалося підготувати файл креслення.');
    } finally {
      setPreparing(false);
    }
  }

  const supported = Boolean(file && typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }));

  function share() {
    if (!file || !supported) return;
    setStatus('');
    // Call directly from the button click so the system share sheet may open.
    void navigator.share({ files: [file] }).catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setStatus('Не вдалося відкрити меню поширення. Завантажте файл і прикріпіть його до повідомлення.');
      }
    });
  }

  return (
    <>
      <button type="button" aria-expanded={open} onClick={() => {
        setOpen(!open);
        if (open && !preparing) { setFile(null); setStatus(''); }
      }}>Поділитися</button>
      {open && (
        <div className="share-options">
          <div className="toolbar">
            <button type="button" disabled={preparing} onClick={() => void prepare('png')}>Підготувати PNG</button>
            <button type="button" disabled={preparing} onClick={() => void prepare('pdf')}>Підготувати PDF</button>
          </div>
          {preparing && <p role="status">Готую файл…</p>}
          {file && (
            <>
              <p>{file.name} {supported
                ? 'готовий. У меню виберіть Telegram або Viber.'
                : 'готовий. Завантажте його та прикріпіть до повідомлення в Telegram або Viber.'}</p>
              <div className="toolbar">
                {supported && <button type="button" onClick={share}>Відкрити меню поширення</button>}
                <button type="button" onClick={() => download(file, file.name)}>Завантажити файл</button>
              </div>
            </>
          )}
          {status && <p role="status">{status}</p>}
        </div>
      )}
    </>
  );
}
