'use client';

import { useEffect, useState } from 'react';
import { api } from './api';
import { activeEmployeeShift, type EmployeeShiftContext } from './employee-shifts';

/** Refresh on return from the POS and while another device may close the shift. */
export function useEmployeeShift(storeId: string, enabled: boolean, revision = 0) {
  const [state, setState] = useState<{ storeId: string; context: EmployeeShiftContext | null; loading: boolean; error: string }>({ storeId: '', context: null, loading: true, error: '' });
  useEffect(() => {
    if (!storeId || !enabled) return;
    let active = true;
    let request = 0;
    const refresh = async () => {
      const sequence = ++request;
      try {
        const context = await api<EmployeeShiftContext>(`/stores/${storeId}/employee-shifts/current`);
        if (active && request === sequence) setState({ storeId, context, loading: false, error: '' });
      } catch (caught) {
        if (active && request === sequence) setState({ storeId, context: null, loading: false, error: caught instanceof Error ? caught.message : 'Не удалось проверить личную смену' });
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15000);
    window.addEventListener('focus', refresh);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [storeId, enabled, revision]);
  const current = enabled && state.storeId === storeId ? state : { context: null, loading: enabled, error: '' };
  return { ...current, personal: activeEmployeeShift(current.context) };
}
