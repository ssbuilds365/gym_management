import { createWhatsAppUrl, normalizeIndianMobile } from './whatsapp';

describe('WhatsApp utilities', () => {
  it('normalizes and validates Indian mobile numbers', () => {
    expect(normalizeIndianMobile('9876543210')).toBe('919876543210');
    expect(normalizeIndianMobile('+91 98765-43210')).toBe('919876543210');
    expect(normalizeIndianMobile('09876543210')).toBe('919876543210');
    expect(normalizeIndianMobile('1234567890')).toBe('');
  });

  it('creates an encoded wa.me link and refuses invalid numbers', () => {
    expect(createWhatsAppUrl('9876543210', 'Hi Asha!\nRenew now.'))
      .toBe('https://wa.me/919876543210?text=Hi%20Asha!%0ARenew%20now.');
    expect(() => createWhatsAppUrl('12345', 'Hello')).toThrow('valid Indian mobile number');
  });
});
