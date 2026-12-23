const hasHonorific = (name: string): boolean =>
  /(?:^|\s)(?:sir|mam|ma['’]am|madam)(?:[\s,.!?]|$)/i.test(name);

export const getRespectfulMemberName = (name: unknown, gender?: unknown): string => {
  const memberName = String(name ?? '').trim().replace(/\s+/g, ' ') || 'there';
  if (hasHonorific(memberName)) return memberName;

  const normalizedGender = String(gender ?? '').trim().toLowerCase();
  const honorific = normalizedGender === 'female'
    ? 'Mam'
    : normalizedGender === 'male' ? 'Sir' : '';

  return honorific ? `${memberName} ${honorific}` : memberName;
};

export const formatMemberGreeting = (
  name: unknown,
  gender?: unknown,
  prefix = 'Hello',
  suffix = ','
): string => `${prefix} ${getRespectfulMemberName(name, gender)}${suffix}`;
