const russianKeys = 'йцукенгшщзхъфывапролджэячсмитьбюё';
const englishKeys = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
const shiftedEnglishKeys = 'QWERTYUIOP{}ASDFGHJKL:"ZXCVBNM<>~';
const credentialPattern = /^(?:KCRM1:[A-Za-z0-9_-]{43}|[0-9]{13})$/;

export function normalizeCashierCode(value: string): string {
  const latin = value.replace(/[а-яё]/gi, character => {
    const lower = character.toLowerCase();
    const index = russianKeys.indexOf(lower);
    return (character === lower ? englishKeys : shiftedEnglishKeys)[index] ?? character;
  });
  // A keyboard-wedge reader may frame its payload and prepend its AIM symbology.
  // Keep the case-sensitive credential itself intact; unknown prefixes stay invalid.
  const unframe = (text: string) => {
    const framing = (code: number) => code <= 0x20 || code === 0x7f;
    let start = 0, end = text.length;
    while (start < end && framing(text.charCodeAt(start))) start++;
    while (end > start && framing(text.charCodeAt(end - 1))) end--;
    return text.slice(start, end);
  };
  const framed = unframe(latin);
  const payload = unframe(framed.replace(/^\][QCE][0-9]/, ''));
  return credentialPattern.test(payload) ? payload : framed;
}

export function isCashierCode(value: string): boolean {
  return credentialPattern.test(normalizeCashierCode(value));
}

export function shouldClearRejectedCashierCode(current: string, rejected: string, status: number, detail: string): boolean {
  return status === 401 && ['Invalid scan code', 'Unauthorized', 'API returned 401'].includes(detail)
    && isCashierCode(rejected) && normalizeCashierCode(current) === normalizeCashierCode(rejected);
}

/** An authentication failure must not turn an unchanged badge into a retry loop. */
export function createCashierCodeAttemptGate() {
  let input = '', attempted: string | null = null;
  const inputChanged = (value: string) => {
    const normalized = normalizeCashierCode(value);
    if (normalized !== input) attempted = null;
    input = normalized;
  };
  return {
    inputChanged,
    markAttempt(value: string) { inputChanged(value); attempted = normalizeCashierCode(value); },
    claimAutomatic(value: string) {
      inputChanged(value);
      if (!isCashierCode(input) || attempted === input) return false;
      attempted = input;
      return true;
    },
  };
}
