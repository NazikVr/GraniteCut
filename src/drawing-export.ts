export function download(blob: Blob, filename: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function rasterizeDrawing(source: SVGSVGElement) {
  const clone = source.cloneNode(true) as SVGSVGElement;
  const { width, height } = source.viewBox.baseVal;
  const scale = 1800 / Math.max(width, height);
  const rasterWidth = Math.max(1, Math.round(width * scale));
  const rasterHeight = Math.max(1, Math.round(height * scale));
  clone.removeAttribute('style');
  clone.setAttribute('width', String(rasterWidth));
  clone.setAttribute('height', String(rasterHeight));
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  style.textContent = '.slab{fill:#82947e}.offcut{fill:#a1a5a0}.largest{fill:#abc99b}.part{fill:#9fc6e8;stroke:#273c29;vector-effect:non-scaling-stroke}.cut{stroke:#982c2a;stroke-width:1.5;vector-effect:non-scaling-stroke}text{font-family:sans-serif;fill:#1d2920}';
  clone.prepend(style);
  const image = new Image();
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], {
    type: 'image/svg+xml;charset=utf-8',
  }));
  try {
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = rasterWidth;
    canvas.height = rasterHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.drawImage(image, 0, 0);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function pngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('PNG unavailable')), 'image/png');
  });
}

async function pdfBlob(canvas: HTMLCanvasElement, dimensions: string, cuts: string[]) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ format: 'a4', unit: 'mm', compress: true });
  pdf.setProperties({ title: 'GraniteCut' });
  const margin = 12;
  const width = 186;
  const height = 273;
  const scale = Math.min(width / canvas.width, 160 / canvas.height);
  const imageWidth = scale * canvas.width;
  const imageHeight = scale * canvas.height;

  // Rasterize headings and cut labels so Ukrainian characters work with device fonts.
  const line = document.createElement('canvas');
  line.width = 1116;
  line.height = 48;
  const context = line.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');

  const text = (value: string, y: number, bold = false) => {
    context.fillStyle = 'white';
    context.fillRect(0, 0, line.width, line.height);
    context.fillStyle = '#111';
    context.font = `${bold ? 'bold' : 'normal'} 27px sans-serif`;
    context.textBaseline = 'middle';
    context.fillText(value, 0, line.height / 2, line.width);
    pdf.addImage(line.toDataURL('image/png'), 'PNG', margin, y, width, 8);
  };

  text('GraniteCut — схема розкрою', margin, true);
  text(dimensions, margin + 8);
  pdf.addImage(canvas.toDataURL('image/png'), 'PNG',
    margin + (width - imageWidth) / 2, margin + 20, imageWidth, imageHeight);

  if (cuts.length > 0) {
    let y = margin + 26 + imageHeight;
    text('Послідовність різів', y, true);
    y += 8;
    for (const [index, cut] of cuts.entries()) {
      if (y + 8 > margin + height) {
        pdf.addPage();
        y = margin;
        text('GraniteCut — послідовність різів', y, true);
        y += 8;
      }
      text(`${index + 1}. ${cut}`, y);
      y += 8;
    }
  }

  return pdf.output('blob');
}

export type DrawingFormat = 'png' | 'pdf';

export async function createDrawingFile(
  source: SVGSVGElement, format: DrawingFormat, dimensions = '', cuts: string[] = [],
) {
  const canvas = await rasterizeDrawing(source);
  const blob = format === 'png' ? await pngBlob(canvas) : await pdfBlob(canvas, dimensions, cuts);
  return new File([blob], `GraniteCut.${format}`, { type: blob.type });
}

export async function exportPng(source: SVGSVGElement) {
  const file = await createDrawingFile(source, 'png');
  download(file, file.name);
}
