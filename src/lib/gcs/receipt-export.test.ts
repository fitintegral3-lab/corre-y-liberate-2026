import { describe, expect, it } from 'vitest';

import { indexRow, planReceiptExport, type ExportRegistration } from './receipt-export';

function registration(overrides: Partial<ExportRegistration> = {}): ExportRegistration {
  return {
    cedula: '1.144.123',
    firstName: 'María José',
    lastName: 'Peña Ruíz',
    paymentStatus: 'aprobado',
    receiptPath: 'pendientes/aaaaaaaa-0000-0000-0000-000000000001.webp',
    createdAt: '2026-11-04T10:32:41Z',
    total: 85000,
    ...overrides,
  };
}

describe('planReceiptExport', () => {
  it('nombra cada comprobante por estado, cedula y nombre, sin tildes ni espacios', () => {
    const [item] = planReceiptExport([registration()], []);
    expect(item.target).toBe('aprobado/1_144_123_Maria_Jose_Pena_Ruiz.webp');
    expect(item.objectName).toBe('pendientes/aaaaaaaa-0000-0000-0000-000000000001.webp');
  });

  it('manda a sin-inscripcion lo que esta en el bucket y nadie nombra, y solo eso', () => {
    const named = registration();
    const orphan = 'pendientes/bbbbbbbb-0000-0000-0000-000000000002.jpg';
    const items = planReceiptExport([named], [named.receiptPath, orphan]);
    expect(items.map((i) => i.target)).toEqual([
      'aprobado/1_144_123_Maria_Jose_Pena_Ruiz.webp',
      'sin-inscripcion/bbbbbbbb-0000-0000-0000-000000000002.jpg',
    ]);
    expect(items[1].registration).toBeNull();
  });

  it('no pisa un archivo cuando dos inscripciones darian el mismo nombre', () => {
    const items = planReceiptExport(
      [
        registration(),
        registration({ receiptPath: 'pendientes/cccccccc-0000-0000-0000-000000000003.webp' }),
      ],
      [],
    );
    expect(items.map((i) => i.target)).toEqual([
      'aprobado/1_144_123_Maria_Jose_Pena_Ruiz.webp',
      'aprobado/1_144_123_Maria_Jose_Pena_Ruiz_2.webp',
    ]);
  });

  it('no deja que un nombre suba de carpeta', () => {
    const [item] = planReceiptExport(
      [registration({ firstName: '../..', lastName: '/etc', paymentStatus: '../x' })],
      [],
    );
    expect(item.target).toBe('x/1_144_123_etc.webp');
  });
});

describe('indexRow', () => {
  it('escapa comillas y marca si se descargo', () => {
    const [item] = planReceiptExport([registration({ firstName: 'Ana "La Flecha"' })], []);
    expect(indexRow(item, false)).toBe(
      '"aprobado/1_144_123_Ana_La_Flecha_Pena_Ruiz.webp","1.144.123","Ana ""La Flecha"" Peña Ruíz","aprobado","85000","2026-11-04T10:32:41Z","pendientes/aaaaaaaa-0000-0000-0000-000000000001.webp","no"',
    );
  });
});
