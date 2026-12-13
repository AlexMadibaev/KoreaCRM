import type { EmployeePosCodes, EmployeePosCodesResult } from '../components/employee-pos-codes';

export type PosBadgeAction = 'issue' | 'replace' | 'revoke';
type BadgeRequest = <T>(path: string, options?: RequestInit) => Promise<T>;
export type PosBadgeChange = { revoked: true } | { revoked: false; codes: EmployeePosCodes };

/** Viewing and printing must never issue a replacement, including legacy codes. */
export function showPosBadge(request: BadgeRequest, endpoint: string): Promise<EmployeePosCodesResult> {
  return request<EmployeePosCodesResult>(endpoint, { method: 'GET' });
}

export async function changePosBadge(request: BadgeRequest, endpoint: string, action: PosBadgeAction, confirmed: boolean): Promise<PosBadgeChange> {
  if (!confirmed) throw new Error('Сначала подтвердите изменение бейджа.');
  if (action === 'revoke') {
    await request<{ success: boolean }>(endpoint, { method: 'DELETE' });
    return { revoked: true };
  }
  const codes = await request<EmployeePosCodes>(endpoint, {
    method: 'POST', ...(action === 'replace' ? { body: JSON.stringify({ replaceExisting: true }) } : {}),
  });
  return { revoked: false, codes };
}
