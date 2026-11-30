import { detectAllowedFileType } from './file-type';

const bytes = (...values: number[]) => Buffer.from(values);

describe('detectAllowedFileType', () => {
  it('detects PDF', () => {
    expect(detectAllowedFileType(Buffer.from('%PDF-1.7\n...'))).toEqual({
      contentType: 'application/pdf',
      extension: 'pdf',
    });
  });

  it('detects JPEG', () => {
    expect(detectAllowedFileType(bytes(0xff, 0xd8, 0xff, 0xe0, 0x00))?.contentType).toBe(
      'image/jpeg',
    );
  });

  it('detects PNG', () => {
    expect(
      detectAllowedFileType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00))?.extension,
    ).toBe('png');
  });

  it.each([
    ['an HTML page', Buffer.from('<html><script>alert(1)</script></html>')],
    ['a Windows executable', Buffer.from('MZ\x90\x00')],
    ['a ZIP / Office document', bytes(0x50, 0x4b, 0x03, 0x04)],
    ['an SVG image (can carry scripts)', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">')],
    ['a truncated PNG header', bytes(0x89, 0x50, 0x4e)],
    ['an empty file', Buffer.alloc(0)],
  ])('rejects %s regardless of its name or declared type', (_label, buffer) => {
    expect(detectAllowedFileType(buffer)).toBeNull();
  });
});
