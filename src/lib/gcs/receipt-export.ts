/**
 * Plan de descarga de los comprobantes: qué objeto del bucket va a qué
 * archivo local. Es codigo puro para poder probarlo sin red; lo usa
 * `scripts/download-receipts.mjs`.
 *
 * Cada inscripcion queda como `<estado>/<cedula>_<Nombre_Apellido>.<ext>`.
 * Lo que esta en el bucket y ninguna inscripcion nombra va a
 * `sin-inscripcion/` con su nombre original: es un comprobante que se subio y
 * cuya inscripcion no se guardo (cedula repetida, talla agotada, etc.).
 *
 * Este archivo no importa nada con `@/`: el script lo carga con Node, que no
 * conoce ese alias.
 */
export interface ExportRegistration {
  cedula: string;
  firstName: string;
  lastName: string;
  paymentStatus: string;
  receiptPath: string;
  createdAt: string;
  total: number;
}

export interface ExportItem {
  objectName: string;
  target: string;
  registration: ExportRegistration | null;
}

export const ORPHAN_FOLDER = 'sin-inscripcion';

/** Solo letras, numeros y `_`: el nombre tiene que servir en cualquier sistema. */
function slug(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function extension(objectName: string): string {
  const match = /\.([A-Za-z0-9]+)$/.exec(objectName);
  return match ? `.${match[1].toLowerCase()}` : '';
}

function baseName(objectName: string): string {
  return objectName.split('/').pop() ?? objectName;
}

export function planReceiptExport(
  registrations: ExportRegistration[],
  objectNames: string[],
): ExportItem[] {
  const taken = new Set<string>();
  // Un mismo nombre puede repetirse entre ediciones (la cedula es unica solo
  // dentro de una): el segundo lleva un sufijo en vez de pisar al primero.
  const reserve = (wanted: string): string => {
    const dot = wanted.lastIndexOf('.');
    const [stem, ext] =
      dot > wanted.lastIndexOf('/') ? [wanted.slice(0, dot), wanted.slice(dot)] : [wanted, ''];
    let candidate = wanted;
    for (let n = 2; taken.has(candidate); n += 1) candidate = `${stem}_${n}${ext}`;
    taken.add(candidate);
    return candidate;
  };

  const referenced = new Set<string>();
  const items: ExportItem[] = registrations.map((registration) => {
    referenced.add(registration.receiptPath);
    const name = [
      slug(registration.cedula),
      slug(registration.firstName),
      slug(registration.lastName),
    ]
      .filter(Boolean)
      .join('_');
    const status = slug(registration.paymentStatus) || 'sin-estado';
    return {
      objectName: registration.receiptPath,
      target: reserve(`${status}/${name || 'sin-nombre'}${extension(registration.receiptPath)}`),
      registration,
    };
  });

  for (const objectName of objectNames) {
    if (referenced.has(objectName)) continue;
    items.push({
      objectName,
      target: reserve(`${ORPHAN_FOLDER}/${baseName(objectName)}`),
      registration: null,
    });
  }
  return items;
}

/** Una fila del indice CSV. Todo entre comillas: hay nombres con comas. */
export function indexRow(item: ExportItem, found: boolean): string {
  const r = item.registration;
  const cells = [
    item.target,
    r?.cedula ?? '',
    r ? `${r.firstName} ${r.lastName}` : '',
    r?.paymentStatus ?? '',
    r ? String(r.total) : '',
    r?.createdAt ?? '',
    item.objectName,
    found ? 'si' : 'no',
  ];
  return cells.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',');
}

export const INDEX_HEADER =
  '"archivo","cedula","nombre","estado","total","inscrito","objeto_en_bucket","descargado"';
