import { describe, it, expect } from 'vitest';
import { parseCSV, CSVParseError } from './csvParser';

const HEADER = 'sku,name,quantity';

const expectParseError = (text: string, message: RegExp) => {
  expect(() => parseCSV(text)).toThrow(CSVParseError);
  expect(() => parseCSV(text)).toThrow(message);
};

describe('parseCSV', () => {
  it('should parse a plain CSV, skipping blank lines and rows without a SKU', () => {
    expect(parseCSV(`${HEADER}\r\nA1, Malbec ,24\r\n\r\n,,\r\nA2,Rose,0\r\n`)).toEqual([
      { sku: 'A1', name: 'Malbec', quantity: 24 },
      { sku: 'A2', name: 'Rose', quantity: 0 },
    ]);
  });

  it('should use the SKU as the name when there is no name column', () => {
    expect(parseCSV('sku,qty\nA1,24')).toEqual([{ sku: 'A1', name: 'A1', quantity: 24 }]);
  });

  describe('quoted fields', () => {
    it('should keep commas inside quotes', () => {
      expect(parseCSV('sku,name,vintage,quantity\nA1,"Malbec, Reserve",2019,24')).toEqual([
        { sku: 'A1', name: 'Malbec, Reserve', quantity: 24 },
      ]);
    });

    it('should accept quoted headers and quantities', () => {
      expect(parseCSV('"sku", "name", "quantity"\n"A1", "Malbec", "24"')).toEqual([
        { sku: 'A1', name: 'Malbec', quantity: 24 },
      ]);
    });

    it('should unescape doubled quotes and keep line breaks inside quotes', () => {
      expect(parseCSV(`${HEADER}\nA1,"The ""Gran""\nMalbec",24\nA2,Rose 6" label,3`)).toEqual([
        { sku: 'A1', name: 'The "Gran"\nMalbec', quantity: 24 },
        { sku: 'A2', name: 'Rose 6" label', quantity: 3 },
      ]);
    });

    it('should reject a quote that is never closed', () => {
      expectParseError(`${HEADER}\nA1,Malbec,24\nA2,"Rose,3\nA3,Syrah,5`, /Row 3.*quote/);
    });

    it.each([
      ['quoted', 'A4,"Malbec",7'],
      ['also never closed', 'A4,"Malbec,7'],
    ])('should reject an unclosed quote when a later value is %s', (_, lastRow) => {
      expectParseError(`${HEADER}\nA2,"Rose,3\nA3,Syrah,5\n${lastRow}`, /Row 2.*quote/);
    });

    it.each(['"24"5', '"24" 5', '"2" "4"'])('should reject text after a closing quote: %s', quantity => {
      expectParseError(`${HEADER}\nA1,Malbec,24\nA2,Rose,${quantity}`, /Row 3.*quote/);
    });

    it('should allow spaces and CRLF after a closing quote', () => {
      expect(parseCSV(`${HEADER}\r\n"A1" ,"Malbec"\t,"24" \r\n"A2","","3"\r\n`)).toEqual([
        { sku: 'A1', name: 'Malbec', quantity: 24 },
        { sku: 'A2', name: '', quantity: 3 },
      ]);
    });
  });

  describe('invalid quantities', () => {
    it.each(['', 'N/A', '"1,200"', '-5', '2.5', '24 bottles'])(
      'should reject quantity %j',
      quantity => {
        expectParseError(`${HEADER}\nA1,Malbec,24\nA2,Rose,${quantity}`, /Row 3.*A2.*quantity/);
      }
    );

    it('should reject a row that ends before the quantity column', () => {
      expectParseError(`${HEADER}\nA1,Malbec`, /Row 2.*A1.*quantity/);
    });

    it('should reject a row shifted by an unquoted comma', () => {
      expectParseError(`${HEADER}\nA1,Malbec, 2019,24`, /Row 2.*A1.*more columns/);
    });

    it('should allow empty trailing columns', () => {
      expect(parseCSV(`${HEADER}\nA1,Malbec,24,,`)).toHaveLength(1);
    });
  });

  it('should reject a SKU listed more than once', () => {
    expectParseError(`${HEADER}\nX,Malbec,5\nY,Rose,1\nX,Malbec,10`, /Row 4.*X.*more than once/);
  });
});
