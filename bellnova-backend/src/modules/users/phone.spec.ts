import { E164_PATTERN, maskPhone } from './phone';

describe('E164_PATTERN', () => {
  it.each(['+919876543210', '+14155550123', '+447911123456'])('accepts %s', (phone) => {
    expect(E164_PATTERN.test(phone)).toBe(true);
  });

  it.each(['9876543210', '+0919876543210', '+91 98765 43210', '+91-9876543210', '+1234', ''])(
    'rejects "%s"',
    (phone) => {
      expect(E164_PATTERN.test(phone)).toBe(false);
    },
  );
});

describe('maskPhone', () => {
  it('keeps the country code and the last four digits', () => {
    expect(maskPhone('+919876543210')).toBe('+91******3210');
  });

  it('fully masks very short values', () => {
    expect(maskPhone('+12345')).toBe('****');
  });
});
