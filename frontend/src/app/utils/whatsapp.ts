export const normalizeIndianMobile = (value: string): string => {
  const digits = String(value || '').replace(/\D/g, '');
  const mobile = digits.startsWith('91') && digits.length === 12
    ? digits.slice(2)
    : digits.startsWith('0') && digits.length === 11
      ? digits.slice(1)
      : digits;
  return /^[6-9]\d{9}$/.test(mobile) ? `91${mobile}` : '';
};

export const createWhatsAppUrl = (mobile: string, message: string): string => {
  const normalized = normalizeIndianMobile(mobile);
  if (!normalized) throw new Error('This member does not have a valid Indian mobile number.');
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
};
