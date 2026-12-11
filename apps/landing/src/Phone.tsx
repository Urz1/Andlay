import type { ReactNode } from 'react';

export function Phone({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="phone" role="group" aria-label={label}>
      <div className="phone-notch" aria-hidden="true" />
      <div className="phone-screen">
        <div className="phone-status" aria-hidden="true">
          <span>9:41</span>
          <span className="phone-status-icons"><i /><i /><i /></span>
        </div>
        {children}
      </div>
    </div>
  );
}
