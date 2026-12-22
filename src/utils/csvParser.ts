import { CSVItem } from '../types';
import { CSV_HEADERS } from '../constants';

export class CSVParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CSVParseError';
  }
}

/**
 * Splits CSV text into rows of trimmed values. Quoted values may contain
 * commas, line breaks and doubled quotes.
 */
const parseRows = (text: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = '';
  let inQuotes = false;
  let quoteClosed = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (inQuotes) {
      if (char !== '"') {
        value += char;
      } else if (text[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        inQuotes = false;
        quoteClosed = true;
      }
    } else if (char === ',') {
      row.push(value.trim());
      value = '';
      quoteClosed = false;
    } else if (char === '\n') {
      rows.push([...row, value.trim()]);
      row = [];
      value = '';
      quoteClosed = false;
    } else if (quoteClosed) {
      // Text here means this quote was closed by one that opens a later value
      if (char.trim()) {
        throw new CSVParseError(
          `Row ${rows.length + 1} has a quote that is never closed, or text after a closing quote`
        );
      }
    } else if (char === '"' && !value.trim()) {
      inQuotes = true;
    } else {
      value += char;
    }
  }

  if (inQuotes) {
    throw new CSVParseError(`Row ${rows.length + 1} has a quote that is never closed`);
  }

  rows.push([...row, value.trim()]);
  return rows;
};

export const parseCSV = (text: string): CSVItem[] => {
  const rows = parseRows(text.trim());

  if (rows.length < 2) {
    throw new CSVParseError('CSV must have at least a header row and one data row');
  }

  const headers = rows[0].map(h => h.toLowerCase());

  const skuIndex = headers.findIndex(h => CSV_HEADERS.sku.includes(h as any));
  const nameIndex = headers.findIndex(h => CSV_HEADERS.name.includes(h as any));
  const quantityIndex = headers.findIndex(h => CSV_HEADERS.quantity.includes(h as any));

  if (skuIndex === -1) {
    throw new CSVParseError('CSV must have a SKU column');
  }

  if (quantityIndex === -1) {
    throw new CSVParseError('CSV must have a Quantity column');
  }

  const items: CSVItem[] = [];
  const seenSkus = new Set<string>();

  for (let i = 1; i < rows.length; i++) {
    const values = rows[i];
    const sku = values[skuIndex];
    if (!sku) continue;

    const name = nameIndex !== -1 ? values[nameIndex] : sku;
    const quantity = values[quantityIndex] ?? '';

    // An unquoted comma shifts later values into the wrong columns
    if (values.slice(headers.length).some(v => v)) {
      throw new CSVParseError(`Row ${i + 1} (${sku}) has more columns than the header row`);
    }

    if (!/^\d+$/.test(quantity)) {
      throw new CSVParseError(
        `Row ${i + 1} (${sku}) has an invalid quantity "${quantity}": use a whole number such as 1200`
      );
    }

    if (seenSkus.has(sku)) {
      throw new CSVParseError(`Row ${i + 1}: SKU ${sku} is listed more than once`);
    }

    seenSkus.add(sku);
    items.push({ sku, name, quantity: Number(quantity) });
  }

  return items;
};
