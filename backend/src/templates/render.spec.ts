import { extractVariables, firstName, lastName, renderTemplate, splitSubject } from './render';

describe('templates', () => {
  it('renders values, fallbacks, missing placeholders and reports unknown variables', () => {
    const r = renderTemplate('Hi {{ prospect.firstName }}, about {{prospect.company | "your team"}} and {{prospect.value}}. {{foo.bar}} {{deal size}}', {
      'prospect.firstName': 'Sarah',
      'prospect.company': null,
    });
    expect(r.text).toBe('Hi Sarah, about your team and [prospect.value]. {{foo.bar}} {{deal size}}');
    expect(r.missing).toEqual(['prospect.value']);
    expect(r.unknown).toEqual(['foo.bar']);
    expect(r.variables).toEqual([
      { name: 'prospect.firstName', value: 'Sarah', missing: false },
      { name: 'prospect.company', value: null, missing: false },
      { name: 'prospect.value', value: null, missing: true },
    ]);
  });

  it('accepts unquoted and single-quoted fallbacks', () => {
    expect(renderTemplate("{{me.businessName | me}} / {{today|'soon'}}", {}).text).toBe('me / soon');
  });

  it('splits a Subject line off the body', () => {
    expect(splitSubject('Subject: Hello there\n\nBody\ntext')).toEqual({ subject: 'Hello there', body: 'Body\ntext' });
    expect(splitSubject('No subject')).toEqual({ subject: null, body: 'No subject' });
  });

  it('extracts variables once and splits names', () => {
    expect(extractVariables('{{a.b}} {{a.b | x}} {{c}}')).toEqual(['a.b', 'c']);
    expect(firstName('  Liam O’Brien ')).toBe('Liam');
    expect(lastName('Liam O’Brien')).toBe('O’Brien');
    expect(lastName('Cher')).toBeNull();
  });
});
