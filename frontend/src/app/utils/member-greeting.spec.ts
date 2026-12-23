import { formatMemberGreeting, getRespectfulMemberName } from './member-greeting';

describe('member greeting', () => {
  it.each([
    ['Reena', 'Female', 'Hello Reena Mam,'],
    ['Rahul', 'Male', 'Hello Rahul Sir,'],
    ['Reena', 'female', 'Hello Reena Mam,'],
    ['Rahul', 'MALE', 'Hello Rahul Sir,'],
    ['Reena', 'Other', 'Hello Reena,'],
    ['Reena', undefined, 'Hello Reena,'],
    ['Reena', null, 'Hello Reena,'],
    ['Reena', 'unknown', 'Hello Reena,']
  ])('formats %s with saved gender %s', (name, gender, expected) => {
    expect(formatMemberGreeting(name, gender)).toBe(expected);
  });

  it.each(['Reena Mam', 'Rahul Sir', "Reena Ma'am", 'Sir Rahul', 'Madam Reena'])(
    'does not duplicate an existing honorific in %s',
    name => {
      expect(getRespectfulMemberName(name, 'Female')).toBe(name);
    }
  );

  it('uses a safe fallback when the member name is unavailable', () => {
    expect(formatMemberGreeting(undefined, 'Female')).toBe('Hello there Mam,');
  });

  it('does not infer an honorific from a name', () => {
    expect(formatMemberGreeting('Rahul')).toBe('Hello Rahul,');
  });
});
